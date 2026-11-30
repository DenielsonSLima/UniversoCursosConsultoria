import { reconcileMercadoPagoOrder } from "../webhook/providers/mercado-pago/orders.ts";
import { recoverMercadoPagoCardAttempt } from "./mercado-pago-card-recovery.ts";
import { cancelTechnicalBoletoAfterCard } from "./mercado-pago-banese-card.ts";
import type { CheckoutRuntime } from "./types.ts";

export const CARD_ATTEMPT_FIELDS = [
  "request_id", "receivable_id", "aluno_id", "curso_id", "turma_id", "environment", "amount", "installments",
  "payment_method_id", "token_fingerprint", "order_id", "state", "provider_status", "created_at",
  "merchant_id", "application_id", "credential_id", "banese_payment_id", "banese_transaction_id",
].join(",");

type Runtime = Pick<CheckoutRuntime, "admin" | "supabaseUrl">;

async function reconcileOwnedAttempt(runtime: Runtime, attempt: any, userId: string | null, worker = false) {
  const { environment } = attempt;
  if (environment !== "sandbox" && environment !== "production") return;
  const wasBound = Boolean(attempt.order_id);
  if (!wasBound) {
    if (!userId) return;
    if (!await recoverMercadoPagoCardAttempt(runtime, attempt, userId)) return;
    const { data, error } = await runtime.admin.from("mercado_pago_card_attempts").select("order_id")
      .eq("request_id", attempt.request_id).eq("aluno_id", attempt.aluno_id).maybeSingle();
    if (error || !data?.order_id) return;
    attempt = { ...attempt, order_id: data.order_id };
  }

  const result = await reconcileMercadoPagoOrder({ admin: runtime.admin, environment }, attempt.order_id);
  if (result.terminalNoCharge === true) {
    const { error } = await runtime.admin.rpc("mercado_pago_release_terminal_order", {
      p_request_id: attempt.request_id, p_order_id: attempt.order_id,
    });
    if (error) throw new Error("O título ainda aguarda liberação financeira.");
  }
  if (worker && wasBound && attempt.banese_payment_id && environment === "production" &&
    result.projection === "awaiting_banese_cancellation") {
    await cancelTechnicalBoletoAfterCard(runtime.admin, attempt.request_id);
  }
}

export async function reconcileStudentCardOrderIfDue(runtime: Runtime, attempt: any, userId: string) {
  if (attempt.state === "RELEASED") return false;
  const { data, error } = await runtime.admin.rpc("mercado_pago_claim_order_reconciliation", {
    p_request_id: attempt.request_id, p_user_id: userId, p_limit: 1,
  });
  if (error || data?.[0]?.request_id !== attempt.request_id) return false;
  try {
    await reconcileOwnedAttempt(runtime, attempt, userId);
    return true;
  } catch {
    // Keep the durable schedule and financial fence on provider or database failures.
    return false;
  }
}

export async function reconcileDueCardOrders(runtime: Runtime) {
  const { data, error } = await runtime.admin.rpc("mercado_pago_claim_order_reconciliation", {
    p_request_id: null, p_user_id: null, p_limit: 4,
  });
  if (error || !Array.isArray(data)) throw new Error("A fila de conciliação está indisponível.");

  const outcomes = await Promise.allSettled(data.map(async ({ request_id: requestId }) => {
    const { data: attempt, error } = await runtime.admin.from("mercado_pago_card_attempts").select(CARD_ATTEMPT_FIELDS)
      .eq("request_id", requestId).maybeSingle();
    if (error) throw error;
    if (!attempt || attempt.state === "RELEASED") return;
    let userId: string | null = null;
    if (!attempt.order_id) {
      const { data: student, error: studentError } = await runtime.admin.from("parceiros").select("auth_user_id")
        .eq("id", attempt.aluno_id).maybeSingle();
      if (studentError) throw studentError;
      userId = student?.auth_user_id ?? null;
    }
    await reconcileOwnedAttempt(runtime, attempt, userId, true);
  }));
  return { claimed: outcomes.length, pending: outcomes.filter(outcome => outcome.status === "rejected").length };
}
