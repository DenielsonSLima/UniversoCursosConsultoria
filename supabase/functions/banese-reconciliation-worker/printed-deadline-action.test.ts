import assert from "node:assert/strict";
import { handlePrintedDeadline } from "./printed-deadline-action.ts";
import { handleWorkerActionRequest } from "./worker-action.ts";
import type { maintainTechnicalDeadline, TechnicalDeadlineResult } from "./technical-deadline-maintenance.ts";

const id = "00000000-0000-4000-8000-000000000001";
const op = "00000000-0000-4000-8000-000000000002";
const request = { action: "technical_printed_deadline", receivableId: id };
const fingerprint = "a".repeat(64);
const apply = { ...request, mode: "apply", operationId: op, previewFingerprint: fingerprint };
const setup = () => {
  const calls: string[] = [];
  const state = { reserved: false, reject: false, fail: false, audit: "", puts: 0 };
  const admin = { rpc: async (name: string, args: Record<string, unknown>) => {
    calls.push(name);
    assert.equal(args.p_id, id);
    if (name === "finish_printed_technical_deadline") {
      assert.equal(args.p_operation, op);
      state.audit = String(args.p_state);
      return { data: null, error: state.fail ? new Error("private") : null };
    }
    assert.equal(name, "inspect_printed_technical_deadline");
    if (Boolean(args.p_verify) !== state.reserved) return { data: null, error: "locked" };
    if (args.p_operation) {
      assert.equal(args.p_operation, op);
      assert.equal(args.p_expected, fingerprint);
      state.reserved = !state.reject;
      return { data: { reserved: state.reserved }, error: null };
    }
    return { data: { title: { receivableId: id, payerDocument: "private" },
      fingerprint, operationId: state.reserved ? op : null }, error: null };
  } };
  const maintain: typeof maintainTechnicalDeadline = async (_, input) => {
    let status: TechnicalDeadlineResult["status"] = "ELIGIBLE";
    let putAttempted = false;
    if (input.mode === "apply") {
      if (await input.beforePut!()) {
        state.puts++;
        putAttempted = true;
        assert.equal(await input.beforePut!(), false);
        status = "AMBIGUOUS";
      } else status = "REVIEW";
    } else {
      assert.equal(input.beforePut, undefined);
      if (input.mode === "verify") status = "CONFIRMED";
    }
    return { status, putAttempted, reason: "CHECK", lastPaymentDate: null, expectedLastPaymentDate: "2030-03-02" };
  };
  const run = (args: Record<string, unknown>) => handlePrintedDeadline(admin, args, maintain);
  return { run, calls, state, admin };
};

Deno.test("prazo impresso não aceita lote, valores livres, outro modo ou alteração sem aprovação vinculada", async () => {
  const { calls, admin } = setup();
  for (const extra of [{ ids: [id] }, { mode: "batch" }, { mode: "apply" }, { title: {} }, { days: 61 },
    { mode: "verify", operationId: op }, { ...apply, previewFingerprint: "bad" }]) {
    const response = await handleWorkerActionRequest(new Request("https://edge.test/", {
      method: "POST", body: JSON.stringify({ ...request, ...extra }),
    }), admin);
    assert.equal(response?.status, 400);
  }
  assert.equal(calls.length, 0);
});

Deno.test("prévia não persiste, mudança requer versão idêntica e intenção persistida", async () => {
  const { run, calls, state } = setup();
  const preview = await run(request);
  assert.equal(preview.status, 200);
  const safe = await preview.json();
  assert.equal(safe.previewFingerprint, fingerprint);
  assert.doesNotMatch(JSON.stringify(safe), /private|payerDocument/);
  assert.equal(calls.length, 1);
  assert.equal((await run({ ...apply, previewFingerprint: "b".repeat(64) })).status, 409);
  state.reject = true;
  assert.equal((await run(apply)).status, 409);
  assert.equal(state.puts, 0);
  assert.equal(state.audit, "");
});

Deno.test("resposta incerta ou falha de auditoria só permite reconsulta, nunca segundo PUT", async () => {
  for (const fail of [true, false]) {
    const { run, state } = setup();
    state.fail = fail;
    const response = await run(apply);
    assert.equal(response.status, 409);
    assert.equal((await response.json()).verifyOnly, true);
    assert.equal(state.audit, "AMBIGUOUS");
    assert.equal((await run(apply)).status, 409);
    assert.equal((await run(request)).status, 409);
    state.fail = false;
    assert.equal((await run({ ...request, mode: "verify" })).status, 200);
    assert.equal(state.puts, 1);
    assert.equal(state.audit, "CONFIRMED");
  }
});

Deno.test("a rota de manutenção não permite consulta nem mutação com credencial ausente ou incorreta", async () => {
  const { handleBaneseReconciliationRequest } = await import("./handler.ts");
  const { admin, calls } = setup();
  for (const supplied of ["", "x".repeat(32)]) {
    const response = await handleBaneseReconciliationRequest(new Request("https://worker.test/", {
      method: "POST", body: JSON.stringify(apply), headers: { "X-Banese-Worker-Token": supplied },
    }), {
      createAdmin: (() => admin) as never, getEnv: () => "fixture",
      readSecret: async () => ({ ok: true, secret: "s".repeat(32),
        metadata: { stage: "WORKER_SECRET", attempts: 1, status: 200, code: "OK", durationMs: 1 } }),
    });
    assert.equal(response.status, 401);
  }
  assert.deepEqual(calls, []);
});
