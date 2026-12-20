const documentRestrictions = new Set([
  'TECHNICAL_60_DAYS_PASSED', 'LIMIT_PASSED', 'EXPIRED', 'CANCELED',
  'CLOSED', 'REVIEW', 'AGREEMENT_INACTIVE',
]);

export class BaneseDocumentRestrictionError extends Error {}

// A link can outlive the list that offered it. Only the authenticated
// document response can turn a stale click into a deadline notice.
export async function readBaneseDocumentError(error: unknown, fallback: string): Promise<Error> {
  const context = (error as { context?: Response } | null)?.context;
  const body = context?.json ? await context.json().catch(() => null) : null;
  const message = typeof body?.error === 'string' && body.error.trim() ? body.error.trim() : null;
  if (context?.status === 409 && documentRestrictions.has(body?.reason ?? body?.code)) {
    return new BaneseDocumentRestrictionError(message || 'Boleto indisponível. Consulte o Financeiro antes de pagar.');
  }
  return new Error(message || (error instanceof Error ? error.message : fallback));
}
