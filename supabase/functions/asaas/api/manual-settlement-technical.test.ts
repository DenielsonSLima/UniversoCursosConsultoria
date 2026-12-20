import assert from "node:assert/strict";
import { adminForBaneseReservation, makeBaneseTitleResponse, validInput } from "../../banese/core/adapter-test-fixtures.ts";
import { BANESE_DOCUMENT_FIXTURE as fixture } from "../../banese/internal/testing/document-fixture.ts";
import { settleReceivableManually } from "./manual-settlement.service.ts";
import type { ManualSettlementServiceDependencies } from "./manual-settlement.types.ts";

type Scenario = {
  code: number;
  paymentHttp?: number;
  malformed?: boolean;
  conflict?: boolean;
  paid?: boolean;
  partial?: boolean;
  afterPutPaid?: boolean;
  staleIdentity?: boolean;
  local?: string;
  confirmCode?: number;
  previousIntent?: boolean;
  inspectError?: boolean;
  sandboxMissingIdentity?: boolean;
  expected: "EXPIRED" | "CANCELED" | "REVIEW_REQUIRED" | "FAILED_SAFE";
  puts: number;
};

async function exercise(s: Scenario) {
  const original = globalThis.fetch;
  let code = s.code;
  const title = makeBaneseTitleResponse(100, "2026-10-15");
  const row = {
    id: fixture.receivableId, polo_id: "22222222-2222-4222-8222-222222222222", status: "PENDENTE",
    tipo_lancamento: "REMATRICULA", gateway_provider: "banese_card",
    gateway_environment: s.sandboxMissingIdentity ? "sandbox" : "production",
    gateway_payment_method: "BOLETO", gateway_submission_channel: "API", gateway_submission_status: "API_REGISTERED",
    gateway_payment_id: title.NossoNumero, gateway_boleto_nosso_numero: title.NossoNumero,
    gateway_boleto_linha_digitavel: title.NumeroLinhaDigitavel, gateway_boleto_codigo_barras: title.NumeroCodigoBarras,
    gateway_boleto_agencia: fixture.beneficiary.agency, gateway_boleto_convenio: fixture.beneficiary.agreement,
    gateway_financial_terms: { nominalAmount: 100, dueDate: title.DataVencimento, discount: null, penalty: null, interest: null },
    gateway_financial_terms_confirmed_at: "2026-10-01T10:00:00Z", data_vencimento: title.DataVencimento,
    valor: 100, gateway_status: s.local ?? "PENDING",
    regra_financeira_tecnica_snapshot: { cicloManual: { requestId: "synthetic" } },
  };
  let attempt: any;
  let posted = 0;
  let puts = 0;
  const calls: string[] = [];
  const metadata = {
    baneseBoletoConvenio: fixture.beneficiary.agreement, baneseAgencia: fixture.beneficiary.agency,
    baneseConta: fixture.beneficiary.account,
  };
  const admin = {
    rpc: async (name: string, input: any) => {
      if (name === "payment_gateway_get_secret") return await adminForBaneseReservation(true).rpc(name);
      assert.equal(name, "inspect_manual_technical_receipt_service");
      if (s.inspectError) return { error: new Error("RPC inacessível") };
      if (input.p_intent_fingerprint) {
        calls.push("intent");
        return { data: { started: true } };
      }
      return { data: {
        mode: row.gateway_status === "EXPIRED" || s.previousIntent ? "CONFIRM_ONLY" : "CANCEL_ALLOWED",
        technicalTitle: true, sourceFingerprint: "synthetic", receivable: row,
        previousIntent: s.previousIntent, payerDocument: validInput.payer.document,
      } };
    },
    from: (table: string) => {
      const q: any = {
        select: () => q, eq: () => q,
        single: async () => ({ data: { metadata } }),
        maybeSingle: async () => ({ data: table === "contas_bancarias" ? { ativo: true, polo_id: row.polo_id } : null }),
      };
      return q;
    },
  };
  const deps = {
    admin, actor: { id: "33333333-3333-4333-8333-333333333333" },
    requirePoloAccess: () => {}, activateEnrollmentAfterPayment: async () => {},
    body: {
      receivableId: row.id, idempotencyKey: "44444444-4444-4444-8444-444444444444",
      contaBancariaId: "55555555-5555-4555-8555-555555555555", dataPagamento: "2026-12-19",
      valorPago: "100,00", formaPagamento: "PIX",
    },
    now: () => new Date("2026-12-20T10:00:00Z"),
    repository: {
      getReceivable: async () => ({ ...row, status: posted ? "PAGO" : "PENDENTE" }),
      getAttemptByIdempotencyKey: async () => attempt,
      createAttempt: async (input: any) => attempt = {
        id: "test-attempt", ...input,
        banese_intent_at: s.previousIntent ? "2026-12-19T11:00:00Z" : null,
      },
      appendEvent: async () => {},
      markRemoteReady: async (_id: string, _lease: string, input: any) => attempt = { ...attempt, ...input },
      markReviewRequired: async () => { attempt.state = "REVIEW_REQUIRED"; },
      markSafeFailure: async () => { attempt.state = "FAILED_SAFE"; },
      finalize: async () => {
        posted++;
        attempt.state = "COMPLETED";
        return { success: true, settlementId: attempt.id };
      },
      updateCompletedResult: async (_id: string, result: unknown) => { attempt.result = result; },
    },
  } as unknown as ManualSettlementServiceDependencies;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/autenticacao/")) return Response.json({ access_token: "synthetic" });
    if (url.endsWith("/baixa")) {
      assert.equal(init?.method, "PUT");
      assert.equal(calls.at(-1), "intent");
      puts++;
      code = s.confirmCode ?? 5;
      calls.push("put");
      return Response.json({});
    }
    if (url.endsWith("/pagamentos/efetivados")) {
      calls.push("payments");
      const paid = s.paid || (puts && s.afterPutPaid);
      return Response.json(s.malformed ? {} : {
        ...(s.conflict ? { NossoNumero: "123456789" } : {}),
        PagamentosEfetivados: paid ? [{ DataPagamento: "2026-10-05", ValorPago: 100 }] : [],
      }, { status: s.paymentHttp ?? 200 });
    }
    calls.push("title");
    return Response.json({ ...title, ...(s.partial ? { QuantidadePagamentoParcial: 1 } : {}), CodigoSituacaoBoleto: code, ...(s.staleIdentity ? { ValorNominal: 101 } : {}),
      ...(s.sandboxMissingIdentity ? { Pagador: null } : {}) });
  }) as typeof fetch;
  try {
    if (s.expected === "EXPIRED" || s.expected === "CANCELED") {
      assert.equal((await settleReceivableManually(deps)).success, true);
      assert.equal((await settleReceivableManually(deps)).replayed, true);
      const evidence = attempt.banese_terminal_evidence;
      assert.equal(evidence.remoteStatus, s.expected);
      assert.equal(evidence.paymentsCount, 0);
      assert.equal(evidence.strictEffectivePayments, true);
      assert.equal(Boolean(attempt.remote_canceled_at), s.expected === "CANCELED");
      assert.equal(posted, 1);
      assert.deepEqual(calls, s.puts ? ["title","payments","intent","put","title","payments"] : ["title","payments"]);
    } else {
      await assert.rejects(settleReceivableManually(deps));
      assert.equal(attempt.state, s.expected);
      assert.equal(posted, 0);
    }
    assert.equal(puts, s.puts);
  } finally {
    globalThis.fetch = original;
  }
}

const cases: Record<string, Scenario> = {
  "4 preservado sem PUT": { code: 4, local: "EXPIRED", expected: "EXPIRED", puts: 0 },
  "2 local e 4 atual": { code: 4, expected: "EXPIRED", puts: 0 },
  "2 ativo confirmado em 5": { code: 2, expected: "CANCELED", puts: 1 },
  "5 anterior sem PUT": { code: 5, expected: "CANCELED", puts: 0 },
  "4 local e 2 remoto não cancela": { code: 2, local: "EXPIRED", expected: "FAILED_SAFE", puts: 0 },
  "2 em retomada não repete PUT": { code: 2, previousIntent: true, expected: "REVIEW_REQUIRED", puts: 0 },
  "falha na inspeção após intenção conserva revisão": {
    code: 2, previousIntent: true, inspectError: true, expected: "REVIEW_REQUIRED", puts: 0,
  },
  "4 com indício de parcial": { code: 4, partial: true, expected: "FAILED_SAFE", puts: 0 },
  "4 com pagamento": { code: 4, paid: true, expected: "FAILED_SAFE", puts: 0 },
  "2 com pagamento": { code: 2, paid: true, expected: "FAILED_SAFE", puts: 0 },
  "3 sem liquidação comprovada": { code: 3, expected: "FAILED_SAFE", puts: 0 },
  "4 e erro no GET de pagamentos": { code: 4, paymentHttp: 404, expected: "FAILED_SAFE", puts: 0 },
  "2 e erro no GET de pagamentos": { code: 2, paymentHttp: 503, expected: "FAILED_SAFE", puts: 0 },
  "5 e resposta inválida": { code: 5, malformed: true, expected: "FAILED_SAFE", puts: 0 },
  "4 com identidade divergente": { code: 4, staleIdentity: true, expected: "FAILED_SAFE", puts: 0 },
  "4 em homologação sem identidade não autoriza baixa": {
    code: 4, sandboxMissingIdentity: true, expected: "FAILED_SAFE", puts: 0,
  },
  "4 com envelope conflitante": { code: 4, conflict: true, expected: "FAILED_SAFE", puts: 0 },
  "pagamento durante PUT": { code: 2, afterPutPaid: true, expected: "REVIEW_REQUIRED", puts: 1 },
  "PUT sem confirmação": { code: 2, confirmCode: 2, expected: "REVIEW_REQUIRED", puts: 1 },
};
for (const [name, scenario] of Object.entries(cases)) Deno.test(name, () => exercise(scenario));
