import assert from "node:assert/strict";
import { claimEadBaneseLocalAddressRetry } from "./ead-banese-local-failure-retry.ts";

const make = (address = "Rua A", claim = "Boleto Banese requer endereco, CEP, bairro, cidade e UF completos do pagador.") => {
  const calls: string[] = [];
  const context = { admin: { rpc: async (name: string) => {
    calls.push(name);
    return { data: null, error: null };
  } }, route: { providerCode: "banese_card" }, charge: { method: "BOLETO" },
    environment: "sandbox",
    aluno: { nome: "Aluno", cpf_cnpj: "12345678900", endereco: address, cep: "49000000", bairro: "Centro", cidade: "Aracaju", uf: "SE" },
  } as any;
  const target = { receivableId: "rec", alunoId: "aluno", receivable: {
    gateway_provider: "banese_card", gateway_submission_status: "API_AMBIGUOUS",
    gateway_last_error: claim, ead_checkout_attempt_id: "attempt", updated_at: "snapshot",
  } } as any;
  return { calls, context, target };
};

Deno.test("não tenta retomar se o endereço continuar incompleto", async () => {
  const { calls, context, target } = make("");
  assert.equal(await claimEadBaneseLocalAddressRetry(context, target), null);
  assert.deepEqual(calls, []);
});

Deno.test("erro de rede ou título já conhecido nunca usa retomada local", async () => {
  const { calls, context, target } = make("Rua A", "timeout");
  assert.equal(await claimEadBaneseLocalAddressRetry(context, target), null);
  const known = make();
  known.target.receivable.gateway_boleto_nosso_numero = "123456789";
  assert.equal(await claimEadBaneseLocalAddressRetry(known.context, known.target), null);
  assert.deepEqual([...calls, ...known.calls], []);
});

Deno.test("cadastro corrigido passa ao banco interno, sem emitir se o claim não for concedido", async () => {
  const { calls, context, target } = make();
  assert.equal(await claimEadBaneseLocalAddressRetry(context, target), null);
  assert.deepEqual(calls, ["ead_claim_banese_pre_post_address_failure"]);
});
