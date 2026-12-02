import {
  createGatewayCharge,
  gatewayOnlyPrimaryUrl,
  gatewayPrimaryUrl,
  gatewayReceivableUpdate,
  persistGatewayTransaction,
  recoverGatewayCharge,
  repairGatewayTransactionFromReceivable,
} from "../../router.ts";
import { resolveBaneseReceivableFinancialTerms } from "../../api/banese-financial-terms.ts";
import {
  assertGatewayTitleCanBeReset,
  assertNoAmbiguousRemoteCreation,
  boletoIssuedAtAfterReset,
  hasAmbiguousRemoteCreation,
  isRemoteTitleNonPayable,
} from "../remote-title-guard.ts";
import {
  applyCheckoutAttemptSnapshot,
  CHECKOUT_MUTABLE_RECEIVABLE_STATUSES,
  claimExistingGatewayCheckout,
} from "../gateway-creation-fence.ts";
import { assertGatewayCreationFence } from "../../../asaas/api/gateway-routing-guard.ts";
import type { EadCheckoutContext } from "../types.ts";
import {
  normalizeErrorMessage,
  paymentMethodForLegacyField,
  providerLabelFor,
  publicBaseUrl,
} from "../utils.ts";
import {
  clearPreviousGatewayFields,
  paymentResponseFromReceivable,
  shouldReuseReceivable,
} from "./gateway-view.ts";
import { buildGatewayChargeInput } from "./gateway-charge-input.ts";
import {
  isEadBaneseBoletoCheckout,
  persistEadBaneseCheckoutResult,
} from "./ead-banese-checkout-persistence.ts";
import {
  isGatewayReceivableLocallyPayable,
  loadGatewayCheckoutReceivable,
} from "./gateway-receivable.ts";
import {
  repairAndRevalidateGatewayReuse,
  repairCheckoutInscricao,
} from "./gateway-reuse.ts";
import { AUTOMATIC_ENROLLMENT_ACTIVATION_SOURCE_STATUSES } from "../../webhook/domain/ead-enrollment.ts";
import { bindEadCheckoutAttempt, blockedEadCheckoutResponse, issueReservedEadCheckout } from "../ead-checkout-attempt.ts";
import { createdEadCheckoutResult } from "./gateway-created-response.ts";

const markRemotePaymentCreated = (error: unknown) => {
  if (error && typeof error === "object") {
    (error as Record<string, unknown>).remotePaymentCreated = true;
    return error;
  }
  const wrapped = new Error(normalizeErrorMessage(error));
  (wrapped as unknown as Record<string, unknown>).remotePaymentCreated = true;
  return wrapped;
};

export const handleGatewayCheckout = async (context: EadCheckoutContext) => {
  const blockedResponse = blockedEadCheckoutResponse(context);
  if (blockedResponse) return blockedResponse;
  const providerCode = context.route.providerCode;
  const preparedAttempt = context.checkoutAttempt;
  const ownsPreparedCreation = preparedAttempt?.action === "CREATE";
  const targetedReceivableId = preparedAttempt?.receivableId || (context.body.receivableId
    ? String(context.body.receivableId)
    : null);
  let receivable = await loadGatewayCheckoutReceivable({
    admin: context.admin,
    matriculaId: context.matricula.id,
    receivableId: targetedReceivableId,
    ...(targetedReceivableId
      ? {
        expectation: {
          alunoId: context.aluno.id,
          turmaId: context.turma.id,
          value: context.charge.value,
          dueDate: context.charge.dueDate,
          description: context.charge.description,
          ...(preparedAttempt?.attemptId ? { attemptId: preparedAttempt.attemptId } : {}),
        },
      }
      : {}),
  });

  if (String(receivable?.status || "").toUpperCase() === "PAGO") {
    await repairGatewayTransactionFromReceivable(context.admin, receivable);
    await repairCheckoutInscricao(context, receivable, true);
    await context.admin.from("matriculas").update({ status: "ATIVO" }).eq(
      "id",
      context.matricula.id,
    ).in("status", [...AUTOMATIC_ENROLLMENT_ACTIVATION_SOURCE_STATUSES]);
    const url = gatewayPrimaryUrl(receivable) || `${publicBaseUrl()}/aluno`;
    return {
      response: {
        url,
        matriculaId: context.matricula.id,
        receivableId: receivable.id,
        alreadyPaid: true,
        payment: paymentResponseFromReceivable(
          receivable,
          context,
          providerCode,
        ),
      },
      createdRemotePayment: false,
      receivableId: receivable.id,
    };
  }

  if (
    shouldReuseReceivable(receivable, context, providerCode)
  ) {
    receivable = await repairAndRevalidateGatewayReuse(
      context,
      receivable,
      providerCode,
    );
    await bindEadCheckoutAttempt(context, receivable);
    const blockedAfterBind = blockedEadCheckoutResponse(context);
    if (blockedAfterBind) return blockedAfterBind;
    const url = gatewayOnlyPrimaryUrl(receivable) ||
      gatewayPrimaryUrl(receivable);
    return {
      response: {
        url,
        matriculaId: context.matricula.id,
        receivableId: receivable.id,
        alreadyPending: true,
        payment: paymentResponseFromReceivable(
          receivable,
          context,
          providerCode,
        ),
      },
      createdRemotePayment: false,
      receivableId: receivable.id,
    };
  }

  const switchMessage = `Cobranca anterior substituida por ${
    providerLabelFor(providerCode)
  } conforme rota bancaria.`;
  const resetGatewayFields = clearPreviousGatewayFields(switchMessage);
  const sameBaneseCharge = Boolean(
    isGatewayReceivableLocallyPayable(receivable) &&
      receivable?.gateway_provider === "banese_card" &&
      providerCode === "banese_card" &&
      receivable?.gateway_environment === context.environment &&
      receivable?.gateway_payment_method === "BOLETO" &&
      context.charge.method === "BOLETO" &&
      Number(receivable?.gateway_installments || 1) ===
        context.charge.installmentCount &&
      Math.round(Number(receivable?.valor || 0) * 100) ===
        Math.round(Number(context.charge.value || 0) * 100) &&
      String(receivable?.data_vencimento || "").slice(0, 10) ===
        String(context.charge.dueDate || "").slice(0, 10) &&
      !isRemoteTitleNonPayable(receivable),
  );
  const preserveReservedBaneseNumber = Boolean(
    sameBaneseCharge &&
      receivable?.gateway_boleto_nosso_numero,
  );
  const ambiguousAsaasCreation = providerCode === "asaas" &&
    hasAmbiguousRemoteCreation(receivable);
  if (!ambiguousAsaasCreation && !ownsPreparedCreation) {
    assertGatewayTitleCanBeReset(receivable, {
      allowBaneseRecovery: preserveReservedBaneseNumber,
    });
  }
  if (preserveReservedBaneseNumber) {
    resetGatewayFields.gateway_boleto_linha_digitavel =
      receivable.gateway_boleto_linha_digitavel || null;
    resetGatewayFields.gateway_boleto_codigo_barras =
      receivable.gateway_boleto_codigo_barras || null;
    resetGatewayFields.gateway_boleto_nosso_numero =
      receivable.gateway_boleto_nosso_numero;
    resetGatewayFields.gateway_boleto_issued_at = boletoIssuedAtAfterReset(
      receivable,
      true,
    );
    resetGatewayFields.gateway_financial_terms =
      receivable.gateway_financial_terms || null;
    resetGatewayFields.gateway_financial_terms_confirmed_at =
      receivable.gateway_financial_terms_confirmed_at || null;
  }
  const usesTargetedReceivable = Boolean(targetedReceivableId);
  const receivablePayload = {
    polo_id: usesTargetedReceivable
      ? receivable.polo_id || context.turma.polo_id
      : context.turma.polo_id,
    descricao: context.charge.description,
    valor: context.charge.value,
    data_vencimento: context.charge.dueDate,
    status: usesTargetedReceivable ? receivable.status : "PENDENTE",
    cliente_id: context.aluno.id,
    matricula_id: context.matricula.id,
    turma_id: context.turma.id,
    forma_pagamento: context.preserveExistingPaymentFormOnReissue && usesTargetedReceivable
      ? receivable.forma_pagamento ?? null
      : paymentMethodForLegacyField(context.charge.method),
    categoria: "MENSALIDADE",
    tipo_lancamento: "MATRICULA",
    origem_cronograma_id: receivable?.origem_cronograma_id || "matricula",
    origem_pagamento: "GATEWAY_EAD",
    ...resetGatewayFields,
    gateway_provider: providerCode,
    gateway_environment: context.environment,
    gateway_payment_method: context.charge.method,
    gateway_installments: context.charge.installmentCount,
    // Termos simulados de checkout não são fatos contábeis. Tarifa real só é
    // reconhecida quando confirmada e lançada separadamente como despesa.
    asaas_fee_value: null,
    asaas_net_value: null,
    gateway_fee_value: null,
    gateway_net_value: null,
    updated_at: new Date().toISOString(),
  };

  const attemptToken = preparedAttempt?.creationToken || crypto.randomUUID();
  let lockedReceivable: any = null;
  let creationOwnedByThisRequest = false;

  if (ownsPreparedCreation) {
    assertGatewayCreationFence({ receivable, providerCode,
      environment: context.environment, paymentMethod: context.charge.method, attemptToken });
    lockedReceivable = receivable;
    creationOwnedByThisRequest = true;
  } else if (receivable?.id && !ambiguousAsaasCreation) {
    lockedReceivable = await claimExistingGatewayCheckout({
      admin: context.admin,
      receivable,
      receivablePayload,
      providerCode,
      attemptToken,
    });
    creationOwnedByThisRequest = Boolean(lockedReceivable);
  } else if (!receivable?.id) {
    const { data, error } = await context.admin
      .from("contas_receber")
      .insert({
        ...receivablePayload,
        gateway_status: "CREATING",
        gateway_creation_token: attemptToken,
        ...(providerCode === "asaas"
          ? {
            asaas_status: "CREATING",
            asaas_last_error: null,
          }
          : {}),
      })
      .select()
      .single();
    if (error) throw error;
    lockedReceivable = data;
    creationOwnedByThisRequest = true;
  }

  let gatewayResult: any = null;
  if (!lockedReceivable) {
    const { data: currentReceivable, error: currentReceivableError } =
      await context.admin
        .from("contas_receber")
        .select("*")
        .eq("id", receivable.id)
        .maybeSingle();
    if (currentReceivableError) throw currentReceivableError;
    const currentCreationIsAmbiguous = hasAmbiguousRemoteCreation(
      currentReceivable,
    );
    if (currentCreationIsAmbiguous && providerCode !== "asaas") {
      assertNoAmbiguousRemoteCreation(currentReceivable);
    }
    if (
      !currentCreationIsAmbiguous &&
      shouldReuseReceivable(currentReceivable, context, providerCode)
    ) {
      const reusableReceivable = await repairAndRevalidateGatewayReuse(
        context,
        currentReceivable,
        providerCode,
      );
      await bindEadCheckoutAttempt(context, reusableReceivable);
      const blockedAfterBind = blockedEadCheckoutResponse(context);
      if (blockedAfterBind) return blockedAfterBind;
      const url = gatewayOnlyPrimaryUrl(reusableReceivable) ||
        gatewayPrimaryUrl(reusableReceivable);
      return {
        response: {
          url,
          matriculaId: context.matricula.id,
          receivableId: reusableReceivable.id,
          alreadyPending: true,
          payment: paymentResponseFromReceivable(
            reusableReceivable,
            context,
            providerCode,
          ),
        },
        createdRemotePayment: false,
        receivableId: reusableReceivable.id,
      };
    }
    if (
      providerCode === "asaas" &&
      currentCreationIsAmbiguous
    ) {
      gatewayResult = await recoverGatewayCharge(
        buildGatewayChargeInput(context, currentReceivable),
      );
      if (gatewayResult) {
        lockedReceivable = currentReceivable;
      } else {
        throw new Error(
          "A criacao Asaas continua ambigua e nenhuma cobranca canonica foi localizada pelo externalReference. A tentativa foi preservada para nova conciliacao, sem emitir outro titulo.",
        );
      }
    }
  }
  if (!lockedReceivable) {
    throw new Error(
      "A cobranca ja esta sendo preparada. Aguarde alguns instantes e tente novamente.",
    );
  }

  if (!gatewayResult) {
    const financialTerms = providerCode === "banese_card" &&
        context.charge.method === "BOLETO"
      ? await resolveBaneseReceivableFinancialTerms(
        context.admin,
        lockedReceivable,
      )
      : null;
    try {
      gatewayResult = await issueReservedEadCheckout(context, lockedReceivable, () => createGatewayCharge(
        buildGatewayChargeInput(context, lockedReceivable, financialTerms),
      ));
    } catch (error) {
      if ((error as any)?.eadCheckoutIssuanceBlocked === true) throw error;
      const remotePaymentMayExist = Boolean(
        error && typeof error === "object" &&
          (error as Record<string, unknown>).remotePaymentCreated === true,
      );
      const reservedAttempt = Boolean(context.checkoutAttempt?.attemptId);
      const preserveCreation = remotePaymentMayExist || reservedAttempt;
      await context.admin.from("contas_receber").update({
        gateway_status: preserveCreation ? "CREATING" : null,
        gateway_creation_token: preserveCreation ? attemptToken : null,
        gateway_last_error: normalizeErrorMessage(error),
        ...(preserveCreation
          ? {
            gateway_submission_channel: "API",
            gateway_submission_status:
              lockedReceivable.gateway_submission_status === "API_REGISTERED"
                ? "API_REGISTERED"
                : "API_AMBIGUOUS",
          }
          : {}),
        ...(providerCode === "asaas"
          ? {
            asaas_status: remotePaymentMayExist ? "CREATING" : null,
            asaas_last_error: normalizeErrorMessage(error),
          }
          : {}),
        updated_at: new Date().toISOString(),
      })
        .eq("id", lockedReceivable.id)
        .eq("gateway_creation_token", attemptToken)
        .eq("gateway_provider", providerCode)
        .eq("gateway_environment", context.environment)
        .eq("gateway_payment_method", context.charge.method)
        .eq("gateway_status", "CREATING")
        .in("status", [...CHECKOUT_MUTABLE_RECEIVABLE_STATUSES])
        .is("gateway_payment_id", null);
      throw error;
    }
  }

  let updatedReceivable: any;
  try {
    const { data: postCreateSnapshot, error: postCreateSnapshotError } =
      await context.admin
        .from("contas_receber")
        .select("*")
        .eq("id", lockedReceivable.id)
        .maybeSingle();
    if (postCreateSnapshotError) throw postCreateSnapshotError;
    if (!postCreateSnapshot) {
      throw new Error("Cobranca nao encontrada apos a criacao no gateway.");
    }
    assertGatewayCreationFence({
      receivable: postCreateSnapshot,
      providerCode,
      environment: context.environment,
      paymentMethod: context.charge.method,
      attemptToken: creationOwnedByThisRequest ? attemptToken : undefined,
      expectedBankSlipOurNumber: gatewayResult.bankSlipOurNumber,
    });

    const atomicEadBanese = isEadBaneseBoletoCheckout(context);
    if (atomicEadBanese) {
      updatedReceivable = await persistEadBaneseCheckoutResult(
        context,
        postCreateSnapshot,
        gatewayResult,
      );
    } else {
      let persistQuery = context.admin
        .from("contas_receber")
        .update({
          ...gatewayReceivableUpdate({
            providerCode,
            environment: context.environment,
            paymentMethod: context.charge.method,
            installments: context.charge.installmentCount,
            result: gatewayResult,
          }),
          gateway_creation_token: null,
          gateway_submission_channel: "API",
          gateway_submission_status: "API_REGISTERED",
        })
        .eq("id", lockedReceivable.id)
        .eq("gateway_provider", providerCode)
        .eq("gateway_environment", context.environment)
        .eq("gateway_payment_method", context.charge.method)
        .eq("gateway_status", "CREATING")
        .in("status", [...CHECKOUT_MUTABLE_RECEIVABLE_STATUSES])
        .is("gateway_payment_id", null);
      persistQuery = applyCheckoutAttemptSnapshot(
        persistQuery,
        postCreateSnapshot,
      );
      const { data, error: updateGatewayError } = await persistQuery.select()
        .maybeSingle();
      if (updateGatewayError) throw updateGatewayError;
      if (!data) {
        throw new Error(
          "Cobranca mudou antes de persistir o titulo criado no gateway.",
        );
      }
      updatedReceivable = data;
    }

    const inscricaoOnline = await repairCheckoutInscricao(
      context,
      updatedReceivable,
      atomicEadBanese,
    );

    if (!atomicEadBanese) {
      await persistGatewayTransaction(context.admin, {
        receivable: updatedReceivable,
        inscricaoOnlineId: inscricaoOnline?.id || null,
        providerCode,
        environment: context.environment,
        paymentMethod: context.charge.method,
        amount: context.charge.value,
        installments: context.charge.installmentCount,
        result: gatewayResult,
      });
    }
    await bindEadCheckoutAttempt(context, updatedReceivable);
  } catch (error) {
    throw markRemotePaymentCreated(error);
  }

  const blockedAfterCreation = blockedEadCheckoutResponse(context);
  if (blockedAfterCreation) return { ...blockedAfterCreation, createdRemotePayment: true };

  return createdEadCheckoutResult(context, updatedReceivable, gatewayResult);
};
