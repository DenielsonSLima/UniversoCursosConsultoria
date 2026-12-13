import { assertPortalPdfBankEvidence } from "./portal-pdf-evidence.ts";
import { banesePaymentDate, sumBanesePaymentValues } from "../gateways/api/banese-reconciliation-contract.ts";
import { assertBaneseFinancialTermsEqual } from "../banese/internal/financial-terms-response.ts";
import { calculateBaneseSettlementRange } from "../banese/internal/settlement-range.ts";

type Row = Record<string, any>;
const digits = (value: unknown) => String(value ?? "").replace(/\D/g, "");
const cents = (value: number) => Math.round(value * 100);
const decline = (reason: string) => ({ eligible: false, reason });

export function isOwnTechnicalInstallment(row: Row, transaction: Row | undefined, modality: string | undefined) {
  const payload = transaction?.raw_payload;
  return modality === "TECNICO" && row.categoria === "MENSALIDADE" && row.tipo_lancamento === "PARCELA" &&
    row.gateway_environment === "production" && row.gateway_provider === "banese_card" &&
    row.gateway_payment_method === "BOLETO" && row.gateway_submission_channel === "API" &&
    row.gateway_submission_status === "API_REGISTERED" && !row.gateway_cnab_file_id &&
    Boolean(payload?.request && payload.response && !("importSource" in payload) && !transaction?.is_legacy_import);
}

export const isOpenForTechnicalVariance = (row: Row, transaction: Row) =>
  ["PENDENTE","VENCIDO","AGUARDANDO_CONFIRMACAO"].includes(row.status) && row.gateway_status === "PENDING" &&
  transaction.remote_status === "PENDING" && !row.manual_settlement_id && !row.manual_settlement_reversed_at &&
  !row.regra_financeira_renegociacao_snapshot && row.valor_pago == null && row.data_pagamento == null &&
  !row.gateway_last_error && !row.gateway_settlement_recorded_at && !row.gateway_settlement_evidence &&
  !transaction.raw_payload?.paymentVarianceReview && !transaction.raw_payload?.automaticSettlementVariance &&
  [null,undefined,"GATEWAY_ONLINE","BANESE"].includes(row.origem_pagamento);

export function assessTechnicalSettlementVariance(input: {
  row: Row; transaction: Row; metadata: Row; modality?: string; snapshot: Row; amount: number; expectedAmount: number;
}) {
  const { row, transaction, metadata, modality, snapshot, amount, expectedAmount } = input;
  if (!isOwnTechnicalInstallment(row, transaction, modality)) return decline("OUTSIDE_OWN_TECHNICAL_INSTALLMENT");
  const proof = snapshot.settlementEvidence;
  if (!snapshot.paid || snapshot.remoteStatus !== "PAID" || snapshot.situationCode !== 3 ||
    snapshot.paymentsError || snapshot.financialTermsError || proof?.paymentEnvelopeIdentity !== "MATCHED" ||
    proof.situationCode !== 3 || proof.partialPaymentAllowed !== false || proof.partialPaymentCount !== 0 ||
    proof.acceptedValueType !== 3 || proof.effectivePaymentCount !== 1 || snapshot.payments?.length !== 1) {
    return decline("FULL_SETTLEMENT_NOT_PROVEN");
  }
  const title = snapshot.raw ?? {};
  const source = transaction.raw_payload;
  const req = source.request;
  const id = String(row.id);
  const ourNumber = row.gateway_boleto_nosso_numero;
  const agency = digits(metadata.baneseAgencia);
  const account = digits(metadata.baneseConta || metadata.baneseContaDisplay);
  const agreement = digits(metadata.baneseBoletoConvenio || metadata.baneseConvenio);
  if (!agreement || agreement !== digits(row.gateway_boleto_convenio) || agreement !== digits(source.convenio) ||
    agency !== digits(row.gateway_boleto_agencia) || !/^(?!000$)\d{3}$/.test(agency) || !/^(?!0{9}$)\d{9}$/.test(account) ||
    !/^\d{9}$/.test(ourNumber) || ourNumber !== row.gateway_payment_id || ourNumber !== transaction.bank_slip_our_number ||
    ourNumber !== transaction.remote_payment_id || ourNumber !== digits(req.NossoNumero) ||
    req.NumeroDocumento !== id.slice(0,15) || req.IdTituloEmpresa !== id.slice(0,25) ||
    title.NumeroDocumento !== req.NumeroDocumento || title.IdTituloEmpresa !== req.IdTituloEmpresa ||
    req.DataVencimento !== String(row.data_vencimento).slice(0,10) || Number(req.ValorNominal) !== Number(row.valor)) {
    return decline("ISSUANCE_IDENTITY_UNVERIFIED");
  }
  try {
    const pair = assertPortalPdfBankEvidence(row, transaction, ourNumber);
    if (pair.digitableLine !== digits(title.NumeroLinhaDigitavel) || pair.barcode !== digits(title.NumeroCodigoBarras)) {
      return decline("BANK_PAIR_DIVERGENCE");
    }
    assertBaneseFinancialTermsEqual(row.gateway_financial_terms, snapshot.financialTerms);
    const date = banesePaymentDate(snapshot.payments[0]);
    const range = calculateBaneseSettlementRange(row.gateway_financial_terms, date);
    if (!Number.isFinite(amount) || amount <= 0 || sumBanesePaymentValues(snapshot.payments) !== amount ||
      Math.abs(amount * 100 - cents(amount)) > 0.000001 || expectedAmount !== range.expectedAmount) {
      return decline("EFFECTIVE_AMOUNT_UNVERIFIED");
    }
    const floorCents = cents(range.breakdown.nominalAmount) - cents(range.breakdown.discountAmount);
    if (cents(amount) < floorCents) return decline("BELOW_NET_CONTRACTUAL_PRINCIPAL");
    if (amount >= range.minimumAmount && amount <= range.maximumAmount) return decline("ALREADY_IN_CONTRACT_RANGE");
    if (Math.abs(cents(amount) - cents(expectedAmount)) > 30) return decline("ABOVE_THIRTY_CENTS");
    return { eligible: true, reason: "OFFICIAL_SINGLE_FULL_PAYMENT" };
  } catch {
    return decline("BANK_CONTRACT_UNVERIFIED");
  }
}
