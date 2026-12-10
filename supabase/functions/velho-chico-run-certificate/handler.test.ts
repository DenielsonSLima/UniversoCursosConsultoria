import assert from "node:assert/strict";
import {
  type CertificateServices,
  createCertificateHandler,
} from "./handler.ts";

const ORIGIN = "https://www.universocc.com.br";
const VALID_INPUT = {
  firstName: " João ",
  cpf: "529.982.247-25",
  turnstileToken: "test-token",
};
const OBJECT_NAME =
  "00000000-0000-0000-0000-000000000000/0123456789abcdef0123456789abcdef.pdf";
const SAMPLE_PDF = "%PDF-1.7\n%%EOF";

function request(payload = VALID_INPUT, headers: Record<string, string> = {}) {
  return new Request(
    "https://test.example/functions/v1/velho-chico-run-certificate",
    {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        "cf-connecting-ip": "192.0.2.1",
        ...headers,
      },
      body: JSON.stringify(payload),
    },
  );
}

function harness(overrides: Partial<CertificateServices> = {}) {
  const calls: string[] = [];
  const handler = createCertificateHandler({
    turnstileSecret: "private-test-secret",
    rateLimitSecret: "private-test-hmac-key",
    fetch: (url, options) => {
      calls.push("challenge");
      assert.equal(new URL(String(url)).hostname, "challenges.cloudflare.com");
      assert.equal(options?.method, "POST");
      const body = options?.body as URLSearchParams;
      assert.equal(body.get("response"), "test-token");
      assert.equal(body.get("remoteip"), "192.0.2.1");
      assert.ok(!body.has("cpf"));
      return Promise.resolve(Response.json({
        success: true,
        hostname: "www.universocc.com.br",
        action: "velhochicorun26",
      }));
    },
    rateLimit: (key, limit, windowSeconds) => {
      calls.push(key);
      assert.match(key, /^velhochicorun26:(ip|cpf|global):[0-9a-f]{64}$/);
      assert.ok(limit >= 1);
      assert.equal(windowSeconds, 900);
      return Promise.resolve({ allowed: true, retryAfterSeconds: 90 });
    },
    findCertificate: (firstName, cpf) => {
      calls.push("lookup");
      assert.equal(firstName, "João");
      assert.equal(cpf, "52998224725");
      return Promise.resolve(OBJECT_NAME);
    },
    downloadPdf: (objectName) => {
      calls.push("storage");
      assert.equal(objectName, OBJECT_NAME);
      return Promise.resolve(new Blob([SAMPLE_PDF]));
    },
    ...overrides,
  });
  return { handler, calls };
}

Deno.test("entrega apenas os bytes do PDF validado com proteção e limites em ordem", async () => {
  const { handler, calls } = harness();
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/pdf");
  assert.match(
    response.headers.get("content-disposition") ?? "",
    /^attachment; filename=".*\.pdf"$/,
  );
  assert.match(
    response.headers.get("cache-control") ?? "",
    /private, no-store/,
  );
  assert.equal(response.headers.get("access-control-allow-origin"), ORIGIN);
  assert.equal(await response.text(), SAMPLE_PDF);
  assert.deepEqual(calls.map((name) => name.replace(/:[0-9a-f]{64}$/, "")), [
    "velhochicorun26:ip",
    "challenge",
    "velhochicorun26:cpf",
    "velhochicorun26:global",
    "lookup",
    "storage",
  ]);
});

Deno.test("restringe origens e métodos, e valida preflight sem consultar dependências", async () => {
  const { handler, calls } = harness();
  const outside = await handler(
    request(VALID_INPUT, { origin: "https://preview.example" }),
  );
  assert.equal(outside.status, 403);
  assert.equal(outside.headers.get("access-control-allow-origin"), null);

  const headers = { origin: "https://universocc.com.br" };
  const get = await handler(new Request("https://test.example", { headers }));
  assert.equal(get.status, 405);
  assert.equal(get.headers.get("allow"), "POST, OPTIONS");
  const preflight = await handler(
    new Request("https://test.example", { method: "OPTIONS", headers }),
  );
  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get("access-control-allow-origin"),
    headers.origin,
  );
  assert.match(
    preflight.headers.get("access-control-allow-headers") ?? "",
    /apikey/,
  );
  assert.deepEqual(calls, []);
});

Deno.test("rejeita corpo grande, CPF inválido e nome completo antes de consultar dependências", async () => {
  const { handler, calls } = harness();
  for (
    const payload of [
      { ...VALID_INPUT, turnstileToken: "x".repeat(4500) },
      { ...VALID_INPUT, cpf: "000.000.000-00" },
      { ...VALID_INPUT, firstName: "João Exemplo" },
    ]
  ) {
    const response = await handler(request(payload));
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid_input" });
  }
  assert.deepEqual(calls, []);
});

Deno.test("exige ação e host corretos e bloqueia token já usado", async () => {
  for (
    const verification of [
      {
        success: true,
        hostname: "universocc.com.br",
        action: "velhochicorun26",
      },
      { success: true, hostname: "www.universocc.com.br", action: "support" },
      { success: false, "error-codes": ["timeout-or-duplicate"] },
    ]
  ) {
    const { handler, calls } = harness({
      fetch: () => Promise.resolve(Response.json(verification)),
    });
    const response = await handler(request());
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: "challenge_failed" });
    assert.equal(calls.length, 1);
    assert.match(calls[0], /^velhochicorun26:ip:/);
  }
});

Deno.test("limites de IP, CPF e evento bloqueiam consulta com prazo definido", async () => {
  for (const scope of ["ip", "cpf", "global"]) {
    const { handler, calls } = harness({
      rateLimit: (key) =>
        Promise.resolve({
          allowed: !key.startsWith(`velhochicorun26:${scope}:`),
          retryAfterSeconds: 75,
        }),
    });
    const response = await handler(request());
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("retry-after"), "75");
    assert.deepEqual(await response.json(), { error: "rate_limited" });
    assert.deepEqual(calls, scope === "ip" ? [] : ["challenge"]);
  }
});

Deno.test("ausência responde de forma genérica e caminho inválido não alcança Storage", async () => {
  const absent = harness({ findCertificate: () => Promise.resolve(null) });
  const empty = await absent.handler(request());
  assert.equal(empty.status, 404);
  assert.deepEqual(await empty.json(), { error: "not_found" });
  assert.ok(!absent.calls.includes("storage"));

  const outside = harness({
    findCertificate: () => Promise.resolve(`../${OBJECT_NAME}`),
  });
  const invalidPath = await outside.handler(request());
  assert.equal(invalidPath.status, 503);
  assert.ok(!outside.calls.includes("storage"));
});

Deno.test("falha de proteção ou PDF inválido retorna indisponibilidade sem detalhes", async () => {
  for (
    const overrides of [
      {
        rateLimit: () => Promise.reject(new Error("private test failure")),
      },
      { fetch: () => Promise.resolve(Response.json({}, { status: 503 })) },
      { downloadPdf: () => Promise.resolve(new Blob(["unexpected payload"])) },
    ]
  ) {
    const { handler } = harness(overrides);
    const response = await handler(request());
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "service_unavailable" });
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  }
});
