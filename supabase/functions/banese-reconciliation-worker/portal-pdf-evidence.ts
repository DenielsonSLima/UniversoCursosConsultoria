import { assertBaneseDueDateFactor } from "../banese/internal/bank-fields.ts";
import { validateBaneseRecoveredBankNumbers } from "../gateways/api/banese-reconciliation-contract.ts";

const digits = (value: unknown) => String(value ?? "").replace(/\D/g, "");

export const isPortalPdfImport = (payload: unknown) => {
  let source = payload;
  if (typeof source === "string") {
    try { source = JSON.parse(source); } catch { return false; }
  }
  return Boolean(source && typeof source === "object" && !Array.isArray(source) &&
    (source as Record<string, unknown>).importSource === "BANESE_PORTAL_LEGACY_PDF");
};

// This proof does not change the eligibility of the automatic reconciler.
export const assertPortalPdfBankEvidence = (row: any, transaction: any, nossoNumero: string) => {
  const numbers = validateBaneseRecoveredBankNumbers({
    NumeroLinhaDigitavel: row.gateway_boleto_linha_digitavel,
    NumeroCodigoBarras: row.gateway_boleto_codigo_barras,
  }, { expectedOurNumber: nossoNumero });
  if (!numbers || digits(transaction.bank_slip_digitable_line) !== numbers.digitableLine ||
    digits(transaction.bank_slip_barcode) !== numbers.barcode ||
    Number(numbers.barcode.slice(9, 19)) !== Math.round(Number(row.valor) * 100)) {
    throw new Error("PORTAL_LOCAL_BANK_EVIDENCE_INVALID");
  }
  assertBaneseDueDateFactor(numbers.barcode, String(row.data_vencimento).slice(0, 10));
  return numbers;
};

// Discovered legacy API titles lack our issuance reference. The stored
// agreement, beneficiary, and both local title numbers must tie to this bank account.
export const verifiedDiscoveredBeneficiary = (
  row: Record<string, any>, transaction: Record<string, any>, nossoNumero: string, metadata: Record<string, any> | null,
) => {
  let original = transaction.raw_payload;
  if (typeof original === "string") {
    try { original = JSON.parse(original); } catch { original = null; }
  }
  const account = digits(metadata?.baneseConta || metadata?.baneseContaDisplay);
  const agency = digits(metadata?.baneseAgencia);
  const agreement = digits(metadata?.baneseBoletoConvenio || metadata?.baneseConvenio);
  if (original?.importSource !== "BANESE_API_LEGACY_DISCOVERY" || !agreement ||
    agreement !== digits(row.gateway_boleto_convenio) || agreement !== digits(original.convenio) ||
    agency !== digits(row.gateway_boleto_agencia) || !/^\d{3}$/.test(agency) || agency === "000" ||
    !/^\d{9}$/.test(account) || account === "000000000" ||
    digits(transaction.remote_payment_id) !== nossoNumero || digits(transaction.bank_slip_our_number) !== nossoNumero) {
    throw new Error("REVIEWED_LEGACY_BENEFICIARY_INVALID");
  }
  return { agency, account };
};
