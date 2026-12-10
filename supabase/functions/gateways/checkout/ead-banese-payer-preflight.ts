type Payer = {
  nome?: unknown; cpf_cnpj?: unknown; endereco?: unknown; cep?: unknown;
  bairro?: unknown; cidade?: unknown; uf?: unknown; estado?: unknown;
};
type ExistingTitle = {
  gateway_provider?: string | null;
  gateway_payment_id?: string | null;
  gateway_boleto_issued_at?: string | null;
  gateway_submission_status?: string | null;
};
const value = (raw: unknown) => String(raw ?? "").trim();
const digits = (raw: unknown) => value(raw).replace(/\D/g, "");

export function eadBanesePayerNotice(payer: Payer, title: ExistingTitle): string | null {
  // Titles already registered are payable as issued; this is a gate for creation only.
  if (title.gateway_provider === "banese_card" && (
    value(title.gateway_payment_id) || value(title.gateway_boleto_issued_at) ||
    title.gateway_submission_status === "API_REGISTERED"
  )) return null;

  const fields = [];
  if (!value(payer.nome)) fields.push("nome completo");
  if (![11, 14].includes(digits(payer.cpf_cnpj).length)) fields.push("CPF ou CNPJ válido");
  if (!value(payer.endereco)) fields.push("rua");
  if (digits(payer.cep).length !== 8) fields.push("CEP válido");
  if (!value(payer.bairro)) fields.push("bairro");
  if (!value(payer.cidade)) fields.push("cidade");
  if (!/^[A-Z]{2}$/i.test(value(payer.uf ?? payer.estado))) fields.push("UF");
  if (!fields.length) return null;

  return `Complete seu cadastro para gerar Pix ou boleto. Falta preencher ou corrigir: ${fields.join(", ")}. Depois de salvar, atualize as opções de pagamento.`;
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
