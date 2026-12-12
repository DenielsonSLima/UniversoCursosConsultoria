import type { queryBaneseBoleto } from "../banese/core/adapter.ts";
import { reconcileBaneseReceivable } from "../gateways/api/banese.ts";
import type { BaneseReviewedSettlementFacts } from "../gateways/api/banese-reviewed-settlement.ts";
import { assertPortalPdfBankEvidence, isPortalPdfImport, verifiedDiscoveredBeneficiary } from "./portal-pdf-evidence.ts";
import { verifiedPortalPdfQuery } from "./portal-pdf-reconciliation.ts";

type TitleSnapshot = {
  environment: string;
  ourNumber: string;
  receivableUpdatedAt: string;
  transactionId: string;
  transactionUpdatedAt: string;
};

class BankPaymentVariance extends Error {
  constructor(readonly facts: BaneseReviewedSettlementFacts, readonly title: TitleSnapshot) {
    super("BANK_PAYMENT_VARIANCE");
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
) => {
  let title: TitleSnapshot | undefined;
  let keepsLegacyPendingTransaction = false;
  let verifiedPending = false;
  let verifiedPaid = false;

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
      const queryTitle = isPortalPdfImport(transaction?.raw_payload)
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
        const snapshot = await queryTitle(client, environment, {
          ...input, validateTitleIdentity: !keepsLegacyPendingTransaction || Boolean(discovered), strictEffectivePayments: true,
          ...(discovered ? { expectedAgency: discovered.agency, expectedAccount: discovered.account, recoverPix: false } : {}),
          skipEffectivePaymentsWhenOfficiallyUnpaid: false,
        });
        const official = snapshot.raw as Record<string,unknown>;
        const digits = (value: unknown) => String(value ?? "").replace(/\D/g, "");
        const strongIdentity = !keepsLegacyPendingTransaction || Boolean(discovered &&
          digits(official.NumeroLinhaDigitavel ?? official.numeroLinhaDigitavel) === discovered.digitableLine &&
          digits(official.NumeroCodigoBarras ?? official.numeroCodigoBarras) === discovered.barcode);
        if (!snapshot.paymentsError && !snapshot.financialTermsError && Array.isArray(snapshot.payments)) {
          verifiedPending = environment === "production" && strongIdentity && snapshot.situationCode === 2 &&
            snapshot.remoteStatus === "PENDING" && !snapshot.paid && snapshot.payments.length === 0;
          verifiedPaid = environment === "production" && strongIdentity && snapshot.paid && snapshot.payments.length > 0;
          if (!snapshot.paid && snapshot.remoteStatus === "PAID") {
            throw new Error("Banese informou boleto pago sem detalhe completo do pagamento.");
          }
        }
        // A fully paid title has no payable QR to recover. Keep the saved QR and
        // do not interleave a PIX-only write with proof of this same payment.
        if (snapshot.paid && snapshot.pixPayload && snapshot.pixEncodedImage) {
          return { ...snapshot, pixPayload: null, pixEncodedImage: null };
        }
        return snapshot;
      };
    },
    reviewedSettlement: async (facts) => {
      if (!title || !verifiedPaid || facts.receivableId !== receivableId ||
        facts.environment !== title.environment || facts.nossoNumero !== title.ourNumber) {
        throw new Error("Valor pago no Banese diverge; a identidade da observacao exige revisao.");
      }
      throw new BankPaymentVariance(facts, title);
    },
  });

  const base = () => ({
    p_run_id: runId, p_receivable_id: receivableId, p_duration_ms: Date.now() - startedAt,
  });
  let result: Awaited<ReturnType<typeof observe>>;
  try {
    result = await observe();
  } catch (error) {
    if (!(error instanceof BankPaymentVariance)) throw error;
    const facts = error.facts;
    const { error: auditError } = await admin.rpc("record_banese_payment_observation", {
      ...base(), p_kind: "BANK_PAYMENT_VARIANCE", p_title: error.title,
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
      p_remote_status: result.remoteStatus || null, p_error_class: null, p_http_status: null,
    });
  assertAuditRecorded(auditError);
  return { paid: result.paid, review: false };
};
