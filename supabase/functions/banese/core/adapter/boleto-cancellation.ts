import { requestBaneseBoletoAccessToken } from "./auth.ts";
import { queryBaneseBoleto } from "./boleto-query.ts";
import { assertBaneseLastPaymentDate } from "../../internal/receipt-deadline.ts";
import {
  bankRejectedCancellationForProcessingPayment,
  BaneseBoletoPaymentProcessingError,
} from "./boleto-cancellation-processing.ts";
import {
  assertBaneseFinancialTermsEqual,
} from "../../internal/financial-terms-response.ts";
import type {
  BaneseFinancialTermsInput,
} from "../../internal/financial-terms.ts";
import {
  BANESE_BOLETO_ENDPOINTS,
  BANESE_BOLETO_STATUS,
  BaneseAdapterConfigurationError,
  BaneseAdapterError,
  BaneseCancellationRequiresReviewError,
  type Environment,
  type SupabaseAdminRpcClient,
} from "./types.ts";
import {
  asRecord,
  assertEnvironment,
  awaitBaneseRead,
  onlyDigits,
  readResponseBody,
} from "./utils.ts";

export type CancelBaneseBoletoInput = {
  convenio: unknown;
  nossoNumero: unknown;
  onMutationStart?: () => void | Promise<void>;
  stopWhenPixAvailable?: boolean;
  expectedAmount?: unknown;
  expectedDueDate?: unknown;
  expectedAgency?: unknown;
  expectedAccount?: unknown;
  expectedDocumentNumber?: unknown;
  expectedCompanyTitleId?: unknown;
  expectedPayerDocument?: unknown;
  expectedDigitableLine?: unknown;
  expectedBarcode?: unknown;
  expectedFinancialTerms?: BaneseFinancialTermsInput;
  expectedLastPaymentDate?: string;
  signal?: AbortSignal;
  strictEffectivePayments?: boolean;
  /** Explicit server opt-in for a fully identified, unpaid technical title. */
  acceptExpiredUnpaid?: boolean;
  /** A replay or locally closed title may only be read, never cancelled again. */
  confirmOnly?: boolean;
};

const identityOptions = (input: CancelBaneseBoletoInput) => ({
  recoverPix: input.stopWhenPixAvailable === true,
  validateTitleIdentity: input.expectedAmount !== undefined,
  requireFullIdentityInSandbox: input.acceptExpiredUnpaid === true,
  expectedAmount: input.expectedAmount,
  expectedDueDate: input.expectedDueDate,
  expectedAgency: input.expectedAgency,
  expectedAccount: input.expectedAccount,
  expectedDocumentNumber: input.expectedDocumentNumber,
  expectedCompanyTitleId: input.expectedCompanyTitleId,
  expectedPayerDocument: input.expectedPayerDocument,
  signal: input.signal,
  strictEffectivePayments: input.strictEffectivePayments === true,
  requireSettlementEvidence: input.acceptExpiredUnpaid === true,
});

const assertLocalBankNumbers = (
  raw: unknown,
  input: CancelBaneseBoletoInput,
) => {
  const response = asRecord(raw);
  const remoteLine = onlyDigits(
    response.NumeroLinhaDigitavel ?? response.numeroLinhaDigitavel,
  );
  const remoteBarcode = onlyDigits(
    response.NumeroCodigoBarras ?? response.numeroCodigoBarras,
  );
  const expectedLine = onlyDigits(input.expectedDigitableLine);
  const expectedBarcode = onlyDigits(input.expectedBarcode);
  if (
    (expectedLine && remoteLine !== expectedLine) ||
    (expectedBarcode && remoteBarcode !== expectedBarcode)
  ) {
    throw new BaneseCancellationRequiresReviewError(
      "Linha digitavel ou codigo de barras diverge antes da baixa Banese.",
    );
  }
};

const assertExpectedFinancialTerms = (
  snapshot: Awaited<ReturnType<typeof queryBaneseBoleto>>,
  input: CancelBaneseBoletoInput,
) => {
  if (input.expectedFinancialTerms === undefined) return;
  if (snapshot.financialTermsError || !snapshot.financialTerms) {
    throw new BaneseCancellationRequiresReviewError(
      "Termos financeiros do boleto Banese não foram confirmados antes da baixa.",
    );
  }
  try {
    assertBaneseFinancialTermsEqual(
      input.expectedFinancialTerms,
      snapshot.financialTerms,
    );
  } catch {
    throw new BaneseCancellationRequiresReviewError(
      "Desconto, multa ou juros do boleto Banese divergem antes da baixa.",
    );
  }
};

const assertExpectedReceiptDeadline = (
  snapshot: Awaited<ReturnType<typeof queryBaneseBoleto>>,
  input: CancelBaneseBoletoInput,
) => {
  if (input.expectedLastPaymentDate === undefined) return;
  assertBaneseLastPaymentDate(snapshot.raw, String(input.expectedDueDate ?? ""), input.expectedLastPaymentDate);
};

export const cancelBaneseBoleto = async (
  admin: SupabaseAdminRpcClient,
  environment: Environment,
  input: CancelBaneseBoletoInput,
) => {
  assertEnvironment(environment);
  const convenio = onlyDigits(input.convenio);
  const nossoNumero = onlyDigits(input.nossoNumero);
  if (!convenio || !/^\d{9}$/.test(nossoNumero)) {
    throw new BaneseAdapterConfigurationError(
      "Baixa Banese requer convenio e Nosso Numero validos.",
    );
  }

  if (input.acceptExpiredUnpaid && (
    !input.strictEffectivePayments || input.stopWhenPixAvailable ||
    !input.expectedFinancialTerms || !(Number(input.expectedAmount) > 0) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(String(input.expectedDueDate)) ||
    !onlyDigits(input.expectedAgency) || !onlyDigits(input.expectedAccount) ||
    !String(input.expectedDocumentNumber ?? "").trim() ||
    !String(input.expectedCompanyTitleId ?? "").trim() ||
    ![11, 14].includes(onlyDigits(input.expectedPayerDocument).length) ||
    onlyDigits(input.expectedDigitableLine).length !== 47 ||
    onlyDigits(input.expectedBarcode).length !== 44
  )) {
    throw new BaneseCancellationRequiresReviewError(
      "Identidade e consulta estrita obrigatórias para confirmar encerramento Banese.",
    );
  }

  const current = await queryBaneseBoleto(admin, environment, {
    convenio,
    nossoNumero,
    ...identityOptions(input),
  });
  assertLocalBankNumbers(current.raw, input);
  assertExpectedFinancialTerms(current, input);
  assertExpectedReceiptDeadline(current, input);
  if (current.paymentsError) {
    throw new BaneseAdapterError(
      "Nao foi possivel confirmar PagamentosEfetivados antes da baixa Banese.",
    );
  }
  if (input.acceptExpiredUnpaid && (current.settlementEvidence?.partialPaymentCount ?? 0) > 0) {
    throw new BaneseCancellationRequiresReviewError(
      "O Banese indicou pagamento parcial. Confira a conciliação antes de prosseguir.",
    );
  }
  if (current.paid) {
    throw new BaneseCancellationRequiresReviewError(
      "O Banese ja confirmou o pagamento deste boleto. Atualize a conciliacao antes da baixa manual.",
    );
  }
  if (
    input.stopWhenPixAvailable === true && current.situationCode === 2 &&
    current.pixPayload && current.pixEncodedImage
  ) {
    return {
      convenio,
      nossoNumero,
      situationCode: current.situationCode,
      remoteStatus: current.remoteStatus,
      alreadyCanceled: false,
      mutationAttempted: false,
      pixAvailable: true,
      pixPayload: current.pixPayload,
      pixEncodedImage: current.pixEncodedImage,
      raw: current.raw,
    };
  }
  if (current.situationCode === 4 && input.acceptExpiredUnpaid &&
    current.settlementEvidence?.situationCode === 4 &&
    current.settlementEvidence.effectivePaymentCount === 0) {
    return {
      convenio,
      nossoNumero,
      situationCode: 4,
      remoteStatus: BANESE_BOLETO_STATUS[4],
      alreadyCanceled: false,
      mutationAttempted: false,
      pixAvailable: false,
      pixPayload: null,
      pixEncodedImage: null,
      raw: current.raw,
    };
  }
  if (current.situationCode === 5) {
    return {
      convenio,
      nossoNumero,
      situationCode: 5,
      remoteStatus: BANESE_BOLETO_STATUS[5],
      alreadyCanceled: true,
      mutationAttempted: false,
      pixAvailable: false,
      pixPayload: null,
      pixEncodedImage: null,
      raw: current.raw,
    };
  }
  if (current.situationCode !== 2) {
    const ErrorType = current.situationCode === 0
      ? BaneseAdapterError
      : BaneseCancellationRequiresReviewError;
    throw new ErrorType(
      `Boleto Banese nao pode ser baixado na situacao ${current.situationCode} (${current.remoteStatus}).`,
    );
  }

  if (input.confirmOnly) {
    throw new BaneseCancellationRequiresReviewError(
      "Título ainda ativo em consulta de confirmação. Nenhum cancelamento foi reenviado.",
    );
  }
  const token = await requestBaneseBoletoAccessToken(admin, environment, {
    signal: input.signal,
  });
  const endpoint = `${BANESE_BOLETO_ENDPOINTS[environment].baseUrl}` +
    `/convenios/${convenio}/boletos/${nossoNumero}/baixa`;
  await input.onMutationStart?.();
  const response = await awaitBaneseRead(
    fetch(endpoint, {
      method: "PUT",
      headers: { Authorization: `${token.tokenType} ${token.accessToken}` },
      signal: input.signal,
    }),
    input.signal,
  );
  const cancellationResponse = await awaitBaneseRead(
    readResponseBody(response), input.signal,
  );

  const confirmed = await queryBaneseBoleto(admin, environment, {
    convenio,
    nossoNumero,
    ...identityOptions({ ...input, stopWhenPixAvailable: false }),
  });
  assertLocalBankNumbers(confirmed.raw, input);
  assertExpectedFinancialTerms(confirmed, input);
  assertExpectedReceiptDeadline(confirmed, input);
  if (confirmed.paymentsError) {
    throw new BaneseAdapterError(
      "Nao foi possivel confirmar PagamentosEfetivados depois da baixa Banese.",
    );
  }
  if (confirmed.paid ||
    (input.acceptExpiredUnpaid && (confirmed.settlementEvidence?.partialPaymentCount ?? 0) > 0)) {
    throw new BaneseAdapterError(
      "O Banese confirmou pagamento durante a tentativa de baixa. A substituicao local foi bloqueada.",
    );
  }
  if (confirmed.situationCode !== 5) {
    if (confirmed.situationCode === 2 && confirmed.payments.length === 0 &&
      bankRejectedCancellationForProcessingPayment(cancellationResponse)) {
      throw new BaneseBoletoPaymentProcessingError();
    }
    const requestStatus = response.ok
      ? "aceita"
      : `recusada (${response.status})`;
    throw new BaneseAdapterError(
      `Baixa Banese ${requestStatus}, mas o titulo nao foi confirmado como cancelado. Tente novamente apos atualizar a cobranca.`,
    );
  }
  return {
    convenio,
    nossoNumero,
    situationCode: 5,
    remoteStatus: BANESE_BOLETO_STATUS[5],
    alreadyCanceled: false,
    mutationAttempted: true,
    pixAvailable: false,
    pixPayload: null,
    pixEncodedImage: null,
    raw: confirmed.raw,
  };
};
