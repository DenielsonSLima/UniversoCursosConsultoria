import assert from "node:assert/strict";
import {
  type Bank,
  type BankIdentity,
  type Context,
  type Row,
  type Rpc,
  processActivation,
  ReviewRequired,
} from "./activation.ts";

const source = (status: string, replay = false) => ({
  receivableId: "original", attemptKey: "cancel-key", kind: "BANESE" as const,
  state: replay ? "CANCEL_INTENT" as const : "PENDING" as const,
  bankSnapshot: {
    bankStatus: status, agency: "001", account: "123456789", convenio: "123",
    nossoNumero: "000000001", amount: 100, dueDate: "2025-01-01", payerDocument: "12345678901",
    companyTitleId: "document", documentNumber: "doc", digitableLine: "1".repeat(47),
    barcode: "1".repeat(44), financialTerms: { nominalAmount: 100, dueDate: "2099-01-01" },
  } as BankIdentity,
});

function fixture(status = "EXPIRED", replay = false) {
  const original = source(status, replay);
  const context: Context = {
    operationId: "op", agreementId: "agreement", leaseToken: "lease",
    identity: { alunoId: "aluno", poloId: "polo", matriculaId: "matricula", turmaId: "turma" },
    payerDocument: "12345678901", courseType: "TECNICO", state: "CANCELING_SOURCES",
    runtime: { credentialId: "cred", issuerPoloId: "issuer", account: "123456789", agency: "001",
      convenio: "123", environment: "production" },
    sources: [original], replacements: [],
    replacementPlan: [{ dueDate: "2099-01-01", amountCents: 10000, financialTerms: { nominalAmount: 100, dueDate: "2099-01-01" } }],
  };
  const replacements: Context["replacements"] = [
    { receivableId: "new", attemptKey: "issue-key", state: "PENDING", financialTerms: { nominalAmount: 100, dueDate: "2099-01-01" } },
  ];
  const calls: string[] = [];
  const evidence: Row[] = [];
  const rpc: Rpc = async <T>(name: string, args: Row) => {
    const method = name.replace("_receivable_renegotiation_", "_").replace("_secure", "");
    calls.push(method);
    switch (method) {
      case "claim_activation": return context as T;
      case "mark_cancel_intent": return { mode: "PUT_ALLOWED" } as T;
      case "confirm_source_cancel":
        evidence.push(args.p_evidence as Row);
        return context as T;
      case "prepare_replacements":
        return { ...context, state: "ISSUING_REPLACEMENTS", replacements } as T;
      case "mark_issuance_intent":
        return { mode: replacements[0].state === "PENDING" ? "POST_ALLOWED" : "GET_ONLY",
          receivable: {
            id: "new", cliente_id: "aluno", tipo_lancamento: "RENEGOCIACAO",
            gateway_issuer_polo_id: "issuer", gateway_creation_token: "issue-key",
            renegotiation_agreement_id: "agreement",
          },
        } as T;
      case "record_bank_response": return { recorded: true } as T;
      case "confirm_replacement_issued": return context as T;
      case "finish_activation": return { state: "ACTIVE" } as T;
      case "mark_activation_review": return { state: "REVIEW_REQUIRED" } as T;
      case "release_activation": return { state: context.state } as T;
      default: throw new Error(method);
    }
  };
  const bank: Bank = {
    async verifyPayer() { calls.push("validate"); },
    async close(row, readOnly, authorize) {
      calls.push(readOnly ? "readOnly" : "inspect");
      if (!readOnly) {
        await authorize();
        calls.push("PUT");
      }
      const expired = row.bankStatus === "EXPIRED";
      return { situationCode: expired ? 4 : 5, remoteStatus: expired ? "EXPIRED" : "CANCELED",
        mutationAttempted: !readOnly, raw: {} };
    },
    async issue(_ctx, intent, record) {
      calls.push(intent.mode);
      if (intent.mode === "POST_ALLOWED") await record({ response: {} });
      return {
        providerCode: "banese_card", issuerPoloId: "issuer", remotePaymentId: "123456789",
        remoteStatus: "PENDING", remotePaymentLinkId: null, remoteCustomerId: null,
        invoiceUrl: null, bankSlipUrl: null, bankSlipOurNumber: "123456789",
        bankSlipDigitableLine: "1".repeat(47), bankSlipBarcode: "1".repeat(44),
        pixPayload: "fixture", pixEncodedImage: "fixture", financialTerms: { nominalAmount: 100, dueDate: "2099-01-01" }, rawPayload: {},
      };
    },
  };
  return { calls, evidence, bank, context, replacements, run: (budget = 30000) =>
    processActivation(context.operationId, rpc, bank, budget) };
}

Deno.test("4 sem pagamento usa somente consulta e prepara as parcelas do acordo", async () => {
  const f = fixture();
  assert.deepEqual(await f.run(), { state: "ACTIVE" });
  assert.equal(f.evidence[0].situationCode, 4);
  assert.equal(f.evidence[0].paymentCount, 0);
  assert.deepEqual(f.calls, ["claim_activation", "validate", "readOnly", "confirm_source_cancel",
    "prepare_replacements", "mark_issuance_intent", "POST_ALLOWED", "record_bank_response",
    "confirm_replacement_issued", "finish_activation"]);
});

Deno.test("2 exige intenção antes do PUT e 5 confirmado, retomada só consulta", async () => {
  const f = fixture("PENDING");
  await f.run();
  assert.deepEqual(f.calls.slice(2, 6), ["inspect", "mark_cancel_intent", "PUT", "confirm_source_cancel"]);
  assert.equal(f.evidence[0].situationCode, 5);
  const retry = fixture("PENDING", true);
  await retry.run();
  assert.ok(retry.calls.includes("readOnly"));
  assert.ok(!retry.calls.includes("PUT"));
});

Deno.test("pagamento, identidade divergente ou 5 sem operação própria param para revisão", async () => {
  for (const reason of ["paid", "identity", "unowned", "unexpectedMutation"]) {
    const f = fixture();
    if (reason === "paid") f.bank.close = async () => { throw new ReviewRequired(); };
    if (reason === "identity") f.context.payerDocument = "other";
    if (reason === "unowned") f.bank.close = async () => ({
      situationCode: 5, remoteStatus: "CANCELED", mutationAttempted: false, raw: {},
    });
    if (reason === "unexpectedMutation") f.bank.close = async () => ({
      situationCode: 4, remoteStatus: "EXPIRED", mutationAttempted: true, raw: {},
    });
    assert.deepEqual(await f.run(), { state: "REVIEW_REQUIRED" });
    assert.ok(!f.calls.includes("prepare_replacements"));
    assert.equal(f.evidence.length, 0);
  }
});

Deno.test("retomada de emissão ambígua não repete POST nem cancela origens", async () => {
  const f = fixture();
  f.context.state = "ISSUING_REPLACEMENTS";
  f.replacements[0].state = "ISSUANCE_INTENT";
  f.context.replacements = f.replacements;
  await f.run();
  assert.deepEqual(f.calls, ["claim_activation", "validate", "mark_issuance_intent",
    "GET_ONLY", "confirm_replacement_issued", "finish_activation"]);
});

Deno.test("interrupção e Pix pendente liberam o lease sem concluir", async () => {
  const first = fixture();
  await first.run(0);
  assert.deepEqual(first.calls, ["claim_activation", "validate", "release_activation"]);
  const pending = fixture();
  const original = pending.bank.issue;
  pending.bank.issue = async (...args) => ({ ...await original(...args), pixPayload: null });
  const queued = await pending.run();
  assert.ok("waitingForPix" in queued && queued.waitingForPix);
  assert.ok(!pending.calls.includes("finish_activation"));
  assert.ok(!pending.calls.includes("confirm_replacement_issued"));
});
