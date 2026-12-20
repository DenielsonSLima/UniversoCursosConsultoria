import { requestBaneseBoletoAccessToken } from "../banese/core/adapter/auth.ts";
import { queryBaneseBoleto } from "../banese/core/adapter/boleto-query.ts";
import {
  BANESE_BOLETO_ENDPOINTS,
  type BaneseAccessToken,
  type SupabaseAdminRpcClient,
} from "../banese/core/adapter/types.ts";
import { onlyDigits, todayIsoDate } from "../banese/core/adapter/utils.ts";
import { assertBaneseFinancialTermsEqual } from "../banese/internal/financial-terms-response.ts";
import {
  readTechnicalPaymentLimit,
  TECHNICAL_RECEIPT_DAYS,
  technicalPaymentLimit,
} from "../banese/internal/technical-receipt-deadline.ts";

export type TechnicalDeadlineTitle = {
  receivableId: string;
  convenio: string;
  nossoNumero: string;
  agency: string;
  account: string;
  payerDocument: string;
  amount: number;
  dueDate: string;
  digitableLine: string;
  barcode: string;
  pixPayload: string | null;
  financialTerms: Record<string, unknown>;
};

type MaintenanceInput = {
  // Trusted data loaded by the service after checking scope, provenance and
  // the unique production transaction. Never accept the title from HTTP.
  title: TechnicalDeadlineTitle;
  mode?: "preview" | "apply" | "verify";
  // CAS must durably record the intent once. After that, only verify is safe.
  beforePut?: () => Promise<boolean>;
  signal?: AbortSignal;
};

export type TechnicalDeadlineResult = {
  status: "ELIGIBLE" | "CONFIRMED" | "REVIEW" | "AMBIGUOUS";
  reason: string;
  lastPaymentDate: string | null;
  expectedLastPaymentDate: string;
  putAttempted: boolean;
};

const validTitle = (row: TechnicalDeadlineTitle) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(row.receivableId) &&
  /^\d{1,20}$/.test(row.convenio) && /[1-9]/.test(row.convenio) &&
  /^(?!0{9})\d{9}$/.test(row.nossoNumero) &&
  /^(?!000)\d{3}$/.test(onlyDigits(row.agency)) &&
  /^(?!0{9})\d{9}$/.test(onlyDigits(row.account)) &&
  [11, 14].includes(onlyDigits(row.payerDocument).length) &&
  onlyDigits(row.digitableLine).length === 47 && onlyDigits(row.barcode).length === 44 &&
  typeof row.pixPayload === "string" && row.pixPayload.trim() !== "" &&
  Number.isFinite(row.amount) && row.amount > 0 &&
  row.financialTerms?.nominalAmount === row.amount && row.financialTerms?.dueDate === row.dueDate;

const timedSignal = (signal?: AbortSignal) => {
  const timeout = AbortSignal.timeout(8_000);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
};

async function verifiedLimit(
  admin: SupabaseAdminRpcClient,
  title: TechnicalDeadlineTitle,
  accessToken: BaneseAccessToken,
  signal?: AbortSignal,
) {
  const snapshot = await queryBaneseBoleto(admin, "production", {
    convenio: title.convenio,
    nossoNumero: title.nossoNumero,
    accessToken,
    signal: timedSignal(signal),
    validateTitleIdentity: true,
    strictEffectivePayments: true,
    requireSettlementEvidence: true,
    skipEffectivePaymentsWhenOfficiallyUnpaid: false,
    expectedPayerDocument: title.payerDocument,
    expectedAgency: title.agency,
    expectedAccount: title.account,
    expectedAmount: title.amount,
    expectedDueDate: title.dueDate,
    expectedDocumentNumber: title.receivableId.slice(0, 15),
    expectedCompanyTitleId: title.receivableId.slice(0, 25),
    expectedPrintedPix: title.pixPayload,
  });
  const proof = snapshot.settlementEvidence;
  if (snapshot.paid || snapshot.payments.length || snapshot.paymentsError ||
    proof?.paymentEnvelopeIdentity !== "MATCHED" || proof.effectivePaymentCount !== 0 ||
    snapshot.situationCode !== 2 || snapshot.remoteStatus !== "PENDING" ||
    proof.partialPaymentAllowed === true || (proof.partialPaymentCount ?? 0) > 0 ||
    (proof.acceptedValueType != null && proof.acceptedValueType !== 3)) {
    throw new Error("NOT_OPEN_UNPAID");
  }
  const raw = snapshot.raw as Record<string, unknown>;
  if (snapshot.nossoNumero !== title.nossoNumero || snapshot.convenio !== title.convenio ||
    onlyDigits(raw.NumeroLinhaDigitavel ?? raw.numeroLinhaDigitavel) !== onlyDigits(title.digitableLine) ||
    onlyDigits(raw.NumeroCodigoBarras ?? raw.numeroCodigoBarras) !== onlyDigits(title.barcode)) {
    throw new Error("PRINTED_NUMBERS_CONFLICT");
  }
  if (!snapshot.financialTerms || snapshot.financialTermsError) throw new Error("TERMS_UNVERIFIED");
  assertBaneseFinancialTermsEqual(
    title.financialTerms as Parameters<typeof assertBaneseFinancialTermsEqual>[0],
    snapshot.financialTerms,
  );
  return readTechnicalPaymentLimit(raw, title.dueDate);
}

function safeReason(error: unknown) {
  const reason = error instanceof Error ? error.message : "";
  return ["NOT_OPEN_UNPAID", "PRINTED_NUMBERS_CONFLICT", "PRINTED_PIX_CONFLICT",
    "PRINTED_PIX_UNVERIFIED", "TERMS_UNVERIFIED", "BANESE_TECHNICAL_DEADLINE_CONFLICT"]
    .includes(reason) ? reason : "BANK_EVIDENCE_UNVERIFIED";
}

export async function maintainTechnicalDeadline(
  admin: SupabaseAdminRpcClient,
  input: MaintenanceInput,
): Promise<TechnicalDeadlineResult> {
  const { mode = "preview", signal, beforePut } = input;
  const title = globalThis.structuredClone(input.title);
  let lastPaymentDate: string | null = null;
  let expectedLastPaymentDate = "";
  let putAttempted = false;
  const result = (status: TechnicalDeadlineResult["status"], reason: string): TechnicalDeadlineResult =>
    ({ status, reason, lastPaymentDate, expectedLastPaymentDate, putAttempted });

  try {
    if (!title || !validTitle(title)) return result("REVIEW", "INVALID_TITLE");
    expectedLastPaymentDate = technicalPaymentLimit(title.dueDate);
    if (!["preview", "apply", "verify"].includes(mode)) return result("REVIEW", "INVALID_MODE");
    const token = await requestBaneseBoletoAccessToken(admin, "production", { signal: timedSignal(signal) });
    lastPaymentDate = await verifiedLimit(admin, title, token, signal);
    if (todayIsoDate() > lastPaymentDate) return result("REVIEW", "PAYMENT_WINDOW_CLOSED");
    if (lastPaymentDate === expectedLastPaymentDate) return result("CONFIRMED", "ALREADY_60_DAYS");
    if (mode === "verify") return result("AMBIGUOUS", "CHANGE_NOT_CONFIRMED");
    if (lastPaymentDate !== technicalPaymentLimit(title.dueDate, 30)) {
      return result("REVIEW", "UNEXPECTED_ORIGINAL_LIMIT");
    }
    if (mode === "preview") return result("ELIGIBLE", "OPEN_30_DAYS");
    if (signal?.aborted || !beforePut || await beforePut() !== true) return result("REVIEW", "INTENT_NOT_GRANTED");
    if (signal?.aborted || todayIsoDate() > lastPaymentDate) return result("REVIEW", "INTENT_INTERRUPTED");

    const endpoint = BANESE_BOLETO_ENDPOINTS.production.baseUrl +
      `/convenios/${title.convenio}/boletos/${title.nossoNumero}`;
    putAttempted = true;
    // A failed or lost response is never permission to send another PUT.
    // A new GET is the only proof that the printed title survived unchanged.
    try {
      const response = await fetch(endpoint, {
        method: "PUT",
        redirect: "error",
        headers: {
          Authorization: `${token.tokenType} ${token.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ QuantidadeDiasBaixaDevolucao: TECHNICAL_RECEIPT_DAYS }),
        signal: timedSignal(signal),
      });
      await response.body?.cancel();
    } catch {
      // The bank can accept the change before the client receives an error.
    }
    lastPaymentDate = null;
    lastPaymentDate = await verifiedLimit(admin, title, token, signal);
    if (lastPaymentDate !== expectedLastPaymentDate) return result("AMBIGUOUS", "CHANGE_NOT_CONFIRMED");
    return result("CONFIRMED", "UPDATED_60_DAYS");
  } catch (error) {
    return result(putAttempted || mode === "verify" ? "AMBIGUOUS" : "REVIEW", safeReason(error));
  }
}
