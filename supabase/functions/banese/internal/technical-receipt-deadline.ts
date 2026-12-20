import { baneseLastPaymentDate } from "./receipt-deadline.ts";

type Row = Record<string, unknown>;
export const TECHNICAL_RECEIPT_DAYS = 60;

// Imported API/PDF titles can carry an INDIVIDUAL v1 financial policy
// indistinguishable from a local override on the receivable alone. A missing
// transaction projection must never turn that legacy title into a new POST.
function technicalOriginUnverified(row: Row) {
  const policy = row.regra_financeira_tecnica_snapshot as Row | undefined;
  if (!policy || (row.modalidade != null && row.modalidade !== "TECNICO") ||
    !["MATRICULA", "REMATRICULA", "PARCELA"].includes(String(row.tipo_lancamento)) ||
    row.regra_financeira_renegociacao_snapshot || row.regra_financeira_plano_unico_snapshot ||
    row.regra_financeira_dependencia_snapshot) return false;
  const raw = row.raw_payload as Row | undefined;
  if (row.is_legacy_import || row.importSource || raw?.importSource ||
    row.origem_pagamento === "SISTEMA_ANTERIOR") return true;
  const cycle = policy.cicloManual as Row | undefined;
  return policy.origem === "INDIVIDUAL" && Number(policy.versao) === 1 &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(cycle?.requestId));
}

export function assertTechnicalIssuanceOrigin(row: Row) {
  if (technicalOriginUnverified(row)) {
    throw new Error("BANESE_TECHNICAL_ORIGIN_UNVERIFIED: confirme a origem da cobrança antes de emitir.");
  }
}

// The server's frozen policy identifies the obligation. Neither the name of
// the class nor the free-form instructions printed on a booklet are a policy.
export function isNativeTechnicalBilling(row: Row) {
  const policy = row.regra_financeira_tecnica_snapshot as Row | undefined;
  if (
    !policy || !["TURMA", "INDIVIDUAL"].includes(String(policy.origem)) ||
    ![1, 2].includes(Number(policy.versao)) ||
    (policy.destinoCobranca != null && policy.destinoCobranca !== "BANESE") ||
    row.regra_financeira_renegociacao_snapshot || row.regra_financeira_plano_unico_snapshot ||
    row.regra_financeira_dependencia_snapshot || technicalOriginUnverified(row) ||
    (row.modalidade != null && row.modalidade !== "TECNICO")
  ) return false;
  const kind = row.tipo_lancamento;
  if (kind === "PARCELA") {
    return policy.tipoLancamento === "MENSALIDADE" &&
      (row.categoria == null || row.categoria === "MENSALIDADE");
  }
  return (kind === "MATRICULA" || kind === "REMATRICULA") &&
    policy.tipoLancamento === kind;
}

export function requiresTechnicalDeadline(row: Row) {
  return isNativeTechnicalBilling(row) ||
    (Boolean(row.regra_financeira_renegociacao_snapshot) &&
      row.quantidadeDiasBaixaDevolucao === TECHNICAL_RECEIPT_DAYS);
}

export function technicalPaymentLimit(dueDate: string, days = TECHNICAL_RECEIPT_DAYS) {
  const date = new Date(dueDate + "T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== dueDate) {
    throw new Error("BANESE_TECHNICAL_DUE_DATE_INVALID");
  }
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function readTechnicalPaymentLimit(raw: Row, dueDate: string) {
  const date = baneseLastPaymentDate(raw, dueDate);
  if (raw.dataLimitePagamento != null &&
    baneseLastPaymentDate({ DataLimitePagamento: raw.dataLimitePagamento }, dueDate) !== date) {
    throw new Error("BANESE_TECHNICAL_DEADLINE_CONFLICT");
  }
  for (const days of [raw.QuantidadeDiasBaixaDevolucao, raw.quantidadeDiasBaixaDevolucao]) {
    if (days != null && (!/^\d{1,3}$/.test(String(days)) ||
      technicalPaymentLimit(dueDate, Number(days)) !== date)) {
      throw new Error("BANESE_TECHNICAL_DEADLINE_CONFLICT");
    }
  }
  return date;
}

export function assertTechnicalReceiptDeadline(raw: Row, dueDate: string) {
  try {
    if (readTechnicalPaymentLimit(raw, dueDate) === technicalPaymentLimit(dueDate)) return;
  } catch {
    // Use the same non-retryable diagnostic for malformed or missing proof.
  }
  throw Object.assign(new Error(
    "BANESE_TECHNICAL_DEADLINE_UNVERIFIED: o banco não confirmou o prazo de 60 dias. " +
    "Preserve o título e consulte o registro antes de liberar o documento.",
  ), { remotePaymentCreated: true });
}

// A POST may carry only the Pix payload. Any banking identifiers it DOES
// return must belong to the very same title confirmed by the later GET.
export function assertTechnicalCreationIdentity(request: Row, creation: Row, confirmed: Row) {
  const field = (source: Row, key: string) => source[key] ?? source[key[0].toLowerCase() + key.slice(1)];
  const digits = (value: unknown) => String(value ?? "").replace(/\D/g, "");
  const equalIfPresent = (key: string, expected: unknown, normalize: (v: unknown) => unknown) => {
    const value = field(creation, key);
    if (value != null && normalize(value) !== normalize(expected)) {
      throw new Error("BANESE_TECHNICAL_CREATION_IDENTITY_CONFLICT");
    }
  };
  equalIfPresent("NossoNumero", request.NossoNumero, v => String(v).padStart(9, "0"));
  equalIfPresent("DataVencimento", request.DataVencimento, v => String(v).slice(0, 10));
  equalIfPresent("ValorNominal", request.ValorNominal, Number);
  for (const key of ["NumeroDocumento", "IdTituloEmpresa"]) {
    equalIfPresent(key, request[key], v => String(v).trim().toLowerCase());
  }
  for (const key of ["NumeroLinhaDigitavel", "NumeroCodigoBarras"]) {
    equalIfPresent(key, field(confirmed, key), digits);
  }
  const status = field(creation, "CodigoSituacaoBoleto");
  if (status != null && !["0", "2"].includes(String(status))) {
    throw new Error("BANESE_TECHNICAL_CREATION_STATUS_CONFLICT");
  }
}
