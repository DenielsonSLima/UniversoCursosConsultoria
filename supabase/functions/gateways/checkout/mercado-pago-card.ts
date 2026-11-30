import { mercadoPagoOrdersCheckoutEnabled } from "../api/mercado-pago-orders-readiness.ts";
import {
  createMercadoPagoCardOrder,
  fingerprintMercadoPagoCardToken,
  MercadoPagoCardCheckoutError,
  readMercadoPagoCardInstrument,
} from "../mercado-pago/orders/client.ts";
import { buildCoursePaymentDescription } from "./ead-finance.ts";
import { CARD_ATTEMPT_FIELDS, reconcileStudentCardOrderIfDue } from "./mercado-pago-card-reconcile.ts";
import { confirmTechnicalBoletoOpenForCard } from "./mercado-pago-banese-card.ts";
import { loadMercadoPagoCardAluno, loadMercadoPagoCardTerms } from "./mercado-pago-card-target.ts";
import type { CheckoutRuntime } from "./types.ts";
import { dueDateInDays, UUID_RE } from "./utils.ts";

export const mercadoPagoCardCheckoutActions = new Set([
  "mercado-pago-card-terms", "mercado-pago-card-submit", "mercado-pago-card-status",
]);

const review = () => new MercadoPagoCardCheckoutError(
  "A tentativa de cartão aguarda revisão. Nenhuma nova cobrança foi criada.", 409, "card_order_review_required",
);

function requestIdFor(runtime: CheckoutRuntime) {
  const { requestId } = runtime.body;
  if (typeof requestId !== "string" || !UUID_RE.test(requestId)) {
    throw new MercadoPagoCardCheckoutError("Identificador de pagamento inválido.", 400, "invalid_card_request_id");
  }
  return requestId.toLowerCase();
}

const pendingOrder = (requestId: string, receivableId: string, environment: string) => ({
  success: true, requestId, receivableId, environment, settled: false,
  awaitingConfirmation: true, paymentReviewRequired: true,
});

async function loadStudentCardAttempt(runtime: CheckoutRuntime, requestId: string, alunoId: string) {
  const { data, error } = await runtime.admin.from("mercado_pago_card_attempts").select(CARD_ATTEMPT_FIELDS)
    .eq("request_id", requestId).eq("aluno_id", alunoId).maybeSingle();
  if (error) throw review();
  return data;
}

async function loadStudentCardAttemptByTarget(runtime: CheckoutRuntime, alunoId: string) {
  const { receivableId, courseId } = runtime.body;
  const field = receivableId ? "receivable_id" : "curso_id";
  const id = receivableId ?? courseId;
  if (typeof id !== "string" || !UUID_RE.test(id) || Boolean(receivableId) === Boolean(courseId)) {
    throw new MercadoPagoCardCheckoutError("Informe o curso ou a cobrança que deseja consultar.", 400, "invalid_card_target");
  }
  const byTarget = () => runtime.admin.from("mercado_pago_card_attempts").select(CARD_ATTEMPT_FIELDS)
    .eq(field, id).eq("aluno_id", alunoId).order("created_at", { ascending: false }).limit(1);
  const active = await byTarget().neq("state", "RELEASED").maybeSingle();
  if (active.error) throw review();
  if (active.data) return active.data;
  const history = await byTarget().eq("state", "RELEASED").maybeSingle();
  if (history.error) throw review();
  return history.data;
}

async function statusResponse(runtime: CheckoutRuntime, attempt: any) {
  if (attempt.state === "RELEASED") {
    return {
      success: true, requestId: attempt.request_id, receivableId: attempt.receivable_id,
      environment: attempt.environment, providerStatus: attempt.provider_status,
      orderId: attempt.order_id, settled: false, awaitingConfirmation: false, retryAllowed: true,
    };
  }
  const { data: payment, error } = await runtime.admin.from("contas_receber").select(
    "id,cliente_id,status,valor_pago,origem_pagamento,gateway_settlement_source,gateway_settlement_evidence,gateway_environment,gateway_provider,gateway_payment_id,gateway_status",
  ).eq("id", attempt.receivable_id).eq("cliente_id", attempt.aluno_id).maybeSingle();
  if (error || !payment) throw review();
  const usesBaneseTitle = Boolean(attempt.banese_payment_id);
  const matchesOrder = attempt.order_id && attempt.environment === payment.gateway_environment && (usesBaneseTitle
    ? payment.gateway_payment_id === attempt.banese_payment_id && payment.gateway_provider === "banese_card"
    : payment.gateway_payment_id === attempt.order_id && payment.gateway_provider === "mercado_pago");
  let providerStatus = attempt.provider_status || null;
  let reconciliationReview = false;
  let testConfirmed = false;
  let bankCancellationPending = false;
  if (matchesOrder) {
    const { data: transaction, error: transactionError } = await runtime.admin.from("payment_gateway_transactions")
      .select("remote_status,raw_payload,last_error").eq("receivable_id", attempt.receivable_id)
      .eq("provider_code", "mercado_pago").eq("environment", attempt.environment)
      .eq("remote_payment_id", attempt.order_id).maybeSingle();
    if (transactionError || !transaction) throw review();
    providerStatus = transaction.raw_payload?.status || transaction.remote_status || providerStatus;
    reconciliationReview = Boolean(transaction.last_error);
    const snapshot = transaction.raw_payload;
    bankCancellationPending = usesBaneseTitle && !reconciliationReview &&
      snapshot?.settlementState === "awaiting_banese_cancellation";
    testConfirmed = attempt.environment === "sandbox" && !reconciliationReview &&
      snapshot?.status === "processed" && snapshot.statusDetail === "accredited" &&
      snapshot.paymentStatus === "processed" && snapshot.paymentStatusDetail === "accredited" &&
      !snapshot.reviewReason && typeof snapshot.settledAt === "string";
  }
  const paidAmount = Number(payment.valor_pago);
  const settled = Boolean(matchesOrder && attempt.environment === "production" &&
    payment.status === "PAGO" && payment.gateway_status === (usesBaneseTitle ? "CANCELED" : "PAID") &&
    payment.origem_pagamento === "MERCADO_PAGO" && payment.gateway_settlement_source === "API" &&
    payment.gateway_settlement_evidence?.source === "orders_get" &&
    payment.gateway_settlement_evidence?.orderId === attempt.order_id &&
    paidAmount === Number(attempt.amount));
  const rejected = ["failed", "canceled", "cancelled", "expired"].includes(String(providerStatus || "").toLowerCase());
  return {
    success: true, requestId: attempt.request_id, receivableId: attempt.receivable_id, environment: attempt.environment,
    providerStatus, orderId: matchesOrder ? attempt.order_id : null,
    settled, testConfirmed, bankCancellationPending: bankCancellationPending && !settled,
    ...(settled ? { paidAmount } : {}), awaitingConfirmation: !settled && !testConfirmed && !rejected,
    paymentReviewRequired: Boolean(attempt.state === "REVIEW" ||
      (attempt.state === "SUBMITTING" && Date.now() - Date.parse(attempt.created_at) > 40_000) ||
      (attempt.order_id && !matchesOrder) || reconciliationReview || rejected),
  };
}

async function submitMercadoPagoCard(runtime: CheckoutRuntime, aluno: any) {
  const requestId = requestIdFor(runtime);
  const card = readMercadoPagoCardInstrument(runtime.body.card);
  const { expectedAmount, expectedEnvironment } = runtime.body;
  if (typeof expectedAmount !== "number" || !Number.isFinite(expectedAmount) || expectedAmount <= 0 ||
    (expectedEnvironment !== "sandbox" && expectedEnvironment !== "production")) {
    throw new MercadoPagoCardCheckoutError("Revise o valor e o ambiente da cobrança antes de confirmar.", 400, "invalid_card_terms_confirmation");
  }
  const tokenFingerprint = await fingerprintMercadoPagoCardToken(card.token);
  const previous = await loadStudentCardAttempt(runtime, requestId, aluno.id);
  if (previous) {
    const { receivableId, courseId, turmaId } = runtime.body;
    if ((receivableId ? receivableId !== previous.receivable_id || courseId || turmaId
      : courseId !== previous.curso_id || (turmaId && turmaId !== previous.turma_id)) ||
      previous.token_fingerprint !== tokenFingerprint || previous.installments !== card.installments ||
      previous.payment_method_id !== card.paymentMethodId || Number(previous.amount) !== expectedAmount ||
      previous.environment !== expectedEnvironment) throw review();
    return statusResponse(runtime, previous);
  }

  if (runtime.body.courseId && (typeof runtime.body.turmaId !== "string" || !UUID_RE.test(runtime.body.turmaId))) {
    throw new MercadoPagoCardCheckoutError("Consulte novamente as condições da turma antes de pagar.", 409, "card_terms_changed", false);
  }

  const terms = await loadMercadoPagoCardTerms(runtime, aluno).catch((error) => {
    if (error instanceof MercadoPagoCardCheckoutError && error.status < 500) {
      throw new MercadoPagoCardCheckoutError(error.message, error.status, error.code, false);
    }
    throw error;
  });
  if (terms.amount !== expectedAmount || terms.environment !== expectedEnvironment) {
    throw new MercadoPagoCardCheckoutError("As condições da cobrança mudaram. Confira os dados novamente.", 409, "card_terms_changed", false);
  }
  if (!mercadoPagoOrdersCheckoutEnabled(terms.environment)) {
    throw new MercadoPagoCardCheckoutError("Cartão de crédito indisponível neste ambiente.", 409, "card_checkout_unavailable", false);
  }
  if (card.installments > terms.maxInstallments) {
    throw new MercadoPagoCardCheckoutError("A quantidade de parcelas selecionada não está disponível para este título.", 409, "card_installments_unavailable", false);
  }
  if (terms.modality === "TECNICO") {
    await confirmTechnicalBoletoOpenForCard(runtime.admin, terms.receivable?.id, terms.environment, terms.amount);
  }

  const { data: claim, error } = await runtime.admin.rpc("mercado_pago_reserve_card_checkout", {
    p_request_id: requestId, p_user_id: aluno.userId, p_receivable_id: terms.receivable?.id ?? null,
    p_course_id: terms.course.id, p_turma_id: terms.turma.id,
    p_description: buildCoursePaymentDescription(String(terms.course.nome || "Curso EAD")), p_due_date: dueDateInDays(7),
    p_environment: terms.environment, p_credential_id: terms.credentialId, p_issuer_id: terms.issuerId,
    p_amount: terms.amount, p_installments: card.installments, p_payment_method_id: card.paymentMethodId,
    p_token_fingerprint: tokenFingerprint, p_merchant_id: terms.account.merchantId,
    p_application_id: terms.account.applicationId,
    p_credential_updated_at: terms.credentialUpdatedAt,
  });
  const receivableId = claim?.receivableId;
  if (error || !UUID_RE.test(receivableId || "") ||
    (terms.receivable && terms.receivable.id !== receivableId) || !UUID_RE.test(claim?.requestId || "")) throw review();
  if (claim.submit !== true) {
    const existing = await loadStudentCardAttempt(runtime, claim.requestId, aluno.id);
    return existing ? statusResponse(runtime, existing) : pendingOrder(requestId, receivableId, terms.environment);
  }
  if (claim.requestId !== requestId) throw review();

  try {
    const order = await createMercadoPagoCardOrder({
      requestId, receivableId, amount: terms.amount, email: terms.email, environment: terms.environment,
      accessToken: terms.account.accessToken, merchantId: terms.account.merchantId, applicationId: terms.account.applicationId,
      card,
    });
    const { data: bound, error: bindError } = await runtime.admin.rpc("mercado_pago_bind_card_order", {
      p_request_id: requestId, p_user_id: aluno.userId, p_order: order,
    });
    if (bindError || bound?.orderId !== order.orderId) throw review();
    const attempt = await loadStudentCardAttempt(runtime, requestId, aluno.id);
    return attempt ? statusResponse(runtime, attempt) : pendingOrder(requestId, receivableId, terms.environment);
  } catch {
    try {
      await runtime.admin.rpc("mercado_pago_mark_card_checkout_review", { p_request_id: requestId, p_user_id: aluno.userId });
    } catch {
      // The durable SUBMITTING fence already prevents another remote creation.
    }
    return pendingOrder(requestId, receivableId, terms.environment);
  }
}

export async function handleMercadoPagoCardCheckout(runtime: CheckoutRuntime) {
  const { action, couponCode } = runtime.body;
  const isStatus = action === "mercado-pago-card-status";
  if (!isStatus && !mercadoPagoOrdersCheckoutEnabled()) {
    throw new MercadoPagoCardCheckoutError("Cartão de crédito indisponível nesta integração.", 409, "card_checkout_unavailable");
  }
  if (couponCode) throw new MercadoPagoCardCheckoutError("A compra com cupom utiliza a forma de pagamento já configurada.", 409, "card_coupon_unsupported");
  const aluno = await loadMercadoPagoCardAluno(runtime);
  const fields = isStatus ? ["action", "requestId", "receivableId", "courseId"]
    : action === "mercado-pago-card-submit" ? ["action", "receivableId", "courseId", "turmaId", "requestId", "card", "expectedAmount", "expectedEnvironment"]
    : ["action", "receivableId", "courseId", "turmaId"];
  if (Object.keys(runtime.body).some((key) => !fields.includes(key))) {
    throw new MercadoPagoCardCheckoutError("O pagamento com cartão recebeu campos inesperados.", 400, "invalid_card_request");
  }
  if (isStatus) {
    const { requestId, receivableId, courseId } = runtime.body;
    if ([requestId, receivableId, courseId].filter(value => value !== undefined).length !== 1) {
      throw new MercadoPagoCardCheckoutError("Informe uma referência para consultar o pagamento.", 400, "invalid_card_target");
    }
    let attempt = requestId !== undefined
      ? await loadStudentCardAttempt(runtime, requestIdFor(runtime), aluno.id)
      : await loadStudentCardAttemptByTarget(runtime, aluno.id);
    if (!attempt) throw new MercadoPagoCardCheckoutError("Pagamento de cartão não localizado.", 404, "card_order_not_found");
    if (await reconcileStudentCardOrderIfDue(runtime, attempt, aluno.userId)) {
      attempt = await loadStudentCardAttempt(runtime, attempt.request_id, aluno.id) ?? attempt;
    }
    return statusResponse(runtime, attempt);
  }
  if (action === "mercado-pago-card-submit") return submitMercadoPagoCard(runtime, aluno);
  const terms = await loadMercadoPagoCardTerms(runtime, aluno);
  if (!mercadoPagoOrdersCheckoutEnabled(terms.environment)) {
    throw new MercadoPagoCardCheckoutError("Cartão de crédito indisponível neste ambiente.", 409, "card_checkout_unavailable");
  }
  return {
    success: true, available: true, amount: terms.amount, environment: terms.environment,
    publicKey: terms.account.publicKey, courseId: terms.course.id, turmaId: terms.turma.id,
    receivableId: terms.receivable?.id ?? null,
    maxInstallments: terms.maxInstallments, passInstallmentCost: terms.passInstallmentCost,
  };
}
