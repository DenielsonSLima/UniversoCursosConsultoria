import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { cancelBaneseBoleto, queryBaneseBoleto, validateBaneseBoletoPayloadInput,
  type SupabaseAdminRpcClient } from "../banese/core/adapter.ts";
import { BaneseCancellationRequiresReviewError } from "../banese/core/adapter/types.ts";
import { sanitizedBoletoSnapshot } from "../banese/core/adapter/utils.ts";
import type { BaneseCreationEvidence } from "../banese/core/adapter/creation-evidence.ts";
import { verifyTechnicalRecovery } from "../technical-manual-cycle-issuance/creation-evidence.ts";
import { assertBaneseFinancialTermsEqual } from "../banese/internal/financial-terms-response.ts";
import { normalizeBaneseFinancialTerms, type BaneseFinancialTermsInput } from "../banese/internal/financial-terms.ts";
import { TECHNICAL_RECEIPT_DAYS } from "../banese/internal/technical-receipt-deadline.ts";
import { createGatewayCharge, type GatewayChargeResult } from "../gateways/router.ts";
import { payerForGateway } from "../technical-manual-cycle-issuance/receivable-issuance.ts";
import { type Bank, type Context, type Intent, PendingPix, ReviewRequired, type Row } from "./activation.ts";

const digits = (value: unknown) => String(value ?? "").replace(/\D/g, "");
const termsOf = (row: Row) => normalizeBaneseFinancialTerms(row.gateway_financial_terms as BaneseFinancialTermsInput);

async function recover(admin: SupabaseAdminRpcClient, context: Context, intent: Intent): Promise<GatewayChargeResult> {
  const row = intent.receivable;
  const number = String(row.gateway_boleto_nosso_numero ?? "");
  if (!/^\d{9}$/.test(number) || row.gateway_submission_status !== "API_AMBIGUOUS" ||
    row.gateway_submission_channel !== "API") throw new ReviewRequired();
  const original = intent.creationResponse?.response;
  if (original && (!original.request || !original.creationResponse ||
    (original.pixPayload != null && typeof original.pixPayload !== "string") ||
    (original.pixPayload == null) !== (original.pixEncodedImage == null))) throw new ReviewRequired();
  const snapshot = await queryBaneseBoleto(admin, "production", {
    convenio: context.runtime.convenio, nossoNumero: number, recoverPix: true,
    strictEffectivePayments: true, requireSettlementEvidence: true, validateTitleIdentity: true,
    expectedCreationPix: typeof original?.pixPayload === "string" ? original.pixPayload : undefined,
    expectedAmount: row.valor, expectedDueDate: row.data_vencimento,
    expectedDocumentNumber: String(row.id).slice(0, 15), expectedCompanyTitleId: String(row.id).slice(0, 25),
    expectedAgency: context.runtime.agency, expectedAccount: context.runtime.account,
    expectedPayerDocument: context.payerDocument, signal: AbortSignal.timeout(8_000),
  }).catch((error) => {
    if (error instanceof Error && error.message.startsWith("PRINTED_PIX_")) throw new ReviewRequired();
    throw error;
  });
  const raw: Row = snapshot.raw;
  const terms = termsOf(row);
  const { pixPayload, pixEncodedImage } = await verifyTechnicalRecovery(
    row, (original ?? null) as BaneseCreationEvidence | null, snapshot,
  ).catch((error) => {
    if (error instanceof Error && error.message === "TECHNICAL_RECOVERY_PIX_MISSING") throw new PendingPix();
    throw new ReviewRequired();
  });
  return {
    providerCode: "banese_card", issuerPoloId: context.runtime.issuerPoloId,
    remotePaymentId: number, remoteStatus: "PENDING", remotePaymentLinkId: null, remoteCustomerId: null,
    invoiceUrl: null, bankSlipUrl: null, bankSlipOurNumber: number,
    bankSlipDigitableLine: digits(raw.NumeroLinhaDigitavel ?? raw.numeroLinhaDigitavel),
    bankSlipBarcode: digits(raw.NumeroCodigoBarras ?? raw.numeroCodigoBarras),
    pixPayload, pixEncodedImage, financialTerms: terms,
    rawPayload: {
      request: { QuantidadeDiasBaixaDevolucao: TECHNICAL_RECEIPT_DAYS },
      response: sanitizedBoletoSnapshot(raw), creationResponse: original?.creationResponse ?? null,
    },
  };
}

export function createBank(admin: SupabaseClient, supabaseUrl: string): Bank {
  const adapter = admin as unknown as SupabaseAdminRpcClient;
  let payer: ReturnType<typeof payerForGateway> | null = null;
  return {
    async verifyPayer(context) {
      const { data, error } = await admin.from("parceiros")
        .select("id,nome,email,cpf_cnpj,telefone,endereco,numero,complemento,cep,bairro,cidade,uf")
        .eq("id", context.identity.alunoId).single();
      if (error || !data) throw new Error("PAYER_UNAVAILABLE");
      if (digits(data.cpf_cnpj) !== context.payerDocument) throw new ReviewRequired();
      payer = payerForGateway(data);
      // Validate the payer and the entire proposed schedule before touching any original.
      for (const entry of context.replacementPlan) {
        validateBaneseBoletoPayloadInput({
          admin: adapter, environment: "production", paymentMethod: "BOLETO",
          supabaseUrl, payer: data, description: "Renegociação",
          amount: entry.amountCents / 100, dueDate: entry.dueDate, financialTerms: entry.financialTerms,
          receivable: { id: context.agreementId, quantidadeDiasBaixaDevolucao: TECHNICAL_RECEIPT_DAYS },
        });
      }
    },
    async close(source, readOnly, authorize) {
      try {
        return await cancelBaneseBoleto(adapter, "production", {
          convenio: source.convenio, nossoNumero: source.nossoNumero,
          strictEffectivePayments: true, acceptExpiredUnpaid: true, confirmOnly: readOnly,
          expectedAmount: source.amount, expectedDueDate: source.dueDate, expectedAgency: source.agency,
          expectedAccount: source.account, expectedDocumentNumber: source.documentNumber,
          expectedCompanyTitleId: source.companyTitleId, expectedPayerDocument: source.payerDocument,
          expectedDigitableLine: source.digitableLine, expectedBarcode: source.barcode,
          expectedFinancialTerms: source.financialTerms, onMutationStart: authorize,
          signal: AbortSignal.timeout(15_000),
        });
      } catch (error) {
        if (error instanceof BaneseCancellationRequiresReviewError) throw new ReviewRequired();
        throw error;
      }
    },
    async issue(context, intent, record) {
      if (intent.mode === "GET_ONLY") return await recover(adapter, context, intent);
      const row = intent.receivable;
      if (!payer || row.gateway_boleto_nosso_numero || row.gateway_submission_status ||
        row.gateway_payment_id || row.gateway_status !== "CREATING") throw new ReviewRequired();
      const result = await createGatewayCharge({
        admin, supabaseUrl, providerCode: "banese_card", paymentMethod: "BOLETO",
        environment: "production", credentialId: context.runtime.credentialId,
        receivable: { ...row, quantidadeDiasBaixaDevolucao: TECHNICAL_RECEIPT_DAYS },
        amount: Number(row.valor), description: String(row.descricao),
        dueDate: String(row.data_vencimento), installments: 1, payer,
        financialTerms: termsOf(row), allowPendingBolePix: true,
        async onCreationEvidence(evidence) {
          await record({
            request: {
              nossoNumero: digits(evidence.request.NossoNumero).padStart(9, "0"),
              amount: row.valor, dueDate: row.data_vencimento,
              convenio: context.runtime.convenio, agency: context.runtime.agency,
            },
            response: evidence,
          });
        },
      });
      if (!result.financialTerms) throw new ReviewRequired();
      assertBaneseFinancialTermsEqual(termsOf(row), result.financialTerms as BaneseFinancialTermsInput);
      return result;
    },
  };
}
