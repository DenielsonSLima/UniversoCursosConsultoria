import { maintainTechnicalDeadline } from "./technical-deadline-maintenance.ts";
import { json } from "./response.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type Rpc = { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: any; error: unknown }> };

// This action is only reachable after the internal worker credential is verified.
// No cron dispatch, array of titles, fallback to the queue, or automatic mutation.
export const handlePrintedDeadline = async (
  admin: Rpc,
  input: Record<string, unknown>,
  maintain: typeof maintainTechnicalDeadline = maintainTechnicalDeadline,
) => {
  const mode = input.mode === undefined ? "preview" : input.mode;
  const id = input.receivableId;
  const apply = mode === "apply";
  const allowed = ["action", "receivableId", "mode", ...(apply ? ["operationId", "previewFingerprint"] : [])];
  if (typeof id !== "string" || !uuid.test(id) ||
    (mode !== "preview" && mode !== "apply" && mode !== "verify") ||
    Object.keys(input).some(k => !allowed.includes(k)) ||
    (apply && (typeof input.operationId !== "string" || !uuid.test(input.operationId) ||
      typeof input.previewFingerprint !== "string" || !/^[0-9a-f]{64}$/.test(input.previewFingerprint)))) {
    return json({ success: false, error: "Solicitação de prazo inválida." }, 400);
  }

  let reserved = false;
  try {
    const { data, error } = await admin.rpc("inspect_printed_technical_deadline", {
      p_id: id, p_verify: mode === "verify",
    });
    if (error || !data?.title || data.title.receivableId !== id ||
      (mode === "verify" && !uuid.test(String(data.operationId ?? ""))) ||
      (apply && data.fingerprint !== input.previewFingerprint)) {
      return json({ success: false, error: "Título inelegível, alterado ou com operação existente. Confira o histórico." }, 409);
    }
    const operationId = apply ? input.operationId : data.operationId;
    const result = await maintain(admin as Parameters<typeof maintainTechnicalDeadline>[0], {
      title: data.title, mode, signal: AbortSignal.timeout(25_000),
      beforePut: apply ? async () => {
        if (reserved) return false;
        const intent = await admin.rpc("inspect_printed_technical_deadline", {
          p_id: id, p_verify: false, p_operation: operationId, p_expected: data.fingerprint,
        });
        if (intent.error || intent.data?.reserved !== true) return false;
        reserved = true;
        return true;
      } : undefined,
    });
    if (reserved || mode === "verify") {
      const { error: auditError } = await admin.rpc("finish_printed_technical_deadline", {
        p_id: id, p_operation: operationId, p_limit: result.lastPaymentDate,
        p_state: result.status === "CONFIRMED" || result.status === "AMBIGUOUS" ? result.status : "REVIEW",
      });
      if (auditError) throw new Error("AUDIT_REQUIRED");
    }
    const eligible = mode === "preview" && result.status === "ELIGIBLE";
    const success = eligible || result.status === "CONFIRMED";
    return json({
      success, action: input.action, mode, status: result.status, reason: result.reason,
      putAttempted: result.putAttempted,
      lastPaymentDate: result.lastPaymentDate, expectedLastPaymentDate: result.expectedLastPaymentDate,
      ...(eligible ? { previewFingerprint: data.fingerprint } : {}),
      ...(reserved && !success ? { verifyOnly: true } : {}),
    }, success ? 200 : 409);
  } catch {
    return json({ success: false, verifyOnly: reserved || mode !== "preview",
      error: "Não foi possível comprovar o prazo. Consulte o título antes de qualquer alteração." }, 409);
  }
};
