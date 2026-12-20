import assert from "node:assert/strict";
import { buildGatewayChargeInput } from "./gateway-charge-input.ts";
import { validInput } from "../../../banese/core/adapter-test-fixtures.ts";
import { buildBaneseBoletoPayload } from "../../../banese/core/adapter/boleto-payload.ts";

const context = (providerCode: string, method: string) => ({
  admin: {},
  supabaseUrl: "https://example.supabase.co",
  environment: "production",
  route: { providerCode, credentialId: null },
  charge: {
    method,
    value: 149.9,
    description: "Curso EAD",
    dueDate: "2026-09-08",
    installmentCount: 1,
  },
  aluno: {
    id: "aluno",
    nome: "Aluno Teste",
    email: "aluno@example.com",
    cpf_cnpj: "00000000000",
  },
}) as any;

Deno.test("compra opcional reservada pede sete dias ao Banese e não altera a emissão anterior", () => {
  const ctx = context("banese_card", "BOLETO");
  const row = { ...validInput.receivable, matricula_id: "mat", ead_checkout_attempt_id: "attempt" };
  const days = () => buildBaneseBoletoPayload({
    ...validInput,
    receivable: {
      ...buildGatewayChargeInput(ctx, row).receivable,
      payment_gateway_metadata: { quantidadeDiasBaixaDevolucao: 30 },
    },
  }).QuantidadeDiasBaixaDevolucao;
  assert.equal(days(), 30);
  ctx.checkoutAttempt = { action: "CREATE", attemptId: "attempt", receivableId: row.id, matriculaId: "mat" };
  assert.equal(days(), 7);
  assert.equal("quantidadeDiasBaixaDevolucao" in row, false);
  ctx.checkoutAttempt.attemptId = "other";
  assert.throws(days, /reserva/);
  ctx.checkoutAttempt.action = "REUSE";
  assert.equal(days(), 30);
});

Deno.test("checkout EAD habilita Pix pendente somente no BolePix Banese", () => {
  const receivable = { id: "receivable" };
  assert.equal(
    buildGatewayChargeInput(
      context("banese_card", "BOLETO"),
      receivable,
    ).allowPendingBolePix,
    true,
  );
  assert.equal(
    buildGatewayChargeInput(
      context("mercado_pago", "CREDIT_CARD"),
      receivable,
    ).allowPendingBolePix,
    false,
  );
  assert.equal(
    buildGatewayChargeInput(
      context("banese_card", "PIX"),
      receivable,
    ).allowPendingBolePix,
    false,
  );
});
