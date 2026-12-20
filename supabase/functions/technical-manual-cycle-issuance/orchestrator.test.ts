import assert from "node:assert/strict";
import {
  IssuanceHttpError,
  parseCycleContext,
  type ManualCycleContext,
  type ManualCycleIssuanceRequest,
} from "./contract.ts";
import {
  type ManualCycleIssuanceDependencies,
  runManualCycleIssuance,
} from "./orchestrator.ts";

const request: ManualCycleIssuanceRequest = {
  action: "generate",
  matriculaId: "11111111-1111-4111-8111-111111111111",
  cicloNumero: 2,
  primeiroVencimento: "2026-09-15",
  requestId: "22222222-2222-4222-8222-222222222222",
  expectedRegraFingerprint: "a".repeat(64),
  expectedPoliticaFingerprint: "b".repeat(64),
  expectedCronogramaFingerprint: "c".repeat(64),
};

const receivables = Array.from({ length: 13 }, (_, index) => ({
  id: `33333333-3333-4333-8333-${String(index + 1).padStart(12, "0")}`,
  chave: index === 0 ? "ciclo-1-rematricula" : `ciclo-2-parc-${index}`,
  tipo: index === 0 ? "REMATRICULA" as const : "PARCELA" as const,
  numero: index,
  descricao: index === 0 ? "Rematrícula" : `Mensalidade ${index}/12`,
  valor: index === 0 ? "100.00" : "279.90",
  vencimento: `2026-${String(Math.min(index + 9, 12)).padStart(2, "0")}-15`,
  status: "PENDENTE",
  emissaoBanese: "PENDENTE",
}));

const contextAt = (issued: number): ManualCycleContext => ({
  requestId: request.requestId!,
  replayed: false,
  matriculaId: request.matriculaId,
  turmaId: "44444444-4444-4444-8444-444444444444",
  poloId: "55555555-5555-4555-8555-555555555555",
  ciclo: {
    numero: 2,
    cicloNumero: 2,
    status: issued === 13 ? "EMITIDO_BANESE" : "EMISSAO_PARCIAL",
    quantidadeItens: 13,
    total: "3458.80",
    emitidosBanese: issued,
    pendentesEmissao: 13 - issued,
    emRevisao: 0,
    recebiveis: receivables.map((item, index) => ({
      ...item,
      emissaoBanese: index < issued ? "EMITIDO" : "PENDENTE",
    })),
  },
  cicloManual: {
    cicloGerado: {
      numero: 2,
      quantidadeItens: 13,
      emitidosBanese: issued,
      pendentesEmissao: 13 - issued,
      emRevisao: 0,
    },
  },
});

const revisionItems = (context: ManualCycleContext) => context.ciclo.recebiveis.map((item) => ({
  chave: item.chave, valor: item.valor, vencimento: item.vencimento,
  descontoPontualidade: '0', jurosAtrasoPercentual: '0', multaAtrasoPercentual: '0',
}));

const dependenciesAt = (input: {
  initial: number;
  failAt?: number;
}) => {
  let issued = input.initial;
  let calls = 0;
  const dependencies: ManualCycleIssuanceDependencies = {
    preflight: () => Promise.resolve(),
    prepare: () => Promise.resolve(contextAt(issued)),
    resume: () => Promise.resolve(contextAt(issued)),
    reload: () => Promise.resolve(contextAt(issued)),
    issueReceivable: () => {
      calls += 1;
      if (input.failAt === calls) {
        return Promise.reject(new Error("falha simulada sem novo POST"));
      }
      issued += 1;
      return Promise.resolve();
    },
  };
  return { dependencies, issued: () => issued, calls: () => calls };
};

Deno.test("uma confirmação emite sequencialmente os 13 títulos", async () => {
  const scenario = dependenciesAt({ initial: 0 });
  const result = await runManualCycleIssuance(request, scenario.dependencies);
  assert.equal(result.ciclo.status, "EMITIDO_BANESE");
  assert.equal(result.ciclo.emitidosBanese, 13);
  assert.equal(scenario.calls(), 13);
});

Deno.test("replay completo não tenta emitir nenhum título novamente", async () => {
  const scenario = dependenciesAt({ initial: 13 });
  const result = await runManualCycleIssuance(request, scenario.dependencies);
  assert.equal(result.ciclo.emitidosBanese, 13);
  assert.equal(scenario.calls(), 0);
});

Deno.test("título já emitido continua reconciliável quando fica vencido", async () => {
  const overdue = contextAt(13);
  overdue.ciclo.recebiveis[0].status = "VENCIDO";
  const dependencies: ManualCycleIssuanceDependencies = {
    preflight: () => Promise.resolve(),
    prepare: () => Promise.resolve(overdue),
    resume: () => Promise.resolve(overdue),
    reload: () => Promise.resolve(overdue),
    issueReceivable: () => Promise.resolve(),
  };
  const result = await runManualCycleIssuance(
    { ...request, action: "resume", requestId: null },
    dependencies,
  );
  assert.equal(result.ciclo.emitidosBanese, 13);
  assert.equal(result.ciclo.recebiveis[0].status, "VENCIDO");
});

Deno.test("falha parcial devolve progresso e resume apenas os itens restantes", async () => {
  const interrupted = dependenciesAt({ initial: 0, failAt: 6 });
  await assert.rejects(
    () => runManualCycleIssuance(request, interrupted.dependencies),
    (error: unknown) => {
      assert.ok(error instanceof IssuanceHttpError);
      assert.equal(error.status, 409);
      assert.equal(error.progress?.emitidosBanese, 5);
      return true;
    },
  );
  const resumed = dependenciesAt({ initial: interrupted.issued() });
  const result = await runManualCycleIssuance(
    { ...request, action: "resume", requestId: null },
    resumed.dependencies,
  );
  assert.equal(resumed.calls(), 8);
  assert.equal(result.ciclo.emitidosBanese, 13);
  assert.equal(result.replayed, true);
});

Deno.test("falha PostgREST estruturada nunca vira object Object", async () => {
  const scenario = dependenciesAt({ initial: 0 });
  scenario.dependencies.issueReceivable = () =>
    Promise.reject({
      code: "42703",
      message: "Cadastro do pagador incompatível.",
    });
  await assert.rejects(
    () => runManualCycleIssuance(request, scenario.dependencies),
    (error: unknown) => {
      assert.ok(error instanceof IssuanceHttpError);
      assert.match(error.message, /Cadastro do pagador incompatível/);
      assert.match(error.message, /42703/);
      assert.doesNotMatch(error.message, /\[object Object\]/);
      return true;
    },
  );
});

Deno.test("revisão manual não dispara emissão nem bloqueia os itens retomáveis", async () => {
  const initial = contextAt(0);
  initial.ciclo.recebiveis[0].emissaoBanese = "REVISAO_MANUAL";
  initial.ciclo.pendentesEmissao = 12;
  initial.ciclo.emRevisao = 1;
  const finalContext = contextAt(13);
  finalContext.ciclo.status = "EMISSAO_EM_REVISAO";
  finalContext.ciclo.emitidosBanese = 12;
  finalContext.ciclo.pendentesEmissao = 0;
  finalContext.ciclo.emRevisao = 1;
  finalContext.ciclo.recebiveis = initial.ciclo.recebiveis.map((
    item,
    index,
  ) => ({
    ...item,
    emissaoBanese: index === 0 ? "REVISAO_MANUAL" : "EMITIDO",
  }));
  const calls: string[] = [];
  const dependencies: ManualCycleIssuanceDependencies = {
    preflight: () => Promise.resolve(),
    prepare: () => Promise.resolve(initial),
    resume: () => Promise.resolve(initial),
    reload: () => Promise.resolve(finalContext),
    issueReceivable: (_context, receivableId) => {
      calls.push(receivableId);
      return Promise.resolve();
    },
  };

  await assert.rejects(
    () =>
      runManualCycleIssuance(
        { ...request, action: "resume", requestId: null },
        dependencies,
      ),
    (error: unknown) => {
      assert.ok(error instanceof IssuanceHttpError);
      assert.equal(error.code, "CYCLE_ISSUANCE_INCOMPLETE");
      assert.equal(error.progress?.emRevisao, 1);
      return true;
    },
  );
  assert.equal(calls.length, 12);
  assert.ok(!calls.includes(initial.ciclo.recebiveis[0].id));
});

Deno.test("ciclo 1 sem boleto de matrícula emite apenas as 12 mensalidades", async () => {
  let calls = 0;
  const context = () => {
    const value = contextAt(0);
    value.ciclo.numero = 1;
    value.ciclo.cicloNumero = 1;
    value.ciclo.quantidadeItens = 12;
    value.ciclo.emitidosBanese = calls;
    value.ciclo.pendentesEmissao = 12 - calls;
    value.ciclo.recebiveis = receivables.slice(1).map((item, index) => ({
      ...item, chave: `ciclo-1-parc-${index + 1}`, emissaoBanese: index < calls ? "EMITIDO" : "PENDENTE",
    }));
    return value;
  };
  const dependencies: ManualCycleIssuanceDependencies = {
    preflight: () => Promise.resolve(), prepare: () => Promise.resolve(context()),
    resume: () => Promise.resolve(context()), reload: () => Promise.resolve(context()),
    issueReceivable: () => { calls += 1; return Promise.resolve(); },
  };
  const result = await runManualCycleIssuance({
    ...request, cicloNumero: 1, revisao: { emitirMatricula: false, itens: revisionItems(context()) },
  }, dependencies);
  assert.equal(result.ciclo.emitidosBanese, 12);
  assert.equal(calls, 12);
  assert.equal(result.ciclo.recebiveis.some((item) => item.tipo === "MATRICULA"), false);
});

Deno.test("quantidade 12 não mascara mensalidade faltante ou repetida", async () => {
  let emitted = false;
  const incomplete = contextAt(0);
  incomplete.ciclo.quantidadeItens = 12;
  incomplete.ciclo.pendentesEmissao = 12;
  incomplete.ciclo.recebiveis = incomplete.ciclo.recebiveis.slice(0, 12);
  const dependencies: ManualCycleIssuanceDependencies = {
    preflight: () => Promise.resolve(), prepare: () => Promise.resolve(incomplete),
    resume: () => Promise.resolve(incomplete), reload: () => Promise.resolve(incomplete),
    issueReceivable: () => { emitted = true; return Promise.resolve(); },
  };
  await assert.rejects(() => runManualCycleIssuance({ ...request,
    revisao: { emitirMatricula: true, itens: revisionItems(contextAt(0)) },
  }, dependencies), /cobranças revisadas/);
  assert.equal(emitted, false);
});

Deno.test("retomada reconhece boleto pago com emissão histórica comprovada sem novo POST", async () => {
  const paid = contextAt(13);
  paid.ciclo.recebiveis[0].status = "PAGO";
  paid.ciclo.recebiveis[0].emissaoHistoricaComprovada = true;
  let calls = 0;
  const dependencies: ManualCycleIssuanceDependencies = {
    preflight: () => Promise.resolve(), prepare: () => Promise.resolve(paid),
    resume: () => Promise.resolve(paid), reload: () => Promise.resolve(paid),
    issueReceivable: () => { calls += 1; return Promise.resolve(); },
  };
  const result = await runManualCycleIssuance({ ...request, action: "resume" }, dependencies);
  assert.equal(result.ciclo.emitidosBanese, 13);
  assert.equal(result.ciclo.recebiveis[0].emissaoHistoricaComprovada, true);
  assert.equal(calls, 0);
});

Deno.test("pago sem prova, revisão e cancelado interrompem antes de qualquer emissão", async () => {
  for (const patch of [
    { status: "PAGO", emissaoBanese: "EMITIDO", emissaoHistoricaComprovada: false },
    { status: "PAGO", emissaoBanese: "REVISAO_MANUAL", emissaoHistoricaComprovada: true },
    { status: "CANCELADO", emissaoBanese: "EMITIDO", emissaoHistoricaComprovada: true },
  ]) {
    const invalid = contextAt(1);
    Object.assign(invalid.ciclo.recebiveis[0], patch);
    let calls = 0;
    const dependencies: ManualCycleIssuanceDependencies = {
      preflight: () => Promise.resolve(), prepare: () => Promise.resolve(invalid),
      resume: () => Promise.resolve(invalid), reload: () => Promise.resolve(invalid),
      issueReceivable: () => { calls += 1; return Promise.resolve(); },
    };
    await assert.rejects(() => runManualCycleIssuance({ ...request, action: "resume" }, dependencies), /cobranças revisadas/);
    assert.equal(calls, 0);
  }
});

const localEnrollmentContext = (issued: number, localStatus = "PENDENTE") => {
  const context = contextAt(0);
  Object.assign(context.ciclo, {
    numero: 1, cicloNumero: 1, quantidadeBancaria: 12, quantidadeLocal: 1,
    emitidosBanese: issued, pendentesEmissao: 12 - issued,
  });
  context.ciclo.recebiveis = context.ciclo.recebiveis.map((item, index) => ({
    ...item, tipo: index === 0 ? "MATRICULA" : "PARCELA",
    chave: index === 0 ? "ciclo-1-matricula" : `ciclo-1-parc-${index}`,
    destinoCobranca: index === 0 ? "LOCAL" : "BANESE",
    localSemBoletoComprovado: index === 0,
    status: index === 0 ? localStatus : "PENDENTE",
    emissaoBanese: index === 0 ? "NAO_APLICAVEL" : index <= issued ? "EMITIDO" : "PENDENTE",
  }));
  return context;
};

Deno.test("conflito de autorização mantém código específico e progresso sem continuar emissão", async () => {
  for (const code of [
    "CYCLE_AUTHORIZATION_FINGERPRINT_MISMATCH",
    "CYCLE_AUTHORIZATION_CONTEXT_MISMATCH",
  ]) {
    const scenario = dependenciesAt({ initial: 3 });
    let attempts = 0;
    scenario.dependencies.issueReceivable = () => {
      attempts += 1;
      return Promise.reject({ code: "PT422", details: code, message: "diagnóstico SQL" });
    };
    await assert.rejects(
      () => runManualCycleIssuance({ ...request, action: "resume" }, scenario.dependencies),
      (error: unknown) => {
        assert.ok(error instanceof IssuanceHttpError);
        assert.equal(error.status, 409);
        assert.equal(error.code, code);
        assert.equal(error.progress?.emitidosBanese, 3);
        assert.equal(error.progress?.pendentesEmissao, 10);
        assert.match(error.message, /revisão/);
        return true;
      },
    );
    assert.equal(attempts, 1);
  }
});

const localRequest: ManualCycleIssuanceRequest = {
  ...request, cicloNumero: 1,
  revisao: { emitirMatricula: false, modoMatricula: "REGISTRO_SEM_BOLETO", itens: revisionItems(localEnrollmentContext(0)) },
};

Deno.test("matrícula local cria treze recebíveis e emite somente doze boletos", async () => {
  let issued = 0;
  const calls: string[] = [];
  const load = () => Promise.resolve(localEnrollmentContext(issued));
  const dependencies: ManualCycleIssuanceDependencies = {
    preflight: () => Promise.resolve(), prepare: load, resume: load, reload: load,
    issueReceivable: (_context, id) => { calls.push(id); issued += 1; return Promise.resolve(); },
  };
  const result = await runManualCycleIssuance(localRequest, dependencies);
  assert.equal(result.ciclo.quantidadeItens, 13);
  assert.equal(result.ciclo.quantidadeBancaria, 12);
  assert.equal(result.ciclo.quantidadeLocal, 1);
  assert.equal(result.ciclo.emitidosBanese, 12);
  assert.equal(result.ciclo.recebiveis[0].emissaoBanese, "NAO_APLICAVEL");
  assert.equal(result.ciclo.recebiveis[0].status, "PENDENTE");
  assert.equal(calls.length, 12);
  assert.ok(!calls.includes(result.ciclo.recebiveis[0].id));
});

Deno.test("retomada e replay ignoram matrícula local pendente ou baixada manualmente", async () => {
  for (const initial of [4, 12]) for (const localStatus of ["PENDENTE", "VENCIDO", "PAGO"]) {
    let issued = initial;
    let calls = 0;
    const load = () => Promise.resolve(localEnrollmentContext(issued, localStatus));
    const dependencies: ManualCycleIssuanceDependencies = {
      preflight: () => Promise.resolve(), prepare: load, resume: load, reload: load,
      issueReceivable: (_context, id) => {
        assert.notEqual(id, receivables[0].id);
        calls += 1; issued += 1; return Promise.resolve();
      },
    };
    const result = await runManualCycleIssuance({ ...localRequest, action: "resume" }, dependencies);
    assert.equal(calls, 12 - initial);
    assert.equal(result.ciclo.emitidosBanese, 12);
    assert.equal(result.ciclo.recebiveis[0].status, localStatus);
    assert.notEqual(result.ciclo.recebiveis[0].emissaoHistoricaComprovada, true);
  }
});

Deno.test("registro local sem prova ou fora da matrícula C1 bloqueia antes de qualquer POST", async () => {
  const cases: Array<(context: ManualCycleContext) => void> = [
    (c) => { c.ciclo.recebiveis[0].localSemBoletoComprovado = false; },
    (c) => { c.ciclo.recebiveis[0].destinoCobranca = "BANESE"; },
    (c) => { c.ciclo.recebiveis[0].emissaoBanese = "EMITIDO"; },
    (c) => { c.ciclo.recebiveis[0].emissaoHistoricaComprovada = true; },
    (c) => { c.ciclo.recebiveis[0].status = "CANCELADO"; },
    (c) => { c.ciclo.recebiveis[0].tipo = "PARCELA"; },
    (c) => { c.ciclo.recebiveis[0].numero = 1; },
    (c) => { c.ciclo.quantidadeLocal = 0; },
    (c) => { c.ciclo.quantidadeBancaria = 13; },
    (c) => { c.ciclo.numero = 2; c.ciclo.recebiveis[0].tipo = "REMATRICULA"; },
  ];
  for (const mutate of cases) {
    const context = localEnrollmentContext(0, "PAGO");
    mutate(context);
    let calls = 0;
    const load = () => Promise.resolve(context);
    const dependencies: ManualCycleIssuanceDependencies = {
      preflight: () => Promise.resolve(), prepare: load, resume: load, reload: load,
      issueReceivable: () => { calls += 1; return Promise.resolve(); },
    };
    await assert.rejects(() => runManualCycleIssuance({
      ...localRequest, action: "resume", cicloNumero: context.ciclo.numero,
    }, dependencies), /cobranças revisadas/);
    assert.equal(calls, 0);
  }
});

Deno.test("ciclo parcialmente emitido preserva a origem renegociada e só registra o item faltante", async () => {
  const cycle = (count: number, verified: unknown) => {
    const source = contextAt(count);
    Object.assign(source.ciclo.recebiveis[0], { status: "CANCELADO", emissaoHistoricaComprovada: true,
      destinoCobranca: "BANESE", renegotiatedSourceProven: verified });
    return parseCycleContext(source);
  };
  for (const bad of [false, null, undefined, "true"]) assert.throws(() => cycle(12, bad));
  const initial = cycle(12, true);
  let calls = 0;
  const result = await runManualCycleIssuance({ ...request, action: "resume" }, {
    preflight: async () => {}, prepare: async () => initial, resume: async () => initial,
    issueReceivable: async () => { calls++; }, reload: async () => cycle(13, true),
  });
  assert.equal(result.ciclo.emitidosBanese, 13);
  assert.equal(calls, 1);
});
