import { createClient } from "npm:@supabase/supabase-js@2";
import { timingSafeEqual } from "node:crypto";
import {
  buildCorsHeaders,
  getClientIp,
  isRateLimitExceeded,
  json,
} from "../../_shared/http.ts";
import type { CheckoutRuntime } from "./types.ts";
import { normalizeErrorMessage, providerLabelFor } from "./utils.ts";
import { buildEadCheckoutContext } from "./ead-context.ts";
import { EadBanesePayerIncomplete } from "./ead-banese-payer-preflight.ts";
import {
  echoCheckoutPresentation,
  loadStudentEadCheckoutTarget,
  PaymentCheckoutHttpError,
  resolveStudentEadPaymentOptions,
  validateCheckoutPresentation,
} from "./payment-options.ts";
import { runCourseCheckout } from "./providers/course.ts";
import { handleGatewayCheckout } from "./providers/gateway.ts";
import { handleMercadoPagoCardCheckout, mercadoPagoCardCheckoutActions } from "./mercado-pago-card.ts";
import { MercadoPagoCardCheckoutError } from "../mercado-pago/orders/client.ts";
import { reconcileDueCardOrders } from "./mercado-pago-card-reconcile.ts";

const parseBody = (bodyText: string) => {
  try {
    return JSON.parse(bodyText || "{}");
  } catch {
    throw new Error("Payload invalido.");
  }
};

Deno.serve(async (req: Request) => {
  const corsHeaders = buildCorsHeaders(req);

  if (req.method === "OPTIONS") {
    return new Response("ok", {
      status: 200,
      headers: corsHeaders,
    });
  }
  if (req.method !== "POST") {
    return json({ error: "Metodo nao permitido." }, 405, req);
  }

  if (isRateLimitExceeded(`payment-checkout:${getClientIp(req)}`, 30, 60000)) {
    return json(
      {
        error:
          "Muitas tentativas de pagamento. Tente novamente em alguns segundos.",
      },
      429,
      req,
    );
  }

  const bodyText = await req.text();
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(
    supabaseUrl,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    {
      auth: { persistSession: false, autoRefreshToken: false },
    },
  );

  try {
    const runtime: CheckoutRuntime = {
      req,
      bodyText,
      body: parseBody(bodyText),
      admin,
      supabaseUrl,
      corsHeaders,
    };

    if (runtime.body.action === "payment-options") {
      return json(await resolveStudentEadPaymentOptions(runtime), 200, req);
    }
    if (runtime.body.action === "reconcile-mercado-pago-orders") {
      const encoder = new TextEncoder();
      const expected = encoder.encode(Deno.env.get("MERCADO_PAGO_ORDERS_WORKER_TOKEN") ?? "");
      const presented = encoder.encode(req.headers.get("x-mercado-pago-worker-token") ?? "");
      if (expected.length < 32 || presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
        return json({ error: "Conciliação interna não autorizada." }, 401, req);
      }
      try {
        return json(await reconcileDueCardOrders(runtime), 200, req);
      } catch {
        return json({ error: "A conciliação de cartão aguarda processamento." }, 503, req);
      }
    }
    if (mercadoPagoCardCheckoutActions.has(String(runtime.body.action || ""))) {
      try {
        return json(await handleMercadoPagoCardCheckout(runtime), 200, req);
      } catch (error) {
        if (error instanceof MercadoPagoCardCheckoutError) {
          return json({ error: error.message, code: error.code, ...(error.attemptCreated === false ? { attemptCreated: false } : {}) }, error.status, req);
        }
        return json({ error: "Não foi possível confirmar o estado da cobrança de cartão.", code: "card_checkout_state_unknown" }, 503, req);
      }
    }

    const checkoutTarget = runtime.body.receivableId
      ? (await loadStudentEadCheckoutTarget(
        runtime,
        String(runtime.body.receivableId),
      )).target
      : null;
    const resolvedContext = await buildEadCheckoutContext(
      runtime,
      checkoutTarget,
    );
    if (!resolvedContext) {
      return runCourseCheckout(runtime);
    }

    const context = resolvedContext;
    const presentation = validateCheckoutPresentation(
      runtime.body,
      context.charge.method,
      context.route.providerCode,
      context.course,
    );

    const result = await handleGatewayCheckout(context);
    const checkoutReceivableId = result.receivableId || null;

    console.info("payment-checkout routed", {
      modalidade: "EAD",
      provider: context.route.providerCode,
      providerLabel: providerLabelFor(context.route.providerCode),
      method: context.charge.method,
      installments: context.charge.installmentCount,
      receivableId: checkoutReceivableId,
    });

    return json(
      echoCheckoutPresentation(result.response, presentation),
      200,
      req,
    );
  } catch (error) {
    if (error instanceof EadBanesePayerIncomplete) {
      return json({ error: error.message, code: "ead_banese_payer_incomplete" }, 422, req);
    }
    const message = normalizeErrorMessage(error);
    console.error("Erro no payment-checkout:", error);

    // O checkout e idempotente pelo recebivel. Em falha, preservar matricula,
    // recebivel e eventual lock permite retry/recovery e impede que a requisicao
    // perdedora apague o estado de outra chamada concorrente.

    const status = error instanceof PaymentCheckoutHttpError
      ? error.status
      : 400;
    return json({ error: message }, status, req);
  }
});
