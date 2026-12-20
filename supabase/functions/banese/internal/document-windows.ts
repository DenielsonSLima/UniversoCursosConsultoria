type Window = { reason?: string; cycle?: string; lastPaymentDate?: string; policy?: string };
type Title = {
  id: string;
  matricula_id: string | null;
  tipo_lancamento: string | null;
  gateway_status: string | null;
  regra_financeira_tecnica_snapshot?: Record<string, unknown> | null;
  paymentWindow?: Window;
};
type Reader = {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
};

export const documentLastPaymentDate = (row: Title) => row.paymentWindow?.lastPaymentDate;

export const technicalDocumentCycle = (row: Title) => {
  const snapshot = row.regra_financeira_tecnica_snapshot?.cicloManual as Record<string, unknown> | undefined;
  return row.paymentWindow?.cycle || String(snapshot?.cicloNumero ?? "");
};

// Called only on rows already scoped to the authenticated student or manager.
// The public service RPC returns dates and reasons only, never bank payloads.
export async function applyDocumentWindows<T extends Title>(admin: Reader, rows: T[]) {
  const scoped = rows.filter(row => row.matricula_id &&
    ["MATRICULA", "REMATRICULA", "PARCELA", "RENEGOCIACAO"].includes(row.tipo_lancamento || ""));
  for (let i = 0; i < scoped.length; i += 300) {
    const part = scoped.slice(i, i + 300);
    const { data, error } = await admin.rpc("technical_banese_document_windows", { p_ids: part.map(r => r.id) });
    if (error || !data || typeof data !== "object") throw new Error("BANK_WINDOW_UNAVAILABLE");
    for (const row of part) {
      const win = (data as Record<string, Window>)[row.id];
      if (!win || typeof win !== "object" || Array.isArray(win)) throw new Error("BANK_WINDOW_MISSING");
      row.paymentWindow = win;
    }
  }
  return rows.filter(canPresentPaymentInstrument);
}

export const canPresentPaymentInstrument = (row: Title) =>
  !row.paymentWindow?.reason &&
  !["4", "EXPIRED", "5", "CANCELED", "CANCELLED"].includes(String(row.gateway_status ?? "").toUpperCase());

export const unavailableInstrumentMessage =
  "Este boleto não está disponível para pagamento. Consulte o Financeiro para conferir o saldo.";

// Only expose the window after checking identity and ownership. This response
// may be read by a student, so it must not grant or imply manager permissions.
export function documentRestriction(row: Title) {
  const win = row.paymentWindow;
  const reason = win?.reason ?? "UNAVAILABLE";
  const pastDeadline = ["LIMIT_PASSED", "EXPIRED", "TECHNICAL_60_DAYS_PASSED"].includes(reason);
  let error = unavailableInstrumentMessage;
  if (pastDeadline && win?.policy === "EAD") {
    error = "O prazo desta compra EAD terminou. Aguarde a confirmação do banco antes de tentar uma nova compra.";
  } else if (reason === "TECHNICAL_60_DAYS_PASSED") {
    error = "Já passaram 60 dias do vencimento. O boleto e o Pix estão indisponíveis no portal. Procure o Financeiro para regularizar o saldo.";
  } else if (pastDeadline) {
    error = "O prazo deste boleto e do Pix terminou. Procure o Financeiro para regularizar o saldo.";
  } else if (reason === "REVIEW") {
    error = "Cobrança em conferência. Aguarde a verificação do Financeiro antes de pagar.";
  }
  return { error, code: reason, reason, lastPaymentDate: win?.lastPaymentDate ?? null };
}
