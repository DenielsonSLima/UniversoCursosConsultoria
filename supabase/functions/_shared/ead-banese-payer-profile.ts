export type EadBanesePayer = {
  nome?: unknown; cpf_cnpj?: unknown; endereco?: unknown; cep?: unknown;
  bairro?: unknown; cidade?: unknown; uf?: unknown; estado?: unknown;
};

const value = (raw: unknown) => String(raw ?? "").trim();
const digits = (raw: unknown) => value(raw).replace(/\D/g, "");

export function getEadBanesePayerNotice(payer: EadBanesePayer): string | null {
  const fields = [];
  if (!value(payer.nome)) fields.push("nome completo");
  if (![11, 14].includes(digits(payer.cpf_cnpj).length)) fields.push("CPF ou CNPJ válido");
  if (!value(payer.endereco)) fields.push("rua");
  if (digits(payer.cep).length !== 8) fields.push("CEP válido");
  if (!value(payer.bairro)) fields.push("bairro");
  if (!value(payer.cidade)) fields.push("cidade");
  if (!/^[A-Z]{2}$/i.test(value(payer.uf ?? payer.estado))) fields.push("UF");
  if (!fields.length) return null;

  return `Complete seu cadastro para pagar por Pix ou boleto. Preencha ou corrija ${fields.join(", ")}.`;
}
