import { getMercadoPagoAccessToken } from "../../../../mercado-pago/core/adapter.ts";
import { UUID_RE } from "../../../checkout/utils.ts";
import { MERCADO_PAGO_ORDER_ID } from "../../mercado-pago-order-notice.ts";
import type { GatewayWebhookContext } from "../../types.ts";
import { normalizeMercadoPagoOrderSnapshot } from "./orders-validation.ts";
import { asRecord, firstString } from "./shared.ts";

const ORDERS_URL = "https://api.mercadopago.com/v1/orders";
type MercadoPagoOrderReadContext = Pick<
  GatewayWebhookContext,
  "admin" | "environment"
>;

export class MercadoPagoOrderRetryError extends Error {
  readonly statusCode = 503;
}

const lookupOrder = async (
  context: MercadoPagoOrderReadContext,
  orderId: string,
  request: typeof fetch,
) => {
  const token = await getMercadoPagoAccessToken(
    context.admin,
    context.environment,
  );
  try {
    const response = await request(`${ORDERS_URL}/${orderId}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error("Unverified order");
    return await response.json();
  } catch {
    // The provider response may contain token and personal information.
    throw new MercadoPagoOrderRetryError(
      "Não foi possível confirmar a order no Mercado Pago.",
    );
  }
};

export const getVerifiedMercadoPagoOrderSnapshot = async (
  context: MercadoPagoOrderReadContext,
  orderId: string,
  request = fetch,
) => {
  if (!MERCADO_PAGO_ORDER_ID.test(orderId)) {
    throw new Error("Identificador inválido da order Mercado Pago.");
  }

  // Only resolve Orders already bound by the creation/recovery flow. The
  // notification can arrive before the binding commits, so ask for a retry.
  const { data: transaction, error: bindingError } = await context.admin
    .from("payment_gateway_transactions")
    .select("receivable_id, payment_method, amount, installments, raw_payload")
    .eq("provider_code", "mercado_pago")
    .eq("environment", context.environment)
    .eq("remote_payment_id", orderId)
    .maybeSingle();
  if (bindingError) {
    throw new MercadoPagoOrderRetryError(
      "Vínculo local da order indisponível.",
    );
  }
  if (!transaction) {
    throw new MercadoPagoOrderRetryError(
      "A order aguarda seu vínculo financeiro local.",
    );
  }
  const binding = asRecord(transaction.raw_payload);
  const receivableId = firstString(transaction.receivable_id);
  if (
    !UUID_RE.test(receivableId) ||
    transaction.payment_method !== "CREDIT_CARD" ||
    binding.resourceType !== "order" || binding.orderId !== orderId ||
    binding.externalReference !== receivableId
  ) {
    throw new Error("Vínculo canônico Orders divergente.");
  }

  const { data: credential, error: credentialsError } = await context.admin
    .from("payment_gateway_credentials")
    .select("metadata")
    .eq("provider_code", "mercado_pago")
    .eq("environment", context.environment)
    .maybeSingle();
  if (credentialsError) {
    throw new MercadoPagoOrderRetryError("Credencial Orders indisponível.");
  }
  const metadata = asRecord(credential?.metadata);
  const merchantId = firstString(metadata.merchantId, metadata.merchant_id);
  const configuredAppId = firstString(
    metadata.applicationId,
    metadata.application_id,
  );
  const boundAppId = firstString(binding.applicationId);
  if (
    !merchantId || merchantId !== binding.merchantId ||
    (configuredAppId && boundAppId && configuredAppId !== boundAppId)
  ) {
    throw new Error(
      "A credencial Orders diverge da identidade original da cobrança.",
    );
  }

  const order = await lookupOrder(context, orderId, request);
  const snapshot = normalizeMercadoPagoOrderSnapshot(order, {
    environment: context.environment,
    orderId,
    receivableId,
    merchantId,
    applicationId: configuredAppId || boundAppId || null,
    paymentId: firstString(binding.paymentId) || null,
    amount: transaction.amount,
    installments: Number(transaction.installments),
  });
  return { receivableId, snapshot };
};

export const reconcileMercadoPagoOrder = async (
  context: MercadoPagoOrderReadContext,
  orderId: string,
  request = fetch,
) => {
  const { receivableId, snapshot } = await getVerifiedMercadoPagoOrderSnapshot(
    context,
    orderId,
    request,
  );
  const { data, error } = await context.admin.rpc(
    "mercado_pago_reconcile_order",
    {
      p_receivable_id: receivableId,
      p_order_id: orderId,
      p_environment: context.environment,
      p_snapshot: snapshot,
    },
  );
  if (error || !data || typeof data.projection !== "string") {
    throw new MercadoPagoOrderRetryError(
      "A baixa Orders aguarda conciliação local.",
    );
  }

  return {
    processed: true,
    ignored: data.projection !== "settled" &&
      data.projection !== "awaiting_banese_cancellation",
    receivableId,
    localStatus: data.localStatus ?? null,
    remoteStatus: snapshot.status,
    projection: data.projection,
    reviewRequired: data.reviewRequired === true,
    reviewReason: data.reviewReason ?? null,
    terminalNoCharge: snapshot.terminalNoCharge &&
      data.projection === "observed" && data.terminalNoCharge === true,
  };
};

export const processMercadoPagoOrderWebhook = (
  context: GatewayWebhookContext,
) => reconcileMercadoPagoOrder(context, context.remotePaymentId || "");
