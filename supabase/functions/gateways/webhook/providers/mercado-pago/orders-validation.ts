import { UUID_RE } from "../../../checkout/utils.ts";
import { MERCADO_PAGO_ORDER_ID } from "../../mercado-pago-order-notice.ts";
import type { GatewayEnvironment } from "../../types.ts";
import { asRecord, firstString } from "./shared.ts";

const PAYMENT_ID = /^PAY[A-Z0-9]{8,64}$/;
const STATUS = /^[a-z_]{1,80}$/;
const NUMERIC_ID = /^\d{1,30}$/;
const PAYMENT_METHOD_ID = /^[a-z0-9_]{1,32}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;
const TERMINAL_WITHOUT_CHARGE = new Set(["failed", "canceled", "expired"]);
const NON_TERMINAL_DETAIL = /^(waiting_|pending_|in_process$|in_review$)/;

const cents = (value: unknown) => {
  if (
    (typeof value !== "string" && typeof value !== "number") ||
    !/^\d{1,12}(\.\d{1,2})?$/.test(String(value))
  ) return null;
  return Math.round(Number(value) * 100);
};

const state = (value: unknown) => {
  const status = firstString(value);
  return STATUS.test(status) ? status : "";
};

const timestamp = (value: unknown) => {
  const valueString = firstString(value);
  if (!DATE_TIME.test(valueString)) return null;
  const time = new Date(valueString);
  return Number.isFinite(time.valueOf()) ? time.toISOString() : null;
};

export type MercadoPagoOrderBinding = {
  environment: GatewayEnvironment;
  orderId: string;
  receivableId: string;
  merchantId: string;
  applicationId: string | null;
  paymentId: string | null;
  amount: unknown;
  installments: number;
};

export const normalizeMercadoPagoOrderSnapshot = (
  input: unknown,
  binding: MercadoPagoOrderBinding,
) => {
  const order = asRecord(input);
  const transactions = asRecord(order.transactions);
  const refunds = transactions.refunds;
  const chargebacks = transactions.chargebacks;
  const payments = transactions.payments;
  const payment = Array.isArray(payments) && payments.length === 1
    ? asRecord(payments[0])
    : {};
  const method = asRecord(payment.payment_method);
  const paymentMethodId = firstString(method.id);
  const paymentId = firstString(payment.id);
  const merchantId = firstString(order.user_id);
  const applicationId =
    firstString(asRecord(order.integration_data).application_id) || null;
  const country = firstString(order.country_code);
  const currency = firstString(order.currency_id, order.currency);
  const baseCents = cents(binding.amount);
  const orderStatus = state(order.status);
  const orderDetail = state(order.status_detail);
  const paymentStatus = state(payment.status);
  const paymentDetail = state(payment.status_detail);
  const updatedAt = timestamp(order.last_updated_date);

  if (
    !MERCADO_PAGO_ORDER_ID.test(binding.orderId) ||
    order.id !== binding.orderId || order.type !== "online" ||
    !UUID_RE.test(binding.receivableId) ||
    order.external_reference !== binding.receivableId ||
    !NUMERIC_ID.test(merchantId) || merchantId !== binding.merchantId ||
    (applicationId && !NUMERIC_ID.test(applicationId)) ||
    (binding.applicationId && applicationId !== binding.applicationId) ||
    (!country && !currency) || (country && country !== "BRA") ||
    (currency && currency !== "BRL") ||
    (order.live_mode !== undefined &&
      order.live_mode !== (binding.environment === "production")) ||
    !PAYMENT_ID.test(paymentId) ||
    (binding.paymentId && paymentId !== binding.paymentId) ||
    method.type !== "credit_card" || !PAYMENT_METHOD_ID.test(paymentMethodId) ||
    method.installments !== binding.installments ||
    !Number.isInteger(binding.installments) || binding.installments < 1 ||
    binding.installments > 12 ||
    !baseCents || cents(order.total_amount) !== baseCents ||
    cents(payment.amount) !== baseCents ||
    !orderStatus || !orderDetail || !paymentStatus || !paymentDetail ||
    !updatedAt ||
    (refunds != null && !Array.isArray(refunds)) ||
    (chargebacks != null && !Array.isArray(chargebacks))
  ) {
    throw new Error(
      "A resposta Orders diverge da identidade canônica da cobrança.",
    );
  }

  let reviewReason: string | null = null;
  // A disputa pode aparecer no detalhe da order antes de o status consolidado
  // mudar. A order de cartão possui uma única transação e qualquer indicação
  // de contestação exige conferência antes de baixar ou repetir a cobrança.
  if (
    orderStatus === "charged_back" || paymentStatus === "charged_back" ||
    (Array.isArray(chargebacks) && chargebacks.length > 0)
  ) {
    reviewReason = "order_charged_back";
  } else if (orderStatus === "refunded" || paymentStatus === "refunded") {
    reviewReason = "order_refunded";
  } else if (
    orderDetail === "partially_refunded" ||
    paymentDetail === "partially_refunded" ||
    (Array.isArray(refunds) && refunds.length > 0)
  ) {
    reviewReason = "order_partially_refunded";
  }

  const orderAccredited = orderStatus === "processed" &&
    orderDetail === "accredited";
  const paymentAccredited = paymentStatus === "processed" &&
    paymentDetail === "accredited";
  const paidCents = cents(payment.paid_amount);
  const totalPaidCents = cents(order.total_paid_amount);
  if (!reviewReason && (orderAccredited || paymentAccredited)) {
    if (!orderAccredited || !paymentAccredited) {
      throw new Error(
        "A ordem e sua transação ainda não confirmam a mesma baixa.",
      );
    }
    if (paidCents === null || paidCents < baseCents) {
      reviewReason = "order_paid_amount_inconsistent";
    }
  }
  const terminalNoCharge = reviewReason === null &&
    TERMINAL_WITHOUT_CHARGE.has(orderStatus) &&
    TERMINAL_WITHOUT_CHARGE.has(paymentStatus) &&
    !NON_TERMINAL_DETAIL.test(orderDetail) &&
    !NON_TERMINAL_DETAIL.test(paymentDetail) &&
    paidCents === 0 && totalPaidCents === 0;

  return {
    resourceType: "order",
    orderId: binding.orderId,
    externalReference: binding.receivableId,
    merchantId,
    applicationId,
    paymentId,
    paymentMethodId,
    status: orderStatus,
    statusDetail: orderDetail,
    paymentStatus,
    paymentStatusDetail: paymentDetail,
    baseCents,
    paidCents,
    totalPaidCents,
    terminalNoCharge,
    installments: binding.installments,
    remoteUpdatedAt: updatedAt,
    settledAt: orderAccredited && paymentAccredited && !reviewReason
      ? timestamp(payment.date_approved) || updatedAt
      : null,
    reviewReason,
  };
};
