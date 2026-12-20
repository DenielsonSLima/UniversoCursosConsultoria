import { createClient } from "npm:@supabase/supabase-js@2";
import { bearerTokenFromRequest, requireFinanceWriteAccess, requireGestorAtivo,
  requireGestorForPolo, requireGestorTab } from "../_shared/authz.ts";
import { buildCorsHeaders, getClientIp, isRateLimitExceeded, json } from "../_shared/http.ts";
import { processActivation, type Row, type Rpc } from "./activation.ts";
import { createBank } from "./bank.ts";

const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const reply = (request: Request, status: number, result: Row) => {
  const response = json(result, status, request);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
};

Deno.serve(async (request) => {
  const headers = buildCorsHeaders(request, { methods: "POST, OPTIONS" });
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return reply(request, 405, { code: "METHOD" });
  if (isRateLimitExceeded(`renegotiation:${getClientIp(request)}`, 15, 60_000)) {
    return reply(request, 429, { code: "SLOW_DOWN" });
  }
  const token = bearerTokenFromRequest(request);
  if (!token) return reply(request, 401, { code: "AUTH" });
  let authorized = false;
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false, autoRefreshToken: false } });
    const user = createClient(url, Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const gestor = await requireGestorAtivo(request, admin);
    requireFinanceWriteAccess(gestor);
    requireGestorTab(gestor, "financeiro", "receber");
    const body = await request.text();
    const input = body.length <= 1600 ? JSON.parse(body) : null;
    if (!input || !uuid.test(input.agreementId) || !uuid.test(input.requestId) ||
      !/^[a-f0-9]{64}$/.test(input.fingerprint) || !Number.isSafeInteger(input.version) ||
      input.version < 1 || input.confirm !== true || typeof input.approveCustomTerms !== "boolean" ||
      !["activate", "resume"].includes(input.action)) return reply(request, 400, { code: "INVALID" });
    const proposalArgs = { p_agreement_id: input.agreementId };
    const detail = await user.rpc("get_receivable_renegotiation_proposal_secure", proposalArgs);
    const proposal = detail.data?.proposal;
    if (detail.error || !proposal?.poloId || proposal.id !== input.agreementId) {
      return reply(request, 403, { code: "SCOPE" });
    }
    requireGestorForPolo(gestor, proposal.poloId);
    authorized = true;
    if (proposal.proposalFingerprint !== input.fingerprint || proposal.version !== input.version) {
      return reply(request, 409, { code: "PROPOSAL_CHANGED" });
    }
    const resume = input.action === "resume";
    if (proposal.capabilities?.technicalActivationV1 !== true ||
      (resume ? proposal.capabilities?.canResume : proposal.capabilities?.canActivate) !== true) {
      return reply(request, 409, { code: "NOT_AVAILABLE" });
    }
    const prior = resume ? await user.rpc("get_receivable_renegotiation_activation_secure", proposalArgs) : null;
    if (resume && (prior?.error || prior?.data?.retryable !== true ||
      prior.data.expectedFingerprint !== input.fingerprint || prior.data.agreementId !== input.agreementId)) {
      return reply(request, 409, { code: "RESUME_UNAVAILABLE" });
    }
    // Both start and resume use the caller's JWT. Replay checks the original actor,
    // immutable approval, proposal, version, and scope before any service-role claim.
    const { data, error } = await user.rpc("start_receivable_renegotiation_activation_secure", {
      ...proposalArgs, p_request_id: resume ? prior!.data.requestId : input.requestId,
      p_expected_version: resume ? prior!.data.expectedVersion : input.version,
      p_expected_fingerprint: input.fingerprint, p_confirm: true,
      p_approve_custom_terms: resume ? prior!.data.approvedCustomTerms : input.approveCustomTerms,
    });
    if (error || !uuid.test(data?.operationId) || data.agreementId !== input.agreementId) {
      return reply(request, error?.code === "42501" ? 403 : 409, { code: "START_BLOCKED" });
    }
    const rpc: Rpc = async <T>(name: string, args: Row) => {
      const result = await admin.rpc(name, args);
      if (result.error || !result.data) throw result.error ?? new Error("NO_RESULT");
      return result.data as T;
    };
    const result = await processActivation(data.operationId, rpc, createBank(admin, url));
    return reply(request, 200, result);
  } catch (error) {
    if (!authorized) return reply(request, 403, { code: "SCOPE" });
    return reply(request, 409, {
      code: (error as Row)?.code === "55P03" ? "WAIT_FOR_LEASE" : "CHECK_PROGRESS",
    });
  }
});
