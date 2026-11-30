import assert from "node:assert/strict";
import {
  assertHomologationStageRoute,
  assertProviderAdapterReady,
  assertStoredProviderAdapterReady,
  DEFAULT_BANCO_INTER_SCOPES,
  enforceProviderFixedMetadata,
  normalizeBancoInterScopes,
  normalizeBaneseEdi7Code,
  providerOverviewRow,
} from "./config.ts";

Deno.test("preserva as guardas dos meios bancários sem ambiente explícito", () => {
  assert.throws(
    () => assertProviderAdapterReady("mercado_pago", "CREDIT_CARD"),
    /Checkout Transparente via Orders/i,
  );
  assert.throws(
    () => assertStoredProviderAdapterReady("mercado_pago", "CREDIT_CARD"),
    /Checkout Transparente via Orders/i,
  );
  assert.throws(
    () => assertStoredProviderAdapterReady("banco_inter", "BOLETO"),
    /removido do escopo financeiro/i,
  );
  assert.throws(
    () => assertStoredProviderAdapterReady("asaas", "BOLETO"),
    /desativado para novas cobrancas/i,
  );
  assert.throws(
    () => assertStoredProviderAdapterReady("banese_card", "PIX", "sandbox"),
    /rota BOLETO/i,
  );
  assert.doesNotThrow(() =>
    assertStoredProviderAdapterReady(
      "banese_card",
      "BOLETO",
      "production",
    )
  );
  assert.doesNotThrow(() =>
    assertStoredProviderAdapterReady("banese_card", "BOLETO", "sandbox")
  );
  assert.throws(
    () => assertStoredProviderAdapterReady("banese_card", "PIX", "production"),
    /rota BOLETO/i,
  );
  assert.throws(
    () => assertProviderAdapterReady("banese_card", "CREDIT_CARD", "sandbox"),
    /cartao deve usar Mercado Pago/i,
  );
  assert.throws(
    () => assertProviderAdapterReady("mercado_pago", "BOLETO", "sandbox"),
    /boleto e Pix devem usar Banese/i,
  );
});

Deno.test('a prontidão de Orders permite somente cartão nas quatro modalidades e exige ambiente', () => {
  const legacy = 'MERCADO_PAGO_ORDERS_CHECKOUT_ENABLED';
  const sandbox = 'MERCADO_PAGO_ORDERS_SANDBOX_ENABLED';
  const isolated = 'MERCADO_PAGO_ORDERS_SANDBOX_ISOLATED_INSTANCE';
  const declaredUrl = 'MERCADO_PAGO_ORDERS_SANDBOX_SUPABASE_URL';
  const production = 'MERCADO_PAGO_ORDERS_PRODUCTION_ENABLED';
  const variables = [legacy, sandbox, isolated, declaredUrl, production, 'SUPABASE_URL'];
  const previous = variables.map((name) => [name, Deno.env.get(name)] as const);
  try {
    for (const name of variables) Deno.env.delete(name);
    Deno.env.set(legacy, 'true');
    Deno.env.set(sandbox, 'true');
    assert.equal(providerOverviewRow({ code: 'mercado_pago' }).metadata.checkout_blocked, true);
    assert.throws(() => assertHomologationStageRoute('EAD', 'CREDIT_CARD', 'mercado_pago', 'sandbox'));
    assert.throws(() => assertHomologationStageRoute('EAD', 'CREDIT_CARD', 'mercado_pago', 'production'));
    Deno.env.set(isolated, 'true');
    Deno.env.set('SUPABASE_URL', 'http://supabase-fixture:54321');
    Deno.env.set(declaredUrl, 'http://other-project-fixture:54321');
    assert.throws(() => assertStoredProviderAdapterReady('mercado_pago', 'CREDIT_CARD', 'sandbox'));
    Deno.env.set(declaredUrl, 'http://supabase-fixture:54321/');
    Deno.env.set(production, 'true');
    for (const modality of ['EAD', 'TECNICO', 'LIVRE', 'ESPECIALIZACAO'] as const) {
      assert.doesNotThrow(() => assertHomologationStageRoute(modality, 'CREDIT_CARD', 'mercado_pago', 'sandbox'));
      assert.throws(() => assertHomologationStageRoute(modality, 'CREDIT_CARD', 'mercado_pago', 'production'));
    }
    assert.doesNotThrow(() => assertStoredProviderAdapterReady('mercado_pago', 'CREDIT_CARD', 'sandbox'));
    assert.throws(() => assertHomologationStageRoute('OUTROS_CREDITOS', 'CREDIT_CARD', 'mercado_pago', 'sandbox'));
    assert.throws(() => assertProviderAdapterReady('mercado_pago', 'PIX', 'sandbox'));
    assert.deepEqual(providerOverviewRow({ code: 'mercado_pago' }).metadata.orders_checkout_environments, {
      sandbox: true, production: false,
    });
    Deno.env.delete(isolated);
    assert.doesNotThrow(() => assertStoredProviderAdapterReady('mercado_pago', 'CREDIT_CARD', 'production'));
    assert.throws(() => assertStoredProviderAdapterReady('mercado_pago', 'CREDIT_CARD', 'sandbox'));
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});

Deno.test("etapa ativa boleto Banese EAD em sandbox e producao", () => {
  assert.doesNotThrow(() =>
    assertHomologationStageRoute(
      "EAD",
      "BOLETO",
      "banese_card",
      "sandbox",
    )
  );
  assert.throws(
    () =>
      assertHomologationStageRoute(
        "LIVRE",
        "BOLETO",
        "banese_card",
        "sandbox",
      ),
    /somente Cursos EAD/i,
  );
  assert.doesNotThrow(() =>
    assertHomologationStageRoute(
      "EAD",
      "BOLETO",
      "banese_card",
      "production",
    )
  );
});

Deno.test("libera Tecnico e Outros Creditos somente em producao sem ampliar as demais rotas", () => {
  const modalidades = ["EAD", "TECNICO", "LIVRE", "ESPECIALIZACAO", "OUTROS_CREDITOS"] as const;
  const methods = ["PIX", "BOLETO", "CREDIT_CARD"] as const;
  const providers = ["asaas", "mercado_pago", "banco_inter", "banese_card"] as const;
  const environments = ["sandbox", "production"] as const;
  for (const modalidade of modalidades) {
    for (const method of methods) {
      for (const provider of providers) {
        for (const environment of environments) {
          const allowed = provider === "banese_card" && method === "BOLETO"
            && (modalidade === "EAD" || (["TECNICO", "OUTROS_CREDITOS"].includes(modalidade) && environment === "production"));
          const call = () => assertHomologationStageRoute(modalidade, method, provider, environment);
          const label = [modalidade, method, provider, environment].join("/");
          if (allowed) assert.doesNotThrow(call, label);
          else assert.throws(call, Error, label);
        }
      }
    }
  }
});

Deno.test("metadados fixos Banese preservam o convenio de cada ambiente", () => {
  assert.equal(
    enforceProviderFixedMetadata("banese_card", {}, "sandbox")
      .baneseBoletoConvenio,
    "15528",
  );
  assert.equal(
    enforceProviderFixedMetadata("banese_card", {}, "production")
      .baneseBoletoConvenio,
    "15261",
  );
});

Deno.test("usa os scopes minimos da Cobranca V3 do Banco Inter por padrao", () => {
  assert.equal(
    normalizeBancoInterScopes(undefined),
    DEFAULT_BANCO_INTER_SCOPES,
  );
  assert.equal(normalizeBancoInterScopes("  "), DEFAULT_BANCO_INTER_SCOPES);
});

Deno.test("fixa os scopes minimos mesmo com ordem e duplicatas informadas", () => {
  assert.equal(
    normalizeBancoInterScopes(
      " BOLETO-COBRANCA.READ, boleto-cobranca.write  boleto-cobranca.read ",
    ),
    DEFAULT_BANCO_INTER_SCOPES,
  );
});

Deno.test("descarta scopes excedentes fora da Cobranca V3 homologada", () => {
  assert.equal(
    normalizeBancoInterScopes(
      "boleto-cobranca.read boleto-cobranca.write pix.read webhook.write",
    ),
    DEFAULT_BANCO_INTER_SCOPES,
  );
});

Deno.test("persiste interScopes normalizado nos metadados do Banco Inter", () => {
  assert.deepEqual(
    enforceProviderFixedMetadata("banco_inter", {
      interScopes: ["boleto-cobranca.write", "boleto-cobranca.read"],
      notes: "homologacao",
    }),
    {
      interScopes: DEFAULT_BANCO_INTER_SCOPES,
      notes: "homologacao",
    },
  );
});

Deno.test("aceita somente código EDI7 Banese com 6 dígitos", () => {
  assert.equal(normalizeBaneseEdi7Code("123456"), "123456");
  assert.equal(normalizeBaneseEdi7Code(""), "");
  assert.throws(() => normalizeBaneseEdi7Code("12345"), /6 dígitos/i);
  assert.deepEqual(
    enforceProviderFixedMetadata("banese_card", {
      baneseEdi7Code: "123456",
    }).baneseEdi7Code,
    "123456",
  );
});
