import assert from "node:assert/strict";
import { applyDocumentWindows, documentRestriction } from "./document-windows.ts";

Deno.test("links antigos recebem motivo e orientação sem dados do boleto ou concessão de permissão", async () => {
  for (const [reason, policy, expected] of [
    ["TECHNICAL_60_DAYS_PASSED", undefined, /60 dias do vencimento/],
    ["LIMIT_PASSED", undefined, /Financeiro/],
    ["LIMIT_PASSED", "EAD", /nova compra/],
    ["REVIEW", "EAD", /conferência/],
  ] as const) {
    const row = { id: "one", tipo_lancamento: "MATRICULA", matricula_id: "m",
      gateway_status: "PENDING", gateway_pix_payload: "not-for-display" };
    const window = { reason, policy, lastPaymentDate: "2026-12-30" };
    const eligible = await applyDocumentWindows({ rpc: async () => ({
      data: { one: window }, error: null,
    }) }, [row]);
    assert.deepEqual(eligible, []);
    const detail = documentRestriction(row);
    assert.match(detail.error, expected);
    assert.equal(detail.code, reason);
    assert.equal(detail.lastPaymentDate, "2026-12-30");
    assert.doesNotMatch(JSON.stringify(detail), /not-for-display|canSettle|canRenegotiate/);
    assert.equal(row.gateway_status, "PENDING");
  }
});
