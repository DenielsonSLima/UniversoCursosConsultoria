import assert from "node:assert/strict";
import { createBaneseBoletoCharge } from "../banese/core/adapter/boleto.ts";
import {
  creationFetch,
  makeBaneseTitleResponse,
  reservedBoletoInput,
} from "../banese/core/adapter-test-fixtures.ts";
import { BANESE_DOCUMENT_FIXTURE as fixture } from "../banese/internal/testing/document-fixture.ts";
import { buildBanesePixPayloadFixture } from "../banese/internal/testing/pix-fixture.ts";
import { technicalPaymentLimit } from "../banese/internal/technical-receipt-deadline.ts";
import { deterministicReceivableRequestId, type ManualCycleContext } from "./contract.ts";
import { createReceivableIssuer } from "./receivable-issuance.ts";
import { recordTechnicalCreation } from "./creation-evidence.ts";

type Row = Record<string, unknown>;
const id = fixture.receivableId;
const run = "44444444-4444-4444-8444-444444444444";
const token = await deterministicReceivableRequestId(run, id);
const amount = 149.9;
const dueDate = "2031-10-15";
const payerDocument = "52998224725";
const title = makeBaneseTitleResponse(amount, dueDate, { Pagador: { NumeroCPFCNPJ: Number(payerDocument) } });
const pix = buildBanesePixPayloadFixture("PROVA-DA-CRIACAO", amount);
const otherPix = buildBanesePixPayloadFixture("OUTRA-COBRANCA", amount);
const officialLimit = technicalPaymentLimit(dueDate);
const charge = reservedBoletoInput(false);
const native = {
  tipo_lancamento: "PARCELA", categoria: "MENSALIDADE",
  regra_financeira_tecnica_snapshot: { versao: 2, origem: "TURMA", tipoLancamento: "MENSALIDADE" },
};

async function saveBeforeGet(
  behavior: "lost" | "get-mismatch" | "denied" | "transport-retry" | "no-post-pix",
) {
  const events: string[] = [];
  let saved: Row | null = null;
  const admin = {
    rpc(name: string, args: Row) {
      if (name === "rejected_fee_bank_policy_service") return Promise.resolve({ data: { required: false }, error: null });
      if (name !== "technical_banese_creation_evidence_service") return charge.admin.rpc(name);
      events.push("SAVE");
      assert.equal(args.p_id, id);
      assert.equal(args.p_token, token);
      if (behavior === "denied") return Promise.resolve({ data: null, error: { code: "42501", message: pix } });
      if (!saved && behavior === "transport-retry") {
        saved = args.p_evidence as Row;
        throw new Error("lost local write response");
      }
      if (saved) assert.deepEqual(args.p_evidence, saved);
      saved = args.p_evidence as Row;
      return Promise.resolve({ data: { stored: true }, error: null });
    },
  };
  const { fetcher } = creationFetch({
    ...title, ...(behavior === "no-post-pix" ? {} : { QrCode: pix }),
  }, {
    ...title, DataLimitePagamento: officialLimit, ...(behavior === "get-mismatch" ? { QrCode: otherPix } : {}),
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input, init) => {
    if (!String(input).includes("/autenticacao/")) {
      const method = init?.method ?? "GET";
      events.push(method);
      if (method === "GET" && events.includes("POST") && behavior !== "get-mismatch") {
        throw new Error("fetch failed: network connection reset");
      }
    }
    return await fetcher(input, init);
  }) as typeof fetch;
  try {
    const operation = createBaneseBoletoCharge({
      ...charge, admin: admin as never, amount, dueDate, environment: "production",
      payer: { ...charge.payer, document: payerDocument },
      receivable: { ...charge.receivable, ...native, gateway_creation_token: token },
      financialTerms: { nominalAmount: amount, dueDate },
      onCreationEvidence: creation => recordTechnicalCreation(admin as never, id, token, creation),
    });
    await assert.rejects(operation, (error: Error & { remotePaymentCreated?: boolean }) => {
      const expected = behavior === "denied" ? /RECEIPT_NOT_CONFIRMED/
        : behavior === "get-mismatch" ? /PIX_CONFLICT/ : /network connection reset/;
      assert.match(error.message, expected);
      assert.equal(error.remotePaymentCreated, true);
      assert.ok(!JSON.stringify(error).includes(pix));
      return true;
    });
    assert.deepEqual(events, behavior === "denied" ? ["GET", "POST", "SAVE"]
      : behavior === "transport-retry" ? ["GET", "POST", "SAVE", "SAVE", "GET"] : ["GET", "POST", "SAVE", "GET"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
  return saved as Row | null;
}

type Options = { title?: Row; payment?: Row; paymentCode?: number; readError?: boolean };
async function resume(evidence: Row | null, options: Options = {}) {
  const events: string[] = [];
  const results: Row[] = [];
  const row = {
    ...native, id, matricula_id: run, turma_id: run, cliente_id: run, polo_id: run, gateway_issuer_polo_id: run,
    status: "PENDENTE", valor: amount, data_vencimento: dueDate, gateway_status: "CREATING", gateway_creation_token: token,
    gateway_submission_channel: "API", gateway_submission_status: "API_AMBIGUOUS", gateway_environment: "production",
    gateway_provider: "banese_card", gateway_payment_method: "BOLETO", gateway_boleto_nosso_numero: fixture.ourNumber,
    gateway_boleto_agencia: fixture.beneficiary.agency, gateway_boleto_convenio: fixture.beneficiary.agreement,
    gateway_financial_terms: { nominalAmount: amount, dueDate },
  };
  const sources: Row = {
    contas_receber: row, parceiros: { id: run, cpf_cnpj: payerDocument },
    payment_gateway_credentials: { metadata: { baneseConta: fixture.beneficiary.account } },
    payment_gateway_transactions: [],
  };
  const admin = {
    from(table: string) {
      assert.ok(Object.hasOwn(sources, table));
      const data = { data: sources[table], error: null };
      const query = {
        eq: () => query, select: () => query, maybeSingle: () => Promise.resolve(data),
        then: (resolve: (result: unknown) => unknown) => Promise.resolve(data).then(resolve),
      };
      return query;
    },
    rpc(name: string, args: Row) {
      const ok = (data: unknown) => Promise.resolve({ data, error: null });
      switch (name) {
        case "resolve_rejected_fee_request_service": return ok({ required: false });
        case "authorize_technical_manual_receivable_issuance_secure": return ok({ authorized: true });
        case "claim_technical_manual_cycle_banese_reconciliation": events.push("CLAIM"); return ok({ claimed: true });
        case "technical_banese_creation_evidence_service":
          assert.deepEqual(args, { p_id: id, p_token: token, p_evidence: null });
          events.push("READ");
          return options.readError ? Promise.resolve({ data: null, error: {} }) : ok({ evidence });
        case "payment_gateway_get_secret": return charge.admin.rpc(name);
        case "mark_technical_manual_cycle_banese_failure":
          assert.equal(args.p_remote_payment_may_exist, true);
          events.push("BLOCK");
          return ok({});
        case "persist_technical_manual_cycle_banese_issuance":
          events.push("PERSIST");
          results.push(args.p_result as Row);
          return ok({ success: true, status: "EMITIDO", receivableId: id });
        default: return assert.fail("RPC inesperada " + name);
      }
    },
  };
  const issue = createReceivableIssuer({
    admin: admin as never, userClient: admin as never, supabaseUrl: "https://example.invalid",
    getScope: () => ({ matriculaId: run, turmaId: run, alunoId: run, poloId: run, issuerPoloId: run, credentialId: run }),
  });
  const original = globalThis.fetch;
  globalThis.fetch = ((request: RequestInfo | URL, init?: RequestInit) => {
    if (String(request).includes("/autenticacao/")) return Promise.resolve(Response.json({ access_token: "fixture", token_type: "Bearer" }));
    events.push(init?.method ?? "GET");
    assert.equal(init?.method ?? "GET", "GET");
    if (String(request).endsWith("/pagamentos/efetivados")) {
      return Promise.resolve(Response.json({ ...title, PagamentosEfetivados: [], ...options.payment }, { status: options.paymentCode ?? 200 }));
    }
    return Promise.resolve(Response.json({ ...title, DataLimitePagamento: officialLimit, ...options.title }));
  }) as typeof fetch;
  try {
    const context = { requestId: run, ciclo: { recebiveis: [{ id, destinoCobranca: "BANESE" }] } } as ManualCycleContext;
    const error = await issue(context, id).then(() => null, error => error);
    assert.ok(!events.includes("POST") && !events.includes("PUT"));
    return { error, events, results };
  } finally {
    globalThis.fetch = original;
  }
}

Deno.test("POST salvo antes da queda do GET retoma pelo número original e preserva Pix omitido", async () => {
  const proof = await saveBeforeGet("lost");
  assert.ok(proof);
  assert.ok(!JSON.stringify(proof).includes(payerDocument));
  assert.equal((proof.request as Row).QuantidadeDiasBaixaDevolucao, 60);
  assert.equal(proof.pixPayload, pix);
  const { events, error, results } = await resume(proof);
  assert.ifError(error);
  assert.deepEqual(events, ["CLAIM", "READ", "GET", "GET", "PERSIST"]);
  assert.equal(results.length, 1);
  assert.equal(results[0].pixPayload, pix);
  assert.equal(results[0].pixEncodedImage, proof.pixEncodedImage);
  const raw = results[0].rawPayload as Row;
  assert.deepEqual(raw.request, proof.request);
  assert.deepEqual(raw.creationResponse, proof.creationResponse);
  assert.equal((raw.response as Row).DataLimitePagamento, officialLimit);
  assert.ok(!JSON.stringify(raw).includes(pix));
});

Deno.test("falha de persistência bloqueia confirmação, e somente a escrita local aceita repetição", async () => {
  assert.equal(await saveBeforeGet("denied"), null);
  assert.ok(await saveBeforeGet("transport-retry"));
  assert.ok(await saveBeforeGet("get-mismatch"));
});

Deno.test("retomada sem recibo ou sem Pix da criação exige GET completo e conserva sua procedência", async () => {
  for (const proof of [null, await saveBeforeGet("no-post-pix")]) {
    const failure = await resume(proof);
    assert.match(failure.error.message, /RECOVERY_PIX_MISSING/);
    assert.equal(failure.results.length, 0);
    const { error, results } = await resume(proof, { title: { QrCode: pix } });
    assert.ifError(error);
    assert.equal(results[0].pixPayload, pix);
    const raw = results[0].rawPayload as Row;
    if (!proof) assert.equal((raw.request as Row).QuantidadeDiasBaixaDevolucao, undefined);
  }
});

Deno.test("dados bancários divergentes, Pix trocado, prazo, pagamento ou consulta inconclusiva bloqueiam persistência", async () => {
  const proof = await saveBeforeGet("lost");
  assert.ok(proof);
  for (const options of [
    { title: { DataLimitePagamento: technicalPaymentLimit(dueDate, 30) } }, { title: { DataLimitePagamento: null } },
    { title: { QrCode: "QR INVÁLIDO" } }, { payment: { QrCode: "QR INVÁLIDO" } },
    { title: { quantidadeDiasBaixaDevolucao: 30 } },
    { title: { QrCode: otherPix } }, { title: { QrCode: pix }, payment: { QrCode: otherPix } },
    { title: { CodigoSituacaoBoleto: 4 }, payment: { CodigoSituacaoBoleto: 4 } },
    { title: { CodigoSituacaoBoleto: 3 }, payment: { CodigoSituacaoBoleto: 3, PagamentosEfetivados: [{ ValorPago: amount, DataPagamento: dueDate }] } },
    { title: { NumeroDocumento: "outro" } }, { payment: { NumeroDocumento: "outro" } },
    { paymentCode: 404 }, { paymentCode: 503 }, { readError: true }, { payment: { PagamentosEfetivados: null } },
    { title: { Multa: { TipoMulta: 1, Valor: 2, Data: "2031-10-16" } } },
  ]) {
    const blocked = await resume(proof, options);
    assert.ok(blocked.error, JSON.stringify(Object.keys(options)));
    assert.deepEqual(blocked.results, []);
    assert.equal(blocked.events.at(-1), "BLOCK");
  }
  for (const patch of [
    { request: { ...proof.request as Row, NossoNumero: "000000015" } },
    { creationResponse: { ...proof.creationResponse as Row, NumeroCodigoBarras: "999" } },
    { creationResponse: { CodigoSituacaoBoleto: 3 } }, { pixEncodedImage: "inválido" },
  ]) {
    const blocked = await resume({ ...proof, ...patch });
    assert.ok(blocked.error);
    assert.deepEqual(blocked.results, []);
  }
});

Deno.test("o emissor nativo atravessa o roteador e grava a criação antes de consultar o prazo", async () => {
  const events: string[] = [];
  const row: Row = {
    ...native, id, matricula_id: run, turma_id: run, cliente_id: run, polo_id: run, gateway_issuer_polo_id: run,
    status: "PENDENTE", valor: amount, data_vencimento: dueDate, gateway_status: "CREATING", gateway_creation_token: token,
    gateway_environment: "production", gateway_provider: "banese_card", gateway_payment_method: "BOLETO",
    regra_financeira_tecnica_snapshot: {
      ...native.regra_financeira_tecnica_snapshot, destinoCobranca: "BANESE", valorBase: amount,
      identidade: {}, descontoPontualidade: 0, jurosAtrasoPercentual: 0, multaAtrasoPercentual: 0,
      multaAtrasoValor: 0, aplicarDesconto: false, aplicarMultaJuros: false,
      cicloManual: {
        requestId: run, cicloNumero: 1, regraFingerprint: "a".repeat(64),
        politicaFingerprint: "b".repeat(64), cronogramaFingerprint: "c".repeat(64),
      },
    },
  };
  const sources: Row = {
    contas_receber: row, payment_gateway_transactions: [],
    parceiros: {
      id: run, cpf_cnpj: payerDocument, nome: "Teste", endereco: "Rua de teste, 1",
      cep: "49000000", bairro: "Centro", cidade: "Aracaju", uf: "SE",
    },
    payment_gateway_issuer_config: { issuer_polo_id: run, active: true, applies_to_all_polos: true },
    polos: { id: run, is_matriz: true, status: "ativo" },
    payment_gateway_credentials: {
      metadata: {
        baneseAgencia: fixture.beneficiary.agency, baneseConta: fixture.beneficiary.account,
        baneseBoletoConvenio: fixture.beneficiary.agreement, quantidadeDiasBaixaDevolucao: 30,
      },
    },
  };
  const admin = {
    from(table: string) {
      assert.ok(Object.hasOwn(sources, table));
      const data = { data: sources[table], error: null };
      const query = {
        eq: () => query, select: () => query, is: () => query, filter: () => query,
        update(patch: Row) {
          assert.equal(table, "contas_receber");
          assert.ok(patch.gateway_financial_terms);
          Object.assign(row, patch);
          return query;
        },
        maybeSingle: () => Promise.resolve(data),
        then: (resolve: (result: unknown) => unknown) => Promise.resolve(data).then(resolve),
      };
      return query;
    },
    rpc(name: string, args: Row) {
      const ok = (data: unknown) => Promise.resolve({ data, error: null });
      switch (name) {
        case "resolve_rejected_fee_request_service":
        case "rejected_fee_bank_policy_service": return ok({ required: false });
        case "authorize_technical_manual_receivable_issuance_secure": return ok({ authorized: true });
        case "technical_manual_banese_expected_terms_service": return ok({ nominalAmount: amount, dueDate });
        case "technical_banese_creation_evidence_service": {
          events.push("SAVE");
          assert.equal(args.p_id, id);
          assert.equal(args.p_token, token);
          const evidence = args.p_evidence as Row;
          assert.equal((evidence.request as Row).QuantidadeDiasBaixaDevolucao, 60);
          assert.equal(evidence.pixPayload, pix);
          return ok({ stored: true });
        }
        case "persist_technical_manual_cycle_banese_issuance": {
          events.push("PERSIST");
          const payload = (args.p_result as Row).rawPayload as Row;
          assert.equal((payload.request as Row).QuantidadeDiasBaixaDevolucao, 60);
          assert.equal((payload.response as Row).DataLimitePagamento, officialLimit);
          assert.equal((args.p_result as Row).pixPayload, pix);
          return ok({ success: true, status: "EMITIDO", receivableId: id });
        }
        default: return charge.admin.rpc(name);
      }
    },
  };
  const issue = createReceivableIssuer({
    admin: admin as never, userClient: admin as never, supabaseUrl: "https://example.invalid",
    getScope: () => ({ matriculaId: run, turmaId: run, alunoId: run, poloId: run, issuerPoloId: run, credentialId: run }),
  });
  const { fetcher } = creationFetch({ ...title, QrCode: pix }, { ...title, DataLimitePagamento: officialLimit });
  const original = globalThis.fetch;
  globalThis.fetch = ((request, init) => {
    if (String(request).includes("/boletos")) events.push(init?.method ?? "GET");
    return fetcher(request, init);
  }) as typeof fetch;
  try {
    const context = { requestId: run, ciclo: { recebiveis: [{ id, destinoCobranca: "BANESE" }] } } as ManualCycleContext;
    await issue(context, id);
    assert.deepEqual(events, ["GET", "POST", "SAVE", "GET", "PERSIST"]);
  } finally {
    globalThis.fetch = original;
  }
});
