import assert from "node:assert/strict";
import { buildBaneseBoletoPayload } from "./adapter/boleto-payload.ts";
import { createBaneseBoletoCharge } from "./adapter/boleto.ts";
import { readBaneseCreationEvidence } from "./adapter/creation-evidence.ts";
import {
  creationFetch,
  makeBaneseTitleResponse,
  reservedBoletoInput,
  validInput,
} from "./adapter-test-fixtures.ts";
import { buildBanesePixPayloadFixture } from "../internal/testing/pix-fixture.ts";
import {
  assertTechnicalReceiptDeadline,
  isNativeTechnicalBilling,
  technicalPaymentLimit,
} from "../internal/technical-receipt-deadline.ts";

const technical = (kind: string) => ({
  tipo_lancamento: kind,
  categoria: "MENSALIDADE",
  regra_financeira_tecnica_snapshot: {
    versao: 2,
    origem: "TURMA",
    tipoLancamento: kind === "PARCELA" ? "MENSALIDADE" : kind,
    destinoCobranca: "BANESE",
  },
});

const daysFor = (row: Record<string, unknown>) => buildBaneseBoletoPayload({
  ...validInput,
  receivable: {
    ...validInput.receivable,
    payment_gateway_metadata: { quantidadeDiasBaixaDevolucao: 30 },
    ...row,
  },
}).QuantidadeDiasBaixaDevolucao;

Deno.test("matrícula, rematrícula e mensalidade técnicas usam 60 sem ler instrução livre", () => {
  for (const kind of ["MATRICULA", "REMATRICULA", "PARCELA"]) {
    const row = technical(kind);
    assert.equal(daysFor(row), 60);
    assert.equal(daysFor({
      ...row, regra_financeira_tecnica_snapshot: {
        ...row.regra_financeira_tecnica_snapshot, origem: "INDIVIDUAL", instrucaoBoleto: "Texto livre.",
      },
    }), 60);
  }
  assert.equal(technicalPaymentLimit("2026-10-15"), "2026-12-14");
  assert.equal(technicalPaymentLimit("2026-10-18"), "2026-12-17");
  assert.equal(technicalPaymentLimit("2026-10-30"), "2026-12-29");
  assert.equal(technicalPaymentLimit("2028-01-01"), "2028-03-01");
});

Deno.test("não altera modalidades externas, importados, LOCAL nem prazo explícito de renegociação", () => {
  const row = technical("MATRICULA");
  for (const other of [
    { tipo_lancamento: "MATRICULA", modalidade: "EAD" },
    { ...row, modalidade: "LIVRE" },
    { ...row, regra_financeira_plano_unico_snapshot: {} },
    { ...row, regra_financeira_tecnica_snapshot: { ...row.regra_financeira_tecnica_snapshot, destinoCobranca: "LOCAL" } },
    { ...row, regra_financeira_tecnica_snapshot: { ...row.regra_financeira_tecnica_snapshot, origem: "LEGADO_CONGELADO" } },
    { ...row, tipo_lancamento: "OUTRO_CREDITO" },
    { ...technical("PARCELA"), categoria: "SERVICO" },
  ]) assert.equal(daysFor(other), 30);
  assert.equal(daysFor({ ...row, regra_financeira_renegociacao_snapshot: {}, quantidadeDiasBaixaDevolucao: 45 }), 45);
  assert.equal(daysFor({ ...row, regra_financeira_renegociacao_snapshot: {}, quantidadeDiasBaixaDevolucao: 60 }), 60);
});

Deno.test("prazo depende da data-limite confirmada, inclusive em recuperação por GET", () => {
  for (const raw of [
    {}, { DataLimitePagamento: "2026-11-14" }, { DataLimitePagamento: "2026-12-32" },
    { DataLimitePagamento: "2026-12-14", QuantidadeDiasBaixaDevolucao: 30 },
  ]) {
    assert.throws(() => assertTechnicalReceiptDeadline(raw, "2026-10-15"), /DEADLINE_UNVERIFIED/);
  }
  assertTechnicalReceiptDeadline({ dataLimitePagamento: "2026-12-14T00:00:00" }, "2026-10-15");
});

for (const confirmed of [60, 30, null]) {
  Deno.test(`POST técnico único preserva o Pix e confere o GET com prazo ${confirmed}`, async () => {
    const charge = reservedBoletoInput(false);
    const pix = buildBanesePixPayloadFixture("PRAZO-TECNICO", charge.amount);
    const creation = makeBaneseTitleResponse(charge.amount, charge.dueDate, { QrCode: pix });
    const response = makeBaneseTitleResponse(charge.amount, charge.dueDate, {
      DataLimitePagamento: confirmed && technicalPaymentLimit(charge.dueDate, confirmed),
    });
    const { calls, fetcher } = creationFetch(creation, response);
    const original = globalThis.fetch;
    let sent: number | undefined;
    globalThis.fetch = ((input, init) => {
      if (String(input).endsWith("/boletos") && init?.method === "POST") {
        sent = JSON.parse(String(init.body)).QuantidadeDiasBaixaDevolucao;
      }
      return fetcher(input, init);
    }) as typeof fetch;
    try {
      const result = createBaneseBoletoCharge({
        ...charge, environment: "production",
        admin: { rpc: (fn: string) => fn === "rejected_fee_bank_policy_service"
          ? Promise.resolve({ data: { required: false }, error: null }) : charge.admin.rpc(fn) },
        receivable: { ...charge.receivable, ...technical("REMATRICULA") },
        financialTerms: { nominalAmount: charge.amount, dueDate: charge.dueDate },
      });
      if (confirmed === 60) {
        const created = await result;
        assert.equal(created.pixPayload, pix);
        const raw = created.raw as Record<string, Record<string, unknown>>;
        assert.equal(raw.request.QuantidadeDiasBaixaDevolucao, 60);
        assert.equal(raw.response.DataLimitePagamento, technicalPaymentLimit(charge.dueDate));
      } else {
        await assert.rejects(result, (error: Error & { remotePaymentCreated?: boolean }) => {
          assert.match(error.message, /DEADLINE_UNVERIFIED/);
          assert.equal(error.remotePaymentCreated, true);
          assert.equal(readBaneseCreationEvidence(error)?.pixPayload, pix);
          return true;
        });
      }
      assert.equal(sent, 60);
      assert.deepEqual(calls.filter(c => c.url.includes("/boletos")).map(c => c.method), ["GET", "POST", "GET"]);
    } finally {
      globalThis.fetch = original;
    }
  });
}

Deno.test("a origem do título técnico precisa ser comprovada antes da reserva e do POST", async () => {
  const row = technical("PARCELA");
  const legacy = {
    ...row, regra_financeira_tecnica_snapshot: {
      versao: 1, origem: "INDIVIDUAL", tipoLancamento: "MENSALIDADE",
    },
  };
  for (const source of [
    legacy, { ...row, is_legacy_import: true }, { ...row, origem_pagamento: "SISTEMA_ANTERIOR" },
    { ...row, importSource: "BANESE_API_LEGACY_DISCOVERY" },
    { ...row, raw_payload: { importSource: "BANESE_PORTAL_LEGACY_PDF" } },
    { ...legacy, regra_financeira_tecnica_snapshot: { ...legacy.regra_financeira_tecnica_snapshot, cicloManual: {} } },
  ]) {
    assert.equal(isNativeTechnicalBilling(source), false);
    const charge = reservedBoletoInput(false);
    await assert.rejects(createBaneseBoletoCharge({
      ...charge, admin: { rpc: () => assert.fail("Proveniência deve ser conferida antes de reservar") },
      receivable: { ...charge.receivable, ...source },
    }), /BANESE_TECHNICAL_ORIGIN_UNVERIFIED/);
  }
  assert.equal(daysFor({ ...legacy, regra_financeira_tecnica_snapshot: {
    ...legacy.regra_financeira_tecnica_snapshot, origem: "TURMA",
  } }), 60);
  assert.equal(daysFor({ ...legacy, regra_financeira_tecnica_snapshot: {
    ...legacy.regra_financeira_tecnica_snapshot, cicloManual: { requestId: validInput.receivable.id },
  } }), 60);
  assert.equal(daysFor({ ...legacy, regra_financeira_renegociacao_snapshot: {}, quantidadeDiasBaixaDevolucao: 60 }), 60);
});
