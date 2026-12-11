import assert from "node:assert/strict";
import { assertTargetedEadBanesePayer, EadBanesePayerIncomplete } from "./ead-banese-payer-preflight.ts";

Deno.test("preflight recusa BolePix incompleto antes da reserva", () => {
  assert.throws(() => assertTargetedEadBanesePayer({ nome: "Aluno", cpf_cnpj: "123.456.789-00" }, {}, "banese_card", "BOLETO"), EadBanesePayerIncomplete);
});

Deno.test("preflight não bloqueia outro meio de pagamento ou provedor", () => {
  assert.doesNotThrow(() => assertTargetedEadBanesePayer({}, {}, "banese_card", "CREDIT_CARD"));
  assert.doesNotThrow(() => assertTargetedEadBanesePayer({}, {}, "asaas", "BOLETO"));
});

Deno.test("retomada com endereço ainda incompleto orienta o cadastro e preserva a consulta bancária", () => {
  const localFailure = {
    gateway_provider: "banese_card",
    gateway_status: "CREATING",
    gateway_submission_status: "API_AMBIGUOUS",
    gateway_last_error: "Boleto Banese requer endereco, CEP, bairro, cidade e UF completos do pagador.",
  };
  const validate = (title: typeof localFailure & { gateway_boleto_nosso_numero?: string }) =>
    assertTargetedEadBanesePayer({}, title, "banese_card", "BOLETO");
  assert.throws(() => validate(localFailure), EadBanesePayerIncomplete);
  assert.doesNotThrow(() => validate({ ...localFailure, gateway_boleto_nosso_numero: "123" }));
  assert.doesNotThrow(() => validate({ ...localFailure, gateway_last_error: "Timeout" }));
});
