import assert from "node:assert/strict";
import { assertTargetedEadBanesePayer, EadBanesePayerIncomplete } from "./ead-banese-payer-preflight.ts";

Deno.test("preflight recusa BolePix incompleto antes da reserva", () => {
  assert.throws(() => assertTargetedEadBanesePayer({ nome: "Aluno", cpf_cnpj: "123.456.789-00" }, {}, "banese_card", "BOLETO"), EadBanesePayerIncomplete);
});

Deno.test("preflight não bloqueia outro meio de pagamento ou provedor", () => {
  assert.doesNotThrow(() => assertTargetedEadBanesePayer({}, {}, "banese_card", "CREDIT_CARD"));
  assert.doesNotThrow(() => assertTargetedEadBanesePayer({}, {}, "asaas", "BOLETO"));
});
