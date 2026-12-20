import type { GatewayChargeResult } from "../gateways/router.ts";
import type { BaneseFinancialTermsInput } from "../banese/internal/financial-terms.ts";

type Source = {
  receivableId: string;
  attemptKey: string;
  kind: "BANESE" | "LOCAL";
  state: "PENDING" | "CANCEL_INTENT" | "CANCELED_CONFIRMED" | "EXPIRED_CONFIRMED";
  bankSnapshot: BankIdentity | null;
};
export type BankIdentity = {
  convenio: string; nossoNumero: string; amount: number; dueDate: string;
  agency: string; account: string; documentNumber: string; companyTitleId: string;
  payerDocument: string; digitableLine: string; barcode: string;
  financialTerms: BaneseFinancialTermsInput; bankStatus: string;
};
type Replacement = {
  receivableId: string;
  attemptKey: string;
  state: "PENDING" | "ISSUANCE_INTENT" | "ISSUED";
  financialTerms: BaneseFinancialTermsInput;
};
export type Context = {
  operationId: string;
  agreementId: string;
  leaseToken: string;
  identity: { alunoId: string; poloId: string; matriculaId: string; turmaId: string };
  payerDocument: string;
  state: "CANCELING_SOURCES" | "ISSUING_REPLACEMENTS" | "ACTIVE" | "REVIEW_REQUIRED";
  courseType: string;
  runtime: { credentialId: string; issuerPoloId: string; account: string; agency: string; convenio: string; environment: string };
  sources: Source[];
  replacements: Replacement[];
  replacementPlan: { dueDate: string; amountCents: number; financialTerms: BaneseFinancialTermsInput }[];
};
export type Row = Record<string, unknown>;
export type Intent = { mode: "POST_ALLOWED" | "GET_ONLY"; receivable: Row; creationResponse: { response?: Row } | null };
export type Rpc = <T>(name: string, args: Row) => Promise<T>;
export type Bank = {
  verifyPayer(context: Context): Promise<void>;
  close(source: BankIdentity, readOnly: boolean, authorize: () => Promise<void>): Promise<{
    situationCode: number; remoteStatus: string; mutationAttempted: boolean; raw: unknown;
  }>;
  issue(context: Context, intent: Intent, record: (evidence: Row) => Promise<void>): Promise<GatewayChargeResult>;
};
export class ReviewRequired extends Error {}
export class PendingPix extends Error {}

const digest = async (data: unknown) => {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(data)));
  return Array.from(new Uint8Array(bytes), (v) => v.toString(16).padStart(2, "0")).join("");
};
const phaseArgs = (context: Context) => ({
  p_operation_id: context.operationId,
  p_lease_token: context.leaseToken,
});
const itemArgs = (context: Context, item: Source | Replacement) => ({
  ...phaseArgs(context),
  p_receivable_id: item.receivableId,
  p_attempt_key: item.attemptKey,
});

async function confirmSource(context: Context, source: Source, rpc: Rpc, bank: Bank) {
  const args = itemArgs(context, source);
  let situationCode: number | null = null;
  let proof: unknown = null;
  if (source.kind === "BANESE") {
    const snapshot = source.bankSnapshot;
    if (!snapshot || snapshot.payerDocument !== context.payerDocument ||
      snapshot.agency !== context.runtime.agency || snapshot.account !== context.runtime.account ||
      snapshot.convenio !== context.runtime.convenio ||
      !["PENDING", "REGISTERED", "EXPIRED"].includes(snapshot.bankStatus)) throw new ReviewRequired();
    const replay = source.state === "CANCEL_INTENT";
    const readOnly = replay || snapshot.bankStatus === "EXPIRED";
    let allowed = false;
    const result = await bank.close(snapshot, readOnly, async () => {
      if (readOnly || allowed) throw new ReviewRequired();
      const intent = await rpc<{ mode: string }>("mark_receivable_renegotiation_cancel_intent_secure", args);
      if (intent.mode !== "PUT_ALLOWED") throw new ReviewRequired();
      allowed = true;
    });
    const expired = result.situationCode === 4 && result.remoteStatus === "EXPIRED" &&
      !allowed && !result.mutationAttempted;
    const canceled = result.situationCode === 5 && result.remoteStatus === "CANCELED" &&
      ((replay && !result.mutationAttempted) || (allowed && result.mutationAttempted));
    if (!expired && !canceled) throw new ReviewRequired();
    situationCode = result.situationCode;
    proof = result.raw;
  } else if (source.kind !== "LOCAL" || source.bankSnapshot || source.state !== "PENDING") {
    throw new ReviewRequired();
  }
  await rpc("confirm_receivable_renegotiation_source_cancel_secure", {
    ...args,
    p_evidence: {
      kind: source.kind, situationCode, identityVerified: true,
      paymentsVerified: source.kind === "BANESE", paymentCount: 0,
      confirmedAt: new Date().toISOString(),
      evidenceFingerprint: await digest({ ...args, source: source.bankSnapshot, situationCode, proof }),
    },
  });
}

async function issueReplacement(context: Context, replacement: Replacement, rpc: Rpc, bank: Bank) {
  const args = itemArgs(context, replacement);
  const intent = await rpc<Intent>("mark_receivable_renegotiation_issuance_intent_secure", args);
  const row = intent.receivable;
  if (!["POST_ALLOWED", "GET_ONLY"].includes(intent.mode) ||
    (intent.mode === "POST_ALLOWED" && replacement.state !== "PENDING") ||
    row.id !== replacement.receivableId || row.gateway_creation_token !== replacement.attemptKey ||
    row.renegotiation_agreement_id !== context.agreementId || row.cliente_id !== context.identity.alunoId ||
    row.gateway_issuer_polo_id !== context.runtime.issuerPoloId || row.tipo_lancamento !== "RENEGOCIACAO") {
    throw new ReviewRequired();
  }
  const result = await bank.issue(context, intent, async (response) => {
    const saved = await rpc<{ recorded: boolean }>("record_receivable_renegotiation_bank_response_secure",
      { ...args, p_response: response });
    if (!saved.recorded) throw new ReviewRequired();
  });
  if (result.remoteStatus !== "PENDING" || result.issuerPoloId !== context.runtime.issuerPoloId ||
    result.providerCode !== "banese_card" || !result.bankSlipOurNumber ||
    result.bankSlipOurNumber !== result.remotePaymentId) throw new ReviewRequired();
  if (!result.pixPayload || !result.pixEncodedImage) throw new PendingPix();
  await rpc("confirm_receivable_renegotiation_replacement_issued_secure", { ...args, p_result: result });
}

// Apenas o resumo pode sair do worker. O contexto contém documentos e identificadores bancários.
export async function processActivation(operationId: string, rpc: Rpc, bank: Bank, budgetMs = 30_000) {
  const until = Date.now() + budgetMs;
  let context = await rpc<Context>("claim_receivable_renegotiation_activation_secure",
    { p_operation_id: operationId, p_lease_seconds: 180 });
  if (context.state === "ACTIVE" || context.state === "REVIEW_REQUIRED") return { state: context.state };
  const args = phaseArgs(context);
  const release = async (pix = false) => {
    const result = await rpc<{ state: string }>("release_receivable_renegotiation_activation_secure",
      { ...args, p_retry_code: pix ? "BANESE_PIX_PENDING" : null });
    return { state: result.state, waitingForPix: pix };
  };
  try {
    if (context.operationId !== operationId || !context.leaseToken || context.courseType !== "TECNICO" ||
      context.runtime.environment !== "production" || !context.sources.length || !context.replacementPlan.length) {
      throw new ReviewRequired();
    }
    await bank.verifyPayer(context);
    if (context.state === "CANCELING_SOURCES") {
      const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Maceio" }).format(new Date());
      if (context.replacementPlan.some((entry) => entry.dueDate < today)) throw new ReviewRequired();
      for (const source of context.sources) {
        if (["EXPIRED_CONFIRMED", "CANCELED_CONFIRMED"].includes(source.state)) continue;
        if (!["PENDING", "CANCEL_INTENT"].includes(source.state)) throw new ReviewRequired();
        if (Date.now() >= until) return await release();
        await confirmSource(context, source, rpc, bank);
      }
      context = await rpc<Context>("prepare_receivable_renegotiation_replacements_secure", args);
    }
    if (context.operationId !== operationId || context.leaseToken !== args.p_lease_token ||
      context.state !== "ISSUING_REPLACEMENTS" || !context.replacements.length) throw new ReviewRequired();
    for (const item of context.replacements) {
      if (item.state === "ISSUED") continue;
      if (Date.now() >= until) return await release();
      await issueReplacement(context, item, rpc, bank);
    }
    const finished = await rpc<Context>("finish_receivable_renegotiation_activation_secure", args);
    return { state: finished.state };
  } catch (error) {
    if (error instanceof ReviewRequired || ["40001", "23514"].includes(String((error as Row)?.code))) {
      await rpc("mark_receivable_renegotiation_activation_review_secure", {
        ...args, p_error_code: "BANK_EVIDENCE_REVIEW",
      });
      return { state: "REVIEW_REQUIRED" };
    }
    if (error instanceof PendingPix) return await release(true);
    await release();
    throw error;
  }
}
