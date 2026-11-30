import assert from "node:assert/strict";
import {
  createMercadoPagoCardOrder, decodeMercadoPagoCardOrder, fingerprintMercadoPagoCardToken,
  readMercadoPagoCardInstrument, verifyMercadoPagoCardAccount,
} from "./client.ts";
import { mercadoPagoCardInstallmentTerms } from "../../checkout/mercado-pago-card-target.ts";

const card = { token: "synthetic_token_only", paymentMethodId: "visa", installments: 3 };
const input = {
  requestId: "a9a8d074-a041-42e7-9c30-f81597717d5b",
  receivableId: "a9e81f60-9b41-4d68-bf8f-3441d8aa1211",
  environment: "sandbox" as const, amount: 99.9,
  email: "synthetic-student@example.org", accessToken: "synthetic-provider-secret",
  merchantId: "1234", applicationId: "5678", card,
};
const order = {
  id: "ORDTST01JS2V6CM8KJ0EC4H502TGK1WP", status: "processed", status_detail: "accredited",
  user_id: "1234", country_code: "BRA", currency: "BRL", external_reference: input.receivableId,
  total_amount: "99.90", integration_data: { application_id: "5678" },
  transactions: { payments: [{ id: "PAY01234", status: "processed", status_detail: "accredited", amount: "99.90",
    payment_method: { id: "visa", type: "credit_card", installments: 3, token: card.token } }] },
};

Deno.test("Ordena somente crédito tokenizado e não grava token, chave ou e-mail no vínculo", async () => {
  let calls = 0;
  const bound = await createMercadoPagoCardOrder(input, async (url, init) => {
    calls++;
    assert.equal(url, "https://api.mercadopago.com/v1/orders");
    assert.equal(init?.method, "POST");
    assert.equal(init?.redirect, "error");
    assert.equal(new Headers(init?.headers).get("X-Idempotency-Key"), input.requestId);
    assert.deepEqual(JSON.parse(String(init?.body)), {
      type: "online", processing_mode: "automatic", capture_mode: "automatic", total_amount: "99.90",
      external_reference: input.receivableId, payer: { email: "test_payer@example.com" },
      transactions: { payments: [{ amount: "99.90", payment_method: {
        type: "credit_card", id: "visa", token: card.token, installments: 3,
      } }] },
    });
    return Response.json(order);
  });
  assert.equal(calls, 1);
  assert.equal(bound.orderId, order.id);
  assert.equal(bound.statusDetail, "accredited");
  assert.doesNotMatch(JSON.stringify(bound), /synthetic|token|email/);
});

Deno.test("Order não pode ser vinculada a outro vendedor, aplicação, título, valor ou parcelas", () => {
  for (const changed of [
    { user_id: "1235" }, { integration_data: { application_id: "5679" } },
    { external_reference: input.requestId }, { total_amount: "99.89" }, { live_mode: true },
    { transactions: { payments: [{ ...order.transactions.payments[0],
      payment_method: { type: "credit_card", id: "visa", installments: 4 } }] } },
  ]) {
    assert.throws(() => decodeMercadoPagoCardOrder({ ...order, ...changed }, input), /identidade/);
  }
});

Deno.test("402 comprovado preserva a ordem retornada, queda de rede fica pendente", async () => {
  const failure = { ...order, status: "failed", status_detail: "rejected_by_issuer" };
  const bound = await createMercadoPagoCardOrder(input, async () => Response.json({ data: failure }, { status: 402 }));
  assert.equal(bound.orderId, failure.id);
  assert.equal(bound.status, "failed");
  await assert.rejects(() => createMercadoPagoCardOrder(input, async () => { throw Error("timeout"); }), /aguarda conferência/);
  await assert.rejects(() => createMercadoPagoCardOrder(input, async () => Response.json({ errors: [] }, { status: 402 })), /aguarda conferência/);
});

Deno.test("Backend recusa instrumentos não autorizados ou dados crus de cartão", async () => {
  const credit = { ...card, paymentTypeId: "credit_card" };
  assert.deepEqual(readMercadoPagoCardInstrument(credit), card);
  assert.throws(() => readMercadoPagoCardInstrument({ ...credit, paymentTypeId: "debit_card" }), /tokenizados/);
  assert.throws(() => readMercadoPagoCardInstrument({ ...credit, cardNumber: "test" }), /tokenizados/);
  assert.throws(() => readMercadoPagoCardInstrument({ ...credit, installments: 13 }), /tokenizados/);
  const numberWithoutLetters = "0123456789012345";
  assert.throws(() => readMercadoPagoCardInstrument({ ...credit, token: numberWithoutLetters }), /tokenizados/);
  assert.throws(() => readMercadoPagoCardInstrument({ ...credit, token: "0123-4567-8901-2345" }), /tokenizados/);
  let posted = false;
  await assert.rejects(() => createMercadoPagoCardOrder({ ...input, card: { ...card, token: numberWithoutLetters } }, async () => {
    posted = true;
    return Response.json(order);
  }), /tokenizados/);
  assert.equal(posted, false);
  assert.match(await fingerprintMercadoPagoCardToken(card.token), /^[0-9a-f]{64}$/);
});

Deno.test("Checkout rejeita Public Key mal configurada antes de consultar o vendedor", async () => {
  const values: Record<string, string> = {
    access_token: "synthetic-access-token",
    public_key: "APP_USR-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    webhook_secret: "APP_USR-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  };
  const admin = { rpc(_name: string, { p_secret_name }: { p_secret_name: string }) {
    const kind = p_secret_name.replace(/^payment_gateway_mercado_pago_sandbox_/, "");
    return Promise.resolve({ data: values[kind], error: null });
  } };
  const credential = { environment: "sandbox", provider_code: "mercado_pago", configured: true, last_test_status: "OK",
    access_token_configured: true, public_key_configured: true, webhook_secret_configured: true, metadata: { merchantId: "1234" } };
  let called = false;
  await assert.rejects(() => verifyMercadoPagoCardAccount({ admin, environment: "sandbox", credential,
    request: async () => { called = true; return Response.json({}); },
  }), /conta Mercado Pago/);
  assert.equal(called, false);
});

Deno.test("Condições seguem o curso EAD e o tipo de título das turmas", () => {
  const courseFinance = { metodosRecebimento: { cartao: true }, cartao: { aceitar: true, maxParcelas: 8, repassarCustoParcelamento: true } };
  const turmaPolicy = { habilitado: true, max_parcelas_matricula: 3, max_parcelas_mensalidade: 6, repassar_juros: true };
  assert.deepEqual(mercadoPagoCardInstallmentTerms({ modality: "EAD", courseFinance, turmaPolicy: null }), {
    enabled: true, maxInstallments: 8, passInstallmentCost: true,
  });
  assert.equal(mercadoPagoCardInstallmentTerms({ modality: "EAD", courseFinance: {
    ...courseFinance, cartao: { ...courseFinance.cartao, repassarCustoParcelamento: false },
  }, turmaPolicy: null }).maxInstallments, 1);
  for (const receivableType of ["MATRICULA", "REMATRICULA", "PARCELA"]) {
    assert.equal(mercadoPagoCardInstallmentTerms({ modality: "TECNICO", courseFinance: null, turmaPolicy, receivableType }).maxInstallments,
      receivableType === "PARCELA" ? 6 : 3);
  }
  assert.equal(mercadoPagoCardInstallmentTerms({ modality: "LIVRE", courseFinance: null, turmaPolicy, receivableType: "PARCELA" }).maxInstallments, 6);
  assert.equal(mercadoPagoCardInstallmentTerms({ modality: "ESPECIALIZACAO", courseFinance: null, turmaPolicy: null }).enabled, false);
});
