import assert from "node:assert/strict";
import {
  isMercadoPagoSignatureDigest,
  isMercadoPagoSignatureTimestampFresh,
  MERCADO_PAGO_SIGNATURE_TOLERANCE_MS,
  parseMercadoPagoSignature,
  parseMercadoPagoSignatureTimestamp,
} from "./mercado-pago-signature.ts";

const NOW_MS = Date.UTC(2026, 6, 21, 12, 0, 0);

Deno.test("assinatura ambígua ou digest malformado falha na pré-validação", () => {
  const digest = "a0".repeat(32);
  assert.deepEqual(
    parseMercadoPagoSignature(`ts=${NOW_MS},v1=${digest}`),
    { ts: String(NOW_MS), v1: digest },
  );
  for (
    const ambiguous of [
      `ts=${NOW_MS},ts=${NOW_MS},v1=${digest}`,
      `ts=${NOW_MS},v1=,v1=${digest}`,
    ]
  ) {
    assert.deepEqual(parseMercadoPagoSignature(ambiguous), { ts: "", v1: "" });
  }
  assert.equal(isMercadoPagoSignatureDigest(digest), true);
  assert.equal(isMercadoPagoSignatureDigest(digest.slice(2)), false);
  assert.equal(isMercadoPagoSignatureDigest("g".repeat(64)), false);
});

Deno.test("interpreta timestamp Mercado Pago em segundos", () => {
  assert.equal(
    parseMercadoPagoSignatureTimestamp(String(NOW_MS / 1000)),
    NOW_MS,
  );
});

Deno.test("interpreta timestamp Mercado Pago em milissegundos", () => {
  assert.equal(
    parseMercadoPagoSignatureTimestamp(String(NOW_MS)),
    NOW_MS,
  );
});

Deno.test("rejeita timestamp Mercado Pago invalido ou ambiguo", () => {
  for (const value of ["", "abc", "-1", "17200000000", "172000000000"]) {
    assert.equal(parseMercadoPagoSignatureTimestamp(value), null);
  }
});

Deno.test("aceita timestamp dentro da janela documentada", () => {
  assert.equal(
    isMercadoPagoSignatureTimestampFresh(
      String(NOW_MS - MERCADO_PAGO_SIGNATURE_TOLERANCE_MS),
      NOW_MS,
    ),
    true,
  );
});

Deno.test("rejeita timestamp antigo", () => {
  assert.equal(
    isMercadoPagoSignatureTimestampFresh(
      String(NOW_MS - MERCADO_PAGO_SIGNATURE_TOLERANCE_MS - 1),
      NOW_MS,
    ),
    false,
  );
});

Deno.test("rejeita timestamp no futuro alem da tolerancia", () => {
  assert.equal(
    isMercadoPagoSignatureTimestampFresh(
      String(NOW_MS + MERCADO_PAGO_SIGNATURE_TOLERANCE_MS + 1),
      NOW_MS,
    ),
    false,
  );
});
