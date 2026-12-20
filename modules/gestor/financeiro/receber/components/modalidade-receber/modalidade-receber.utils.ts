import type { ContasReceber } from '../../../financeiro.service';
import { hasProescEvidence } from '../../../financeiro.proesc-evidence';
import { isProescFinancialComposition } from '../../../financeiro.composition-presentation';
import type { GroupMode, StatusScope } from './modalidade-receber.types';

export const statusScopeLabels: Record<StatusScope, string> = {
  pending: 'Pendentes',
  received: 'Recebidos',
  overdue: 'Vencidos',
  canceled: 'Cancelados',
  all: 'Todos',
};

export const groupModeLabels: Record<GroupMode, string> = {
  none: 'Sem agrupamento',
  student: 'Por aluno',
  class: 'Por turma',
  polo: 'Por polo',
};

const paymentGatewayLabels: Record<string, string> = {
  asaas: 'Asaas',
  banese: 'Banese',
  banese_card: 'Banese',
  mercado_pago: 'Mercado Pago',
  banco_inter: 'Banco Inter',
  inter: 'Banco Inter',
  gateway: 'Gateway bancário',
};

const BANESE_IDENTITY_QUARANTINED_PREFIX = 'BANESE_IDENTITY_QUARANTINED:';

export const paymentGatewayCode = (item: ContasReceber): string | null => {
  const chargeUrl = String(item.asaasBankSlipUrl || item.asaasInvoiceUrl || '');
  if (chargeUrl.includes('banesePayment=')) return 'banese_card';

  const explicitProvider = String(item.gatewayProvider || '').trim().toLowerCase();
  if (explicitProvider) return explicitProvider;

  const origin = String(item.origemPagamento || '').trim().toUpperCase();
  if (origin.includes('BANESE')) return 'banese_card';
  if (origin.includes('MERCADO_PAGO') || origin.includes('MERCADO PAGO')) return 'mercado_pago';
  if (origin.includes('BANCO_INTER') || origin === 'INTER') return 'banco_inter';
  if (origin.includes('ASAAS')) return 'asaas';
  if (origin.startsWith('GATEWAY')) return 'gateway';

  // Compatibilidade com cobranças Asaas anteriores à coluna gateway_provider.
  if (item.asaasPaymentId) return 'asaas';
  return null;
};

export const isBaneseIdentityQuarantined = (
  item: Pick<ContasReceber, 'asaasLastError'>,
) => String(item.asaasLastError || '').trim().startsWith(
  BANESE_IDENTITY_QUARANTINED_PREFIX,
);

// O documento Banese é montado/consultado pelo endpoint autenticado usando o
// ID do recebível. Títulos históricos/CNAB não dependem de URL, paymentId ou Pix
// expostos na listagem; a quarentena explícita continua sendo o bloqueio local.
export const canOpenBaneseDocument = (item: ContasReceber) => (
  ['banese_card', 'banese'].includes(paymentGatewayCode(item) || '')
  && Boolean(item.id)
  && !item.operationCapabilities?.bankDocumentRestriction
  && !['EXPIRED', '4', 'CANCELED', 'CANCELLED', '5'].includes(String(item.asaasStatus || '').toUpperCase())
  && !isBaneseIdentityQuarantined(item)
);

export const paymentGatewayLabel = (item: ContasReceber) => {
  const providerCode = paymentGatewayCode(item);
  if (!providerCode) return 'Integração bancária';
  if (paymentGatewayLabels[providerCode]) return paymentGatewayLabels[providerCode];

  return providerCode
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(' ');
};

export const paymentGatewayStatusLabel = (item: ContasReceber) => {
  const normalized = String(item.asaasStatus || '').toUpperCase();
  if (!normalized) {
    if (paymentGatewayCode(item) === 'banese_card' || paymentGatewayCode(item) === 'banese') {
      return 'Boleto/Pix Banese';
    }
    return 'Não sincronizado';
  }

  const providerLabel = paymentGatewayLabel(item);
  const providerReference = providerLabel === 'Gateway bancário' || providerLabel === 'Integração bancária'
    ? providerLabel.toLowerCase()
    : providerLabel;
  const labels: Record<string, string> = {
    PENDING: `Pendente no ${providerReference}`,
    CONFIRMED: `Confirmado no ${providerReference}`,
    RECEIVED: `Recebido no ${providerReference}`,
    OVERDUE: `Vencido no ${providerReference}`,
    DELETED: `Cancelado no ${providerReference}`,
    CANCELED: `Cancelado no ${providerReference}`,
    EXPIRED: `Prazo encerrado no ${providerReference}`,
    REFUNDED: `Estornado no ${providerReference}`,
    REFUND_REQUESTED: 'Estorno solicitado',
    AWAITING_RISK_ANALYSIS: `Em análise no ${providerReference}`,
  };
  return labels[normalized] || normalized;
};

export const paymentGatewayStatusClass = (status?: string) => {
  const normalized = String(status || '').toUpperCase();
  if (['CONFIRMED', 'RECEIVED'].includes(normalized)) return 'text-emerald-600';
  if (['DELETED', 'CANCELED'].includes(normalized)) return 'text-rose-600';
  if (normalized === 'PENDING') return 'text-blue-600';
  if (normalized === 'OVERDUE') return 'text-amber-600';
  return 'text-slate-400';
};

export const formatCurrency = (value: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);

export const formatOptionalCurrency = (
  value: number | null | undefined,
  missingLabel = '—',
) => value === null || value === undefined ? missingLabel : formatCurrency(value);

export const formatReceivableDate = (value: string) => {
  if (!value) return '—';

  const dateOnly = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) return `${dateOnly[3]}/${dateOnly[2]}/${dateOnly[1]}`;

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleDateString('pt-BR', { timeZone: 'America/Maceio' });
};

export interface ReceivableDiscountPresentation {
  kind: 'APLICADO' | 'BOLETO_VIGENTE' | 'BOLETO_EXPIRADO';
  value: number;
  validUntil?: string;
}

const positiveMoney = (value?: number): value is number => (
  typeof value === 'number' && Number.isFinite(value) && value > 0
);

export const receivableDiscountPresentation = (
  item: Pick<ContasReceber,
    'boletoNossoNumero' | 'boletoDescontoConfigurado' | 'boletoDescontoValidoAte'
    | 'boletoDescontoSituacao' | 'descontoAplicado' | 'composicaoStatus'> & { status: string },
): ReceivableDiscountPresentation | null => {
  if (item.status === 'PAGO') {
    return (item.boletoNossoNumero || isProescFinancialComposition(item.composicaoStatus))
      && positiveMoney(item.descontoAplicado)
      ? { kind: 'APLICADO', value: item.descontoAplicado }
      : null;
  }

  if (!['PENDENTE', 'VENCIDO', 'SUSPENSO'].includes(item.status)
    || !item.boletoNossoNumero
    || !positiveMoney(item.boletoDescontoConfigurado)
    || !item.boletoDescontoValidoAte
    || !['VIGENTE', 'EXPIRADO'].includes(item.boletoDescontoSituacao || '')) {
    return null;
  }

  return {
    kind: item.boletoDescontoSituacao === 'VIGENTE'
      ? 'BOLETO_VIGENTE'
      : 'BOLETO_EXPIRADO',
    value: item.boletoDescontoConfigurado,
    validUntil: item.boletoDescontoValidoAte,
  };
};

const courseModalityLabels: Record<string, string> = {
  EAD: 'EAD',
  LIVRE: 'Livre',
  ESPECIALIZACAO: 'Especialização',
  TÉCNICO: 'Técnico',
  TECNICO: 'Técnico',
};

export const receivableCourseTitle = (item: ContasReceber) => {
  const courseName = String(item.cursoNome || '').trim();
  const modalityCode = String(item.cursoModalidade || '').trim().toUpperCase();
  const modalityLabel = courseModalityLabels[modalityCode] || String(item.cursoModalidade || '').trim();

  if (courseName && modalityLabel) return `${courseName} — Curso ${modalityLabel}`;
  if (courseName) return courseName;
  return item.descricao || 'Curso não informado';
};

export const receivableClassLabel = (item: ContasReceber) => {
  const courseName = String(item.cursoNome || '').trim();
  const modality = String(item.cursoModalidade || '').trim();
  let className = String(item.turmaNome || '').trim();

  if (!className) return '';
  if (courseName && className.toLocaleLowerCase('pt-BR').startsWith(courseName.toLocaleLowerCase('pt-BR'))) {
    className = className.slice(courseName.length).replace(/^\s*[-–—:]\s*/, '');
  }
  if (modality && className.toLocaleLowerCase('pt-BR').startsWith(modality.toLocaleLowerCase('pt-BR'))) {
    className = className.slice(modality.length).replace(/^\s*[-–—:]\s*/, '');
  }

  return className.replace(/\bUnica\b/gi, 'Única').trim();
};

export const formatNextPendingDueDate = (
  pendingCount: number,
  nextDue: string,
) => pendingCount > 0 && nextDue ? formatReceivableDate(nextDue) : '—';

export const receivableLaunchLabel = (
  item: ContasReceber,
  format: 'name' | 'fraction' = 'name',
) => {
  // The RPC supplies the source's proven label; the UI does not infer tuition
  // or contract position from a legacy PARCELA compatibility field.
  if (hasProescEvidence(item) && item.proescEvidence?.obligationLabel) {
    return item.proescEvidence.obligationLabel;
  }
  const launchType = String(item.tipoLancamento || '').trim().toUpperCase();
  const fixedLabels: Record<string, string> = {
    RENEGOCIACAO: 'Renegociação',
    MATRICULA: 'Matrícula',
    REMATRICULA: 'Rematrícula',
    DEPENDENCIA: 'Dependência',
  };
  if (fixedLabels[launchType]) return fixedLabels[launchType];

  const installment = Number(item.parcelaNumero);
  if (Number.isInteger(installment) && installment > 0) {
    return format === 'fraction' ? `${installment}/12` : `Parcela ${installment}`;
  }
  return format === 'fraction' ? '1/1' : 'Mensalidade';
};

export const paymentOriginLabel = (item: ContasReceber) => {
  if (hasProescEvidence(item)) return 'Proesc';
  if (item.origemPagamento === 'SISTEMA_ANTERIOR') return 'Sistema anterior';
  if (item.origemPagamento === 'PRESENCIAL') {
    return ['DELETED', 'CANCELED'].includes(String(item.asaasStatus || '').toUpperCase())
      ? `Manual, cobrança ${paymentGatewayLabel(item)} cancelada`
      : 'Manual';
  }
  if (paymentGatewayCode(item)) return paymentGatewayLabel(item);
  if (item.origemPagamento === 'LOCAL') return 'Local';
  return item.status === 'PAGO' ? 'Manual' : 'Aguardando';
};

export const paymentMethodLabel = (item: ContasReceber) => {
  const isBaneseBolePix =
    paymentGatewayCode(item) === 'banese_card'
    && String(item.gatewayPaymentMethod || item.formaPagamento || '').toUpperCase() === 'BOLETO';
  if (isBaneseBolePix) {
    if (item.gatewaySettlementChannel === 'PIX') return 'Pix (BolePix)';
    if (item.gatewaySettlementChannel === 'BOLETO') return 'Boleto';
    if (item.gatewaySettlementChannel === 'MISTO') return 'Boleto/Pix (liquidação mista)';
    return item.status === 'PAGO'
      ? 'Boleto/Pix — canal não identificado'
      : 'Boleto/Pix';
  }
  if (item.formaPagamento === 'CARTAO') return 'Cartão';
  if (item.formaPagamento === 'BOLETO') return 'Boleto';
  if (item.formaPagamento === 'PIX') return 'Pix';
  if (item.formaPagamento === 'DINHEIRO') return 'Dinheiro';
  return item.asaasPaymentId ? `Link ${paymentGatewayLabel(item)}` : 'Não definido';
};

export const getPersistedGatewayFee = (item: ContasReceber): number | null =>
  item.taxa ?? null;

export const getPersistedGatewayNet = (item: ContasReceber): number | null =>
  item.valorLiquido ?? null;

export const canReverseManualSettlement = (item: ContasReceber) =>
  item.status === 'PAGO' && item.origemPagamento === 'PRESENCIAL';

export const isPaidThroughAsaas = (item: ContasReceber) => {
  const asaasStatus = String(item.asaasStatus || '').toUpperCase();
  return item.status === 'PAGO' && paymentGatewayCode(item) === 'asaas' && (
    String(item.origemPagamento || '').toUpperCase() === 'ASAAS'
    || ['RECEIVED', 'CONFIRMED'].includes(asaasStatus)
    || Boolean(item.asaasTransactionReceiptUrl)
  );
};
