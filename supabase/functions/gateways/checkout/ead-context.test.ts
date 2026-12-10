import assert from "node:assert/strict";
import {
  buildEadCheckoutContext,
  resolvePaymentGatewayRoute,
} from "./ead-context.ts";

const COURSE_ID = "11111111-1111-4111-8111-111111111111";
const ALUNO_ID = "22222222-2222-4222-8222-222222222222";
const TURMA_ID = "33333333-3333-4333-8333-333333333333";
const MATRICULA_ID = "44444444-4444-4444-8444-444444444444";
const AUTH_USER_ID = "88888888-8888-4888-8888-888888888888";
const RECEIVABLE_ID = "77777777-7777-4777-8777-777777777777";
const ATTEMPT_ID = "99999999-9999-4999-8999-999999999999";
const TOKEN_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const queryResultFor = (
  table: string,
  turmasOverride?: any[],
  providerCode = "banese_card",
) => {
  if (table === "asaas_config") {
    return { environment: "sandbox" };
  }
  if (table === "payment_gateway_runtime_config") {
    return { enabled: true, active_environment: "sandbox" };
  }
  if (table === "cursos") {
    return {
      id: COURSE_ID,
      nome: "Curso de teste",
      modalidade: "EAD",
      valor: 120,
      publicar_site: true,
      status: "ativo",
      financeiro_config: {
        parcelasPadrao: 1,
        metodosRecebimento: { pix: true, boleto: true, cartao: true },
        cartao: { aceitar: true, maxParcelas: 12 },
      },
    };
  }
  if (table === "payment_gateway_routes") {
    return [{
      provider_code: providerCode,
      credential_id: "55555555-5555-4555-8555-555555555555",
      enabled: true,
      environment: "sandbox",
    }];
  }
  if (table === "usuarios_sistema" || table === "ead_checkout_attempts") return null;
  if (table === "parceiros") {
    return { id: ALUNO_ID, auth_user_id: AUTH_USER_ID, tipo: "Aluno", email: "aluno@example.com",
      nome: "Aluno de Teste", cpf_cnpj: "12345678900", endereco: "Rua de Teste",
      cep: "49950-000", bairro: "Centro", cidade: "Japoatã", uf: "SE" };
  }
  if (table === "turmas") {
    return turmasOverride || [{
      id: TURMA_ID,
      nome: "Turma EAD",
      polo_id: "66666666-6666-4666-8666-666666666666",
      vagas_totais: 30,
      qtd_vagas_minima: 0,
      bloquear_matriculas_apos_completar_vagas: true,
      data_inicio_inscricao: null,
      data_fim_inscricao: null,
      matriculas: [],
    }];
  }
  throw new Error(`Tabela inesperada no teste: ${table}`);
};

const createQuery = (
  table: string,
  turmasOverride?: any[],
  providerCode = "banese_card",
) => {
  const value = queryResultFor(table, turmasOverride, providerCode);
  const response = { data: value, error: null };
  const query: any = {
    select: () => query,
    eq: (column: string, value: unknown) => {
      if (table === "parceiros" && column === "auth_user_id") assert.equal(value, AUTH_USER_ID);
      return query;
    },
    neq: () => query,
    ilike: () => query,
    limit: () => query,
    order: () => query,
    maybeSingle: async () => response,
    then: (
      resolve: (result: typeof response) => unknown,
      reject: (error: unknown) => unknown,
    ) => Promise.resolve(response).then(resolve, reject),
  };
  return query;
};

const buildRuntime = (
  turmasOverride?: any[],
  providerCode = "banese_card",
  paymentMethod = "BOLETO",
  installments = 1,
) => ({
  admin: {
    from: (table: string) => createQuery(table, turmasOverride, providerCode),
    rpc: async (name: string, payload: any) => {
      if (name === "portal_identidade_institucional_acesso_liberado") return { data: false, error: null };
      assert.equal(name, "ead_prepare_checkout_attempt");
      return { data: { action: "CREATE", matriculaId: MATRICULA_ID, attemptId: ATTEMPT_ID,
        receivableId: RECEIVABLE_ID, inscricaoId: ALUNO_ID, creationToken: TOKEN_ID,
        receivable: { id: RECEIVABLE_ID, matricula_id: MATRICULA_ID, ead_checkout_attempt_id: ATTEMPT_ID,
          gateway_status: "CREATING", gateway_creation_token: TOKEN_ID,
          valor: payload.p_amount, data_vencimento: payload.p_due_date, descricao: payload.p_description } }, error: null };
    },
    auth: {
      getUser: async () => ({
        data: { user: { id: AUTH_USER_ID, email: "aluno@example.com" } },
        error: null,
      }),
    },
  },
  req: new Request("https://example.com/checkout", {
    method: "POST",
    headers: { Authorization: "Bearer test-token" },
  }),
  body: {
    courseId: COURSE_ID,
    eadPaymentMethod: paymentMethod,
    eadInstallments: installments,
  },
});

Deno.test("cupom não usa fallback de gestor para comprar em nome de outro aluno", async () => {
  const runtime: any = buildRuntime();
  runtime.body.couponCode = "CUPOM50";
  runtime.body.alunoId = "77777777-7777-4777-8777-777777777777";
  let mutations = 0;
  runtime.admin.rpc = async (name: string) => {
    if (name === "portal_identidade_institucional_acesso_liberado") return { data: false, error: null };
    mutations += 1;
    throw new Error("Mutação inesperada");
  };
  await assert.rejects(() => buildEadCheckoutContext(runtime), /próprio aluno autenticado/);
  assert.equal(mutations, 0);
});

Deno.test("cupom fora de EAD é recusado antes de rotas, financeiro ou emissão", async () => {
  for (const modalidade of ["LIVRE", "TECNICO", "ESPECIALIZACAO", "SUPERIOR", ""]) {
    const runtime: any = buildRuntime();
    runtime.body.couponCode = "MANUAL12";
    const reads: string[] = [];
    runtime.admin.from = (table: string) => {
      reads.push(table);
      assert.equal(table, "cursos", "Nenhuma rota ou configuração financeira deve ser consultada");
      const query = createQuery(table);
      query.maybeSingle = async () => ({ data: { ...queryResultFor(table), modalidade }, error: null });
      return query;
    };
    runtime.admin.rpc = () => { throw new Error("Não deve haver mutação financeira"); };
    await assert.rejects(() => buildEadCheckoutContext(runtime), /somente para cursos EAD/);
    assert.deepEqual(reads, ["cursos"]);
  }
});

Deno.test("checkout EAD usa a rota Banese de boleto explicitamente", async () => {
  const context = await buildEadCheckoutContext(buildRuntime() as any);

  assert.ok(context);
  assert.equal(context.route.providerCode, "banese_card");
  assert.equal(context.charge.method, "BOLETO");
  assert.equal(context.charge.installmentCount, 1);
  assert.equal(context.charge.value, 120);
  assert.equal(context.charge.feeValue, 0);
  assert.equal(context.charge.netValue, 120);
});

Deno.test("titulo existente ignora janela e vagas sem recalcular seus termos", async () => {
  const runtime = buildRuntime() as any;
  runtime.body.alunoId = ALUNO_ID;
  runtime.body.turmaId = TURMA_ID;
  runtime.body.presentation = "PIX";
  let rpcCalls = 0;
  runtime.admin.rpc = async () => {
    rpcCalls += 1;
    return { data: { action: "AWAITING_CONFIRMATION", matriculaId: MATRICULA_ID, attemptId: ATTEMPT_ID,
      receivableId: RECEIVABLE_ID, inscricaoId: ALUNO_ID, creationToken: null,
      receivable: { id: RECEIVABLE_ID, matricula_id: MATRICULA_ID, ead_checkout_attempt_id: ATTEMPT_ID,
        valor: 89.9, data_vencimento: "2026-06-10", descricao: "Inscricao EAD contratada" } }, error: null };
  };
  const context = await buildEadCheckoutContext(runtime, {
    receivableId: "77777777-7777-4777-8777-777777777777",
    alunoId: ALUNO_ID,
    courseId: COURSE_ID,
    turmaId: TURMA_ID,
    aluno: {
      id: ALUNO_ID,
      tipo: "Aluno",
      email: "multiacesso@example.com",
    },
    receivable: {
      gateway_provider: "banese_card",
      gateway_submission_status: "API_AMBIGUOUS",
      gateway_status: "CREATING",
      valor: 89.9,
      data_vencimento: "2026-06-10",
      descricao: "Inscricao EAD contratada",
    },
    turma: {
      id: TURMA_ID,
      curso_id: COURSE_ID,
      polo_id: "66666666-6666-4666-8666-666666666666",
      status: "ENCERRADA",
      vagas_totais: 1,
      matriculas: [{ status: "ATIVO" }],
    },
    matricula: {
      id: MATRICULA_ID,
      aluno_id: ALUNO_ID,
      turma_id: TURMA_ID,
    },
  });

  assert.ok(context);
  assert.equal(context.turma.status, "ENCERRADA");
  assert.equal(context.aluno.email, "multiacesso@example.com");
  assert.equal(context.charge.value, 89.9);
  assert.equal(context.charge.dueDate, "2026-06-10");
  assert.equal(context.charge.description, "Inscricao EAD contratada");
  assert.equal(rpcCalls, 1);
  assert.equal(context.checkoutAttempt?.action, "AWAITING_CONFIRMATION");
});

Deno.test("novo BolePix com cadastro incompleto não reserva cobrança", async () => {
  const runtime = buildRuntime() as any;
  runtime.body.alunoId = ALUNO_ID;
  runtime.body.turmaId = TURMA_ID;
  runtime.body.presentation = "PIX";
  let rpcCalls = 0;
  runtime.admin.rpc = async () => {
    rpcCalls += 1;
    return { data: { action: "AWAITING_CONFIRMATION", matriculaId: MATRICULA_ID, attemptId: ATTEMPT_ID,
      receivableId: RECEIVABLE_ID, inscricaoId: ALUNO_ID, creationToken: null,
      receivable: { id: RECEIVABLE_ID, matricula_id: MATRICULA_ID, ead_checkout_attempt_id: ATTEMPT_ID,
        valor: 89.9, data_vencimento: "2026-06-10", descricao: "Inscricao EAD contratada" } }, error: null };
  };
  await assert.rejects(() => buildEadCheckoutContext(runtime, {
    receivableId: "77777777-7777-4777-8777-777777777777",
    alunoId: ALUNO_ID,
    courseId: COURSE_ID,
    turmaId: TURMA_ID,
    aluno: {
      id: ALUNO_ID,
      tipo: "Aluno",
      email: "multiacesso@example.com",
    },
    receivable: {
      valor: 89.9,
      data_vencimento: "2026-06-10",
      descricao: "Inscricao EAD contratada",
    },
    turma: {
      id: TURMA_ID,
      curso_id: COURSE_ID,
      polo_id: "66666666-6666-4666-8666-666666666666",
      status: "ENCERRADA",
      vagas_totais: 1,
      matriculas: [{ status: "ATIVO" }],
    },
    matricula: {
      id: MATRICULA_ID,
      aluno_id: ALUNO_ID,
      turma_id: TURMA_ID,
    },
  }), /Complete seu cadastro/);
  assert.equal(rpcCalls, 0);
});

Deno.test("rota Asaas antiga falha fechada para nova cobranca", async () => {
  const runtime = buildRuntime(undefined, "asaas") as any;
  await assert.rejects(
    () => buildEadCheckoutContext(runtime),
    /Asaas foi desativado para novas cobrancas/i,
  );
});

Deno.test("usuario comum nao gera checkout em nome de outro aluno", async () => {
  const runtime = buildRuntime() as any;
  runtime.body.alunoId = "77777777-7777-4777-8777-777777777777";
  await assert.rejects(
    () => buildEadCheckoutContext(runtime),
    /Acesso institucional bloqueado/i,
  );
});

Deno.test("rota Mercado Pago antiga e habilitada falha fechada no runtime", async () => {
  const runtime = buildRuntime(
    undefined,
    "mercado_pago",
    "CREDIT_CARD",
    3,
  ) as any;
  await assert.rejects(
    () =>
      resolvePaymentGatewayRoute(
        runtime.admin,
        "EAD",
        "CREDIT_CARD",
        "sandbox",
      ),
    /Checkout Transparente via Orders/i,
  );
});

Deno.test("quantidade minima de vagas nao bloqueia novas matriculas EAD", async () => {
  const context = await buildEadCheckoutContext(buildRuntime([{
    id: TURMA_ID,
    nome: "Turma EAD",
    polo_id: "66666666-6666-4666-8666-666666666666",
    vagas_totais: 30,
    qtd_vagas_minima: 1,
    bloquear_matriculas_apos_completar_vagas: true,
    data_inicio_inscricao: null,
    data_fim_inscricao: null,
    matriculas: [{ status: "ATIVO" }],
  }]) as any);

  assert.ok(context);
  assert.equal(context.turma.id, TURMA_ID);
});

Deno.test("quantidade total de vagas bloqueia novas matriculas EAD", async () => {
  await assert.rejects(
    () =>
      buildEadCheckoutContext(buildRuntime([{
        id: TURMA_ID,
        nome: "Turma EAD",
        polo_id: "66666666-6666-4666-8666-666666666666",
        vagas_totais: 1,
        qtd_vagas_minima: 0,
        bloquear_matriculas_apos_completar_vagas: true,
        data_inicio_inscricao: null,
        data_fim_inscricao: null,
        matriculas: [{ status: "ATIVO" }],
      }]) as any),
    Error,
    "Nao ha turma EAD aberta para este curso no momento.",
  );
});

Deno.test("recompra reutiliza a reserva do próprio aluno sem ocupar outra vaga", async () => {
  const context = await buildEadCheckoutContext(buildRuntime([{
    id: TURMA_ID, nome: "Turma EAD", vagas_totais: 1,
    bloquear_matriculas_apos_completar_vagas: true,
    matriculas: [{ status: "PENDENTE", aluno_id: ALUNO_ID }],
  }]) as any);
  assert.equal(context?.matricula.id, MATRICULA_ID);
  assert.equal(context?.checkoutAttempt?.receivableId, RECEIVABLE_ID);
});

Deno.test("compra nova do catálogo mostra endereço faltante antes da reserva", async () => {
  const runtime = buildRuntime() as any;
  runtime.admin.from = (table: string) => {
    const query = createQuery(table);
    if (table === "parceiros") query.maybeSingle = async () => ({
      data: { ...queryResultFor(table), endereco: "", cep: "", bairro: "" },
      error: null,
    });
    return query;
  };
  let reserved = false;
  runtime.admin.rpc = async () => { reserved = true; return { data: null, error: null }; };
  await assert.rejects(() => buildEadCheckoutContext(runtime), /rua, CEP válido, bairro/);
  assert.equal(reserved, false);
});
