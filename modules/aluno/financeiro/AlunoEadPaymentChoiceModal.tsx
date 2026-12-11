import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw, X } from 'lucide-react';

import EadBankPayerNotice from '../shared/EadBankPayerNotice';
import AlunoPaymentMethodChoices, { type PaymentMethodReasons } from '../shared/AlunoPaymentMethodChoices';
import {
  formatAlunoFinancialCurrency,
  formatAlunoFinancialDate,
} from './financeiro.presentation';
import type {
  AlunoEadPaymentMethod,
  AlunoFinancialItem,
} from './financeiro.types';

interface AlunoEadPaymentChoiceModalProps {
  item: AlunoFinancialItem;
  method?: AlunoEadPaymentMethod;
  disabledReasons: PaymentMethodReasons;
  optionsError: string | null;
  bankNotice?: string | null;
  isStarting: boolean;
  onMethodChange: (method: AlunoEadPaymentMethod) => void;
  onClose: () => void;
  onRetryOptions: () => void;
  onStart: () => void;
  cardForm?: React.ReactNode;
}

const AlunoEadPaymentChoiceModal: React.FC<AlunoEadPaymentChoiceModalProps> = ({
  item,
  method,
  disabledReasons,
  optionsError,
  bankNotice,
  isStarting,
  onMethodChange,
  onClose,
  onRetryOptions,
  onStart,
  cardForm,
}) => {
  const dialogRef = useRef<HTMLElement>(null);
  const canStart = Boolean(method && method !== 'CREDIT_CARD' && !disabledReasons[method]);
  const payingByCard = method === 'CREDIT_CARD' && Boolean(cardForm);
  useEffect(() => {
    const bodyOverflow = document.body.style.overflow;
    const rootOverflow = document.documentElement.style.overflow;
    const previousFocus = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    dialogRef.current?.querySelector<HTMLElement>('[data-finance-modal-close]')?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isStarting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = bodyOverflow;
      document.documentElement.style.overflow = rootOverflow;
      window.removeEventListener('keydown', onKeyDown);
      previousFocus?.focus();
    };
  }, [isStarting, onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex h-dvh w-screen items-end justify-center overflow-hidden bg-slate-950/70 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur-sm md:items-center md:p-4"
      onClick={onClose}
    >
      <section
        ref={dialogRef}
        className="flex max-h-full w-full max-w-xl flex-col overflow-hidden rounded-t-[1.75rem] border border-white/20 bg-white shadow-2xl md:max-h-[calc(100dvh-2rem)] md:rounded-[1.75rem]"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ead-payment-choice-title"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-4 md:px-5">
          <div className="min-w-0">
            <p className="text-[10px] font-black uppercase tracking-[0.24em] text-blue-600">{item.modalidade === 'EAD' ? 'Pagamento EAD' : 'Pagamento'}</p>
            <h3 id="ead-payment-choice-title" className="mt-1 text-lg font-black uppercase tracking-tight text-[#001a33] md:text-xl">
              Escolha como pagar
            </h3>
            <p className="mt-1 text-xs font-bold leading-relaxed text-slate-500">
              A cobrança é atualizada após a confirmação do provedor.
            </p>
          </div>
          <button
            data-finance-modal-close
            type="button"
            onClick={onClose}
            disabled={isStarting}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-100 text-slate-400 disabled:opacity-50"
            aria-label="Fechar escolha de pagamento"
          >
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 md:px-5">
          <div className="rounded-3xl border border-slate-100 bg-slate-50 p-4">
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Curso</p>
            <p className="mt-1 text-sm font-black text-[#001a33]">{item.cursoNome || item.descricao}</p>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Saldo</p>
                <p className="mt-1 text-lg font-black text-[#001a33]">
                  {formatAlunoFinancialCurrency(item.financialSummary.highlightValue)}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Vencimento</p>
                <p className="mt-1 text-lg font-black text-[#001a33]">
                  {formatAlunoFinancialDate(item.data_vencimento)}
                </p>
              </div>
            </div>
          </div>
          <AlunoPaymentMethodChoices reasons={disabledReasons} selected={method} busy={isStarting} onSelect={onMethodChange} />
          {bankNotice && <EadBankPayerNotice message={bankNotice} />}
          {optionsError && (
            <div className="rounded-2xl border border-rose-100 bg-rose-50 p-4 text-xs font-bold leading-relaxed text-rose-700" role="alert">
              <p>{optionsError}</p>
              <button type="button" onClick={onRetryOptions} className="mt-3 inline-flex items-center gap-2 rounded-xl bg-white px-3 py-2 text-[10px] font-black uppercase tracking-widest text-rose-700">
                <RefreshCw size={13} /> Tentar novamente
              </button>
            </div>
          )}
          {payingByCard ? cardForm : canStart && <div className="rounded-2xl border border-blue-100 bg-blue-50 p-3 text-xs font-bold leading-relaxed text-blue-700">
            Pix e boleto usam a mesma cobrança Banese.
          </div>}
          <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:justify-end">
            <button type="button" onClick={onClose} disabled={isStarting} className="min-h-12 rounded-xl border border-slate-200 px-4 text-[10px] font-black uppercase tracking-widest text-slate-600">
              Fechar
            </button>
            {!payingByCard && <button type="button" onClick={onStart} disabled={isStarting || !canStart} className="min-h-12 rounded-xl bg-emerald-600 px-5 text-[10px] font-black uppercase tracking-widest text-white disabled:bg-slate-300">
              {isStarting ? 'Preparando...' : 'Continuar pagamento'}
            </button>}
          </div>
        </div>
      </section>
    </div>,
    document.body,
  );
};

export default AlunoEadPaymentChoiceModal;
