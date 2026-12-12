import assert from "node:assert/strict";
import { cancelTechnicalBoletoAfterCard, confirmTechnicalBoletoOpenForCard } from "./mercado-pago-banese-card.ts";
import { bankPaymentReviewMessage } from "../../banese/internal/payment-under-review.ts";
import { BANESE_DOCUMENT_FIXTURE as doc } from "../../banese/internal/testing/document-fixture.ts";
import { fakeAdmin, receivableFixture, RECEIVABLE_ID, PAYER_DOCUMENT } from "../api/banese-test-harness.ts";
import { MercadoPagoCardCheckoutError } from "../mercado-pago/orders/client.ts";
import type { BankCancellation, ReceiptBank } from "../../financial-receivable-payment/bank.ts";

const requestId = "00000000-0000-4000-8000-000000000001";
const lease = "00000000-0000-4000-8000-000000000002";
const receipt = { gateway_environment: "production", gateway_boleto_convenio: "1234", gateway_payment_id: "000000012" };
const evidence: BankCancellation = {
  convenio: "1234", nossoNumero: "000000012", situationCode: 5, remoteStatus: "CANCELED", alreadyCanceled: false,
  mutationAttempted: true, pixAvailable: false, pixPayload: null, pixEncodedImage: null, raw: {},
};
const fixture = (mode: string, started = true, environment = "production") => {
  const calls: string[] = [];
  const admin = { async rpc(name: string, params: any) {
    calls.push(name);
    assert.equal(params.p_request_id, requestId);
    if (name.endsWith("claim_banese_card_cancellation")) return {
      data: { mode, leaseToken: lease, receivable: { ...receipt, gateway_environment: environment } }, error: null,
    };
    assert.equal(params.p_lease, lease);
    if (name.endsWith("start_banese_card_cancellation")) return { data: started, error: null };
    assert.deepEqual({ ...params.p_evidence, confirmedAt: undefined }, {
      source: "banese_get_effective_payments", situationCode: 5, paymentsCount: 0,
      remotePaymentId: receipt.gateway_payment_id, confirmedAt: undefined,
    });
    return { data: true, error: null };
  } };
  return { admin, calls };
};

Deno.test("marca a intenção antes da baixa Banese e só conclui com situação 5 comprovada", async () => {
  const { admin, calls } = fixture("CANCEL_ALLOWED");
  const bank: ReceiptBank = async (_claim, start) => {
    assert.deepEqual(calls, ["mercado_pago_claim_banese_card_cancellation"]);
    await start();
    return evidence;
  };
  assert.equal(await cancelTechnicalBoletoAfterCard(admin, requestId, bank), true);
  assert.deepEqual(calls, ["mercado_pago_claim_banese_card_cancellation", "mercado_pago_start_banese_card_cancellation",
    "mercado_pago_finish_banese_card_cancellation"]);
});

Deno.test("a confirmação depois de uma intenção anterior usa prova de cancelamento sem uma nova mutação", async () => {
  const { admin, calls } = fixture("CONFIRM_ONLY");
  assert.equal(await cancelTechnicalBoletoAfterCard(admin, requestId, async claim => {
    assert.equal(claim.mode, "CONFIRM_ONLY");
    return { ...evidence, alreadyCanceled: true, mutationAttempted: false };
  }), true);
  assert.deepEqual(calls, ["mercado_pago_claim_banese_card_cancellation", "mercado_pago_finish_banese_card_cancellation"]);
});

Deno.test("título ainda aberto, intenção recusada ou sandbox deixam o recebível sem baixa", async () => {
  const pending = fixture("CANCEL_ALLOWED");
  await assert.rejects(() => cancelTechnicalBoletoAfterCard(pending.admin, requestId,
    async () => ({ ...evidence, situationCode: 2, remoteStatus: "PENDING" })));
  assert.equal(pending.calls.length, 1);
  const noLease = fixture("CANCEL_ALLOWED", false);
  await assert.rejects(() => cancelTechnicalBoletoAfterCard(noLease.admin, requestId, async (_claim, start) => {
    await start();
    return evidence;
  }));
  assert.equal(noLease.calls.length, 2);
  const sandbox = fixture("CANCEL_ALLOWED", true, "sandbox");
  let reachedBank = false;
  await assert.rejects(() => cancelTechnicalBoletoAfterCard(sandbox.admin, requestId, async () => {
    reachedBank = true;
    return evidence;
  }));
  assert.equal(reachedBank, false);
});

const verifyCardTitle = async (options: {
  row?: Record<string, unknown>; situation?: number; paymentEnvelope?: unknown; paymentsStatus?: number;
}) => {
  const db = fakeAdmin(receivableFixture({
    gateway_environment: "production", gateway_boleto_convenio: doc.beneficiary.agreement,
    gateway_boleto_agencia: doc.beneficiary.agency, gateway_boleto_linha_digitavel: doc.digitableLine,
    gateway_boleto_codigo_barras: doc.barcode, gateway_last_error: null, data_pagamento: null,
    gateway_financial_terms: { nominalAmount: doc.amount, dueDate: doc.dueDate }, ...options.row,
  }));
  db.tables.payment_gateway_credentials[0] = { provider_code:"banese_card", environment:"production",
    metadata:{ baneseBoletoConvenio:doc.beneficiary.agreement, baneseAgencia:doc.beneficiary.agency, baneseConta:doc.beneficiary.account } };
  const requests: string[] = [];
  const client = { from:(table: string) => ({
    select:(fields: string) => {
      if (table === "contas_receber") {
        assert.ok(fields.split(",").map(field => field.trim()).includes("gateway_last_error"));
        assert.ok(fields.split(",").map(field => field.trim()).includes("data_pagamento"));
      }
      return db.from(table).select(fields);
    },
  }), rpc:async (name: string) => {
    assert.equal(name, "payment_gateway_get_secret");
    return {data:"fixture-credential",error:null};
  }};
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (address, init) => {
    if (init?.method === "POST") {
      requests.push("oauth");
      return Response.json({access_token:"fixture-access",token_type:"Bearer",expires_in:180});
    }
    const url = String(address);
    if (url.endsWith("/pagamentos/efetivados")) {
      requests.push("GET effective payments");
      return Response.json(options.paymentEnvelope ?? {PagamentosEfetivados:[]}, {status:options.paymentsStatus ?? 200});
    }
    requests.push("GET title");
    assert.ok(url.endsWith("/boletos/" + doc.ourNumber));
    return Response.json({ NossoNumero:doc.ourNumber, NumeroDocumento:RECEIVABLE_ID.slice(0,15),
      IdTituloEmpresa:RECEIVABLE_ID.slice(0,25), NumeroLinhaDigitavel:doc.digitableLine, NumeroCodigoBarras:doc.barcode,
      Pagador:{TipoPessoa:"F",NumeroCPFCNPJ:PAYER_DOCUMENT}, ValorNominal:doc.amount,
      DataVencimento:doc.dueDate, CodigoSituacaoBoleto:options.situation ?? 2 });
  };
  try {
    await confirmTechnicalBoletoOpenForCard(client, RECEIVABLE_ID, "production", doc.amount);
    return {open:true,requests};
  } catch (error) {
    assert.ok(error instanceof MercadoPagoCardCheckoutError && error.code === "card_banese_title_unverified");
    return {open:false,requests};
  } finally { globalThis.fetch = originalFetch; }
};

Deno.test("cartão técnico bloqueia parcela em revisão e data de baixa antes de qualquer tráfego bancário", async () => {
  for (const row of [{gateway_last_error:bankPaymentReviewMessage}, {data_pagamento:"2026-07-10"}]) {
    assert.deepEqual(await verifyCardTitle({row}),{open:false,requests:[]});
  }
});

Deno.test("cartão técnico exige GET efetivado válido e vazio para título bancário em aberto", async () => {
  const requests = ["oauth","GET title","GET effective payments"];
  for (const options of [{paymentsStatus:404},{paymentEnvelope:{}},{paymentEnvelope:{PagamentosEfetivados:null}},
    {paymentEnvelope:{PagamentosEfetivados:[{ValorPago:260}]}}, {situation:5}]) {
    assert.deepEqual(await verifyCardTitle(options),{open:false,requests});
  }
  assert.deepEqual(await verifyCardTitle({}),{open:true,requests});
});
