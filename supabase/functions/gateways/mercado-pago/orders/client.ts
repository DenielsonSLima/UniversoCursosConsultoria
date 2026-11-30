import type { GatewayEnvironment } from "../../checkout/types.ts";
import { loadMercadoPagoOrdersKeys, verifyMercadoPagoOrdersSeller } from "../../api/mercado-pago-orders-credentials.ts";

export type MercadoPagoCardInstrument = {
  token: string;
  paymentMethodId: string;
  installments: number;
};

export type MercadoPagoOrderBinding = {
  resourceType: "order";
  orderId: string;
  paymentId: string | null;
  merchantId: string;
  applicationId: string | null;
  externalReference: string;
  status: string;
  statusDetail: string | null;
  paymentStatus: string | null;
  paymentStatusDetail: string | null;
};

const api = "https://api.mercadopago.com";
const cardFields = new Set(["token", "paymentMethodId", "paymentTypeId", "installments"]);
export const MERCADO_PAGO_CARD_MAX_INSTALLMENTS = 12;
const remoteIdentifier = (value: unknown) => {
  const id = typeof value === "string" || typeof value === "number" ? String(value) : "";
  return /^[A-Za-z0-9_-]{1,80}$/.test(id) ? id : null;
};
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

export class MercadoPagoCardCheckoutError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly attemptCreated?: false) {
    super(message);
    this.name = "MercadoPagoCardCheckoutError";
  }
}

export function readMercadoPagoCardInstrument(value: unknown): MercadoPagoCardInstrument {
  const card = object(value);
  const { token, paymentMethodId, installments } = card;
  if (Object.keys(card).some(key => !cardFields.has(key)) || card.paymentTypeId !== "credit_card" ||
    typeof token !== "string" || !/^[A-Za-z0-9_-]{12,256}$/.test(token) || /^[0-9_-]+$/.test(token) ||
    typeof paymentMethodId !== "string" || !/^[a-z0-9_]{1,32}$/.test(paymentMethodId) ||
    typeof installments !== "number" || !Number.isInteger(installments) || installments < 1 ||
    installments > MERCADO_PAGO_CARD_MAX_INSTALLMENTS) {
    throw new MercadoPagoCardCheckoutError("Informe somente os dados tokenizados de cartão de crédito.", 400, "invalid_card_instrument");
  }
  return { token, paymentMethodId, installments };
}

export async function fingerprintMercadoPagoCardToken(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function cardPayerEmail(email: unknown) {
  const address = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (address.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
    throw new MercadoPagoCardCheckoutError("O cadastro do aluno precisa de um e-mail válido para o cartão.", 422, "card_payer_email_required");
  }
  return address;
}

export interface MercadoPagoCardOrderIdentity {
  receivableId: string;
  environment: GatewayEnvironment;
  amount: number;
  merchantId: string;
  applicationId: string | null;
  card: Pick<MercadoPagoCardInstrument, 'paymentMethodId' | 'installments'>;
}

interface MercadoPagoCardOrderInput extends MercadoPagoCardOrderIdentity {
  requestId: string;
  email: string;
  accessToken: string;
  card: MercadoPagoCardInstrument;
}

const accountError = () => new MercadoPagoCardCheckoutError(
  "A conta Mercado Pago da rota ainda não está pronta para cartão.", 503, "card_credential_unavailable",
);

export async function verifyMercadoPagoCardAccount(input: {
  admin: any;
  environment: GatewayEnvironment;
  credential: any;
  request?: typeof fetch;
}) {
  const { admin, environment, credential } = input;
  const merchantId = remoteIdentifier(credential?.metadata?.merchantId ?? credential?.metadata?.merchant_id);
  const applicationId = remoteIdentifier(credential?.metadata?.applicationId ?? credential?.metadata?.application_id);
  if (!merchantId || credential?.provider_code !== "mercado_pago" || credential?.environment !== environment ||
    credential?.configured !== true || credential?.last_test_status !== "OK" ||
    credential?.access_token_configured !== true || credential?.public_key_configured !== true ||
    credential?.webhook_secret_configured !== true) throw accountError();
  try {
    const { accessToken, publicKey, webhookSecret } = await loadMercadoPagoOrdersKeys(admin, environment);
    if (!accessToken || !publicKey || !webhookSecret) throw accountError();
    await verifyMercadoPagoOrdersSeller({
      accessToken, environment, expectedMerchantId: merchantId, request: input.request,
    });
    return { accessToken, publicKey, merchantId, applicationId };
  } catch {
    throw accountError();
  }
}

export function decodeMercadoPagoCardOrder(value: unknown, input: MercadoPagoCardOrderIdentity): MercadoPagoOrderBinding {
  const order = object(value);
  const integration = object(order.integration_data);
  const payments = object(order.transactions).payments;
  const payment = Array.isArray(payments) && payments.length === 1 ? object(payments[0]) : {};
  const method = object(payment.payment_method);
  const orderId = remoteIdentifier(order.id);
  const paymentId = remoteIdentifier(payment.id);
  const status = remoteIdentifier(order.status);
  const applicationId = remoteIdentifier(integration.application_id);
  if (!orderId || !/^ORD[A-Z0-9]{8,64}$/.test(orderId) || !paymentId || !status ||
    order.external_reference !== input.receivableId || Number(order.total_amount) !== input.amount ||
    String(order.user_id ?? "") !== input.merchantId || (input.applicationId && applicationId !== input.applicationId) ||
    (order.country_code && order.country_code !== "BRA") || (order.currency && order.currency !== "BRL") ||
    (typeof order.live_mode === "boolean" && order.live_mode !== (input.environment === "production")) ||
    Number(payment.amount) !== input.amount || method.type !== "credit_card" || method.id !== input.card.paymentMethodId ||
    Number(method.installments) !== input.card.installments) {
    throw new MercadoPagoCardCheckoutError("Mercado Pago não confirmou a identidade da ordem. Aguarde conferência.", 409, "card_order_identity_pending");
  }
  return {
    resourceType: "order", orderId, paymentId, merchantId: input.merchantId, applicationId,
    externalReference: input.receivableId, status,
    statusDetail: remoteIdentifier(order.status_detail), paymentStatus: remoteIdentifier(payment.status),
    paymentStatusDetail: remoteIdentifier(payment.status_detail),
  };
}

export async function createMercadoPagoCardOrder(input: MercadoPagoCardOrderInput, request: typeof fetch = fetch) {
  const card = readMercadoPagoCardInstrument({ ...input.card, paymentTypeId: "credit_card" });
  const amount = input.amount.toFixed(2);
  try {
    const response = await request(`${api}/v1/orders`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(14_000),
      headers: {
        Authorization: `Bearer ${input.accessToken}`, Accept: "application/json",
        "Content-Type": "application/json", "X-Idempotency-Key": input.requestId,
      },
      body: JSON.stringify({
        type: "online", processing_mode: "automatic", capture_mode: "automatic", total_amount: amount,
        external_reference: input.receivableId,
        payer: { email: input.environment === "sandbox" ? "test_payer@example.com" : input.email },
        transactions: { payments: [{ amount, payment_method: {
          type: "credit_card", id: card.paymentMethodId, token: card.token, installments: card.installments,
        } }] },
      }),
    });
    if (!response.ok && response.status !== 402) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error("unconfirmed order");
    }
    const body = object(await response.json());
    return decodeMercadoPagoCardOrder(response.status === 402 && !body.id ? body.data : body, input);
  } catch {
    // The server already owns a durable outbound fence when this function is called.
    throw new MercadoPagoCardCheckoutError("O envio do cartão aguarda conferência. Nenhuma nova ordem será criada nesta tentativa.", 409, "card_order_pending");
  }
}
