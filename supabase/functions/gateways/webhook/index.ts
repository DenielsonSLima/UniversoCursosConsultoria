import { createClient } from "npm:@supabase/supabase-js@2";
import {
  buildCorsHeaders,
  getClientIp,
  isRateLimitExceeded,
} from "../../_shared/http.ts";
import { resolveGatewayWebhookEventId } from "./event-identity.ts";
import {
  duplicateWebhookHttpStatus,
  finishGatewayWebhookEvent,
  registerGatewayWebhookEvent,
  webhookReviewMarker,
} from "./event-idempotency.ts";
import {
  isMercadoPagoSignatureDigest,
  isMercadoPagoSignatureTimestampFresh,
  parseMercadoPagoSignature,
} from "./mercado-pago-signature.ts";
import {
  isMercadoPagoOrderNotice,
  resolveMercadoPagoOrderNotice,
} from "./mercado-pago-order-notice.ts";
import { MercadoPagoOrderRetryError } from "./providers/mercado-pago/orders.ts";
import { processGatewayWebhook } from "./providers/index.ts";
import type { GatewayEnvironment, GatewayProviderCode } from "./types.ts";

class WebhookAuthError extends Error {
  statusCode = 401;

  constructor(message: string) {
    super(message);
    this.name = "WebhookAuthError";
  }
}

class WebhookUnsupportedError extends Error {
  statusCode = 501;

  constructor(message: string) {
    super(message);
    this.name = "WebhookUnsupportedError";
  }
}

const normalizeEnvironment = (value: unknown): GatewayEnvironment =>
  value === "sandbox" ? "sandbox" : "production";

const providerFromPath = (req: Request): GatewayProviderCode => {
  const parts = new URL(req.url).pathname.split("/").filter(Boolean);
  const last = parts[parts.length - 1];
  if (last === "mercado_pago" || last === "banese_card") return last;
  throw new Error("Provedor bancario invalido para webhook.");
};

const normalizeRemotePaymentId = (...values: unknown[]) => {
  for (const value of values) {
    const text = String(value ?? "").trim();
    if (!text) continue;
    const paymentPathMatch = text.match(/\/payments?\/([^/?#]+)/i);
    if (paymentPathMatch?.[1]) return decodeURIComponent(paymentPathMatch[1]);
    const urlLikeMatch = text.match(/(?:^|[?&])id=([^&#]+)/i);
    if (urlLikeMatch?.[1]) return decodeURIComponent(urlLikeMatch[1]);
    const pathParts = text.split(/[/?#]/).filter(Boolean);
    if (/^https?:\/\//i.test(text) && pathParts.length) {
      return decodeURIComponent(pathParts[pathParts.length - 1]);
    }
    return text;
  }
  return null;
};

const resolveEventType = (payload: any, req: Request) => {
  const url = new URL(req.url);
  return String(
    payload?.type ||
      payload?.event ||
      payload?.action ||
      payload?.topic ||
      url.searchParams.get("type") ||
      url.searchParams.get("topic") ||
      "unknown",
  );
};

const resolveRemotePaymentId = (payload: any, req: Request) => {
  const url = new URL(req.url);
  return normalizeRemotePaymentId(
    url.searchParams.get("data.id"),
    url.searchParams.get("id"),
    payload?.data?.id,
    payload?.payment?.id,
    payload?.payment_id,
    payload?.resource,
  );
};

const toHex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

const timingSafeEqual = (left: string, right: string) => {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index++) {
    diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return diff === 0;
};

const hmacSha256Hex = async (secret: string, value: string) => {
  const encoder = new globalThis.TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
};

const getWebhookSecret = async (
  admin: any,
  providerCode: GatewayProviderCode,
  environment: GatewayEnvironment,
) => {
  const { data, error } = await admin.rpc("payment_gateway_get_secret", {
    p_secret_name:
      `payment_gateway_${providerCode}_${environment}_webhook_secret`,
  });
  if (error) throw error;
  return String(data || "").trim();
};

const assertMercadoPagoSignature = async (
  admin: any,
  req: Request,
  environment: GatewayEnvironment,
) => {
  const { ts, v1 } = parseMercadoPagoSignature(
    req.headers.get("x-signature"),
  );
  if (!ts || !isMercadoPagoSignatureDigest(v1)) {
    throw new WebhookAuthError("Assinatura Mercado Pago ausente ou inválida.");
  }
  if (!isMercadoPagoSignatureTimestampFresh(ts)) {
    throw new WebhookAuthError(
      "Timestamp da assinatura Mercado Pago invalido ou expirado.",
    );
  }
  const secret = await getWebhookSecret(admin, "mercado_pago", environment);
  if (!secret) {
    throw new WebhookAuthError(
      "Webhook secret Mercado Pago nao configurado.",
    );
  }

  const url = new URL(req.url);
  const dataId = String(url.searchParams.get("data.id") || "").toLowerCase();
  const requestId = String(req.headers.get("x-request-id") || "").trim();
  const parts: string[] = [];
  if (dataId) parts.push(`id:${dataId}`);
  if (requestId) parts.push(`request-id:${requestId}`);
  parts.push(`ts:${ts}`);

  const computed = await hmacSha256Hex(secret, `${parts.join(";")};`);
  if (!timingSafeEqual(computed, v1.toLowerCase())) {
    throw new WebhookAuthError("Assinatura Mercado Pago invalida.");
  }
};

const assertWebhookSignature = async (
  admin: any,
  req: Request,
  providerCode: GatewayProviderCode,
  environment: GatewayEnvironment,
) => {
  if (providerCode === "mercado_pago") {
    await assertMercadoPagoSignature(admin, req, environment);
    return;
  }
  if (providerCode === "banese_card") {
    throw new WebhookUnsupportedError(
      "Webhook Banese ainda nao foi habilitado com autenticacao oficial; use conciliacao ativa do boleto.",
    );
  }
};

Deno.serve(async (req: Request) => {
  const corsHeadersForRequest = buildCorsHeaders(req);

  if (
    isRateLimitExceeded(
      `payment-gateway-webhook:${getClientIp(req)}`,
      240,
      60000,
    )
  ) {
    return new Response(JSON.stringify({ error: "rate_limited" }), {
      status: 429,
      headers: { ...corsHeadersForRequest, "Content-Type": "application/json" },
    });
  }

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeadersForRequest });
  }
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "method_not_allowed" }), {
      status: 405,
      headers: { ...corsHeadersForRequest, "Content-Type": "application/json" },
    });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const url = new URL(req.url);
    const providerCode = providerFromPath(req);
    const environment = normalizeEnvironment(
      url.searchParams.get("environment"),
    );
    const queryOrdersNotice = providerCode === "mercado_pago" &&
      isMercadoPagoOrderNotice(url.searchParams, null);
    if (queryOrdersNotice && !resolveMercadoPagoOrderNotice(req, null)) {
      throw new WebhookAuthError("Notificação Orders sem identidade assinada.");
    }
    await assertWebhookSignature(admin, req, providerCode, environment);

    const payload = await req.json().catch(() => ({}));
    const ordersNotice = queryOrdersNotice ||
      (providerCode === "mercado_pago" &&
        isMercadoPagoOrderNotice(url.searchParams, payload));
    const orderNotice = ordersNotice
      ? resolveMercadoPagoOrderNotice(req, payload)
      : null;
    if (ordersNotice && !orderNotice) {
      throw new WebhookAuthError("Notificação Orders sem identidade assinada.");
    }
    const remotePaymentId = orderNotice?.id ??
      resolveRemotePaymentId(payload, req);
    const eventType = orderNotice ? "order" : resolveEventType(payload, req);
    const eventId = orderNotice?.eventId ?? resolveGatewayWebhookEventId({
      payload,
      requestId: req.headers.get("x-request-id"),
      eventType,
      remotePaymentId,
    });

    const registration = await registerGatewayWebhookEvent(admin, {
      providerCode,
      environment,
      eventId,
      eventType,
      remotePaymentId,
      payload: orderNotice ? { type: "order" } : payload,
    });
    if (!registration.shouldProcess) {
      const processing = "processing" in registration && registration.processing === true;
      return new Response(
        JSON.stringify({
          received: !processing,
          duplicate: true,
          processing,
          retry: processing,
        }),
        {
          status: duplicateWebhookHttpStatus(processing),
          headers: {
            ...corsHeadersForRequest,
            "Content-Type": "application/json",
            ...(processing ? { "Retry-After": "15" } : {}),
          },
        },
      );
    }

    const claim = {
      providerCode,
      environment,
      eventId,
      leaseAt: registration.leaseAt,
    };
    let processResult;
    try {
      processResult = await processGatewayWebhook({
        admin,
        supabaseUrl,
        providerCode,
        environment,
        eventId,
        payload,
        remotePaymentId,
        ...(orderNotice ? { resourceKind: "order" as const } : {}),
      });
    } catch (processError) {
      await finishGatewayWebhookEvent(admin, claim, {
        processed: false,
        processingError: processError instanceof Error
          ? processError.message
          : String(processError),
      });
      throw processError;
    }

    const finished = await finishGatewayWebhookEvent(admin, claim, {
      processed: true,
      // O evento foi consumido, mas conflitos/reversoes precisam continuar
      // consultaveis e alertaveis depois do ACK enviado ao provedor.
      processingError: webhookReviewMarker(processResult),
    });
    if (!finished) {
      return new Response(JSON.stringify({ received: false, retry: true }), {
        status: 503,
        headers: {
          ...corsHeadersForRequest,
          "Content-Type": "application/json",
          "Retry-After": "15",
        },
      });
    }

    return new Response(JSON.stringify({ received: true, ...processResult }), {
      status: 200,
      headers: { ...corsHeadersForRequest, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Erro no webhook bancario:", error);
    const status = error instanceof WebhookAuthError ||
        error instanceof WebhookUnsupportedError ||
        error instanceof MercadoPagoOrderRetryError
      ? error.statusCode
      : 400;
    return new Response(
      JSON.stringify({
        error: error instanceof Error ? error.message : "internal_error",
      }),
      {
        status,
        headers: {
          ...corsHeadersForRequest,
          "Content-Type": "application/json",
        },
      },
    );
  }
});
