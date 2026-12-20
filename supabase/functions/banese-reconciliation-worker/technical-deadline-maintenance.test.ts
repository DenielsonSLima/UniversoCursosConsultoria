import assert from "node:assert/strict";
import {
  adminForBaneseReservation,
  makeBaneseTitleResponse,
  validInput,
} from "../banese/core/adapter-test-fixtures.ts";
import { BANESE_DOCUMENT_FIXTURE as fixture } from "../banese/internal/testing/document-fixture.ts";
import { buildBanesePixPayloadFixture } from "../banese/internal/testing/pix-fixture.ts";
import { technicalPaymentLimit } from "../banese/internal/technical-receipt-deadline.ts";
import { maintainTechnicalDeadline, type TechnicalDeadlineTitle } from "./technical-deadline-maintenance.ts";

type Bank = {
  puts: Array<{ url: string; body: unknown }>;
  attempts: string[];
  days: number;
  grant: boolean;
  loseResponse: boolean;
  ignorePut: boolean;
  title: Record<string, unknown>;
  payments: Record<string, unknown>;
  afterTitle: Record<string, unknown>;
  afterPayments: Record<string, unknown>;
  titleCode: number;
  paymentsCode: number;
};

const amount = 149.9;
const originalPix = buildBanesePixPayloadFixture("PRAZO-ORIGINAL", amount);
const wrongPix = buildBanesePixPayloadFixture("PRAZO-ALTERADO", amount);
async function withBank(
  test: (state: Bank, run: (mode?: "preview" | "apply" | "verify", titleOverride?: Partial<TechnicalDeadlineTitle>) =>
    ReturnType<typeof maintainTechnicalDeadline>) => Promise<void>,
  dueDate = "2031-08-15",
) {
  const identity = makeBaneseTitleResponse(amount, dueDate);
  const title: TechnicalDeadlineTitle = {
    receivableId: fixture.receivableId, convenio: fixture.beneficiary.agreement,
    nossoNumero: fixture.ourNumber, agency: fixture.beneficiary.agency, account: fixture.beneficiary.account,
    amount, dueDate, payerDocument: validInput.payer.document,
    barcode: identity.NumeroCodigoBarras, digitableLine: identity.NumeroLinhaDigitavel,
    pixPayload: originalPix, financialTerms: { nominalAmount: amount, dueDate },
  };
  const state: Bank = {
    puts: [], attempts: [], days: 30, grant: true, loseResponse: false,
    ignorePut: false, title: {}, payments: {}, afterTitle: {}, afterPayments: {},
    titleCode: 200, paymentsCode: 200,
  };
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/autenticacao/")) return Response.json({ access_token: "fixture", token_type: "Bearer" });
    if (init?.method === "PUT") {
      state.attempts.push("PUT");
      state.puts.push({ url, body: JSON.parse(String(init.body)) });
      if (!state.ignorePut) state.days = 60;
      if (state.loseResponse) throw new Error("lost response");
      return new Response(null, { status: 200 });
    }
    if (url.endsWith("/pagamentos/efetivados")) {
      state.attempts.push("GET payments");
      return Response.json({
        ...identity, PagamentosEfetivados: [], ...state.payments,
        ...(state.puts.length ? state.afterPayments : {}),
      }, { status: state.paymentsCode });
    }
    state.attempts.push("GET title");
    return Response.json({
      ...identity, QrCode: originalPix, DataLimitePagamento: technicalPaymentLimit(dueDate, state.days),
      ...state.title, ...(state.puts.length ? state.afterTitle : {}),
    }, { status: state.titleCode });
  }) as typeof fetch;
  try {
    await test(state, (mode, overrides) => maintainTechnicalDeadline(adminForBaneseReservation(true), {
      title: { ...title, ...overrides }, mode,
      beforePut: () => {
        state.attempts.push("CAS");
        return Promise.resolve(state.grant);
      },
    }));
  } finally {
    globalThis.fetch = original;
  }
}

Deno.test("prévia por padrão sem mutação e alteração mínima só após intenção durável", async () => {
  await withBank(async (state, run) => {
    assert.equal((await run()).status, "ELIGIBLE");
    assert.deepEqual(state.attempts, ["GET title", "GET payments"]);
    state.attempts.length = 0;
    assert.deepEqual(await run("apply"), {
      status: "CONFIRMED", reason: "UPDATED_60_DAYS", putAttempted: true,
      lastPaymentDate: "2031-10-14", expectedLastPaymentDate: "2031-10-14",
    });
    assert.deepEqual(state.attempts, ["GET title", "GET payments", "CAS", "PUT", "GET title", "GET payments"]);
    assert.deepEqual(state.puts.map(p => p.body), [{ QuantidadeDiasBaixaDevolucao: 60 }]);
    assert.match(state.puts[0].url, /\/convenios\/\d+\/boletos\/\d+$/);
    assert.equal((await run("apply")).reason, "ALREADY_60_DAYS");
    assert.equal(state.puts.length, 1);
  });
});

Deno.test("a autorização negada e o fim do prazo bloqueiam a alteração", async () => {
  await withBank(async (state, run) => {
    state.grant = false;
    assert.equal((await run("apply")).reason, "INTENT_NOT_GRANTED");
    assert.equal(state.puts.length, 0);
  });
  await withBank(async (state, run) => {
    assert.equal((await run("apply")).reason, "PAYMENT_WINDOW_CLOSED");
    assert.equal(state.puts.length, 0);
  }, "2025-10-15");
});

Deno.test("título terminal, pago, inconclusivo, com termos ou identidade divergentes nunca recebe PUT", async () => {
  for (const patch of [
    ...[0, 1, 3, 4, 5, 6, 7, 8].map(CodigoSituacaoBoleto => ({ title: { CodigoSituacaoBoleto } })),
    { titleCode: 500 }, { paymentsCode: 404 }, { days: 45 }, { days: 90 },
    { title: { DataLimitePagamento: null } },
    { title: { NumeroDocumento: "DIVERGENTE" } },
    { title: { DataVencimento: "2031-09-15" } },
    { title: { ValorNominal: amount + 1 } },
    { title: { Multa: { Data: "2031-08-16", TipoMulta: 1, Valor: 1 } } },
    { title: { QrCode: wrongPix } }, { title: { QrCode: "" } }, { title: { QrCode: "PIX INVALIDO" } },
    { payments: { QrCode: "EMV INVÁLIDO" } },
    { title: { quantidadeDiasBaixaDevolucao: 60 } },
    { payments: { QrCode: wrongPix } }, { payments: { NossoNumero: "999999999" } },
    { payments: { PagamentosEfetivados: [{ DataPagamento: "2031-08-15", ValorPago: amount }] } },
    { payments: { PagamentosEfetivados: null } },
  ]) {
    await withBank(async (state, run) => {
      Object.assign(state, patch);
      const outcome = await run("apply");
      assert.equal(outcome.status, "REVIEW");
      assert.equal(state.puts.length, 0);
      assert.ok(!state.attempts.includes("CAS"));
      assert.ok(!JSON.stringify(outcome).includes(originalPix));
    });
  }
});

Deno.test("preserva linha, código de barras e Pix locais e aceita EMV idêntico no envelope de pagamentos", async () => {
  await withBank(async (state, run) => {
    assert.equal((await run("apply", { barcode: "1".repeat(44) })).status, "REVIEW");
    assert.equal((await run("apply", { digitableLine: "2".repeat(47) })).status, "REVIEW");
    assert.equal((await run("apply", { pixPayload: null })).status, "REVIEW");
    assert.equal(state.puts.length, 0);
    state.title.QrCode = "";
    state.payments.QrCode = originalPix;
    assert.equal((await run()).status, "ELIGIBLE");
  });
});

Deno.test("resposta perdida exige GET e a verificação posterior não repete a mutação", async () => {
  await withBank(async (state, run) => {
    state.loseResponse = true;
    state.ignorePut = true;
    assert.equal((await run("apply")).status, "AMBIGUOUS");
    assert.equal((await run("verify")).status, "AMBIGUOUS");
    state.days = 60;
    assert.equal((await run("verify")).status, "CONFIRMED");
    assert.equal(state.puts.length, 1);
  });
  await withBank(async (state, run) => {
    state.loseResponse = true;
    assert.equal((await run("apply")).status, "CONFIRMED");
    assert.equal(state.puts.length, 1);
  });
});

Deno.test("pagamento concorrente ou alteração do Pix após PUT deixam o caso em conciliação", async () => {
  for (const patch of [
    { afterTitle: { QrCode: wrongPix } },
    { afterTitle: { CodigoSituacaoBoleto: 4 } },
    { afterPayments: { PagamentosEfetivados: [{ DataPagamento: "2031-08-15", ValorPago: amount }] } },
  ]) {
    await withBank(async (state, run) => {
      Object.assign(state, patch);
      const result = await run("apply");
      assert.equal(result.status, "AMBIGUOUS");
      assert.equal(result.putAttempted, true);
      assert.equal(result.lastPaymentDate, null);
      assert.equal(state.puts.length, 1);
    });
  }
});
