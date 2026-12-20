import { supabase } from '../../../../lib/supabase';

export interface ActivateAgreementInput {
  action: 'activate' | 'resume';
  agreementId: string;
  requestId: string;
  version: number;
  fingerprint: string;
  confirm: true;
  approveCustomTerms: boolean;
}

export async function activateAgreement(input: ActivateAgreementInput) {
  const { data, error } = await supabase.functions.invoke('receivable-renegotiation-activate', { body: input });
  if (error || !data || !['ACTIVE', 'REVIEW_REQUIRED', 'CANCELING_SOURCES', 'ISSUING_REPLACEMENTS'].includes(data.state)) {
    throw new Error('Não foi possível confirmar o andamento. Atualize a proposta antes de tentar novamente.');
  }
  if (data.state === 'ACTIVE') return 'Acordo ativo. Consulte as novas parcelas no extrato.';
  if (data.state === 'REVIEW_REQUIRED') return 'O financeiro precisa conferir os dados bancários antes de prosseguir.';
  if (data.waitingForPix) return 'O Banese ainda não confirmou o Pix. Aguarde e retome a ativação deste acordo.';
  return 'A ativação está em andamento. Retome este acordo para concluir as próximas parcelas.';
}
