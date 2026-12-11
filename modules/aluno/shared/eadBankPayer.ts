import { supabase } from '../../../lib/supabase';
import { getEadBanesePayerNotice } from '../../../supabase/functions/_shared/ead-banese-payer-profile';

export const eadBankOptionsKey = (alunoId?: string) => ['aluno-ead-payment-options', alunoId] as const;

export async function getStudentBankPayerNotice(alunoId: string, signal: AbortSignal) {
  const { data, error } = await supabase.from('parceiros')
    .select('nome,cpf_cnpj,endereco,cep,bairro,cidade,uf')
    .eq('id', alunoId)
    .eq('tipo', 'Aluno')
    .abortSignal(signal)
    .single();
  if (error) throw error;
  if (!data) throw new Error('Não foi possível conferir o cadastro do aluno.');
  return getEadBanesePayerNotice(data);
}

export function eadAddressProfileUrl(courseId?: string) {
  const query = new URLSearchParams({ module: 'perfil', tab: 'perfil', eadAddress: '1' });
  if (courseId) query.set('eadReturnCourse', courseId);
  return `/aluno?${query}`;
}

export function eadAddressReturnUrl(query: URLSearchParams) {
  if (query.get('module') !== 'perfil' || query.get('eadAddress') !== '1') return null;
  const courseId = query.get('eadReturnCourse');
  return courseId ? `/aluno?${new URLSearchParams({ module: 'cursos', courseId })}` : '/aluno?module=financeiro';
}
