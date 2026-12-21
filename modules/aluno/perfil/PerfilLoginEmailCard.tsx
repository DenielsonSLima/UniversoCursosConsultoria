import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { supabase } from '../../../lib/supabase';
import { buildAuthRedirectUrl } from '../../../lib/app-url';
import { requestVerifiedStudentEmailChange, type StudentLoginEmailSnapshot } from './perfil-login-email';

async function getSnapshot(alunoId: string): Promise<StudentLoginEmailSnapshot> {
  const { data, error } = await supabase.rpc('portal_email_aluno_troca_snapshot', { p_aluno_id: alunoId });
  if (error || !data || typeof data.status !== 'string') throw new Error('Não foi possível conferir a troca do login.');
  return data;
}

export default function PerfilLoginEmailCard({ alunoId }: { alunoId: string }) {
  const [message, setMessage] = useState('');
  const enabled = import.meta.env.VITE_STUDENT_VERIFIED_EMAIL_CHANGE === 'true';
  const snapshot = useQuery({
    queryKey: ['aluno-login-email-change', alunoId],
    queryFn: () => getSnapshot(alunoId),
    enabled: enabled && Boolean(alunoId),
  });
  const request = useMutation({
    mutationFn: (expected: StudentLoginEmailSnapshot) => requestVerifiedStudentEmailChange({
      read: () => getSnapshot(alunoId),
      update: async (email, expectedAuthUserId) => {
        const { data, error: lookupError } = await supabase.auth.getUser();
        if (lookupError || data.user?.id !== expectedAuthUserId) throw new Error('A conta atual mudou. Entre de novo.');
        const { error } = await supabase.auth.updateUser({ email }, {
          emailRedirectTo: buildAuthRedirectUrl(window.location.pathname),
        });
        if (error) throw error;
      },
    }, expected),
    onMutate: () => setMessage(''),
    onSuccess: () => setMessage('Solicitação feita. Confira as caixas de entrada do e-mail atual e do novo, inclusive spam. O login não muda até a confirmação do provedor.'),
    onError: (error: unknown) => {
      const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
      setMessage(code === 'email_exists' ? 'Este e-mail já está em uso em outra conta. Não alteramos seu acesso.'
        : 'Não foi possível solicitar a troca. Atualize a tela e, se persistir, fale com a secretaria.');
      void snapshot.refetch();
    },
  });
  if (!enabled || snapshot.data?.status === 'same' || snapshot.data?.status === 'unavailable') return null;

  const flow = snapshot.data;
  return <section className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 p-4">
    <h4 className="text-sm font-bold text-slate-900">Atualizar e-mail de login</h4>
    {snapshot.isPending ? <p>Conferindo endereço cadastrado…</p>
      : snapshot.isError ? <p>Não foi possível conferir o cadastro.</p>
      : flow?.status === 'occupied' ? <p>O e-mail cadastrado já está em uso em outra conta. Peça à secretaria para conferir ou cadastrar outro endereço.</p>
      : flow?.status === 'needs_review' ? <p>Não é possível trocar este login aqui. Procure a secretaria para verificar sua identidade, sem compartilhar sua senha.</p>
      : flow?.status === 'ready' && <>
        <p className="mt-2 text-sm text-slate-700">Novo e-mail cadastrado: <strong>{flow.target}</strong>. A mudança preserva a conta e a senha atual.</p>
        <button className="mt-3 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          type="button" disabled={request.isPending || request.isSuccess} onClick={() => request.mutate(flow)}>
          {request.isPending ? 'Solicitando…' : 'Solicitar confirmação por e-mail'}
        </button>
      </>}
    {message && <p role="status" className="mt-2 text-sm text-slate-700">{message}</p>}
  </section>;
}
