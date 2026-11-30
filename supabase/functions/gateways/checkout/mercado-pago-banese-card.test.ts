import assert from "node:assert/strict";
import { cancelTechnicalBoletoAfterCard } from "./mercado-pago-banese-card.ts";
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
