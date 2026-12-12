import { queryBaneseBoleto } from "../../banese/core/adapter.ts";
import { calculateBaneseAcceptablePaymentRange } from "../../banese/internal/financial-terms.ts";
import { assertBaneseFinancialTermsEqual } from "../../banese/internal/financial-terms-response.ts";
import { isBankPaymentUnderReview } from "../../banese/internal/payment-under-review.ts";
import { createReceiptBank, receiptBankIdentity } from "../../financial-receivable-payment/bank.ts";
import type { Claim } from "../../financial-receivable-payment/store.ts";
import { MercadoPagoCardCheckoutError } from "../mercado-pago/orders/client.ts";
import type { GatewayEnvironment } from "./types.ts";
import { UUID_RE } from "./utils.ts";

const localDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Maceio", year: "numeric", month: "2-digit", day: "2-digit",
});
const onlyDigits = (value: unknown) => String(value ?? "").replace(/\D/g, "");

function businessDate() {
  const parts = new Map(localDate.formatToParts(new Date()).map(part => [part.type, part.value]));
  return `${parts.get("year")?.padStart(4, "0")}-${parts.get("month")?.padStart(2, "0")}-${parts.get("day")?.padStart(2, "0")}`;
}

export async function confirmTechnicalBoletoOpenForCard(
  admin: any, receivableId: string | undefined, environment: GatewayEnvironment, amount: number,
) {
  const unavailable = () => new MercadoPagoCardCheckoutError(
    "O Banese ainda não confirmou que este título pode ser pago com cartão. Confira a cobrança no Financeiro.",
    409, "card_banese_title_unverified", false,
  );
  if (!receivableId) throw unavailable();
  try {
    const [receipt, credentials] = await Promise.all([
      admin.from("contas_receber").select(`id,cliente_id,valor,data_vencimento,data_pagamento,status,origem_pagamento,manual_settlement_id,gateway_last_error,
        gateway_provider,gateway_environment,gateway_payment_method,gateway_submission_channel,gateway_submission_status,
        gateway_cnab_file_id,gateway_boleto_nosso_numero,gateway_payment_id,gateway_boleto_linha_digitavel,
        gateway_boleto_codigo_barras,gateway_boleto_convenio,gateway_boleto_agencia,gateway_financial_terms,gateway_financial_terms_confirmed_at`)
        .eq("id", receivableId).maybeSingle(),
      admin.from("payment_gateway_credentials").select("metadata").eq("provider_code", "banese_card")
        .eq("environment", environment).maybeSingle(),
    ]);
    if (receipt.error || credentials.error || receipt.data?.gateway_environment !== environment || !credentials.data ||
      receipt.data.data_pagamento != null || isBankPaymentUnderReview(receipt.data)) throw unavailable();
    const { data: payer, error } = await admin.from("parceiros").select("cpf_cnpj").eq("id", receipt.data.cliente_id).maybeSingle();
    if (error || !payer) throw unavailable();
    const identity = receiptBankIdentity({ mode: "CANCEL_ALLOWED", receivable: receipt.data,
      payerDocument: onlyDigits(payer.cpf_cnpj) }, credentials.data.metadata ?? {});
    const bank = await queryBaneseBoleto(admin, environment, {
      ...identity, validateTitleIdentity: true, strictEffectivePayments: true,
      skipEffectivePaymentsWhenOfficiallyUnpaid: false, signal: AbortSignal.timeout(8000),
    });
    if (bank.situationCode !== 2 || bank.remoteStatus !== "PENDING" || bank.paid || bank.paymentsError || bank.payments.length !== 0 ||
      !bank.financialTerms || bank.financialTermsError) throw unavailable();
    assertBaneseFinancialTermsEqual(identity.expectedFinancialTerms, bank.financialTerms);
    const { expectedAmount } = calculateBaneseAcceptablePaymentRange(identity.expectedFinancialTerms, businessDate());
    if (expectedAmount !== amount) throw unavailable();
  } catch {
    throw unavailable();
  }
}

export async function cancelTechnicalBoletoAfterCard(admin: any, requestId: string,
  bank = createReceiptBank(admin)) {
  const { data, error } = await admin.rpc("mercado_pago_claim_banese_card_cancellation", { p_request_id: requestId });
  if (error) throw new Error("A baixa do BolePix aguarda conferência.");
  if (!data) return false;
  const claim = data as Claim;
  if (!UUID_RE.test(claim.leaseToken || "") || !["CANCEL_ALLOWED", "CONFIRM_ONLY"].includes(claim.mode) ||
    claim.receivable?.gateway_environment !== "production") throw new Error("O vínculo do BolePix mudou.");
  const lease = claim.leaseToken!;
  let mutationStarted = false;
  // The shared adapter verifies identity and effective payments before and after a single PUT.
  const canceled = await bank(claim, async () => {
    const { data, error } = await admin.rpc("mercado_pago_start_banese_card_cancellation", { p_request_id: requestId, p_lease: lease });
    if (error || data !== true || mutationStarted) throw new Error("A baixa do BolePix aguarda conferência.");
    mutationStarted = true;
  });
  if (canceled.situationCode !== 5 || canceled.remoteStatus !== "CANCELED" || canceled.pixAvailable ||
    canceled.convenio !== onlyDigits(claim.receivable?.gateway_boleto_convenio) ||
    canceled.nossoNumero !== claim.receivable?.gateway_payment_id || canceled.mutationAttempted !== mutationStarted ||
    canceled.alreadyCanceled === canceled.mutationAttempted) throw new Error("A baixa do BolePix aguarda comprovação bancária.");
  const result = await admin.rpc("mercado_pago_finish_banese_card_cancellation", {
    p_request_id: requestId, p_lease: lease, p_evidence: { source: "banese_get_effective_payments", situationCode: 5,
      paymentsCount: 0, remotePaymentId: canceled.nossoNumero, confirmedAt: new Date().toISOString() },
  });
  if (result.error || result.data !== true) throw new Error("O BolePix foi consultado e aguarda conciliação local.");
  return true;
}
