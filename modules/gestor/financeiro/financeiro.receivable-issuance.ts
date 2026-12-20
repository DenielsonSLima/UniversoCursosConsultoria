import type { ContasReceber } from './financeiro.types';
import { hasProescEvidence } from './financeiro.proesc-evidence';
import { financialSectionSearch } from './financeiro-sections';

const issuanceStates = new Set(['EMITIDO', 'PENDENTE', 'REVISAO', 'REVISAO_MANUAL', 'NAO_APLICAVEL']);

export const mapReceivableIssuance = (row: Record<string, any>): Pick<ContasReceber,
  'destinoCobranca' | 'emissaoGerenciadaTurma' | 'emissaoCicloStatus'> => {
  const destination = row.destino_cobranca ?? row.regra_financeira_tecnica_snapshot?.destinoCobranca;
  return {
    destinoCobranca: destination === 'LOCAL' || destination === 'BANESE' ? destination : undefined,
    emissaoGerenciadaTurma: row.emissao_gerenciada_turma === true,
    emissaoCicloStatus: issuanceStates.has(row.emissao_ciclo_status) ? row.emissao_ciclo_status : undefined,
  };
};

export const receivableDisplayStatus = (item: ContasReceber) =>
  item.status === 'PENDENTE' && item.operationCapabilities?.pastDue ? 'VENCIDO' : item.status;

const documentDeadlinePassed = (reason?: string) =>
  reason === 'TECHNICAL_60_DAYS_PASSED' || reason === 'LIMIT_PASSED' || reason === 'EXPIRED';

export const restrictedTitleNegotiationLink = (item: ContasReceber, hasFinanceAccess: boolean) => {
  const caps = item.operationCapabilities;
  if (!hasFinanceAccess || !item.matriculaId || !item.poloId || !['PENDENTE', 'VENCIDO'].includes(item.status)
    || caps?.sourceSystem !== 'BANESE' || caps.provenanceKind !== 'NATIVE_ISSUED'
    || caps.canRenegotiate !== true || caps.bankDocumentReviewOnly || item.tipoLancamento === 'RENEGOCIACAO'
    || !documentDeadlinePassed(caps.bankDocumentRestriction) || hasProescEvidence(item)) return null;
  return financialSectionSearch('', 'renegociacoes');
};

export const receivableIssuanceNotice = (item: ContasReceber, hasReceiptAccess = true) => {
  if (item.destinoCobranca === 'LOCAL') {
    return { title: 'Sem boleto', message: 'Matrícula registrada para recebimento sem emissão bancária.' };
  }
  const reason = item.operationCapabilities?.bankDocumentRestriction;
  if (['PENDENTE', 'VENCIDO'].includes(item.status)) {
    if (reason === 'AGREEMENT_INACTIVE') {
      return { title: 'Acordo em ativação', message: 'Aguarde a confirmação das parcelas no banco.' };
    }
    if (reason === 'REVIEW') {
      return { title: 'Boleto em conferência', message: 'O banco ainda não confirmou as condições para pagamento.' };
    }
    if (documentDeadlinePassed(reason)
      || (item.emissaoGerenciadaTurma && ['4', 'EXPIRED'].includes(String(item.asaasStatus).toUpperCase()))) {
      if (item.cursoModalidade === 'EAD' || item.optionalEadCheckoutStatus) {
        return { title: 'Prazo do boleto encerrado', message: 'Aguarde a confirmação do banco antes de iniciar outra compra.' };
      }
      const title = reason === 'TECHNICAL_60_DAYS_PASSED'
        ? 'Já passaram 60 dias do vencimento' : 'Prazo do boleto encerrado';
      const canReceive = hasReceiptAccess && item.operationCapabilities?.canSettle === true
        && !item.operationCapabilities.bankDocumentReviewOnly;
      const guidance = canReceive
        ? 'Só dê baixa manual se já confirmou o pagamento por outro meio.'
        : 'Solicite a conferência do título ao Financeiro.';
      return { title, message: `Boleto e Pix indisponíveis. O saldo continua em aberto. ${guidance}` };
    }
    if (reason === 'CANCELED') {
      return { title: 'Boleto cancelado', message: 'O saldo restante continua em aberto.' };
    }
  }
  if (item.emissaoGerenciadaTurma && item.emissaoCicloStatus !== 'EMITIDO') {
    return item.emissaoCicloStatus === 'REVISAO_MANUAL'
      ? { title: 'Emissão em revisão', message: 'Acompanhe esta cobrança em Gestão → Turma → Financeiro.' }
      : { title: 'Emissão não concluída', message: 'Abra Gestão → Turma → Financeiro e use Retomar emissão.' };
  }
  return null;
};

// Financeiro receives payments and opens existing titles. Native technical
// cycles are issued only by the reviewed class generation/resumption flow.
export const submitReceivableFromFinanceiro = async <T>(
  item: ContasReceber,
  submit: (receivableId: string) => Promise<T>,
): Promise<T> => {
  if (item.destinoCobranca === 'LOCAL') {
    throw new Error('Esta matrícula foi registrada sem boleto. Use Receber para registrar o pagamento.');
  }
  if (item.operationCapabilities?.bankDocumentRestriction ||
    (item.emissaoGerenciadaTurma && ['4', 'EXPIRED'].includes(String(item.asaasStatus).toUpperCase()))) {
    throw new Error('Este boleto já foi registrado. Confira o recebimento ou a renegociação.');
  }
  if (item.emissaoGerenciadaTurma) {
    throw new Error('A emissão desta cobrança é feita em Gestão → Turma → Financeiro. Use Retomar emissão para concluir o ciclo existente.');
  }
  if (item.origemPagamento === 'SISTEMA_ANTERIOR' || hasProescEvidence(item)) {
    throw new Error('Esta cobrança pertence ao histórico importado e não permite uma nova emissão por aqui.');
  }
  if (!item.id || !['PENDENTE', 'VENCIDO'].includes(item.status)) {
    throw new Error('A cobrança não está disponível para envio ao banco. Atualize a tela.');
  }
  return submit(item.id);
};
