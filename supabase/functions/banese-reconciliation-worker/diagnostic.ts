import { queryBaneseBoleto } from "../banese/core/adapter.ts";
import {
  normalizeBaneseFinancialTerms,
} from "../banese/internal/financial-terms.ts";
import { calculateBaneseSettlementRange } from "../banese/internal/settlement-range.ts";
import { assertBaneseFinancialTermsEqual } from "../banese/internal/financial-terms-response.ts";
import { baneseLastPaymentDate } from "../banese/internal/receipt-deadline.ts";
import {
  assertBaneseReceivableTitleCompatible,
  assertBaneseReconciliationProvenance,
  banesePaymentDate,
  sumBanesePaymentValues,
} from "../gateways/api/banese-reconciliation-contract.ts";
import { assertPortalPdfBankEvidence, isPortalPdfImport, verifiedDiscoveredBeneficiary } from "./portal-pdf-evidence.ts";
import { loadBaneseExpectedTransactions } from "../gateways/api/banese-reconciliation-persistence.ts";
import { requireGatewayEnvironment } from "../gateways/api/environment.ts";
import { readRequestBody } from "./request-guards.ts";
import { json } from "./response.ts";
import { assessTechnicalSettlementVariance } from "./technical-settlement-variance.ts";
import { banesePaymentEvidenceConflictCode } from "./error-classification.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const digits = (value: unknown) => String(value ?? "").replace(/\D/g, "");

// Called only after worker-secret authentication. No reconciliation, maintenance,
// queue RPC or persistence is available on this branch; OAuth remains internal.
export const diagnoseBaneseReceivable = async (
  admin: any,
  receivableId: string,
  query: typeof queryBaneseBoleto = queryBaneseBoleto,
  assessVariance = false,
) => {
  if (!uuid.test(receivableId)) throw new Error("INVALID_RECEIVABLE");
  const { data: row, error } = await admin.from("contas_receber")
    .select("*").eq("id", receivableId).maybeSingle();
  if (error || !row) throw new Error("RECEIVABLE_UNAVAILABLE");
  if (row.gateway_provider !== "banese_card" || row.gateway_payment_method !== "BOLETO") {
    throw new Error("INVALID_PROVIDER");
  }
  const environment = requireGatewayEnvironment(row.gateway_environment, "diagnostico");
  const nossoNumero = assertBaneseReceivableTitleCompatible(row);
  const transactions = await loadBaneseExpectedTransactions(admin, { receivableId, environment });
  if (transactions.length !== 1) throw new Error("AMBIGUOUS_TRANSACTION");
  assertBaneseReconciliationProvenance(row, transactions, nossoNumero);
  const terms = normalizeBaneseFinancialTerms(row.gateway_financial_terms);
  if (Math.round(terms.nominalAmount * 100) !== Math.round(Number(row.valor) * 100) ||
    terms.dueDate !== String(row.data_vencimento).slice(0, 10)) {
    throw new Error("LOCAL_FINANCIAL_DIVERGENCE");
  }
  const { data: payer, error: payerError } = await admin.from("parceiros")
    .select("cpf_cnpj").eq("id", row.cliente_id).maybeSingle();
  const payerDocument = String(payer?.cpf_cnpj ?? "").replace(/\D/g, "");
  if (payerError || ![11, 14].includes(payerDocument.length)) throw new Error("INVALID_PAYER");
  const { data: credential, error: credentialError } = await admin
    .from("payment_gateway_credentials").select("metadata")
    .eq("provider_code", "banese_card").eq("environment", environment).maybeSingle();
  if (credentialError) throw new Error("CONFIGURATION_UNAVAILABLE");
  const metadata = credential?.metadata ?? {};
  const portalPdf = isPortalPdfImport(transactions[0].raw_payload);
  const legacy = transactions[0].is_legacy_import || portalPdf;
  const agency = row.gateway_boleto_agencia || metadata.baneseAgencia;
  const account = metadata.baneseConta || metadata.baneseContaDisplay;
  const queue = assessVariance ? await admin.from("banese_reconciliation_queue").select("modality")
    .eq("receivable_id", receivableId).maybeSingle() : null;
  if (queue?.error) throw new Error("QUEUE_READ_FAILED");
  const observeImportedDocumentConflict = Boolean(assessVariance && legacy && environment === "production" &&
    queue?.data?.modality === "TECNICO" && row.categoria === "MENSALIDADE" && row.tipo_lancamento === "PARCELA");
  let discovered: { agency: string; account: string } | undefined;
  let localNumbersVerified = false;
  if (portalPdf) {
    assertPortalPdfBankEvidence(row, transactions[0], nossoNumero);
    localNumbersVerified = true;
    if (!/^\d{3}$/.test(digits(agency)) || digits(agency) === "000" ||
      !/^\d{9}$/.test(digits(account)) || digits(account) === "000000000") {
      throw new Error("PORTAL_BENEFICIARY_UNAVAILABLE");
    }
  } else if (observeImportedDocumentConflict) {
    try {
      assertPortalPdfBankEvidence(row, transactions[0], nossoNumero);
      localNumbersVerified = true;
      discovered = verifiedDiscoveredBeneficiary(row, transactions[0], nossoNumero, metadata);
    } catch {
      // Still report a possible receipt. Missing local proofs cannot be
      // counted as a verified beneficiary or a verified bank number.
    }
  }
  const controller = new globalThis.AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    const snapshot = await query(admin, environment, {
      convenio: row.gateway_boleto_convenio || metadata.baneseBoletoConvenio || metadata.baneseConvenio,
      nossoNumero,
      recoverPix: false,
      skipEffectivePaymentsWhenOfficiallyUnpaid: false,
      strictEffectivePayments: true,
      requireSettlementEvidence: assessVariance,
      observeImportedDocumentConflict,
      // CPF, nominal, due date and ASBACE are validated even for legacy titles.
      // Legacy has no local document/company ID to compare with the bank.
      validateTitleIdentity: true,
      expectedAmount: terms.nominalAmount,
      expectedDueDate: terms.dueDate,
      expectedPayerDocument: payerDocument,
      expectedAgency: portalPdf || !legacy ? agency : discovered?.agency,
      expectedAccount: portalPdf || !legacy ? account : discovered?.account,
      expectedDocumentNumber: legacy ? undefined : receivableId.slice(0, 15),
      expectedCompanyTitleId: legacy ? undefined : receivableId.slice(0, 25),
      signal: controller.signal,
    });
    if (!snapshot.financialTerms || snapshot.financialTermsError || snapshot.paymentsError) throw new Error("INVALID_REMOTE_SNAPSHOT");
    assertBaneseFinancialTermsEqual(terms, snapshot.financialTerms);
    const lastPaymentDate = baneseLastPaymentDate(snapshot.raw, terms.dueDate);
    const amount = Math.round(sumBanesePaymentValues(snapshot.payments) * 100) / 100;
    const dates = snapshot.payments.map(banesePaymentDate).sort();
    const paymentDate = dates.at(-1) ?? null;
    const range = paymentDate ? calculateBaneseSettlementRange(terms, paymentDate) : null;
    const official = snapshot.raw as Record<string, unknown>;
    const officialLine = digits(official.NumeroLinhaDigitavel ?? official.numeroLinhaDigitavel);
    const officialBarcode = digits(official.NumeroCodigoBarras ?? official.numeroCodigoBarras);
    const localLine = digits(row.gateway_boleto_linha_digitavel);
    const localBarcode = digits(row.gateway_boleto_codigo_barras);
    let varianceAssessment;
    let identityReview;
    if (assessVariance) {
      const evidence = snapshot.settlementEvidence;
      const checks = evidence?.documentConflictChecks;
      if (observeImportedDocumentConflict && evidence?.paymentEnvelopeConflict === "PAYMENT_ENVELOPE_DOCUMENT_NUMBER" &&
        evidence.paymentEnvelopeIdentity === "UNVERIFIED" && checks) {
        const bankNumbersVerified = localNumbersVerified && localLine === officialLine && localBarcode === officialBarcode;
        const beneficiaryVerified = Boolean(discovered) || (portalPdf && digits(agency) === digits(metadata.baneseAgencia) &&
          digits(row.gateway_boleto_convenio) === digits(metadata.baneseBoletoConvenio || metadata.baneseConvenio));
        identityReview = {
          reason: evidence.paymentEnvelopeConflict, beneficiaryVerified, bankNumbersVerified,
          remainingIdentityVerified: beneficiaryVerified && bankNumbersVerified &&
            checks.titleIdentityVerified && checks.paymentIdentityExceptDocumentVerified &&
            checks.agreementVerified && checks.companyTitleVerified,
          fullSettlementVerified: snapshot.paid && snapshot.situationCode === 3 && evidence.situationCode === 3 &&
            evidence.partialPaymentAllowed === false && evidence.partialPaymentCount === 0 && evidence.acceptedValueType === 3 &&
            evidence.effectivePaymentCount === 1 && snapshot.payments.length === 1,
        };
      }
      varianceAssessment = identityReview ? { eligible: false, reason: identityReview.reason } :
        !range || !paymentDate ? { eligible: false, reason: "NO_EFFECTIVE_PAYMENT" } :
        amount >= range.minimumAmount && amount <= range.maximumAmount ? { eligible: false, reason: "WITHIN_CANONICAL_RANGE" } :
        assessTechnicalSettlementVariance({
          row, transaction: transactions[0], metadata, modality: queue?.data?.modality,
          snapshot, amount, expectedAmount: range.expectedAmount,
        });
    }
    return {
      success: true, action: "diagnose_receivable", readOnly: true,
      checkedAt: new Date().toISOString(), environment,
      paid: snapshot.paid, remoteStatus: snapshot.remoteStatus,
      situationCode: snapshot.situationCode, amount, paymentDate,
      strictEffectivePayments: true, lastPaymentDate,
      nominalAmount: terms.nominalAmount, financialTerms: terms,
      calculatedRange: range,
      ...(assessVariance ? { varianceAssessment, bankSettlementEvidence: snapshot.settlementEvidence ?? null } : {}),
      ...(identityReview ? { identityReview } : {}),
      withinCalculatedRange: range ? amount >= range.minimumAmount && amount <= range.maximumAmount : null,
      bankNumberComparison: {
        portalPdfEvidenceVerified: portalPdf,
        officialLinePresent: officialLine.length === 47,
        officialBarcodePresent: officialBarcode.length === 44,
        localLinePresent: localLine.length === 47,
        localBarcodePresent: localBarcode.length === 44,
        localLineMatchesOfficial: Boolean(localLine) && localLine === officialLine,
        localBarcodeMatchesOfficial: Boolean(localBarcode) && localBarcode === officialBarcode,
      },
      payments: snapshot.payments.map((payment) => ({
        amount: Math.round(sumBanesePaymentValues([payment]) * 100) / 100,
        date: banesePaymentDate(payment),
        // Names only, bounded ASCII identifiers; never return arbitrary values.
        detectedPaymentFieldNames: Object.keys(payment)
          .filter((key) => /^[A-Za-z][A-Za-z_]{0,63}$/.test(key)).slice(0, 80).sort(),
        officialComponents: null,
      })),
      componentsNote: "O parser atual não normaliza a composição efetivamente paga; os termos contratuais não são componentes pagos.",
    };
  } finally {
    clearTimeout(timeout);
  }
};

export const handleDiagnosticRequest = async (
  req: Request,
  admin: any,
  diagnose: typeof diagnoseBaneseReceivable = diagnoseBaneseReceivable,
): Promise<Response | null> => {
  let body: unknown;
  try {
    body = await readRequestBody(req);
  } catch {
    return json({ error: "Requisição inválida." }, 400);
  }
  if (body === undefined) return null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json({ error: "Requisição inválida." }, 400);
  }
  const input = body as Record<string, unknown>;
  if (Object.keys(input).length === 0) return null;
  if (input.action !== "diagnose_receivable" || typeof input.receivableId !== "string" ||
    !uuid.test(input.receivableId) || (input.assessVariance !== undefined && typeof input.assessVariance !== "boolean") ||
    Object.keys(input).some((key) => !["action", "receivableId", "assessVariance"].includes(key))) {
    return json({ error: "Ação de diagnóstico inválida." }, 400);
  }
  try {
    return json(await diagnose(admin, input.receivableId, undefined, input.assessVariance === true));
  } catch (error) {
    // Adapter errors may contain bank responses: never echo or log them.
    const reason = input.assessVariance === true ? banesePaymentEvidenceConflictCode(error) : null;
    if (reason) return json({ success: false, readOnly: true, varianceAssessment: { eligible: false, reason } }, 422);
    return json({ success: false, readOnly: true, error: "Não foi possível validar a consulta bancária isolada." }, 422);
  }
};
