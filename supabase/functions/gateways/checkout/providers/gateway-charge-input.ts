import type { EadCheckoutContext } from "../types.ts";
import { documentForGateway, publicBaseUrl } from "../utils.ts";
import type { GatewayChargeInput } from "../../router.ts";

export const buildGatewayChargeInput = (
  context: EadCheckoutContext,
  receivable: any,
  financialTerms: GatewayChargeInput["financialTerms"] = null,
): GatewayChargeInput => {
  const baseUrl = publicBaseUrl();
  // Only the canonical optional purchase owns this deadline. Never change
  // gateway-wide defaults, an existing registration or another modality.
  const attempt = context.checkoutAttempt;
  const baneseBoleto = context.route.providerCode === "banese_card" &&
    context.charge.method === "BOLETO";
  const optionalPurchase = baneseBoleto && attempt?.action === "CREATE";
  if (optionalPurchase && (!attempt.attemptId || !attempt.receivableId ||
    attempt.attemptId !== receivable?.ead_checkout_attempt_id ||
    attempt.receivableId !== receivable?.id || attempt.matriculaId !== receivable?.matricula_id)) {
    throw new Error("O boleto não corresponde à reserva da compra EAD.");
  }
  return {
    admin: context.admin,
    supabaseUrl: context.supabaseUrl,
    providerCode: context.route.providerCode,
    credentialId: context.route.credentialId,
    environment: context.environment,
    paymentMethod: context.charge.method,
    receivable: optionalPurchase
      ? { ...receivable, quantidadeDiasBaixaDevolucao: 7 }
      : receivable,
    payer: {
      id: context.aluno.id,
      name: context.aluno.nome,
      email: context.aluno.email,
      cpfCnpj: documentForGateway(context.aluno.cpf_cnpj),
      phone: context.aluno.telefone,
      address: context.aluno.endereco,
      number: context.aluno.numero,
      complement: context.aluno.complemento,
      postalCode: context.aluno.cep,
      district: context.aluno.bairro,
      city: context.aluno.cidade,
      state: context.aluno.uf ?? context.aluno.estado,
    },
    amount: context.charge.value,
    description: context.charge.description,
    dueDate: context.charge.dueDate,
    installments: context.charge.installmentCount,
    successUrl: `${baseUrl}/aluno?gateway=success`,
    failureUrl: `${baseUrl}/aluno?gateway=failure`,
    pendingUrl: `${baseUrl}/aluno?gateway=pending`,
    financialTerms,
    // Este builder pertence exclusivamente ao checkout EAD. O opt-in ainda e
    // restrito ao BolePix Banese para nao relaxar nenhum outro adaptador.
    allowPendingBolePix: baneseBoleto,
  };
};
