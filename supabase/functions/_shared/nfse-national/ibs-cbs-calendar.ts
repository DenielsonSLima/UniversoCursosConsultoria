/** ME/EPP, serviço 080201. Ato Conjunto RFB/CGIBS 4/2026, com as alterações dos Atos 7 e 27.
 * A opção de apuração regular para 2027 não recebe a extensão concedida ao Simples.
 * As datas civis são de competência. Não dependem da abertura da tela ou do horário de envio.
 */
export const IBS_CBS_REQUIRED_FROM = {
  SIMPLES: "2027-03-01",
  REGULAR: "2027-01-01",
} as const;

export type IbsCbsRegime = keyof typeof IBS_CBS_REQUIRED_FROM;

/** Recebe uma competência ISO já validada e o regime do estabelecimento salvo na prévia. */
export function ibsCbsCalendarBlock(competence: string, regime: unknown, declared: boolean) {
  if (regime != null && regime !== "SIMPLES" && regime !== "REGULAR") {
    return "FISCAL_IBSCBS_REGIME_REQUIRED";
  }
  if (declared || competence < IBS_CBS_REQUIRED_FROM.REGULAR) return null;
  if (competence >= IBS_CBS_REQUIRED_FROM.SIMPLES || regime === "REGULAR") {
    return "FISCAL_IBSCBS_REQUIRED_FOR_COMPETENCE";
  }
  return regime === "SIMPLES" ? null : "FISCAL_IBSCBS_REGIME_REQUIRED";
}
