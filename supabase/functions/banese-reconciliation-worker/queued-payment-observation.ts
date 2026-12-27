import type { queryBaneseBoleto } from "../banese/core/adapter.ts";
import { normalizeBaneseFinancialTerms } from "../banese/internal/financial-terms.ts";
import { assertBaneseFinancialTermsEqual } from "../banese/internal/financial-terms-response.ts";
import { calculateBaneseSettlementRange } from "../banese/internal/settlement-range.ts";
import { reconcileBaneseReceivable } from "../gateways/api/banese.ts";
import { banesePaymentDate, sumBanesePaymentValues } from "../gateways/api/banese-reconciliation-contract.ts";
import type { BaneseReviewedSettlementFacts } from "../gateways/api/banese-reviewed-settlement.ts";
import { assertPortalPdfBankEvidence, isPortalPdfImport, verifiedDiscoveredBeneficiary } from "./portal-pdf-evidence.ts";
import { verifiedPortalPdfQuery } from "./portal-pdf-reconciliation.ts";

import type { AutomaticSettlementVariance } from "../gateways/api/banese-reconciliation-persistence.ts";
import { assessTechnicalSettlementVariance, isOpenForTechnicalVariance, isOwnTechnicalInstallment } from "./technical-settlement-variance.ts";

type TitleSnapshot = {
  environment: string;
  ourNumber: string;
  receivableUpdatedAt: string;
  transactionId: string;
  transactionUpdatedAt: string;
};

class BankPaymentReview extends Error {
  constructor(
    readonly facts: BaneseReviewedSettlementFacts,
    readonly title: TitleSnapshot,
    readonly kind: "BANK_PAYMENT_VARIANCE" | "BANK_PAYMENT_IDENTITY_REVIEW",
  ) {
    super(kind);
  }
}

function assertAuditRecorded(writeError: unknown) {
  if (writeError) throw new Error("SUPABASE_AUDIT_WRITE");
}

export const reconcileQueuedBaneseReceivable = async (
  admin: any,
  receivableId: string,
  query: typeof queryBaneseBoleto,
  runId: string,
  startedAt: number,
  modality?: string,
) => {
  let title: TitleSnapshot | undefined;
  let keepsLegacyPendingTransaction = false;
  let verifiedPending = false;
  let unverifiedPendingReason: string | undefined;
  let verifiedPaid = false;
  let variancePolicyReason: string | undefined;
  let automaticSettlement: ((facts: BaneseReviewedSettlementFacts) => AutomaticSettlementVariance | undefined) | undefined;

  // The dedicated maintenance lane processes marked discounts before a batch.
  // A status check must never switch to a bank maintenance operation mid-lease.
  const observe = () => reconcileBaneseReceivable(admin, receivableId, {
    repairDiscountRemoval: async () => { throw new Error("Manutencao Banese pendente; consulta bloqueada."); },
    selectQueueQuery: (row, transactions, metadata) => {
      const transaction = transactions[0];
      keepsLegacyPendingTransaction = Boolean(transaction?.is_legacy_import);
      if (transactions.length === 1) {
        title = {
          environment: row.gateway_environment,
          ourNumber: row.gateway_boleto_nosso_numero,
          receivableUpdatedAt: row.updated_at,
          transactionId: transaction.id,
          transactionUpdatedAt: transaction.updated_at,
        };
      }
      const portalPdf = isPortalPdfImport(transaction?.raw_payload);
      const queryTitle = portalPdf
        ? verifiedPortalPdfQuery(receivableId, query)
        : query;
      let discovered: { agency: string; account: string; digitableLine: string; barcode: string } | undefined;
      if (keepsLegacyPendingTransaction && transaction) {
        try {
          discovered = { ...verifiedDiscoveredBeneficiary(row, transaction, row.gateway_boleto_nosso_numero, metadata),
            ...assertPortalPdfBankEvidence(row, transaction, row.gateway_boleto_nosso_numero) };
        } catch {
          // Preserve existing discovery reconciliation, but never certify a weaker
          // projection as fresh for collections or as reviewed payment evidence.
        }
      }
      return async (client, environment, input) => {
        const technicalInstallment = modality === "TECNICO" && row.categoria === "MENSALIDADE" && row.tipo_lancamento === "PARCELA";
        const ownInstallment = isOwnTechnicalInstallment(row, transaction, modality);
        const imported = technicalInstallment && (keepsLegacyPendingTransaction || portalPdf);
        const observeImportedDocumentConflict = imported && environment === "production";
        const snapshot = await queryTitle(client, environment, {
          ...input, validateTitleIdentity: !keepsLegacyPendingTransaction || Boolean(discovered) || observeImportedDocumentConflict,
          strictEffectivePayments: true,
          ...(discovered ? { expectedAgency: discovered.agency, expectedAccount: discovered.account, recoverPix: false } : {}),
          ...(observeImportedDocumentConflict ? { recoverPix: false, observeImportedDocumentConflict: true } : {}),
          requireSettlementEvidence: technicalInstallment || input.requireSettlementEvidence === true,
          allowUnverifiedEmptyPendingEnvelope: imported,
          skipEffectivePaymentsWhenOfficiallyUnpaid: false,
        });
        const official = snapshot.raw as Record<string,unknown>;
        const digits = (value: unknown) => String(value ?? "").replace(/\D/g, "");
        const strongIdentity = !keepsLegacyPendingTransaction || Boolean(discovered &&
          digits(official.NumeroLinhaDigitavel ?? official.numeroLinhaDigitavel) === discovered.digitableLine &&
          digits(official.NumeroCodigoBarras ?? official.numeroCodigoBarras) === discovered.barcode);
        const matchedEnvelope = (!technicalInstallment && !input.requireSettlementEvidence) ||
          snapshot.settlementEvidence?.paymentEnvelopeIdentity === "MATCHED";
        if (!snapshot.paymentsError && !snapshot.financialTermsError && Array.isArray(snapshot.payments)) {
          if (technicalInstallment && snapshot.paid) {
            const evidence = snapshot.settlementEvidence;
            if (observeImportedDocumentConflict && title && strongIdentity && evidence?.paymentEnvelopeIdentity === "UNVERIFIED" &&
              evidence.paymentEnvelopeConflict === "PAYMENT_ENVELOPE_DOCUMENT_NUMBER" && evidence.documentConflictChecks &&
              evidence.effectivePaymentCount === 1 && snapshot.payments.length === 1 && snapshot.financialTerms &&
              snapshot.nossoNumero === title.ourNumber && snapshot.convenio === digits(row.gateway_boleto_convenio)) {
              // Stop before the core can settle even an exact amount. An
              // incomplete secondary identity is evidence for review only.
              const financialTerms = normalizeBaneseFinancialTerms(row.gateway_financial_terms);
              assertBaneseFinancialTermsEqual(financialTerms, snapshot.financialTerms);
              const paymentDate = banesePaymentDate(snapshot.payments[0]);
              const range = calculateBaneseSettlementRange(financialTerms, paymentDate);
              throw new BankPaymentReview({
                receivableId, environment, nossoNumero: title.ourNumber, financialTerms, paymentDate,
                amount: Math.round(sumBanesePaymentValues(snapshot.payments) * 100) / 100,
                calculatedRange: {
                  minimumAmount: range.minimumAmount, expectedAmount: range.expectedAmount, maximumAmount: range.maximumAmount,
                },
              }, title, "BANK_PAYMENT_IDENTITY_REVIEW");
            }
            if (!matchedEnvelope) throw new Error("BANESE_PAYMENT_EVIDENCE_CONFLICT: PAYMENT_ENVELOPE_UNVERIFIED");
            if (!strongIdentity) throw new Error("BANESE_PAYMENT_EVIDENCE_CONFLICT: INSTALLMENT_TITLE_UNVERIFIED");
          }
          verifiedPending = environment === "production" && strongIdentity && matchedEnvelope && snapshot.situationCode === 2 &&
            snapshot.remoteStatus === "PENDING" && !snapshot.paid && snapshot.payments.length === 0;
          if (technicalInstallment && !verifiedPending && snapshot.situationCode === 2 &&
            !snapshot.paid && snapshot.remoteStatus === "PENDING" && snapshot.payments.length === 0) {
            unverifiedPendingReason = !matchedEnvelope
              ? snapshot.settlementEvidence?.paymentEnvelopeConflict ?? "PAYMENT_ENVELOPE_UNVERIFIED"
              : "INSTALLMENT_TITLE_UNVERIFIED";
          }
          verifiedPaid = environment === "production" && strongIdentity && snapshot.paid && snapshot.payments.length > 0;
          if (!snapshot.paid && snapshot.remoteStatus === "PAID") {
            throw new Error("Banese informou boleto pago sem detalhe completo do pagamento.");
          }
        }
        if (technicalInstallment && verifiedPaid) {
          variancePolicyReason = ownInstallment ? "CONFLICTING_LOCAL_FINANCIAL_STATE" : "OUTSIDE_OWN_TECHNICAL_INSTALLMENT";
        }
        if (ownInstallment && verifiedPaid && transaction && snapshot.settlementEvidence &&
          (isOpenForTechnicalVariance(row, transaction) || row.status === "PAGO" && row.gateway_settlement_evidence?.automaticSettlementVariance)) {
          const evidence = snapshot.settlementEvidence;
          automaticSettlement = (facts) => {
            const decision = assessTechnicalSettlementVariance({ row, transaction, metadata, modality, snapshot,
              amount: facts.amount, expectedAmount: facts.calculatedRange.expectedAmount });
            variancePolicyReason = decision.eligible ? undefined : decision.reason;
            return decision.eligible ? { runId, ...facts.calculatedRange, evidence } : undefined;
          };
        }
        // A fully paid title has no payable QR to recover. Keep the saved QR and
        // do not interleave a PIX-only write with proof of this same payment.
        if (snapshot.paid && snapshot.pixPayload && snapshot.pixEncodedImage) {
          return { ...snapshot, pixPayload: null, pixEncodedImage: null };
        }
        return snapshot;
      };
    },
    automaticSettlement: (facts) => automaticSettlement?.(facts),
    reviewedSettlement: async (facts) => {
      if (!title || !verifiedPaid || facts.receivableId !== receivableId ||
        facts.environment !== title.environment || facts.nossoNumero !== title.ourNumber) {
        throw new Error("Valor pago no Banese diverge; a identidade da observacao exige revisao.");
      }
      throw new BankPaymentReview(facts, title, "BANK_PAYMENT_VARIANCE");
    },
  });

  const base = () => ({
    p_run_id: runId, p_receivable_id: receivableId, p_duration_ms: Date.now() - startedAt,
  });
  let result: Awaited<ReturnType<typeof observe>>;
  try {
    result = await observe();
  } catch (error) {
    if (!(error instanceof BankPaymentReview)) throw error;
    const facts = error.facts;
    const { error: auditError } = await admin.rpc("record_banese_payment_observation", {
      ...base(), p_kind: error.kind,
      p_title: error.kind === "BANK_PAYMENT_IDENTITY_REVIEW"
        ? { ...error.title, identityConflict: "PAYMENT_ENVELOPE_DOCUMENT_NUMBER" }
        : { ...error.title, ...(variancePolicyReason ? { variancePolicyReason } : {}) },
      p_payment_date: facts.paymentDate, p_amount: facts.amount,
      p_minimum: facts.calculatedRange.minimumAmount, p_expected: facts.calculatedRange.expectedAmount,
      p_maximum: facts.calculatedRange.maximumAmount,
    });
    assertAuditRecorded(auditError);
    return { paid: false, review: true };
  }

  // Only a canonical successful reconciliation can attest a current unpaid title.
  // Maintenance, terminal statuses and pre-existing paid projections never attest it.
  const { error: auditError } = verifiedPending && !result.paid && title
    ? await admin.rpc("record_banese_payment_observation", {
      ...base(), p_kind: "VERIFIED_PENDING",
      p_title: { ...title, receivableUpdatedAt: result.receivable.updated_at,
        transactionUpdatedAt: keepsLegacyPendingTransaction ? title.transactionUpdatedAt : result.receivable.gateway_synced_at },
    })
    : await admin.rpc("record_banese_reconciliation_attempt", {
      ...base(), p_result: result.paid ? "PAID" : "PENDING",
      p_remote_status: result.remoteStatus || null, p_error_class: unverifiedPendingReason ?? null, p_http_status: null,
    });
  assertAuditRecorded(auditError);
  return { paid: result.paid, review: false };
};
