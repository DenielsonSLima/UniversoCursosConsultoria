import type { CursoFinanceiroConfig } from '../../cadastros.types';

export const EAD_CARD_INSTALLMENT_LIMIT = 12;

export interface EadCourseCardSettings {
  enabled: boolean;
  maxInstallments: number;
  passInstallmentCost: boolean;
}

export function readEadCourseCardSettings(config?: CursoFinanceiroConfig | null): EadCourseCardSettings {
  const max = Number(config?.cartao?.maxParcelas);
  return {
    enabled: config?.metodosRecebimento?.cartao === true && config?.cartao?.aceitar === true,
    maxInstallments: Number.isInteger(max) && max >= 1 && max <= EAD_CARD_INSTALLMENT_LIMIT ? max : 1,
    passInstallmentCost: config?.cartao?.repassarCustoParcelamento === true,
  };
}
