import { eadBanesePayerNotice } from "./ead-banese-payer-preflight.ts";
import { parseEadCheckoutAttempt } from "./ead-checkout-attempt.ts";
import type { EadCheckoutContext, StudentEadCheckoutTarget } from "./types.ts";

type Context = Omit<EadCheckoutContext, "matricula" | "checkoutAttempt">;
export async function claimEadBaneseLocalAddressRetry(
  context: Context, target: StudentEadCheckoutTarget | null,
) {
  if (!target || context.route.providerCode !== "banese_card" ||
    context.charge.method !== "BOLETO") return null;
  const r = target.receivable;
  if (r.gateway_submission_status !== "API_AMBIGUOUS" ||
    r.gateway_last_error !== "Boleto Banese requer endereco, CEP, bairro, cidade e UF completos do pagador." ||
    !r.ead_checkout_attempt_id || !r.updated_at || r.gateway_boleto_nosso_numero ||
    r.gateway_payment_id || eadBanesePayerNotice(context.aluno, r)) return null;
  const { data, error } = await context.admin.rpc("ead_claim_banese_pre_post_address_failure", {
    p_receivable_id: target.receivableId,
    p_attempt_id: r.ead_checkout_attempt_id,
    p_aluno_id: target.alunoId,
    p_updated_at: r.updated_at,
    p_environment: context.environment,
  });
  if (error) throw error;
  if (!data) return null;
  const attempt = parseEadCheckoutAttempt(data);
  if (attempt.action !== "CREATE" || attempt.attemptId !== r.ead_checkout_attempt_id ||
    attempt.receivableId !== target.receivableId || attempt.matriculaId !== target.matricula.id) {
    throw new Error("O retorno da retomada não corresponde à cobrança autenticada.");
  }
  return attempt;
}
