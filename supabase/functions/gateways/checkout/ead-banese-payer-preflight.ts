import { getEadBanesePayerNotice, type EadBanesePayer as Payer } from "../../_shared/ead-banese-payer-profile.ts";
import type { EadCheckoutContext, StudentEadCheckoutTarget } from "./types.ts";

type ExistingTitle = {
  gateway_provider?: string | null;
  gateway_payment_id?: string | null;
  gateway_boleto_issued_at?: string | null;
  gateway_submission_status?: string | null;
  gateway_status?: string | null;
  gateway_creation_token?: string | null;
  gateway_boleto_nosso_numero?: string | null;
  gateway_last_error?: string | null;
};
const value = (raw: unknown) => String(raw ?? "").trim();

const hasRegisteredTitle = (title: ExistingTitle) =>
  title.gateway_provider === "banese_card" && Boolean(
    value(title.gateway_payment_id) || value(title.gateway_boleto_issued_at) ||
    title.gateway_submission_status === "API_REGISTERED"
  );

const mayBeAwaitingBank = (title: ExistingTitle) =>
  title.gateway_provider === "banese_card" && Boolean(
    value(title.gateway_creation_token) || value(title.gateway_boleto_nosso_numero) ||
    title.gateway_status === "CREATING" ||
    ["API_AMBIGUOUS", "API_REVIEW"].includes(title.gateway_submission_status ?? "")
  );

const knownLocalAddressError = (title: ExistingTitle) =>
  !value(title.gateway_boleto_nosso_numero) &&
  title.gateway_last_error ===
    "Boleto Banese requer endereco, CEP, bairro, cidade e UF completos do pagador.";

export function eadBanesePayerNotice(payer: Payer, title: ExistingTitle): string | null {
  // Titles already registered are payable as issued; this is a gate for creation only.
  if (hasRegisteredTitle(title) || (mayBeAwaitingBank(title) && !knownLocalAddressError(title))) return null;

  return getEadBanesePayerNotice(payer);
}

export class EadBanesePayerIncomplete extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EadBanesePayerIncomplete";
  }
}

export function assertTargetedEadBanesePayer(
  payer: Payer,
  title: ExistingTitle,
  provider: string,
  method: string,
): void {
  if (provider !== "banese_card" || method !== "BOLETO") return;
  const notice = eadBanesePayerNotice(payer, title);
  if (notice) throw new EadBanesePayerIncomplete(notice);
}

async function assertNewEadBanesePayer(
  context: Omit<EadCheckoutContext, "matricula" | "checkoutAttempt">,
): Promise<void> {
  if (context.route.providerCode !== "banese_card" || context.charge.method !== "BOLETO") return;
  // Free coupons use a distinct gratuity operation. The existing coupon
  // contract still owns discount eligibility and reservation.
  const notice = eadBanesePayerNotice(context.aluno, {});
  if (!notice) return;
  const { data: active, error } = await context.admin.from("ead_checkout_attempts")
    .select("state").eq("aluno_id", context.aluno.id).eq("turma_id", context.turma.id)
    .eq("is_current", true).maybeSingle();
  if (error) throw error;
  if (!active || active.state === "EXPIRED") throw new EadBanesePayerIncomplete(notice);
}

type BeforeReservationContext = Omit<EadCheckoutContext, "matricula" | "checkoutAttempt">;
export async function assertEadPayerBeforeReservation(
  context: BeforeReservationContext, target?: StudentEadCheckoutTarget | null,
) {
  if (target) {
    assertTargetedEadBanesePayer(context.aluno, target.receivable, context.route.providerCode, context.charge.method);
  } else {
    await assertNewEadBanesePayer(context);
  }
}
