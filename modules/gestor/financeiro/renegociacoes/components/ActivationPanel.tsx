import React, { useState } from 'react';
import { createRenegociacaoRequestId, formatCents } from '../renegociacoes.model';
import type { RenegociacaoProposalSummary } from '../renegociacoes.types';
import type { useRenegociacaoMutations } from '../hooks/useRenegociacoesQueries';

interface Props {
  proposal: RenegociacaoProposalSummary;
  requiresApproval: boolean;
  disabled: boolean;
  activation: ReturnType<typeof useRenegociacaoMutations>['activate'];
}

function unavailable(proposal: RenegociacaoProposalSummary) {
  switch (proposal.lifecycleStatus) {
    case 'ACTIVE': return 'Acordo ativo. As novas parcelas estão no extrato do aluno.';
    case 'REVIEW_REQUIRED': return 'A operação foi interrompida para conferência financeira. Verifique os pagamentos e a situação de cada boleto antes de prosseguir.';
    case 'ACTIVATING': return 'A ativação só pode ser retomada pelo responsável que iniciou o acordo.';
    case 'CANCELED': return 'A proposta foi descartada.';
    case 'DRAFT': return 'O rascunho preserva os títulos originais.';
    default: return 'A ativação depende de uma proposta técnica válida e de autorização financeira.';
  }
}

const ActivationPanel: React.FC<Props> = ({ proposal, requiresApproval, disabled, activation }) => {
  const [requestId] = useState(createRenegociacaoRequestId);
  const [confirmed, setConfirmed] = useState(false);
  const [approved, setApproved] = useState(false);
  const { canActivate, canResume, canApproveCustomTerms } = proposal.capabilities;
  const approval = requiresApproval && !canResume;
  const available = canResume || (canActivate && (!approval || canApproveCustomTerms));
  return (
    <section className="space-y-3 rounded-2xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950">
      {available ? (
        <>
          <h3 className="font-bold">{canResume ? 'Continuar o acordo' : 'Confirmar o acordo'}</h3>
          <p>
            Apenas os títulos selecionados entram no acordo. Os boletos ativos da seleção serão cancelados.
            Os expirados serão conferidos no Banese. Os demais boletos impressos continuam como estão.
          </p>
          {approval && (
            <label className="flex items-start gap-2">
              <input type="checkbox" disabled={disabled} checked={approved}
                onChange={(event) => setApproved(event.target.checked)} />
              Aprovo as condições personalizadas apresentadas acima.
            </label>
          )}
          <label className="flex items-start gap-2">
            <input type="checkbox" disabled={disabled} checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)} />
            Confirmo o acordo de {formatCents(proposal.negotiatedCents)} com o aluno e autorizo a emissão das parcelas do cronograma.
          </label>
          <button type="button" disabled={disabled || !confirmed || (approval && !approved)}
            className="min-h-11 rounded-xl bg-blue-800 px-4 text-xs font-bold text-white hover:bg-blue-900 disabled:opacity-40"
            onClick={() => {
              setConfirmed(false);
              activation.mutate({
                action: canResume ? 'resume' : 'activate', agreementId: proposal.id,
                requestId, version: proposal.version, fingerprint: proposal.proposalFingerprint,
                confirm: true, approveCustomTerms: approval && approved,
              });
            }}>
            {activation.isPending ? 'Conferindo no Banese…' : canResume ? 'Retomar ativação' : 'Ativar acordo'}
          </button>
        </>
      ) : <p>{unavailable(proposal)}</p>}
      {activation.isError && <p role="alert" className="font-medium text-rose-800">{activation.error.message}</p>}
      {available && activation.data && <p role="status">{activation.data}</p>}
    </section>
  );
};

export default ActivationPanel;
