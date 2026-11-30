import { supabase } from '../../../../lib/supabase';

export type CardCheckoutModality = 'TECNICO' | 'LIVRE' | 'ESPECIALIZACAO';

export type ClassCardConditions = {
  enabled: boolean;
  maxInstallmentsMatricula: number;
  maxInstallmentsMensalidade: number;
  passInstallmentCost: boolean;
};

export type ClassCardSettings = ClassCardConditions & {
  turmaId: string;
  modality: CardCheckoutModality;
  hasEnrollmentCharge: boolean;
  globalRouteEnabled: boolean;
  revision: number;
};

export const maxClassCardInstallments = 12;

const validInstallments = (value: unknown): value is number => (
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= maxClassCardInstallments
);

export const resolveClassCardSettings = (input: unknown, turmaId: string): ClassCardSettings => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('O servidor não retornou a configuração de cartão da turma.');
  }
  const {
    turma_id, modalidade, tem_matricula, rota_global_habilitada, revisao, habilitado,
    max_parcelas_matricula, max_parcelas_mensalidade, repassar_juros,
  } = input as Record<string, unknown>;
  if (turma_id !== turmaId || (modalidade !== 'TECNICO' && modalidade !== 'LIVRE' && modalidade !== 'ESPECIALIZACAO')
    || typeof tem_matricula !== 'boolean' || (tem_matricula && modalidade !== 'TECNICO')
    || typeof rota_global_habilitada !== 'boolean' || typeof revisao !== 'number' || !Number.isInteger(revisao) || revisao < 0
    || typeof habilitado !== 'boolean' || typeof repassar_juros !== 'boolean'
    || !validInstallments(max_parcelas_matricula) || !validInstallments(max_parcelas_mensalidade)
    || (!tem_matricula && max_parcelas_matricula !== 1)) {
    throw new Error('A configuração de cartão recebida não corresponde à turma.');
  }
  return {
    turmaId,
    modality: modalidade,
    hasEnrollmentCharge: tem_matricula,
    globalRouteEnabled: rota_global_habilitada,
    revision: revisao,
    enabled: habilitado,
    maxInstallmentsMatricula: max_parcelas_matricula,
    maxInstallmentsMensalidade: max_parcelas_mensalidade,
    passInstallmentCost: repassar_juros,
  };
};

export const classCardSettingsKey = (turmaId: string) => ['turma_checkout_cartao', turmaId] as const;

export async function getClassCardSettings(turmaId: string, signal: AbortSignal) {
  const { data, error } = await supabase.rpc('obter_configuracao_cartao_turma', { p_turma_id: turmaId }).abortSignal(signal);
  if (error) throw error;
  return resolveClassCardSettings(data, turmaId);
}

export async function saveClassCardSettings(turmaId: string, draft: ClassCardConditions, revision: number) {
  const { data, error } = await supabase.rpc('salvar_configuracao_cartao_turma', {
    p_turma_id: turmaId,
    p_habilitado: draft.enabled,
    p_max_parcelas_matricula: draft.maxInstallmentsMatricula,
    p_max_parcelas_mensalidade: draft.maxInstallmentsMensalidade,
    p_repassar_juros: draft.passInstallmentCost,
    p_revisao_esperada: revision,
  });
  if (error) throw error;
  return resolveClassCardSettings(data, turmaId);
}
