import { loadRejectedFeeBankPolicy, enforceRejectedFeePreflight, assertRejectedFeeMatchedTitle } from "../../../technical-rejected-fee-correction/bank-policy.ts";
import {
  advanceBaneseNossoNumeroAfterCollision,
  claimBaneseApiSubmissionAttempt,
  requestBaneseBoletoAccessToken,
  reserveBaneseNossoNumero,
} from "./auth.ts";
import {
  buildBaneseBoletoPayload,
  canonicalBanesePayerDocument,
  validateBaneseBoletoPayloadInput,
} from "./boleto-payload.ts";
import {
  boletoResultFromResponse,
  validateBaneseBoletoResponse,
} from "./boleto-response.ts";
import { assertBanesePixRecoveryEligible } from "./boleto-pix-recovery-eligibility.ts";
import { confirmBaneseBoletoFinancialTerms } from "./boleto-financial-terms.ts";
import { assertTechnicalCreationIdentity, requiresTechnicalDeadline } from "../../internal/technical-receipt-deadline.ts";
import {
  type AdapterCreateChargeInput,
  type AdapterCreateChargeResult,
  BANESE_BOLETO_ENDPOINTS,
  type BaneseAccessToken,
  BaneseAdapterConfigurationError,
  BaneseAdapterError,
  type Environment,
} from "./types.ts";
import {
  assertEnvironment,
  firstString,
  markRemotePaymentMayExist,
  metadataFrom,
  onlyDigits,
  readResponseBody,
  sanitizedBoletoSnapshot,
} from "./utils.ts";
import {
  assertPrintedBanesePix,
  normalizeBanesePixFromResponses,
  withRequiredBaneseProductionPix,
} from "./boleto-pix-response.ts";
import { recoverBaneseIncidentReservation } from "./boleto-incident-recovery.ts";
import { classifyBaneseBoletoCollision } from "./boleto-collision.ts";
import { type BaneseCreationEvidence, retainBaneseCreationEvidence } from "./creation-evidence.ts";

export { queryBaneseBoleto } from "./boleto-query.ts";

const isProduction = (environment: Environment) => environment === "production";

export const createBaneseBoletoCharge = async (
  input: AdapterCreateChargeInput,
): Promise<AdapterCreateChargeResult> => {
  assertEnvironment(input.environment);
  if (input.paymentMethod !== "BOLETO") {
    throw new BaneseAdapterError(
      "createBaneseBoletoCharge aceita apenas BOLETO.",
    );
  }

  const metadata = metadataFrom(input.receivable || {});
  let convenio = onlyDigits(
    metadata.baneseBoletoConvenio ?? metadata.baneseConvenio ??
      metadata.convenio ??
      metadata.idConvenio ?? metadata.id_convenio,
  );
  if (!convenio) {
    throw new BaneseAdapterConfigurationError(
      "Boleto Banese Card requer convenio em receivable.metadata.baneseBoletoConvenio ou baneseConvenio.",
    );
  }

  let agencia = onlyDigits(metadata.baneseAgencia).padStart(3, "0").slice(-3);
  if (!/^\d{3}$/.test(agencia) || agencia === "000") {
    throw new BaneseAdapterConfigurationError(
      "Boleto Banese requer a agencia beneficiaria com 3 digitos.",
    );
  }

  const receivableId = firstString(input.receivable?.id);
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(receivableId)
  ) {
    throw new BaneseAdapterConfigurationError(
      "Boleto Banese requer um recebivel persistido antes do registro bancario.",
    );
  }
  const expectedCreationToken = firstString(
    input.receivable?.gateway_creation_token,
  );
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(expectedCreationToken)
  ) {
    throw new BaneseAdapterConfigurationError(
      "Boleto Banese requer ownership persistido da tentativa antes de consultar ou registrar o titulo.",
    );
  }

  // Tudo que depende somente do pedido local precisa falhar antes da reserva.
  // Depois dela, o Nosso Numero passa a representar uma intencao duravel de
  // registro remoto e erros locais nao podem ser promovidos a API_AMBIGUOUS.
  validateBaneseBoletoPayloadInput(input);

  const rejectedFeePolicy = input.receivable?.regra_financeira_tecnica_snapshot
    ? await loadRejectedFeeBankPolicy(input.admin, receivableId, expectedCreationToken) : null;
  let reservation = await reserveBaneseNossoNumero(input.admin, {
    receivableId,
    environment: input.environment,
    convenio,
    agencia,
    expectedCreationToken,
  });
  convenio = reservation.convenio;
  agencia = reservation.agencia;

  const token: BaneseAccessToken = await requestBaneseBoletoAccessToken(
    input.admin,
    input.environment,
  );
  if (rejectedFeePolicy && reservation.recoveryPending) throw new Error("REJECTED_FEE_RESERVATION_REVIEW_REQUIRED");
  if (reservation.recoveryPending) {
    const recovery = await recoverBaneseIncidentReservation({
      charge: input,
      receivableId,
      convenio,
      agencia,
      token,
      candidateStart: reservation.recoveryCandidateStart,
      candidateEnd: reservation.recoveryCandidateEnd,
      expectedCreationToken,
    });
    reservation = recovery.reservation;
    if (recovery.recoveredResult) return recovery.recoveredResult;
  }
  const endpoint = `${
    BANESE_BOLETO_ENDPOINTS[input.environment].baseUrl
  }/convenios/${convenio}/boletos`;
  const allocationIsSafe = () =>
    !isProduction(input.environment) || reservation.bankRangeConfirmed ||
    reservation.collisionPreflightEnabled;
  const payloadFor = (nossoNumero: string) =>
    buildBaneseBoletoPayload({
      ...input,
      receivable: {
        ...(input.receivable || {}),
        baneseNossoNumero: nossoNumero,
        baneseAgencia: agencia,
      },
    });
  const expectationFor = (
    payload: ReturnType<typeof buildBaneseBoletoPayload>,
  ) => ({
    ourNumber: payload.NossoNumero,
    amount: payload.ValorNominal,
    dueDate: payload.DataVencimento,
    agency: agencia,
    account: metadata.baneseConta ?? metadata.baneseContaDisplay,
    documentNumber: payload.NumeroDocumento,
    companyTitleId: payload.IdTituloEmpresa,
    payerDocument: canonicalBanesePayerDocument(input.payer),
  });
  const recoveredResult = async (
    raw: unknown,
    payload: ReturnType<typeof buildBaneseBoletoPayload>,
  ) => {
    validateBaneseBoletoResponse(raw, {
      ...expectationFor(payload),
      requireRemoteFinancialIdentity: true,
      requireRemoteTitleIdentity: true,
    });
    if (rejectedFeePolicy) await assertRejectedFeeMatchedTitle(raw, `${endpoint}/${payload.NossoNumero}`, token);
    if (!rejectedFeePolicy && input.allowPendingBolePix === true) {
      await assertBanesePixRecoveryEligible({
        raw,
        baseEndpoint: `${endpoint}/${payload.NossoNumero}`,
        token,
      });
    }
    let confirmedRaw = raw;
    if (input.financialTerms) {
      try {
        confirmedRaw = await confirmBaneseBoletoFinancialTerms({
          endpoint: `${endpoint}/${payload.NossoNumero}`,
          token,
          payload,
          currentRaw: raw,
          repairMismatch: input.environment === "sandbox",
        });
      } catch (error) {
        throw markRemotePaymentMayExist(error);
      }
    }
    const result = boletoResultFromResponse(
      input,
      payload,
      convenio,
      agencia,
      confirmedRaw,
      true,
    );
    if (!isProduction(input.environment)) return result;
    const pix = await normalizeBanesePixFromResponses(
      [{ source: "confirmation", raw: confirmedRaw }],
      input.amount,
    );
    return withRequiredBaneseProductionPix(result, pix, {
      allowPendingBolePix: input.allowPendingBolePix === true,
    });
  };
  const advanceCollision = async (
    raw: unknown,
    payload: ReturnType<typeof buildBaneseBoletoPayload>,
    stage: "PREFLIGHT_GET" | "POST_DUPLICATE_GET",
  ) => {
    const collision = await classifyBaneseBoletoCollision(
      raw,
      expectationFor(payload),
    );
    if (collision.classification === "MATCH") {
      return { result: await recoveredResult(raw, payload), advanced: false };
    }
    if (rejectedFeePolicy) throw new Error("REJECTED_FEE_EXISTING_TITLE_REQUIRES_REVIEW");
    if (collision.classification !== "FOREIGN") {
      throw new BaneseAdapterError(
        "O Banese retornou um titulo cuja identidade nao pode ser determinada com seguranca. Nenhum novo POST foi enviado.",
      );
    }
    if (!allocationIsSafe()) {
      throw new BaneseAdapterConfigurationError(
        "A alocacao segura de Nosso Numero ainda nao foi ativada. Nenhum POST foi enviado.",
      );
    }
    reservation = await advanceBaneseNossoNumeroAfterCollision(input.admin, {
      receivableId,
      environment: input.environment,
      convenio,
      agencia,
      expectedNossoNumero: payload.NossoNumero,
      collisionStage: stage,
      responseFingerprint: collision.fingerprintSha256,
      expectedCreationToken,
    });
    return { result: null, advanced: true };
  };

  for (let attempt = 0; attempt < 25; attempt += 1) {
    const nossoNumero = reservation.nossoNumero;
    const payload = payloadFor(nossoNumero);
    let preflightRaw: unknown;
    let preflightStatus: number;
    try {
      const preflight = await fetch(`${endpoint}/${nossoNumero}`, {
        headers: {
          Authorization: `${token.tokenType} ${token.accessToken}`,
        },
      });
      preflightStatus = preflight.status;
      preflightRaw = await readResponseBody(preflight);
    } catch (cause) {
      throw new BaneseAdapterError(
        `A consulta preventiva Banese falhou antes de qualquer POST: ${
          cause instanceof Error ? cause.message : "erro de rede"
        }`,
      );
    }
    enforceRejectedFeePreflight(rejectedFeePolicy, { environment: input.environment, convenio, nossoNumero }, preflightStatus, preflightRaw);
    if (preflightStatus >= 200 && preflightStatus < 300) {
      const collision = await advanceCollision(
        preflightRaw,
        payload,
        "PREFLIGHT_GET",
      );
      if (collision.result) return collision.result;
      continue;
    }
    const notFound = preflightStatus === 404 ||
      JSON.stringify(preflightRaw).includes("ERRO_BOLETO_NAO_ENCONTRADO");
    if (!notFound) {
      throw new BaneseAdapterError(
        `Nao foi possivel consultar o Nosso Numero antes do registro Banese (${preflightStatus}). Nenhum POST foi enviado.`,
      );
    }
    if (!allocationIsSafe()) {
      throw new BaneseAdapterConfigurationError(
        "A alocacao segura de Nosso Numero ainda nao foi ativada. Nenhum POST foi enviado.",
      );
    }

    try {
      await claimBaneseApiSubmissionAttempt(input.admin, {
        receivableId,
        environment: input.environment,
        convenio,
        agencia,
        nossoNumero,
        amount: payload.ValorNominal,
        dueDate: payload.DataVencimento,
        expectedCreationToken,
      });
    } catch (error) {
      // O COMMIT do claim pode ter ocorrido mesmo se a resposta RPC se perder.
      // O caller deve preservar CREATING/token e confirmar por conciliacao.
      throw markRemotePaymentMayExist(error);
    }

    let creationEvidence: BaneseCreationEvidence | null = null;
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `${token.tokenType} ${token.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });
      const raw = await readResponseBody(response);
      if (!response.ok) {
        const rawText = typeof raw === "string" ? raw : JSON.stringify(raw);
        const error = new BaneseAdapterError(
          `Banese Card recusou criacao do boleto (${response.status}): ${rawText}`,
        );
        const duplicate = response.status === 409 ||
          /JA_EXISTE|J[AÁ] EXISTE|DUPLIC/i.test(rawText);
        if (duplicate) {
          const duplicateQuery = await fetch(`${endpoint}/${nossoNumero}`, {
            headers: {
              Authorization: `${token.tokenType} ${token.accessToken}`,
            },
          });
          const duplicateRaw = await readResponseBody(duplicateQuery);
          if (!duplicateQuery.ok) throw error;
          const collision = await classifyBaneseBoletoCollision(
            duplicateRaw,
            expectationFor(payload),
          );
          if (collision.classification === "MATCH") {
            return await recoveredResult(duplicateRaw, payload);
          }
          throw new BaneseAdapterError(
            "O POST Banese encontrou um titulo sem identidade comprovada; a tentativa ficou em conciliacao e nenhum segundo POST foi enviado.",
          );
        }
        throw error;
      }

      creationEvidence = { request: sanitizedBoletoSnapshot(payload), creationResponse: sanitizedBoletoSnapshot(raw) };

      const creationPix = isProduction(input.environment)
        ? await normalizeBanesePixFromResponses(
          [{ source: "creation", raw }],
          input.amount,
        )
        : null;
      if (creationPix?.pixPayload && creationPix.pixEncodedImage) creationEvidence = {
        ...creationEvidence, pixPayload: creationPix.pixPayload, pixEncodedImage: creationPix.pixEncodedImage,
      };
      await input.onCreationEvidence?.(globalThis.structuredClone(creationEvidence));
      let postLookupRaw: unknown | undefined;
      if (
        creationPix && (!creationPix.pixPayload || !creationPix.pixEncodedImage ||
          requiresTechnicalDeadline(input.receivable))
      ) {
        const lookup = await fetch(`${endpoint}/${nossoNumero}`, {
          headers: {
            Authorization: `${token.tokenType} ${token.accessToken}`,
          },
        });
        postLookupRaw = await readResponseBody(lookup);
        if (!lookup.ok) {
          throw new BaneseAdapterError(
            `O boleto foi criado, mas a consulta de confirmação falhou (${lookup.status}).`,
          );
        }
        validateBaneseBoletoResponse(postLookupRaw, {
          ...expectationFor(payload),
          requireRemoteFinancialIdentity: true,
          requireRemoteTitleIdentity: true,
        });
      }

      let confirmedRaw = postLookupRaw ?? raw;
      if (input.financialTerms) {
        confirmedRaw = await confirmBaneseBoletoFinancialTerms({
          endpoint: `${endpoint}/${nossoNumero}`,
          token,
          payload,
          currentRaw: isProduction(input.environment) ? postLookupRaw : raw,
          repairMismatch: false,
        });
      }
      const result = boletoResultFromResponse(
        input,
        payload,
        convenio,
        agencia,
        confirmedRaw,
        false,
      );
      result.raw = {
        ...(result.raw && typeof result.raw === "object" ? result.raw : {}),
        // Confirmation GET may omit fields from the accepted POST. Keep its
        // sanitized bank proof separate from the current response and Pix pair.
        creationResponse: sanitizedBoletoSnapshot(raw),
      };
      if (!isProduction(input.environment)) return result;
      if (requiresTechnicalDeadline(input.receivable)) {
        assertTechnicalCreationIdentity(creationEvidence.request, creationEvidence.creationResponse, sanitizedBoletoSnapshot(confirmedRaw));
        if (creationPix?.pixPayload) {
          assertPrintedBanesePix([raw, confirmedRaw], input.amount, creationPix.pixPayload, true);
        }
      }
      const pix = creationPix?.pixPayload && creationPix.pixEncodedImage
        ? creationPix
        : await normalizeBanesePixFromResponses([
          { source: "creation", raw },
          { source: "confirmation", raw: confirmedRaw },
        ], input.amount);
      if (
        input.allowPendingBolePix === true &&
        (!pix.pixPayload || !pix.pixEncodedImage)
      ) {
        await assertBanesePixRecoveryEligible({
          raw: confirmedRaw,
          baseEndpoint: `${endpoint}/${nossoNumero}`,
          token,
        });
      }
      return withRequiredBaneseProductionPix(result, pix, {
        allowPendingBolePix: input.allowPendingBolePix === true,
      });
    } catch (error) {
      const failure = markRemotePaymentMayExist(error);
      if (creationEvidence) retainBaneseCreationEvidence(failure, creationEvidence);
      throw failure;
    }
  }
  throw new BaneseAdapterError(
    "O limite seguro de colisoes de Nosso Numero Banese foi atingido; nenhum titulo foi sobrescrito.",
  );
};
