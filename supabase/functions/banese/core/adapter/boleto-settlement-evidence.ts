import { compareBanesePayerDocument } from "./boleto-response.ts";
import { BaneseAdapterError } from "./types.ts";
import { asRecord, firstString, onlyDigits } from "./utils.ts";

type Fields = Record<string, unknown>;
type Expected = {
  nossoNumero: string;
  convenio: string;
  amount: number;
  dueDate: string;
  documentNumber?: unknown;
  companyTitleId?: unknown;
  payerDocument?: unknown;
};

export type BaneseSettlementEvidence = {
  paymentEnvelopeIdentity: "MATCHED" | "UNVERIFIED";
  paymentEnvelopeConflict?: typeof conflictCodes[number];
  documentConflictChecks?: {
    titleIdentityVerified: boolean;
    paymentIdentityExceptDocumentVerified: boolean;
    agreementVerified: boolean;
    companyTitleVerified: boolean;
  };
  partialPaymentAllowed: boolean | null;
  partialPaymentCount: number | null;
  acceptedValueType: number | null;
  situationCode: number | null;
  effectivePaymentCount: number;
};

const identityConflictCodes = [
  "PAYMENT_ENVELOPE_OUR_NUMBER", "PAYMENT_ENVELOPE_NOMINAL_AMOUNT", "PAYMENT_ENVELOPE_DUE_DATE",
  "PAYMENT_ENVELOPE_DOCUMENT_NUMBER", "PAYMENT_ENVELOPE_COMPANY_TITLE_ID", "PAYMENT_ENVELOPE_AGREEMENT",
  "PAYMENT_ENVELOPE_PAYER",
] as const;
const conflictCodes = [
  ...identityConflictCodes,
  "PAYMENT_ENVELOPE_STATUS", "PAYMENT_ENVELOPE_PARTIAL_POLICY", "PAYMENT_ENVELOPE_PARTIAL_COUNT",
  "PAYMENT_ENVELOPE_ACCEPTED_VALUE_TYPE", "PAYMENT_ENVELOPE_UNVERIFIED", "INSTALLMENT_TITLE_UNVERIFIED",
  "BANK_REPORTED_EVIDENCE_ERROR",
  "PAID_WITHOUT_EFFECTIVE_PAYMENT", "PAYMENT_WITH_CONTRADICTORY_STATUS",
  "INVALID_PAYMENT_AMOUNT_OR_DATE", "REVERSAL_OR_CANCELLATION", "DUPLICATE_OR_AMBIGUOUS_PAYMENT",
] as const;
const conflictPrefix = "BANESE_PAYMENT_EVIDENCE_CONFLICT: ";
export function banesePaymentEvidenceConflictCode(error: unknown) {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : asRecord(error).message;
  return conflictCodes.find(code => message === conflictPrefix + code) ?? null;
}
const conflict = (code: typeof conflictCodes[number]): never => {
  throw new BaneseAdapterError(conflictPrefix + code);
};

const present = (value: unknown) => value != null && value !== "";
const text = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
const titleNumber = (value: unknown) => {
  const digits = text(value);
  return /^\d{1,9}$/.test(digits) ? digits.padStart(9, "0") : "";
};
const amountCents = (value: unknown) => {
  const amount = text(value);
  if (!/^\d+(?:\.\d{1,2})?$/.test(amount)) return null;
  const [units, fraction = ""] = amount.split(".");
  const cents = Number(units) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
};
const integer = (value: unknown) => {
  if (!/^\d+$/.test(text(value))) return null;
  const result = Number(value);
  return Number.isSafeInteger(result) ? result : null;
};
const bankDate = (value: unknown) => {
  const match = /^(\d{4}-\d\d-\d\d)(?:T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?)?$/.exec(text(value));
  if (!match || Number.isNaN(Date.parse(text(value)))) return "";
  const date = new Date(match[1] + "T00:00:00Z");
  return date.toISOString().slice(0, 10) === match[1] ? match[1] : "";
};

const matchesKnown = (code: typeof conflictCodes[number], received: unknown, expected: unknown,
  normalize: (v: unknown) => string | number | null) => {
  if (!present(received) || !present(expected)) return false;
  const value = normalize(received);
  if (value == null || value === "" || value !== normalize(expected)) conflict(code);
  return true;
};

const documentKey = (v: unknown) => text(v).toLowerCase();

function matchesTitleIdentity(fields: Fields, expected: Expected) {
  const checks = [
    matchesKnown("PAYMENT_ENVELOPE_OUR_NUMBER", fields.NossoNumero ?? fields.nossoNumero, expected.nossoNumero, titleNumber),
    matchesKnown("PAYMENT_ENVELOPE_NOMINAL_AMOUNT", fields.ValorNominal ?? fields.valorNominal, expected.amount, amountCents),
    matchesKnown("PAYMENT_ENVELOPE_DUE_DATE", fields.DataVencimento ?? fields.dataVencimento, expected.dueDate, bankDate),
  ];
  const documentMatches = matchesKnown("PAYMENT_ENVELOPE_DOCUMENT_NUMBER", fields.NumeroDocumento ?? fields.numeroDocumento,
    expected.documentNumber, documentKey);
  matchesKnown("PAYMENT_ENVELOPE_COMPANY_TITLE_ID", fields.IdTituloEmpresa ?? fields.idTituloEmpresa, expected.companyTitleId, documentKey);
  matchesKnown("PAYMENT_ENVELOPE_AGREEMENT", fields.CodigoConvenio ?? fields.codigoConvenio, expected.convenio, integer);
  const expectedPayer = onlyDigits(expected.payerDocument);
  const payer = expectedPayer ? compareBanesePayerDocument(fields.Pagador ?? fields.pagador, expectedPayer).status : "MISSING";
  if (payer === "DIFFERENT" || payer === "AMBIGUOUS") conflict("PAYMENT_ENVELOPE_PAYER");
  return checks.every(Boolean) && (!present(expected.documentNumber) || documentMatches) && payer === "MATCH";
}

function comparePaymentEnvelope(title: Fields, envelope: Fields, expected: Expected, allowEmptyConflict: boolean,
  observeImportedDocumentConflict: boolean):
  Pick<BaneseSettlementEvidence, "paymentEnvelopeIdentity" | "paymentEnvelopeConflict" | "documentConflictChecks"> {
  const titleMatched = matchesTitleIdentity(title, expected);
  const companyTitleId = expected.companyTitleId ?? title.IdTituloEmpresa ?? title.idTituloEmpresa;
  try {
    const envelopeMatched = matchesTitleIdentity(envelope, {
      ...expected,
      documentNumber: expected.documentNumber ?? title.NumeroDocumento ?? title.numeroDocumento,
      companyTitleId,
    });
    return { paymentEnvelopeIdentity: titleMatched && envelopeMatched ? "MATCHED" : "UNVERIFIED" };
  } catch (error) {
    const reason = banesePaymentEvidenceConflictCode(error);
    if (observeImportedDocumentConflict && reason === "PAYMENT_ENVELOPE_DOCUMENT_NUMBER" &&
      !present(expected.documentNumber) && !present(expected.companyTitleId)) {
      // A legacy document conflict previously short-circuited the remaining
      // checks. Evaluate them independently, preserving every other rejection.
      const paymentIdentityExceptDocumentVerified = matchesTitleIdentity(envelope, {
        ...expected, companyTitleId, documentNumber: undefined,
      });
      const agreementVerified = [title, envelope].every(fields =>
        matchesKnown("PAYMENT_ENVELOPE_AGREEMENT", fields.CodigoConvenio ?? fields.codigoConvenio, expected.convenio, integer));
      const companyTitleVerified = matchesKnown("PAYMENT_ENVELOPE_COMPANY_TITLE_ID",
        envelope.IdTituloEmpresa ?? envelope.idTituloEmpresa, companyTitleId, documentKey);
      return {
        paymentEnvelopeIdentity: "UNVERIFIED", paymentEnvelopeConflict: reason,
        documentConflictChecks: {
          titleIdentityVerified: titleMatched, paymentIdentityExceptDocumentVerified, agreementVerified, companyTitleVerified,
        },
      };
    }
    if (!allowEmptyConflict || !titleMatched || !reason || !identityConflictCodes.some(code => code === reason)) throw error;
    return { paymentEnvelopeIdentity: "UNVERIFIED", paymentEnvelopeConflict: reason };
  }
}

// A positive value/date identifies a reported receipt. It cannot override a
// conflicting movement, invalid amount, or evidence copied from a second title.
function validateEvents(payments: Fields[], situation: number | null) {
  if (!payments.length) {
    if (situation === 3) conflict("PAID_WITHOUT_EFFECTIVE_PAYMENT");
    return;
  }
  if (situation !== 2 && situation !== 3) conflict("PAYMENT_WITH_CONTRADICTORY_STATUS");
  // Multiple rows cannot prove one full settlement in this workflow. The
  // published contract provides no stable payment-event id for deduplication.
  if (payments.length > 1) conflict("DUPLICATE_OR_AMBIGUOUS_PAYMENT");
  const [payment] = payments;
  const amount = amountCents(payment.ValorPago ?? payment.valorPago);
  const timestamp = firstString(payment.DataPagamento, payment.dataPagamento);
  if (amount == null || !bankDate(timestamp)) conflict("INVALID_PAYMENT_AMOUNT_OR_DATE");
  const reversal = payment.Estornado ?? payment.estornado;
  const reversedAmount = payment.ValorEstorno ?? payment.valorEstorno;
  const movement = firstString(payment.TipoMovimento, payment.tipoMovimento, payment.Status, payment.status);
  if ((present(reversal) && !["false", "0", "N"].includes(String(reversal))) ||
    (present(reversedAmount) && Number(reversedAmount) !== 0) ||
    present(payment.DataEstorno ?? payment.dataEstorno) || /estorn|devolu|devolv|revers|cancel/i.test(movement)) {
    conflict("REVERSAL_OR_CANCELLATION");
  }
}

export function readBaneseSettlementEvidence(title: Fields, rawEnvelope: unknown, payments: Fields[], expected: Expected,
  allowUnverifiedEmptyPendingEnvelope = false, observeImportedDocumentConflict = false): BaneseSettlementEvidence {
  const envelope = asRecord(rawEnvelope);
  for (const errors of [title.Erros, title.erros, envelope.Erros, envelope.erros]) {
    if (errors != null && (!Array.isArray(errors) || errors.length > 0)) conflict("BANK_REPORTED_EVIDENCE_ERROR");
  }
  const status = title.CodigoSituacaoBoleto ?? title.codigoSituacaoBoleto;
  const situationCode = integer(status);
  const partial = title.IndicadorPagamentoParcial ?? title.indicadorPagamentoParcial;
  const partialCount = title.QuantidadePagamentoParcial ?? title.quantidadePagamentoParcial;
  const acceptedType = title.TipoValorAceito ?? title.tipoValorAceito;
  const partialPaymentCount = integer(partialCount);
  const accepted = integer(acceptedType);
  // These fields are optional in the payments response. When supplied, they
  // cannot contradict the status or constraints returned for this boleto.
  matchesKnown("PAYMENT_ENVELOPE_STATUS", envelope.CodigoSituacaoBoleto ?? envelope.codigoSituacaoBoleto, status, integer);
  matchesKnown("PAYMENT_ENVELOPE_PARTIAL_POLICY", envelope.IndicadorPagamentoParcial ?? envelope.indicadorPagamentoParcial,
    partial, v => typeof v === "boolean" ? String(v) : null);
  matchesKnown("PAYMENT_ENVELOPE_PARTIAL_COUNT", envelope.QuantidadePagamentoParcial ?? envelope.quantidadePagamentoParcial, partialCount, integer);
  matchesKnown("PAYMENT_ENVELOPE_ACCEPTED_VALUE_TYPE", envelope.TipoValorAceito ?? envelope.tipoValorAceito, acceptedType, integer);
  validateEvents(payments, situationCode);
  const identity = comparePaymentEnvelope(title, envelope, expected,
    allowUnverifiedEmptyPendingEnvelope && situationCode === 2 && payments.length === 0,
    observeImportedDocumentConflict && payments.length === 1);
  return {
    ...identity, partialPaymentAllowed: typeof partial === "boolean" ? partial : null,
    partialPaymentCount, acceptedValueType: accepted !== null && accepted >= 1 && accepted <= 4 ? accepted : null,
    situationCode, effectivePaymentCount: payments.length,
  };
}
