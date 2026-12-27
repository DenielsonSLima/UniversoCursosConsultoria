import { onlyBaneseDigits } from "./banese-reconciliation-contract.ts";
import { awaitBaneseRead } from "../../banese/core/adapter/utils.ts";
import type { BanesePaymentVarianceReview } from "./banese-reviewed-settlement.ts";

export type AutomaticSettlementVariance = {
  runId: string;
  expectedAmount: number;
  minimumAmount: number;
  maximumAmount: number;
  evidence: import("../../banese/core/adapter/boleto-settlement-evidence.ts").BaneseSettlementEvidence;
};

type BankNumbers = {
  digitableLine: string;
  barcode: string;
} | null;

const TRANSACTION_CAS_KEYS = [
  "id",
  "remote_payment_id",
  "bank_slip_our_number",
  "remote_status",
  "amount",
  "pix_payload",
  "pix_encoded_image",
  "bank_slip_digitable_line",
  "bank_slip_barcode",
  "raw_payload",
  "last_error",
  "synced_at",
  "updated_at",
] as const;

const transactionCasSnapshot = (row: Record<string, any>) =>
  Object.fromEntries(
    TRANSACTION_CAS_KEYS.map((key) => [key, row[key] ?? null]),
  );

const importSource = (transaction?: Record<string, any>) => {
  let payload = transaction?.raw_payload;
  if (typeof payload === "string") {
    try { payload = JSON.parse(payload); } catch { return ""; }
  }
  return payload && typeof payload === "object" && !Array.isArray(payload) ? payload.importSource : "";
};

export const isProductionBaneseImport = (environment: string, transaction?: Record<string, any>) =>
  environment === "production" &&
  ["BANESE_API_LEGACY_DISCOVERY", "BANESE_PORTAL_LEGACY_PDF"].includes(importSource(transaction));

// Never trust an identity marker carried by a bank payload. Only the server's
// adapter evidence and a separately authorized review may produce these tags.
export const importedPaymentIdentity = (
  imported: boolean, snapshot: Record<string, any>, allowExplicitReview: boolean,
) => {
  if (!imported || !snapshot.paid) return undefined;
  const evidence = snapshot.settlementEvidence;
  if (snapshot.payments?.length === 1 && evidence?.effectivePaymentCount === 1 && !snapshot.paymentsError) {
    if (evidence.paymentEnvelopeIdentity === "MATCHED" && !evidence.paymentEnvelopeConflict) return "MATCHED";
    if (allowExplicitReview && snapshot.reviewedDocumentIdentity === true &&
      evidence.paymentEnvelopeIdentity === "UNVERIFIED" &&
      evidence.paymentEnvelopeConflict === "PAYMENT_ENVELOPE_DOCUMENT_NUMBER") return "DOCUMENT_REVIEWED";
  }
  throw new Error("BANESE_PAYMENT_EVIDENCE_CONFLICT: PAYMENT_ENVELOPE_UNVERIFIED");
};

export const loadBaneseExpectedTransactions = async (
  admin: any,
  input: {
    receivableId: string;
    environment: string;
  },
) => {
  const { data, error } = await admin
    .from("payment_gateway_transactions")
    .select(TRANSACTION_CAS_KEYS.join(","))
    .eq("receivable_id", input.receivableId)
    .eq("provider_code", "banese_card")
    .eq("environment", input.environment)
    .eq("payment_method", "BOLETO");
  if (error) throw error;
  if (!Array.isArray(data) || data.length > 1) {
    throw new Error(
      "Titulo Banese possui estado transacional ambiguo para conciliacao.",
    );
  }
  return data.map((row) => {
    const base = Object.fromEntries(
      TRANSACTION_CAS_KEYS.map((key) => [key, row[key] ?? null]),
    );
    base.is_legacy_import = importSource(row) === "BANESE_API_LEGACY_DISCOVERY";
    return base;
  });
};

export const persistBaneseReconciliationSnapshot = async (
  admin: any,
  input: {
    receivable: Record<string, any>;
    environment: string;
    convenio: unknown;
    nossoNumero: string;
    remoteStatus: unknown;
    financialTerms: unknown;
    confirmApiSubmission: boolean;
    remotePaid: boolean;
    postSettlementRequired: boolean;
    shouldSettle: boolean;
    paymentTotal: number;
    paymentDate: string | null;
    paymentVarianceReview?: BanesePaymentVarianceReview;
    automaticSettlementVariance?: AutomaticSettlementVariance;
    settlementMethod: string;
    pixPayload: string;
    pixEncodedImage: string;
    bankNumbers: BankNumbers;
    snapshot: Record<string, any>;
    expectedTransactions: Array<Record<string, any>>;
    signal?: AbortSignal;
  },
) => {
  const { receivable, snapshot } = input;
  const imported = isProductionBaneseImport(input.environment, input.expectedTransactions[0]);
  if (imported && (input.remotePaid !== Boolean(snapshot.paid) || (input.shouldSettle && !input.remotePaid))) {
    throw new Error("BANESE_PAYMENT_EVIDENCE_CONFLICT: PAYMENT_ENVELOPE_UNVERIFIED");
  }
  const identity = importedPaymentIdentity(imported, snapshot,
    input.paymentVarianceReview?.authority === "EXPLICIT_MANAGER_REVIEW" &&
    input.paymentVarianceReview.identityConflict === "PAYMENT_ENVELOPE_DOCUMENT_NUMBER" && !input.automaticSettlementVariance);
  const transactionSnapshot = {
    reconciliation: snapshot.raw,
    payments: snapshot.payments,
    convenio: onlyBaneseDigits(input.convenio),
    nossoNumero: input.nossoNumero,
    financialTerms: input.financialTerms,
    settlementMethod: input.settlementMethod,
    pixRecovered: Boolean(snapshot.pixPayload),
    ...(identity ? { importedPaymentIdentity: identity } : {}),
    ...(input.paymentVarianceReview ? { paymentVarianceReview: input.paymentVarianceReview } : {}),
  };
  const args = {
      p_receivable_id: receivable.id,
      p_environment: input.environment,
      p_nosso_numero: input.nossoNumero,
      p_expected_updated_at: receivable.updated_at,
      p_expected_status: receivable.status,
      p_expected_gateway_status: receivable.gateway_status ?? null,
      p_expected_amount: Number(receivable.valor),
      p_expected_due_date: String(receivable.data_vencimento || "").slice(
        0,
        10,
      ),
      p_expected_convenio: onlyBaneseDigits(input.convenio),
      p_expected_state: {
        status: receivable.status ?? null,
        origem_pagamento: receivable.origem_pagamento ?? null,
        forma_pagamento: receivable.forma_pagamento ?? null,
        gateway_status: receivable.gateway_status ?? null,
        gateway_last_error: receivable.gateway_last_error ?? null,
        gateway_payment_id: receivable.gateway_payment_id ?? null,
        gateway_boleto_nosso_numero: receivable.gateway_boleto_nosso_numero ??
          null,
        gateway_creation_token: receivable.gateway_creation_token ?? null,
        gateway_financial_terms: receivable.gateway_financial_terms ?? null,
        gateway_financial_terms_confirmed_at:
          receivable.gateway_financial_terms_confirmed_at ?? null,
        gateway_submission_channel: receivable.gateway_submission_channel ??
          null,
        gateway_submission_status: receivable.gateway_submission_status ?? null,
        gateway_cnab_file_id: receivable.gateway_cnab_file_id ?? null,
        gateway_boleto_agencia: receivable.gateway_boleto_agencia ?? null,
        gateway_boleto_linha_digitavel:
          receivable.gateway_boleto_linha_digitavel ?? null,
        gateway_boleto_codigo_barras: receivable.gateway_boleto_codigo_barras ??
          null,
        gateway_pix_payload: receivable.gateway_pix_payload ?? null,
        gateway_pix_encoded_image: receivable.gateway_pix_encoded_image ?? null,
        updated_at: receivable.updated_at ?? null,
      },
      p_remote_status: String(input.remoteStatus || ""),
      p_financial_terms: input.financialTerms,
      p_confirm_api_submission: input.confirmApiSubmission,
      p_remote_paid: input.remotePaid,
      p_post_settlement_required: input.postSettlementRequired,
      p_should_settle: input.shouldSettle,
      p_payment_total: input.remotePaid ? input.paymentTotal : null,
      p_payment_date: input.remotePaid ? input.paymentDate : null,
      p_settlement_method: input.settlementMethod,
      p_pix_payload: input.pixPayload || null,
      p_pix_encoded_image: input.pixEncodedImage || null,
      p_remote_digitable_line: input.bankNumbers?.digitableLine || null,
      p_remote_barcode: input.bankNumbers?.barcode || null,
      p_transaction_snapshot: transactionSnapshot,
      // Campos derivados, como is_legacy_import, orientam a consulta mas não
      // pertencem ao snapshot CAS persistido e nunca devem provocar conflito.
      p_expected_transactions: input.expectedTransactions.map(
        transactionCasSnapshot,
      ),
    };
  const rpcRequest = input.automaticSettlementVariance
    ? admin.rpc("persist_banese_technical_settlement_variance", {
        p_snapshot: args, p_policy: input.automaticSettlementVariance,
      })
    : admin.rpc("persist_banese_reconciliation_snapshot", args);
  const request = input.signal && typeof rpcRequest?.abortSignal === "function"
    ? rpcRequest.abortSignal(input.signal)
    : rpcRequest;
  const { data, error } = await awaitBaneseRead(
    Promise.resolve(request),
    input.signal,
  );
  if (error) throw error;
  const updated = data?.receivable;
  if (
    !updated || typeof updated !== "object" ||
    String(updated.id || "") !== String(receivable.id)
  ) {
    throw new Error(
      "A persistencia atomica da conciliacao Banese retornou contrato invalido.",
    );
  }
  Object.assign(receivable, updated);
  return updated as Record<string, any>;
};
