import React from 'react';
import ManualSettlementModal from '../../../../../../financeiro/receber/components/manual-settlement/ManualSettlementModal';
import { ExpiredReceiptReview } from './ExpiredReceiptReview';
import type { AlunoExtratoSettlement } from './useAlunoExtratoSettlement';

const AlunoExtratoSettlementModal: React.FC<{ controller: AlunoExtratoSettlement }> = ({ controller }) => {
  if (!controller.selected) return null;
  const expired = controller.selected.gatewayProvider === 'banese_card' &&
    controller.selected.asaasStatus === 'EXPIRED' &&
    controller.selected.operationCapabilities?.provenanceKind === 'NATIVE_ISSUED';
  const form = (
    <ManualSettlementModal
      key={controller.selected.id}
      receivable={controller.selected}
      accounts={controller.accounts}
      enrollmentNotice="O recebimento segue as mesmas regras do módulo Financeiro."
      pending={controller.pending}
      submitDisabled={controller.submitDisabled}
      error={controller.error}
      onClose={controller.close}
      onConfirm={controller.confirm}
    />
  );
  if (!expired) return form;
  return (
    <ExpiredReceiptReview key={controller.selected.id} receivableId={controller.selected.id}
      onClose={controller.close} onReviewed={controller.reviewClosed}>
      {form}
    </ExpiredReceiptReview>
  );
};

export default AlunoExtratoSettlementModal;
