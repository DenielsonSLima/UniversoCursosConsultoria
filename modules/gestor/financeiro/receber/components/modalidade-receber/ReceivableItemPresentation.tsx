import React from 'react';
import {
  CheckCircle2,
  Clock3,
  Copy,
  ExternalLink,
  Loader2,
  ReceiptText,
  RefreshCw,
} from 'lucide-react';
import type { ContasReceber } from '../../../financeiro.service';
import { baneseCancellationLabel } from '../../../financeiro.operation-capabilities';
import { hasProescEvidence, isProescPaymentUnderReview } from '../../../financeiro.proesc-evidence';
import { receivableDisplayStatus, receivableIssuanceNotice, restrictedTitleNegotiationLink } from '../../../financeiro.receivable-issuance';
import { formatEnrollment } from './modalidade-receber.enrollment';
import { ManualSettlementAudit } from './ManualSettlementAudit';
import { FinancialPaymentBalance, hasPartialPayment } from '../../../settlements/financial-payment.presentation';
import { ReceivableAmountSummary } from './ReceivableAmountSummary';
import {
  canOpenBaneseDocument,
  canReverseManualSettlement,
  formatReceivableDate,
  isBaneseIdentityQuarantined,
  isPaidThroughAsaas,
  paymentGatewayCode,
  paymentGatewayLabel,
  paymentMethodLabel,
  paymentOriginLabel,
  receivableClassLabel,
  receivableCourseTitle,
  receivableLaunchLabel,
} from './modalidade-receber.utils';

export interface ReceivableActionsContext {
  baneseDetailsPending: boolean;
  baneseDetailsReceivableId?: string;
  refreshPending: boolean;
  syncPending: boolean;
  onOpenPayment: (item: ContasReceber) => void;
  onCopyInvoiceUrl: (item: ContasReceber) => void | Promise<void>;
  onOpenCharge: (item: ContasReceber) => void;
  onRefresh: (receivableId: string) => void;
  onSync: (item: ContasReceber) => void;
  onOpenPaidReceipt: (item: ContasReceber) => void;
  onOpenReversal: (item: ContasReceber) => void;
}

interface ItemProps {
  item: ContasReceber;
  actions: ReceivableActionsContext;
}

export const ReceivableStatusBadge: React.FC<{ item: ContasReceber }> = ({ item }) => {
  const underReview = isProescPaymentUnderReview(item);
  const cancellationLabel = item.paymentSummary?.hasEvents ? null : baneseCancellationLabel(item);
  const optionalCheckout = item.optionalEadCheckoutStatus;
  const partialPayment = hasPartialPayment(item.paymentSummary);
  if (optionalCheckout === 'EXPIRED' && item.status === 'CANCELADO' && !cancellationLabel) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
        <Clock3 size={11} className="shrink-0" aria-hidden="true" /> Compra expirada
      </span>
    );
  }
  if (optionalCheckout && optionalCheckout !== 'EXPIRED' && ['PENDENTE', 'VENCIDO', 'SUSPENSO'].includes(item.status)
    && !underReview && !cancellationLabel) {
    const detail = partialPayment ? 'Baixa parcial' : item.status === 'SUSPENSO' ? 'Suspenso'
      : optionalCheckout === 'AWAITING_BANK_VERIFICATION' ? 'Aguardando conferência bancária' : null;
    return (
      <span className="inline-flex min-w-0 flex-col items-start gap-1 text-xs">
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 font-medium text-amber-800">
          <Clock3 size={11} className="shrink-0" aria-hidden="true" /> Compra opcional
        </span>
        {detail ? (
          <span className="text-[11px] leading-snug text-slate-600">{detail}</span>
        ) : null}
      </span>
    );
  }
  return (
  <span title={underReview ? 'A situação de pagamento ainda aguarda confirmação na origem.' : undefined} className={`inline-flex max-w-[220px] items-center gap-1 rounded-full px-2.5 py-1 text-[9px] font-black uppercase ${
    underReview ? 'bg-amber-50 text-amber-700' : item.status === 'PAGO'
      ? 'bg-emerald-50 text-emerald-700'
      : receivableDisplayStatus(item) === 'VENCIDO'
        ? 'bg-rose-50 text-rose-600 font-black'
        : item.status === 'SUSPENSO'
          ? 'bg-blue-50 text-blue-700'
          : item.status === 'CANCELADO'
            ? 'bg-slate-100 text-slate-500'
            : 'bg-amber-50 text-amber-700'
  }`}>
    {item.status === 'PAGO' ? <CheckCircle2 size={11} /> : <Clock3 size={11} />}
    {cancellationLabel || (underReview ? 'Histórico Proesc em conferência' : partialPayment ? 'Baixa parcial' : receivableDisplayStatus(item))}
  </span>
  );
};

export const ReceivableActionButtons: React.FC<ItemProps> = ({ item, actions }) => {
  if (hasProescEvidence(item) || ['PROESC', 'CONFLICT'].includes(item.operationCapabilities?.sourceSystem || '')) {
    return (
      <span className="text-[10px] font-bold text-slate-500" role="status">
        {item.operationCapabilities?.sourceSystem === 'CONFLICT'
          ? 'Origem em revisão. Operações financeiras bloqueadas.'
          : 'Histórico Proesc — somente consulta. Recebimentos e cancelamentos são tratados na origem.'}
      </span>
    );
  }
  if (baneseCancellationLabel(item) && item.status !== 'PAGO' && !item.paymentSummary?.hasEvents) {
    return <span className="text-[10px] font-bold text-slate-500" role="status">{baneseCancellationLabel(item)}</span>;
  }
  if (item.status === 'PAGO' && item.paymentSummary?.hasEvents) {
    return <button type="button" onClick={() => actions.onOpenPayment(item)} className="rounded-xl border border-emerald-200 px-3 py-2 text-[10px] font-black text-emerald-700">Histórico de pagamentos</button>;
  }
  if (item.status === 'PAGO') {
    const paidThroughAsaas = isPaidThroughAsaas(item);
    return (
      <div className="flex w-full max-w-[190px] flex-col gap-2">
        <button
          type="button"
          onClick={() => actions.onOpenPaidReceipt(item)}
          className={`inline-flex w-full items-center justify-center gap-1 rounded-xl border px-3 py-2 text-[10px] font-black uppercase tracking-wider ${
            paidThroughAsaas
              ? 'border-blue-200 text-blue-600 hover:bg-blue-50'
              : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
          }`}
          title={paidThroughAsaas ? 'Abrir comprovante oficial do Asaas' : 'Visualizar recibo interno da Universo'}
        >
          {paidThroughAsaas ? <ExternalLink size={12} /> : <ReceiptText size={12} />}
          {paidThroughAsaas ? 'Comprovante Asaas' : 'Recibo Universo'}
        </button>
        {paidThroughAsaas && !item.asaasTransactionReceiptUrl && item.id ? (
          <button
            type="button"
            onClick={() => actions.onRefresh(item.id!)}
            disabled={actions.refreshPending}
            className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 px-3 py-2 text-[10px] font-black uppercase tracking-wider text-slate-600 disabled:opacity-50"
            title="Consultar novamente o comprovante no Asaas"
          >
            <RefreshCw className={actions.refreshPending ? 'animate-spin' : ''} size={12} />
            Atualizar Asaas
          </button>
        ) : null}
        {canReverseManualSettlement(item) ? (
          <button
            type="button"
            onClick={() => actions.onOpenReversal(item)}
            className="rounded-xl border border-rose-200 px-3 py-2 text-[10px] font-black uppercase tracking-wider text-rose-600 hover:bg-rose-50"
            title="Estornar baixa manual"
          >
            Estornar baixa
          </button>
        ) : null}
      </div>
    );
  }

  if (!['PENDENTE', 'VENCIDO'].includes(item.status)) {
    return <span className="text-[10px] font-bold text-slate-400">Sem ação financeira</span>;
  }

  const loadingBaneseDetails = actions.baneseDetailsPending
    && actions.baneseDetailsReceivableId === item.id;
  const gatewayCode = paymentGatewayCode(item);
  const isBanese = ['banese_card', 'banese'].includes(gatewayCode || '');
  const isBaneseIdentityQuarantine = isBanese && isBaneseIdentityQuarantined(item);
  const canOpenBanese = item.operationCapabilities?.canOpenExisting === true
    && canOpenBaneseDocument(item);
  const hasExternalChargeUrl = !isBanese
    && Boolean(item.asaasInvoiceUrl || item.asaasBankSlipUrl);
  const externalHistoryWithoutGateway = !gatewayCode
    && (item.origemPagamento === 'SISTEMA_ANTERIOR' || hasProescEvidence(item));
  const issuanceNotice = receivableIssuanceNotice(item);
  // A Receber and Renegociações share the same financial section permission.
  const negotiate = restrictedTitleNegotiationLink(item, !isBaneseIdentityQuarantine);

  return (
    <div className="grid w-full max-w-[180px] grid-cols-2 gap-2">
      {item.paymentSummary?.hasEvents ? <button type="button" onClick={() => actions.onOpenPayment(item)} className="col-span-2 rounded-xl border border-emerald-200 px-3 py-2 text-[10px] font-black text-emerald-700">Histórico de pagamentos</button> : null}
      {item.operationCapabilities?.canSettle === true ? <button
        type="button"
        onClick={() => actions.onOpenPayment(item)}
        className="col-span-2 rounded-xl bg-[#001a33] px-3 py-2.5 text-[10px] font-black uppercase tracking-wider text-white hover:bg-emerald-700"
        title="Confirmar recebimento manual"
      >
        {hasPartialPayment(item.paymentSummary) ? 'Receber saldo' : 'Receber'}
      </button> : <span className="col-span-2 text-[10px] font-bold text-slate-500" role="status">
        {item.operationCapabilities?.readOnlyReason || 'Recebimento indisponível para este título.'}
      </span>}
      {issuanceNotice ? (
        <div className="col-span-2 rounded-lg bg-slate-50 px-3 py-2 text-center" role="status">
          <p className="text-xs font-semibold text-slate-800">{issuanceNotice.title}</p>
          <p className="mt-1 text-xs font-medium leading-relaxed text-slate-600">{issuanceNotice.message}</p>
          {negotiate && <a className="mt-2 inline-block text-xs font-semibold text-blue-800 underline" href={negotiate}>
            Renegociar no Financeiro
          </a>}
        </div>
      ) : isBaneseIdentityQuarantine ? null : hasExternalChargeUrl || canOpenBanese ? (
        <>
          {hasExternalChargeUrl ? (
            <button
              type="button"
              onClick={() => actions.onCopyInvoiceUrl(item)}
              className="flex items-center justify-center gap-1 rounded-xl border border-emerald-200 px-2 py-2 text-[10px] font-black uppercase text-emerald-700"
              title="Copiar link de cobrança"
            >
              <Copy size={12} /> Link
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => actions.onOpenCharge(item)}
            disabled={loadingBaneseDetails}
            className={`${hasExternalChargeUrl ? '' : 'col-span-2'} flex items-center justify-center gap-1 rounded-xl border border-blue-200 px-2 py-2 text-[10px] font-black uppercase text-blue-600 hover:bg-blue-50`}
            title={canOpenBanese ? 'Abrir o PDF do boleto Banese em uma nova aba para imprimir' : 'Abrir cobrança'}
          >
            {loadingBaneseDetails
              ? <Loader2 className="animate-spin" size={12} />
              : <ExternalLink size={12} />}
            Abrir
          </button>
          {!isBanese ? (
            <button
              type="button"
              onClick={() => actions.onRefresh(item.id!)}
              disabled={actions.refreshPending}
              className="col-span-2 flex items-center justify-center gap-1 rounded-xl border border-slate-200 px-2 py-2 text-[10px] font-black uppercase text-slate-600 disabled:opacity-50"
              title="Consultar status atual no banco configurado"
            >
              <RefreshCw className={actions.refreshPending ? 'animate-spin' : ''} size={12} /> Atualizar
            </button>
          ) : null}
        </>
      ) : isBanese ? null : externalHistoryWithoutGateway ? (
        <span className="col-span-2 rounded-xl bg-slate-50 px-3 py-2 text-center text-[10px] font-bold text-slate-500">
          {hasProescEvidence(item) ? 'Histórico Proesc' : 'Cobrança do sistema anterior'}
        </span>
      ) : item.emissaoGerenciadaTurma ? (
        <span className="col-span-2 rounded-xl bg-slate-50 px-3 py-2 text-center text-[10px] font-bold text-slate-500" role="status">
          Boleto emitido. Atualize a tela para consultar.
        </span>
      ) : item.operationCapabilities?.canEmit === true ? (
        <button
          type="button"
          onClick={() => actions.onSync(item)}
          disabled={actions.syncPending}
          className="col-span-2 flex items-center justify-center gap-1 rounded-xl border border-slate-200 px-3 py-2.5 text-[10px] font-black uppercase text-slate-600 disabled:opacity-50"
        >
          <RefreshCw className={actions.syncPending ? 'animate-spin' : ''} size={12} />
          Enviar ao banco
        </button>
      ) : null}
    </div>
  );
};

interface ReceivableRowProps extends ItemProps {
  index: number;
  compactStudent?: boolean;
}

export const ReceivableRow: React.FC<ReceivableRowProps> = ({
  item,
  index,
  compactStudent = false,
  actions,
}) => (
  <tr className={`${
    index % 2 === 0 ? 'bg-white' : compactStudent ? 'bg-emerald-50/45' : 'bg-slate-50/55'
  } align-top transition-colors hover:bg-emerald-50/70`}>
    <td className="px-5 py-5">
      {compactStudent ? (
        <div className="space-y-1.5">
          <p className="text-xs font-black uppercase tracking-wider text-[#001a33]">
            {receivableLaunchLabel(item)}
          </p>
          <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Matrícula: {formatEnrollment(item)}</p>
        </div>
      ) : (
        <div className="space-y-1.5">
          <p className="break-words text-sm font-black leading-tight text-[#001a33]">{item.clienteNome}</p>
          <p className="whitespace-nowrap text-[10px] font-bold text-slate-400">CPF: {item.clienteCpfCnpj || 'não informado'}</p>
          <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">Matrícula: {formatEnrollment(item)}</p>
        </div>
      )}
    </td>
    <td className="px-5 py-5">
      <div className="space-y-1.5">
        <p className="break-words text-xs font-black leading-snug text-[#001a33]">
          {receivableCourseTitle(item)}
        </p>
        {receivableClassLabel(item) ? (
          <p className="text-[10px] font-bold text-slate-500">Turma: {receivableClassLabel(item)}</p>
        ) : null}
        {!compactStudent ? (
          <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">
            {receivableLaunchLabel(item)}
          </p>
        ) : null}
      </div>
    </td>
    <td className="px-5 py-5">
      <div className="space-y-2">
        <ReceivableStatusBadge item={item} />
        <p className="text-[10px] font-bold text-slate-500">Forma: {paymentMethodLabel(item)}</p>
        <p className="text-[10px] font-bold text-slate-500">Origem: {hasProescEvidence(item) ? 'Proesc' : item.operationCapabilities?.provenanceKind === 'BANESE_LEGACY_IMPORTED' ? 'Banese importado' : paymentOriginLabel(item)}</p>
        <ManualSettlementAudit item={item} />
        {['DELETED', 'CANCELED'].includes(String(item.asaasStatus || '').toUpperCase()) ? (
          <p className="text-[10px] font-bold text-rose-600">
            Cobrança encerrada no {paymentGatewayLabel(item)}.
          </p>
        ) : null}
      </div>
    </td>
    <td className="px-5 py-5">
      <div className="space-y-2">
        <div>
          <p className="text-[9px] font-black uppercase tracking-wider text-slate-400">Emissão</p>
          <p className="whitespace-nowrap text-[11px] font-bold text-slate-700">
            {formatReceivableDate(item.dataEmissao || '')}
          </p>
        </div>
        <div>
          <p className="text-[9px] font-black uppercase tracking-wider text-slate-400">Vencimento</p>
          <p className="whitespace-nowrap text-[11px] font-bold text-slate-700">
            {formatReceivableDate(item.dataVencimento)}
          </p>
        </div>
        {item.status === 'PAGO' ? (
          <div>
            <p className="text-[9px] font-black uppercase tracking-wider text-emerald-600">Pagamento</p>
            <p className="whitespace-nowrap text-[11px] font-black text-emerald-700">
              {formatReceivableDate(item.dataPagamento || '')}
            </p>
          </div>
        ) : null}
      </div>
    </td>
    <td className="financial-data-money py-5 pl-3 pr-2">
      <ReceivableAmountSummary item={item} compact />
      <FinancialPaymentBalance summary={item.paymentSummary} />
    </td>
    <td className="py-5 pl-2 pr-3"><ReceivableActionButtons item={item} actions={actions} /></td>
  </tr>
);

export const ReceivableCard: React.FC<ItemProps> = ({ item, actions }) => (
  <article className="financial-data-surface financial-data-card rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
    <div className="flex items-start justify-between gap-3">
      <div>
        <p className="font-black text-[#001a33]">{item.clienteNome}</p>
        <p className="mt-1 text-[10px] font-bold text-slate-400">CPF: {item.clienteCpfCnpj || 'não informado'}</p>
      </div>
      <ReceivableStatusBadge item={item} />
    </div>
    <div className="mt-4 rounded-2xl bg-slate-50 p-3">
      <p className="text-xs font-black text-[#001a33]">{receivableCourseTitle(item)}</p>
      {receivableClassLabel(item) ? (
        <p className="mt-1 text-[10px] font-bold text-slate-500">Turma: {receivableClassLabel(item)}</p>
      ) : null}
      <p className="mt-1 text-[10px] font-black uppercase tracking-wider text-slate-400">
        {receivableLaunchLabel(item)}
      </p>
    </div>
    <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-4 text-xs">
      <div>
        <p className="text-[9px] font-black uppercase text-slate-400">Emissão</p>
        <p className="font-bold text-slate-700">{formatReceivableDate(item.dataEmissao || '')}</p>
      </div>
      <div>
        <p className="text-[9px] font-black uppercase text-slate-400">Vencimento</p>
        <p className="font-bold text-slate-700">{formatReceivableDate(item.dataVencimento)}</p>
      </div>
      {item.status === 'PAGO' ? (
        <div>
          <p className="text-[9px] font-black uppercase text-slate-400">Pagamento</p>
          <p className="font-bold text-emerald-700">{formatReceivableDate(item.dataPagamento || '')}</p>
        </div>
      ) : null}
      <div>
        <p className="text-[9px] font-black uppercase text-slate-400">Valor</p>
        <ReceivableAmountSummary item={item} />
        <FinancialPaymentBalance summary={item.paymentSummary} />
      </div>
    </div>
    <div className="mt-4 rounded-xl border border-slate-100 px-3 py-2">
      <p className="text-[10px] font-bold text-slate-500">Forma: {paymentMethodLabel(item)}</p>
      <p className="mt-1 text-[10px] font-bold text-slate-500">Origem: {hasProescEvidence(item) ? 'Proesc' : item.operationCapabilities?.provenanceKind === 'BANESE_LEGACY_IMPORTED' ? 'Banese importado' : paymentOriginLabel(item)}</p>
      <ManualSettlementAudit item={item} />
    </div>
    <div className="mt-4 border-t border-slate-100 pt-3">
      <p className="text-[9px] font-black uppercase tracking-wider text-slate-400">Unidade</p>
      <p className="text-xs font-bold text-slate-700">{item.poloNome}</p>
      <p className="text-[10px] font-semibold text-slate-400">
        CNPJ: {item.poloCnpj || 'não informado'} · {item.poloCidade || 'Cidade não informada'} / {item.poloUf || 'UF'}
      </p>
    </div>
    <div className="mt-4"><ReceivableActionButtons item={item} actions={actions} /></div>
  </article>
);
