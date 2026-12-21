import { useState } from 'react';
import ConfirmModal from '../../../../../shared/components/ConfirmModal';

interface Props {
  currentEmail?: string | null;
  canAttemptRepair: boolean;
  pending: boolean;
  onRepair: () => void;
}

export default function StudentLoginEmailMismatch({ currentEmail, canAttemptRepair, pending, onRepair }: Props) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  return <div role="status" className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
    <h4 className="text-sm font-bold text-amber-950">A alteração do cadastro ainda não foi aplicada ao login</h4>
    <p className="mt-2 text-sm text-amber-900"><strong>Login atual:</strong> {currentEmail}</p>
    <p className="mt-2 text-sm text-amber-900">
      {canAttemptRepair
        ? 'O sistema verifica se a conta ainda pode usar a correção de primeiro acesso. Se não puder, nenhum acesso será transferido.'
        : 'O login antigo continua válido. O aluno deve solicitar a mudança pelo Perfil, se disponível. Se não tiver acesso, procure a secretaria para verificar a identidade da pessoa.'}
    </p>
    {canAttemptRepair && <button type="button" onClick={() => setConfirmOpen(true)} disabled={pending}
      className="mt-3 rounded-xl bg-[#001a33] px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
    >{pending ? 'Conferindo acesso…' : 'Corrigir e-mail do primeiro acesso'}</button>}
    <ConfirmModal isOpen={confirmOpen && canAttemptRepair} onClose={() => setConfirmOpen(false)}
      onConfirm={() => { if (canAttemptRepair && !pending) onRepair(); }}
      title="Corrigir e-mail do primeiro acesso"
      message="Verifique por um canal independente que o novo endereço é da pessoa certa. Se a conta for elegível, o sistema corrige o login e envia o convite de confirmação para o e-mail cadastral."
      confirmText="Corrigir e enviar convite" variant="warning" />
  </div>;
}
