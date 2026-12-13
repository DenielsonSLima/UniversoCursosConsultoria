import assert from "node:assert/strict";
import { queryBaneseBoleto } from "./boleto-query.ts";
import { readBaneseSettlementEvidence } from "./boleto-settlement-evidence.ts";
import { adminForBaneseReservation } from "../adapter-test-fixtures.ts";
import { BANESE_DOCUMENT_FIXTURE as fixture } from "../../internal/testing/document-fixture.ts";

const expected = {
  nossoNumero: fixture.ourNumber, convenio: fixture.beneficiary.agreement,
  amount: fixture.amount, dueDate: fixture.dueDate, documentNumber: "FIX-01", payerDocument: "00123456789",
};
const title = {
  NossoNumero: fixture.ourNumber, ValorNominal: fixture.amount, DataVencimento: fixture.dueDate,
  Pagador: { TipoPessoa: "F", NumeroCPFCNPJ: 123456789 }, NumeroDocumento: "FIX-01",
  CodigoSituacaoBoleto: 3, IndicadorPagamentoParcial: false, QuantidadePagamentoParcial: 0, TipoValorAceito: 3,
};
const envelope = {
  NossoNumero: Number(fixture.ourNumber), ValorNominal: fixture.amount.toFixed(2), DataVencimento: fixture.dueDate,
  Pagador: { TipoPessoa: "F", NumeroCPFCNPJ: "00123456789" }, NumeroDocumento: "fix-01   ",
};
const payment = { ValorPago: 100.18, DataPagamento: "2026-11-20T20:14:24" };

Deno.test("quitação preserva status bruto, identidade dos dois GETs e campos expressos pelo banco sem dados do pagador", () => {
  const evidence = readBaneseSettlementEvidence(title, envelope, [payment], expected);
  assert.deepEqual(evidence, {
    paymentEnvelopeIdentity: "MATCHED", partialPaymentAllowed: false, partialPaymentCount: 0,
    acceptedValueType: 3, situationCode: 3, effectivePaymentCount: 1,
  });
  assert.equal(readBaneseSettlementEvidence({ ...title, CodigoSituacaoBoleto: 2 }, envelope, [payment], expected).situationCode, 2);
  assert.equal(readBaneseSettlementEvidence({ ...title, CodigoSituacaoBoleto: 2 }, envelope, [], expected).effectivePaymentCount, 0);
  assert.deepEqual(readBaneseSettlementEvidence({
    ...title, IndicadorPagamentoParcial: undefined, QuantidadePagamentoParcial: null, TipoValorAceito: "",
  }, {}, [payment], expected), {
    ...evidence, partialPaymentAllowed: null, partialPaymentCount: null,
    acceptedValueType: null, paymentEnvelopeIdentity: "UNVERIFIED",
  });
  assert.equal(readBaneseSettlementEvidence(title, { ...envelope, Pagador: null }, [payment], expected).paymentEnvelopeIdentity, "UNVERIFIED");
});

Deno.test("envelope de pagamentos divergente não herda identidade do primeiro GET", () => {
  assert.throws(() => readBaneseSettlementEvidence({ ...title, Erros: [{}] }, envelope, [payment], expected), /BANK_REPORTED_EVIDENCE_ERROR/);
  assert.throws(() => readBaneseSettlementEvidence(title, { ...envelope, erros: [{}] }, [payment], expected), /BANK_REPORTED_EVIDENCE_ERROR/);
  for (const [change, code] of [
    [{ NossoNumero: "999999999" }, "OUR_NUMBER"], [{ ValorNominal: fixture.amount + 0.01 }, "NOMINAL_AMOUNT"],
    [{ ValorNominal: fixture.amount + 0.001 }, "NOMINAL_AMOUNT"], [{ ValorNominal: fixture.amount * 100 }, "NOMINAL_AMOUNT"],
    [{ ValorNominal: fixture.amount / 100 }, "NOMINAL_AMOUNT"], [{ DataVencimento: "2025-08-31" }, "DUE_DATE"],
    [{ NumeroDocumento: "OUTRO" }, "DOCUMENT_NUMBER"], [{ CodigoConvenio: "999999" }, "AGREEMENT"],
    [{ IdTituloEmpresa: "EMPRESA-2" }, "COMPANY_TITLE_ID"], [{ Pagador: { TipoPessoa: "F", NumeroCPFCNPJ: "00123456780" } }, "PAYER"],
    [{ CodigoSituacaoBoleto: 6 }, "STATUS"], [{ IndicadorPagamentoParcial: true }, "PARTIAL_POLICY"],
    [{ QuantidadePagamentoParcial: 2 }, "PARTIAL_COUNT"], [{ TipoValorAceito: 1 }, "ACCEPTED_VALUE_TYPE"],
  ] as const) {
    assert.throws(() => readBaneseSettlementEvidence({ ...title, IdTituloEmpresa: "EMPRESA-1" },
      { ...envelope, ...change }, [payment], expected), { message: "BANESE_PAYMENT_EVIDENCE_CONFLICT: PAYMENT_ENVELOPE_" + code });
  }
  assert.throws(() => readBaneseSettlementEvidence({ ...title, CodigoConvenio: "999999" }, envelope, [payment], expected), /PAYMENT_ENVELOPE_AGREEMENT/);
});

Deno.test("valores inválidos, baixa sem detalhe, estados terminais e estornos impedem quitação", () => {
  for (const CodigoSituacaoBoleto of [0, 1, 4, 5, 6, 7, 8, 99, null]) {
    assert.throws(() => readBaneseSettlementEvidence({ ...title, CodigoSituacaoBoleto }, envelope, [payment], expected),
      /PAYMENT_WITH_CONTRADICTORY_STATUS/);
  }
  assert.throws(() => readBaneseSettlementEvidence(title, envelope, [], expected), /PAID_WITHOUT_EFFECTIVE_PAYMENT/);
  for (const ValorPago of [99.999, 0, -1, null, "", true, "1e2", "1,00", "9007199254740992.01"]) {
    assert.throws(() => readBaneseSettlementEvidence(title, envelope, [{ ...payment, ValorPago }], expected), /INVALID_PAYMENT/);
  }
  for (const DataPagamento of ["", "2026-02-30", "2026-11-20invalid"]) {
    assert.throws(() => readBaneseSettlementEvidence(title, envelope, [{ ...payment, DataPagamento }], expected), /INVALID_PAYMENT/);
  }
  for (const change of [{ Estornado: true }, { TipoMovimento: "ESTORNO" }, { ValorEstorno: 1 }, { DataEstorno: "2026-11-21" }]) {
    assert.throws(() => readBaneseSettlementEvidence(title, envelope, [{ ...payment, ...change }], expected), /REVERSAL_OR_CANCELLATION/);
  }
  for (const next of [payment, { ...payment, ValorPago: 42 }]) {
    assert.throws(() => readBaneseSettlementEvidence(title, envelope, [payment, next], expected), /DUPLICATE_OR_AMBIGUOUS_PAYMENT/);
  }
});

Deno.test("importado aberto pode reler envelope vazio conflitante sem certificar ausência de pagamento", () => {
  const open = { ...title, CodigoSituacaoBoleto: 2 };
  const wrong = { ...envelope, DataVencimento: "2026-01-02" };
  const evidence = readBaneseSettlementEvidence(open, wrong, [], expected, true);
  assert.equal(evidence.paymentEnvelopeIdentity, "UNVERIFIED");
  assert.equal(evidence.paymentEnvelopeConflict, "PAYMENT_ENVELOPE_DUE_DATE");
  assert.equal(evidence.effectivePaymentCount, 0);
  assert.throws(() => readBaneseSettlementEvidence(open, wrong, [], expected), /PAYMENT_ENVELOPE_DUE_DATE/);
  assert.throws(() => readBaneseSettlementEvidence(open, wrong, [payment], expected, true), /PAYMENT_ENVELOPE_DUE_DATE/);
  assert.throws(() => readBaneseSettlementEvidence(title, wrong, [], expected, true), /PAID_WITHOUT_EFFECTIVE_PAYMENT/);
  assert.throws(() => readBaneseSettlementEvidence(open, { ...wrong, CodigoSituacaoBoleto: 3 }, [], expected, true), /PAYMENT_ENVELOPE_STATUS/);
  assert.throws(() => readBaneseSettlementEvidence({ ...open, ValorNominal: 1 }, wrong, [], expected, true), /PAYMENT_ENVELOPE_NOMINAL_AMOUNT/);
  assert.throws(() => readBaneseSettlementEvidence(open, { ...wrong, Erros: [{}] }, [], expected, true), /BANK_REPORTED_EVIDENCE_ERROR/);
});

Deno.test("consulta financeira exige os dois GETs e resposta estrita; os consumidores legados conservam seu contrato", async () => {
  const original = globalThis.fetch;
  let secondStatus = 200, secondBody: unknown = { ...envelope, PagamentosEfetivados: [payment] };
  const calls: string[] = [];
  const input = {
    convenio: expected.convenio, nossoNumero: expected.nossoNumero, expectedPayerDocument: expected.payerDocument,
    expectedDocumentNumber: expected.documentNumber, skipEffectivePaymentsWhenOfficiallyUnpaid: true,
    accessToken: { accessToken: "fixture", tokenType: "Bearer", expiresIn: null, scope: null, raw: {} },
  };
  globalThis.fetch = async (url, init) => {
    assert.equal(init?.method ?? "GET", "GET");
    const resource = String(url).endsWith("/pagamentos/efetivados") ? "pagamentos" : "titulo";
    calls.push(resource);
    return resource === "pagamentos" ? Response.json(secondBody, { status: secondStatus }) :
      Response.json({ ...title, CodigoSituacaoBoleto: 2 });
  };
  try {
    const admin = adminForBaneseReservation(true);
    const query = () => queryBaneseBoleto(admin, "sandbox", { ...input, requireSettlementEvidence: true });
    assert.equal((await query()).settlementEvidence?.paymentEnvelopeIdentity, "MATCHED");
    assert.deepEqual(calls.splice(0), ["titulo", "pagamentos"]);
    secondBody = { ...envelope, NossoNumero: "999999999", PagamentosEfetivados: [payment] };
    await assert.rejects(query, /PAYMENT_ENVELOPE_OUR_NUMBER/);
    secondStatus = 404;
    await assert.rejects(query, /404/);
    const legacyImport = () => queryBaneseBoleto(admin, "sandbox", {
      ...input, requireSettlementEvidence: true, allowUnverifiedEmptyPendingEnvelope: true,
    });
    await assert.rejects(legacyImport, /404/);
    secondStatus = 200;
    secondBody = { ...envelope, ValorNominal: fixture.amount * 100, PagamentosEfetivados: [] };
    const empty = await legacyImport();
    assert.equal(empty.paid, false);
    assert.equal(empty.settlementEvidence?.paymentEnvelopeConflict, "PAYMENT_ENVELOPE_NOMINAL_AMOUNT");
    calls.length = 0;
    const legacy = await queryBaneseBoleto(admin, "sandbox", input);
    assert.equal(legacy.settlementEvidence, undefined);
    assert.deepEqual(calls, ["titulo"]);
  } finally { globalThis.fetch = original; }
});
