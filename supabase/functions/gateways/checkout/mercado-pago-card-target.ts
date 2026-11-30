import { getCredential } from "../api/credentials.ts";
import { resolveGatewayIssuer } from "../router-adapter-runtime.ts";
import {
  cardPayerEmail,
  MERCADO_PAGO_CARD_MAX_INSTALLMENTS,
  MercadoPagoCardCheckoutError,
  verifyMercadoPagoCardAccount,
} from "../mercado-pago/orders/client.ts";
import { getAvailableTurma, resolveGatewayEnvironment, resolvePaymentGatewayRoute } from "./ead-context.ts";
import type { CheckoutRuntime } from "./types.ts";
import { UUID_RE } from "./utils.ts";

const notFound = () => new MercadoPagoCardCheckoutError(
  "Cobrança ou curso indisponível para este aluno.", 404, "card_target_unavailable",
);

export async function loadMercadoPagoCardAluno(runtime: CheckoutRuntime) {
  const bearer = runtime.req.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!bearer) throw new MercadoPagoCardCheckoutError("Entre como aluno para usar cartão.", 401, "card_student_auth_required");
  const { data, error } = await runtime.admin.auth.getUser(bearer);
  const userId = String(data?.user?.id ?? "");
  if (error || !UUID_RE.test(userId)) {
    throw new MercadoPagoCardCheckoutError("Sessão de aluno inválida.", 401, "card_student_auth_required");
  }
  const { data: aluno, error: alunoError } = await runtime.admin.from("parceiros")
    .select("id, email, auth_user_id, status").eq("auth_user_id", userId).eq("tipo", "Aluno").maybeSingle();
  if (alunoError || !aluno?.id || String(aluno.status).toUpperCase() !== "ATIVO") throw notFound();
  return { ...aluno, userId };
}

export function mercadoPagoCardInstallmentTerms(input: {
  modality: string;
  courseFinance: any;
  turmaPolicy: any;
  receivableType?: string;
}) {
  const { modality, courseFinance, turmaPolicy, receivableType } = input;
  const card = courseFinance?.cartao;
  const isEad = modality === "EAD";
  const isEnrollmentFee = modality === "TECNICO" && ["MATRICULA", "REMATRICULA"].includes(receivableType ?? "");
  const enabled = isEad
    ? courseFinance?.metodosRecebimento?.cartao === true && card?.aceitar === true
    : turmaPolicy?.habilitado === true;
  const limit = Number(isEad ? card?.maxParcelas
    : isEnrollmentFee ? turmaPolicy?.max_parcelas_matricula : turmaPolicy?.max_parcelas_mensalidade);
  const passInstallmentCost = isEad ? card?.repassarCustoParcelamento === true : turmaPolicy?.repassar_juros === true;
  const maxInstallments = passInstallmentCost && Number.isInteger(limit) && limit > 0
    ? Math.min(MERCADO_PAGO_CARD_MAX_INSTALLMENTS, limit) : 1;
  return { enabled, passInstallmentCost, maxInstallments };
}

const loadCourse = async (runtime: CheckoutRuntime, id: string) => {
  const { data, error } = await runtime.admin.from("cursos")
    .select("id,nome,modalidade,valor,publicar_site,status,financeiro_config").eq("id", id).maybeSingle();
  if (error || !data?.id) throw notFound();
  return data;
};

async function loadOwnedReceivable(runtime: CheckoutRuntime, aluno: any, id: string) {
  const { data: receivable, error } = await runtime.admin.from("contas_receber")
    .select("id, matricula_id, turma_id, valor, tipo_lancamento, gateway_environment, gateway_issuer_polo_id")
    .eq("id", id).eq("cliente_id", aluno.id).maybeSingle();
  if (error || !receivable?.matricula_id) throw notFound();
  const { data: eligible, error: eligibilityError } = await runtime.admin.rpc("mercado_pago_card_receivable_eligible", {
    p_receivable_id: id, p_user_id: aluno.userId,
  });
  if (eligibilityError) throw notFound();
  if (eligible !== true) throw new MercadoPagoCardCheckoutError(
    "As condições deste título ainda não permitem cartão. Confira os meios disponíveis no Financeiro.",
    409, "card_receivable_requires_review",
  );
  const { data: matricula, error: matriculaError } = await runtime.admin.from("matriculas").select("id,aluno_id,turma_id")
    .eq("id", receivable.matricula_id).eq("aluno_id", aluno.id).maybeSingle();
  if (matriculaError || !matricula || (receivable.turma_id && receivable.turma_id !== matricula.turma_id)) throw notFound();
  const { data: turma, error: turmaError } = await runtime.admin.from("turmas").select("id,curso_id,polo_id")
    .eq("id", matricula.turma_id).maybeSingle();
  if (turmaError || !turma) throw notFound();
  return { receivable, turma, course: await loadCourse(runtime, turma.curso_id) };
}

export async function resolveMercadoPagoCardTarget(runtime: CheckoutRuntime, aluno: any) {
  const { receivableId, courseId, turmaId } = runtime.body;
  if ([receivableId, courseId, turmaId].some(value => value !== undefined && (typeof value !== "string" || !UUID_RE.test(value))) ||
    (!receivableId && !courseId) || (receivableId && (courseId || turmaId))) {
    throw new MercadoPagoCardCheckoutError("Informe um curso ou uma cobrança para pagar com cartão.", 400, "invalid_card_target");
  }
  if (typeof receivableId === "string") return loadOwnedReceivable(runtime, aluno, receivableId);
  const course = await loadCourse(runtime, String(courseId));
  if (course.modalidade !== "EAD" || course.publicar_site !== true || String(course.status).toUpperCase() !== "ATIVO") throw notFound();
  let query = runtime.admin.from("turmas").select(
    "id,curso_id,polo_id,vagas_totais,bloquear_matriculas_apos_completar_vagas,data_inicio_inscricao,data_fim_inscricao,matriculas(status,aluno_id)",
  ).eq("curso_id", course.id).eq("status", "EM_ANDAMENTO");
  if (turmaId) query = query.eq("id", turmaId);
  const { data: turmas, error } = await query.order("data_inicio", { ascending: true });
  const turma = getAvailableTurma(turmas || [], aluno.id);
  if (error || !turma) throw notFound();
  return { receivable: null, turma, course };
}

export async function loadMercadoPagoCardTerms(runtime: CheckoutRuntime, aluno: any) {
  const target = await resolveMercadoPagoCardTarget(runtime, aluno);
  const modality = String(target.course.modalidade);
  if (!["EAD", "TECNICO", "LIVRE", "ESPECIALIZACAO"].includes(modality)) throw notFound();
  const amount = Number(target.receivable?.valor ?? target.course.valor);
  if (!Number.isSafeInteger(Math.round(amount * 100)) || amount <= 0 || Math.abs(amount * 100 - Math.round(amount * 100)) > 0.000001) throw notFound();

  let turmaPolicy = null;
  if (modality !== "EAD") {
    const { data, error } = await runtime.admin.from("turmas_checkout_cartao_config").select(
      "habilitado,max_parcelas_matricula,max_parcelas_mensalidade,repassar_juros",
    ).eq("turma_id", target.turma.id).maybeSingle();
    if (error) throw notFound();
    turmaPolicy = data;
  }
  const terms = mercadoPagoCardInstallmentTerms({
    modality, courseFinance: target.course.financeiro_config, turmaPolicy, receivableType: target.receivable?.tipo_lancamento,
  });
  if (!terms.enabled) throw new MercadoPagoCardCheckoutError("Cartão indisponível para esta cobrança.", 409, "card_policy_unavailable");
  const email = cardPayerEmail(aluno.email);

  const { environment, route, issuer } = await (async () => {
    try {
      const environment = await resolveGatewayEnvironment(runtime.admin);
      const { route } = await resolvePaymentGatewayRoute(runtime.admin, modality, "CREDIT_CARD", environment);
      if (route.providerCode !== "mercado_pago" || !route.credentialId) throw new Error("missing card route");
      const issuer = await resolveGatewayIssuer(runtime.admin);
      return { environment, route, issuer };
    } catch {
      throw new MercadoPagoCardCheckoutError("A rota de cartão deste curso está indisponível.", 409, "card_route_unavailable");
    }
  })();

  const credential = await getCredential(runtime.admin, "mercado_pago", environment);
  if (!credential?.updated_at || credential.id !== route.credentialId) {
    throw new MercadoPagoCardCheckoutError("A credencial configurada da rota de cartão está indisponível.", 409, "card_credential_unavailable");
  }
  if (modality === "TECNICO" && (target.receivable?.gateway_environment !== environment ||
    target.receivable.gateway_issuer_polo_id !== issuer.id)) {
    throw new MercadoPagoCardCheckoutError("O emissor ou o ambiente do boleto não corresponde à rota selecionada.", 409, "card_route_unavailable");
  }
  if (modality === "TECNICO" && environment === "production") {
    const workerToken = Deno.env.get("MERCADO_PAGO_ORDERS_WORKER_TOKEN") || "";
    if (workerToken.length < 32) throw new MercadoPagoCardCheckoutError(
      "A conciliação do boleto técnico está indisponível.", 409, "card_banese_worker_unavailable",
    );
    const tokenDigest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(workerToken))),
      byte => byte.toString(16).padStart(2, "0")).join("");
    const { data: ready, error } = await runtime.admin.rpc("mercado_pago_technical_card_worker_ready", {
      p_origin: new URL(runtime.supabaseUrl).origin, p_token_digest: tokenDigest,
    });
    if (error || ready !== true) throw new MercadoPagoCardCheckoutError(
      "A conciliação do boleto técnico está indisponível.", 409, "card_banese_worker_unavailable",
    );
  }
  const account = await verifyMercadoPagoCardAccount({ admin: runtime.admin, environment, credential });
  return {
    ...target, amount, email, environment, credentialId: credential.id, credentialUpdatedAt: credential.updated_at,
    issuerId: issuer.id, modality, account,
    maxInstallments: terms.maxInstallments, passInstallmentCost: terms.passInstallmentCost,
  };
}
