import assert from "node:assert/strict";
import { queryBaneseBoleto } from "../banese/core/adapter/boleto-query.ts";
import { BANESE_DOCUMENT_FIXTURE as fixture } from "../banese/internal/testing/document-fixture.ts";
import { mapBaneseFinancialTermsToPayload, normalizeBaneseFinancialTerms } from "../banese/internal/financial-terms.ts";
import { fakeAdmin, receivableFixture, RECEIVABLE_ID, PAYER_DOCUMENT } from "../gateways/api/banese-test-harness.ts";
import { BANESE_DISCOUNT_REMOVAL_PENDING } from "../gateways/api/banese-discount-removal.ts";
import { isReviewedPaymentInput, reconcileReviewedPayment } from "./reviewed-payment.ts";
import { handleWorkerActionRequest } from "./worker-action.ts";
import { reconcileQueuedBaneseReceivable } from "./queued-payment-observation.ts";

const input = { receivableId: RECEIVABLE_ID, expectedAmount: fixture.amount - 10, expectedPaymentDate: fixture.dueDate };
const reviewAdmin = () => {
  const row = receivableFixture({
    gateway_environment: "production", gateway_boleto_convenio: fixture.beneficiary.agreement,
    gateway_boleto_agencia: fixture.beneficiary.agency,
    gateway_boleto_linha_digitavel: fixture.digitableLine,
    gateway_boleto_codigo_barras: fixture.barcode,
    gateway_last_error: "Consulta Banese requer revisão financeira.",
  });
  const admin = fakeAdmin(row);
  Object.assign(admin.tables.payment_gateway_transactions[0], {
    bank_slip_digitable_line: fixture.digitableLine, bank_slip_barcode: fixture.barcode,
    raw_payload: { response: { recorded: true } },
  });
  Object.assign(admin.tables.payment_gateway_credentials[0], {
    environment: "production", metadata: {
      baneseBoletoConvenio: fixture.beneficiary.agreement,
      baneseAgencia: fixture.beneficiary.agency, baneseConta: fixture.beneficiary.account,
    },
  });
  admin.tables.banese_reconciliation_queue = [{ receivable_id: RECEIVABLE_ID, environment: "production",
    state: "QUARANTINED", last_error_class: "REVIEW_REQUIRED", last_result: "ERROR", modality: "TECNICO" }];
  return admin;
};

const withBank = async (
  work: (query: typeof queryBaneseBoleto, requests: string[]) => Promise<void>,
  paymentValue = input.expectedAmount, paymentDate = input.expectedPaymentDate,
  titleOverrides: Record<string, unknown> = {},
  importedByBankDiscovery = false,
  recoverPix = false,
  envelopeOverrides: Record<string, unknown> = {},
) => {
  const originalFetch = globalThis.fetch;
  const requests: string[] = [];
  const title = {
    ...mapBaneseFinancialTermsToPayload(normalizeBaneseFinancialTerms(fixture.financialTerms!)),
    NossoNumero: fixture.ourNumber, NumeroLinhaDigitavel: fixture.digitableLine,
    NumeroCodigoBarras: fixture.barcode, ValorNominal: fixture.amount,
    DataVencimento: fixture.dueDate, CodigoSituacaoBoleto: 3,
    NumeroDocumento: RECEIVABLE_ID.slice(0, 15), IdTituloEmpresa: RECEIVABLE_ID.slice(0, 25),
    Pagador: { TipoPessoa: "F", NumeroCPFCNPJ: PAYER_DOCUMENT }, ...titleOverrides,
  };
  globalThis.fetch = async (value, init) => {
    const url = value instanceof Request ? value.url : String(value);
    const payments = url.endsWith("/pagamentos/efetivados");
    requests.push(`${init?.method ?? "GET"} ${payments ? "payments" : "title"}`);
    return new Response(JSON.stringify(payments ? { ...(importedByBankDiscovery ? title : {}), PagamentosEfetivados: [{
      ValorPago: paymentValue, DataPagamento: paymentDate, BancoRecebedor: "047",
    }], ...envelopeOverrides } : title), { status: 200 });
  };
  const query: typeof queryBaneseBoleto = (admin, environment, request) => {
    assert.equal(request.validateTitleIdentity, true);
    assert.equal(request.recoverPix, recoverPix);
    assert.equal(request.strictEffectivePayments, true);
    assert.equal(request.skipEffectivePaymentsWhenOfficiallyUnpaid, false);
    assert.equal(request.expectedDocumentNumber, importedByBankDiscovery ? undefined : RECEIVABLE_ID.slice(0, 15));
    assert.equal(request.expectedCompanyTitleId, importedByBankDiscovery ? undefined : RECEIVABLE_ID.slice(0, 25));
    if (importedByBankDiscovery) {
      assert.equal(request.expectedAgency, fixture.beneficiary.agency);
      assert.equal(request.expectedAccount, fixture.beneficiary.account.replace(/\D/g, ""));
    }
    return queryBaneseBoleto(admin, environment, { ...request, accessToken: {
      accessToken: "synthetic-token", tokenType: "Bearer", expiresIn: 3600, scope: null, raw: null,
    } });
  };
  try { await work(query, requests); } finally { globalThis.fetch = originalFetch; }
};

Deno.test("revisão explícita baixa total/data autorizados com evidência atômica e replay sem duplicar", async () => {
  const admin = reviewAdmin();
  let reviewedAt = "";
  await withBank(async (queryBoleto, requests) => {
    for (let replay = 0; replay < 2; replay++) {
      const result = await reconcileReviewedPayment(admin, input, { queryBoleto });
      assert.equal(result.success, true);
      assert.equal(result.paid, true);
      assert.equal(result.reviewRecorded, true);
      assert.equal(admin.tables.contas_receber[0].valor_pago, input.expectedAmount);
      assert.equal(admin.tables.contas_receber[0].data_pagamento, input.expectedPaymentDate);
      assert.equal(admin.tables.contas_receber[0].gateway_last_error, null);
      assert.equal(admin.tables.payment_gateway_transactions.length, 1);
      const receipt = admin.tables.payment_gateway_transactions[0].raw_payload.paymentVarianceReview;
      assert.equal(receipt.authority, "EXPLICIT_MANAGER_REVIEW");
      assert.equal(receipt.reason, "OFFICIAL_PAYMENT_CONFIRMED_WITH_UNITEMIZED_VARIANCE");
      assert.equal(receipt.amount, input.expectedAmount);
      assert.equal(receipt.paymentDate, input.expectedPaymentDate);
      assert.equal(receipt.varianceFromNominal, -10);
      assert.equal(receipt.varianceFromCalculatedExpected, 9.9);
      assert.equal(receipt.paidComponents, null);
      if (replay) assert.equal(receipt.reviewedAt, reviewedAt);
      reviewedAt = receipt.reviewedAt;
      admin.tables.banese_reconciliation_queue[0].state = "DONE";
      const serialized = JSON.stringify(result);
      for (const secret of [PAYER_DOCUMENT, fixture.digitableLine, fixture.barcode, fixture.ourNumber, "synthetic-token"]) {
        assert.equal(serialized.includes(secret), false);
      }
    }
    assert.deepEqual(requests, ["GET title", "GET payments", "GET title", "GET payments"]);
    assert.equal(admin.updateAttempts.some((attempt) => /queue|run|attempt/.test(attempt.table)), false);
    assert.deepEqual(admin.tables.inscricoes_online, []);
  });
});

Deno.test("revisão rejeita total/data diferentes, identidade remota divergente e corrida CAS", async () => {
  for (const [amount, date, expectedError] of [
    [input.expectedAmount + .01, input.expectedPaymentDate, /OFFICIAL_EVIDENCE_DIVERGENCE/],
    [input.expectedAmount + .001, input.expectedPaymentDate, /INVALID_PAYMENT_AMOUNT_OR_DATE/],
    [input.expectedAmount, "2026-08-16", /OFFICIAL_EVIDENCE_DIVERGENCE/],
  ] as const) {
    const admin = reviewAdmin();
    await withBank(async (queryBoleto) => {
      await assert.rejects(() => reconcileReviewedPayment(admin, input, { queryBoleto }), expectedError);
      assert.equal(admin.tables.contas_receber[0].status, "PENDENTE");
      assert.equal(admin.updateAttempts.length, 0);
    }, amount, date);
  }
  for (const title of [{ Pagador: { TipoPessoa: "F", NumeroCPFCNPJ: "11111111111" } },
    { NumeroDocumento: "another-title" }, { IdTituloEmpresa: "another-company-title" }]) {
    const admin = reviewAdmin();
    await withBank(async (queryBoleto, requests) => {
      await assert.rejects(() => reconcileReviewedPayment(admin, input, { queryBoleto }));
      assert.deepEqual(requests, ["GET title"]);
      assert.equal(admin.updateAttempts.length, 0);
    }, input.expectedAmount, input.expectedPaymentDate, title);
  }
  const concurrent = reviewAdmin();
  concurrent.beforeReceivableUpdate = (row) => { row.updated_at = "2026-08-16T12:00:00Z"; };
  await withBank(async (queryBoleto) => {
    await assert.rejects(() => reconcileReviewedPayment(concurrent, input, { queryBoleto }), /mudou durante/);
    assert.equal(concurrent.tables.contas_receber[0].status, "PENDENTE");
    assert.equal(concurrent.tables.payment_gateway_transactions[0].raw_payload.paymentVarianceReview, undefined);
  });
});

Deno.test("aprovação humana exata não libera dois efeitos iguais nem pagamentos de outro título", async () => {
  const half = { ValorPago: input.expectedAmount / 2, DataPagamento: input.expectedPaymentDate };
  for (const [overrides, code] of [
    [{ NossoNumero: "999999999" }, /PAYMENT_ENVELOPE_OUR_NUMBER/],
    [{ PagamentosEfetivados: [half, half] }, /DUPLICATE_OR_AMBIGUOUS_PAYMENT/],
  ] as const) {
    const admin = reviewAdmin();
    await withBank(async (queryBoleto) => {
      await assert.rejects(() => reconcileReviewedPayment(admin, input, { queryBoleto }), code);
      assert.equal(admin.tables.contas_receber[0].status, "PENDENTE");
      assert.equal(admin.updateAttempts.length, 0);
    }, input.expectedAmount, input.expectedPaymentDate, {}, false, false, overrides);
  }
});

Deno.test("revisão exige quarentena, origem API, transação única e beneficiário válido", async () => {
  for (const change of [
    (admin: ReturnType<typeof reviewAdmin>) => { admin.tables.banese_reconciliation_queue[0].state = "READY"; },
    (admin: ReturnType<typeof reviewAdmin>) => { admin.tables.banese_reconciliation_queue[0].last_error_class = "TIMEOUT"; },
    (admin: ReturnType<typeof reviewAdmin>) => { admin.tables.contas_receber[0].gateway_submission_status = "API_AMBIGUOUS"; },
    (admin: ReturnType<typeof reviewAdmin>) => { admin.tables.payment_gateway_transactions.push({ ...admin.tables.payment_gateway_transactions[0] }); },
    (admin: ReturnType<typeof reviewAdmin>) => { admin.tables.payment_gateway_transactions[0].raw_payload.importSource = "BANESE_PORTAL_LEGACY_PDF"; },
    (admin: ReturnType<typeof reviewAdmin>) => { admin.tables.payment_gateway_transactions[0].raw_payload.importSource = "BANESE_API_LEGACY_DISCOVERY"; },
    (admin: ReturnType<typeof reviewAdmin>) => { admin.tables.contas_receber[0].gateway_environment = "sandbox"; },
    (admin: ReturnType<typeof reviewAdmin>) => { admin.tables.contas_receber[0].gateway_boleto_agencia = "000"; },
    (admin: ReturnType<typeof reviewAdmin>) => { admin.tables.payment_gateway_credentials[0].metadata.baneseConta = "000000000"; },
    (admin: ReturnType<typeof reviewAdmin>) => { admin.tables.contas_receber[0].gateway_last_error = BANESE_DISCOUNT_REMOVAL_PENDING; },
    (admin: ReturnType<typeof reviewAdmin>) => { admin.tables.contas_receber[0].status = "PAGO"; },
  ]) {
    const admin = reviewAdmin(); change(admin);
    let queried = false;
    const queryBoleto = (() => { queried = true; throw new Error("must not query"); }) as typeof queryBaneseBoleto;
    await assert.rejects(() => reconcileReviewedPayment(admin, input, { queryBoleto }));
    assert.equal(queried, false);
    assert.equal(admin.updateAttempts.length, 0);
  }
});

Deno.test("revisão bloqueia corrida para manutenção antes de qualquer GET/PUT", async () => {
  const admin = reviewAdmin();
  const originalFrom = admin.from.bind(admin);
  let reads = 0;
  admin.from = (table: string) => {
    if (table === "contas_receber" && ++reads === 2) admin.tables.contas_receber[0].gateway_last_error = BANESE_DISCOUNT_REMOVAL_PENDING;
    return originalFrom(table);
  };
  let queried = false;
  const queryBoleto = (() => { queried = true; throw new Error("must not query"); }) as typeof queryBaneseBoleto;
  await assert.rejects(() => reconcileReviewedPayment(admin, input, { queryBoleto }), /REVIEWED_PAYMENT_MAINTENANCE_NOT_ALLOWED/);
  assert.equal(queried, false);
  assert.equal(admin.updateAttempts.length, 0);
});

const request = (body: unknown) => new Request("https://worker.test", { method: "POST", body: JSON.stringify(body) });
Deno.test("dispatcher valida centavos/data e recusa authority/motivo arbitrários", async () => {
  let calls = 0;
  const failure = async () => { calls++; throw new Error("private bank response"); };
  for (const change of [{ expectedAmount: 0 }, { expectedAmount: 10.001 }, { expectedAmount: "100" },
    { expectedPaymentDate: "2026-02-30" }, { expectedPaymentDate: "2026-15-11" },
    { authority: "arbitrary" }, { reason: "arbitrary" }, { receivableId: "invalid" },
    { reviewDocumentConflict: "true" }, { reviewDocumentConflict: false }]) {
    const response = await handleWorkerActionRequest(request({ action: "reconcile_reviewed_payment", ...input, ...change }), {}, undefined, failure);
    assert.equal(response?.status, 400);
  }
  assert.equal(calls, 0);
  const response = await handleWorkerActionRequest(request({ action: "reconcile_reviewed_payment", ...input }), {}, undefined, failure);
  assert.equal(response?.status, 422);
  assert.equal((await response!.text()).includes("private"), false);
  assert.equal(calls, 1);
  assert.equal(isReviewedPaymentInput(input), true);
});

Deno.test("revisão de pagamento confirmado por descoberta oficial exige par exato e revalida o replay", async () => {
  const admin = reviewAdmin();
  const transaction = admin.tables.payment_gateway_transactions[0];
  transaction.raw_payload = { importSource: "BANESE_API_LEGACY_DISCOVERY", convenio: fixture.beneficiary.agreement };
  admin.tables.banese_reconciliation_queue[0].last_error_class = "BANK_PAYMENT_VARIANCE";
  admin.tables.banese_reconciliation_queue[0].last_checked_at = "2026-08-15T20:00:00Z";
  admin.tables.banese_reconciliation_attempts = [{ receivable_id: RECEIVABLE_ID, environment: "production", result: "ERROR",
    remote_status: "PAID", error_class: "BANK_PAYMENT_VARIANCE", created_at: "2026-08-15T20:00:00Z",
    payment_review_evidence: { source: "PagamentosEfetivados", paymentDate: input.expectedPaymentDate,
      amount: input.expectedAmount, minimum: fixture.amount - 19.9, expected: fixture.amount - 19.9, maximum: fixture.amount - 19.9 } }];
  admin.tables.contas_receber[0].gateway_last_error = "Pagamento confirmado pelo Banese, em revisão financeira.";
  await withBank(async (queryBoleto, requests) => {
    await assert.rejects(() => reconcileReviewedPayment(admin, { ...input, expectedAmount: input.expectedAmount + 1 }, { queryBoleto }),
      /RECORDED_EVIDENCE_DIVERGENCE/);
    const wrongPair: typeof queryBaneseBoleto = async (...args) => {
      const snapshot = await queryBoleto(...args);
      return { ...snapshot, raw: { ...snapshot.raw, NumeroLinhaDigitavel: "0".repeat(47) } };
    };
    await assert.rejects(() => reconcileReviewedPayment(admin, input, { queryBoleto: wrongPair }), /EVIDENCE_DIVERGENCE/);
    assert.equal(admin.tables.contas_receber[0].status, "PENDENTE");
    const first = await reconcileReviewedPayment(admin, input, { queryBoleto });
    assert.equal(first.paid, true);
    assert.equal(admin.tables.contas_receber[0].gateway_last_error, null);
    admin.tables.banese_reconciliation_queue[0].state = "DONE";
    const replay = await reconcileReviewedPayment(admin, input, { queryBoleto });
    assert.equal(replay.reviewRecorded, true);
    assert.equal(admin.tables.payment_gateway_transactions.length, 1);
    assert.equal(transaction.raw_payload.importSource, "BANESE_API_LEGACY_DISCOVERY");
    assert.deepEqual(requests, Array(3).fill(["GET title","GET payments"]).flat());
  }, input.expectedAmount, input.expectedPaymentDate, { NumeroDocumento: undefined, IdTituloEmpresa: undefined }, true);
});

Deno.test("primeira observação de pago com divergência e QR novo arquiva revisão sem gravar Pix auxiliar", async () => {
  const admin = reviewAdmin();
  const calls: string[] = [];
  const prior = admin.rpc.bind(admin);
  admin.rpc = (name, args) => {
    calls.push(name);
    if (name === "record_banese_payment_observation") {
      assert.equal(args.p_title.receivableUpdatedAt, admin.tables.contas_receber[0].updated_at);
      assert.equal(args.p_kind, "BANK_PAYMENT_VARIANCE");
      return Promise.resolve({ data: { persisted: true, persistedAt: new Date().toISOString() }, error: null });
    }
    return prior(name, args);
  };
  await withBank(async (query, requests) => {
    const paidWithQr: typeof queryBaneseBoleto = async (...args) => ({
      ...await query(...args), pixPayload: "new-qr", pixEncodedImage: "new-image",
    });
    const result = await reconcileQueuedBaneseReceivable(admin, RECEIVABLE_ID, paidWithQr, "run", Date.now());
    assert.equal(result.review, true);
    assert.deepEqual(requests, ["GET title","GET payments"]);
    assert.deepEqual(calls, ["record_banese_payment_observation"]);
    assert.equal(admin.tables.contas_receber[0].status, "PENDENTE");
  },input.expectedAmount,input.expectedPaymentDate,{},false,true);
});

const documentAdmin = (amount: number) => {
  const admin = reviewAdmin();
  const expected = Math.round((fixture.amount - 19.9) * 100) / 100;
  const observedAt = "2026-08-15T20:00:00Z";
  Object.assign(admin.tables.contas_receber[0], {
    gateway_last_error: "Pagamento confirmado pelo Banese, em revisão financeira.",
    gateway_status: "PENDING", categoria: "MENSALIDADE", tipo_lancamento: "PARCELA",
  });
  Object.assign(admin.tables.payment_gateway_transactions[0], {
    remote_status: "PENDING",
    raw_payload: { importSource: "BANESE_API_LEGACY_DISCOVERY", convenio: fixture.beneficiary.agreement },
  });
  Object.assign(admin.tables.banese_reconciliation_queue[0], {
    last_error_class: "BANK_PAYMENT_IDENTITY_REVIEW", last_checked_at: observedAt,
  });
  admin.tables.banese_reconciliation_attempts = [{
    receivable_id: RECEIVABLE_ID, environment: "production", result: "ERROR", remote_status: "PAID",
    error_class: "BANK_PAYMENT_IDENTITY_REVIEW", created_at: observedAt,
    payment_review_evidence: {
      source: "PagamentosEfetivados", paymentDate: input.expectedPaymentDate, amount,
      identityConflict: "PAYMENT_ENVELOPE_DOCUMENT_NUMBER", minimum: expected, expected, maximum: expected,
    },
  }];
  return admin;
};
const fullTitle = {
  CodigoConvenio: fixture.beneficiary.agreement, TipoValorAceito: 3,
  IndicadorPagamentoParcial: false, QuantidadePagamentoParcial: 0,
};

Deno.test("a autorização da divergência de documento exige prova anterior e uma nova quitação inequívoca", async () => {
  for (const extra of [0, 18]) {
    const expectedAmount = (Math.round((fixture.amount - 19.9) * 100) + extra) / 100;
    const admin = documentAdmin(expectedAmount);
    const approved = { ...input, expectedAmount, reviewDocumentConflict: true as const };
    await withBank(async (queryBoleto, requests) => {
      await assert.rejects(() => reconcileReviewedPayment(admin, { ...input, expectedAmount }, { queryBoleto }));
      await assert.rejects(() => reconcileReviewedPayment(admin, { ...approved, expectedAmount: expectedAmount + 1 }, { queryBoleto }));
      assert.equal(requests.length, 0);
      const result = await reconcileReviewedPayment(admin, approved, { queryBoleto });
      assert.equal(result.paid, true);
      assert.equal(admin.tables.contas_receber[0].valor_pago, expectedAmount);
      const raw = admin.tables.payment_gateway_transactions[0].raw_payload;
      assert.equal(raw.paymentVarianceReview.identityConflict, "PAYMENT_ENVELOPE_DOCUMENT_NUMBER");
      assert.equal(raw.importedPaymentIdentity, "DOCUMENT_REVIEWED");
      assert.equal((await reconcileReviewedPayment(admin, approved, { queryBoleto })).reviewRecorded, true);
      assert.equal(admin.tables.payment_gateway_transactions.length, 1);
    }, expectedAmount, input.expectedPaymentDate, fullTitle, true, false, { NumeroDocumento: "outro" });
  }
});

Deno.test("divergência de documento não admite identificação incompleta, segundo conflito ou quitação parcial", async () => {
  for (const [first, second] of [
    [{}, { Pagador: undefined }], [{}, { NossoNumero: "999999999" }],
    [{}, { CodigoConvenio: undefined }], [{}, { IdTituloEmpresa: undefined }],
    [{ IndicadorPagamentoParcial: true }, {}], [{ CodigoSituacaoBoleto: 2 }, {}],
    [{}, { DataVencimento: "2027-04-01" }], [{}, { ValorNominal: fixture.amount + 1 }],
  ] as const) {
    const admin = documentAdmin(input.expectedAmount);
    await withBank(async (queryBoleto) => {
      await assert.rejects(() => reconcileReviewedPayment(admin, { ...input, reviewDocumentConflict: true }, { queryBoleto }));
      assert.equal(admin.tables.contas_receber[0].status, "PENDENTE");
      assert.equal(admin.updateAttempts.length, 0);
    }, input.expectedAmount, input.expectedPaymentDate, { ...fullTitle, ...first }, true, false,
      { NumeroDocumento: "outro", ...second });
  }
});
