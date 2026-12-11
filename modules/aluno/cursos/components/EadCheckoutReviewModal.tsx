import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { FileText, Gift, Loader2, X } from 'lucide-react';
import type { EadCouponCheckoutState } from '../../../ead/cupons/hooks/useEadCouponCheckout';
import {
  buildEadCheckoutSubmission, formatEadCheckoutMoney, resolveEadCheckoutOptions,
} from '../eadCheckoutOptions';
import AlunoPaymentMethodChoices, { studentPaymentMethods, type PaymentMethodReasons } from '../../shared/AlunoPaymentMethodChoices';
import EadBankPayerNotice from '../../shared/EadBankPayerNotice';
import EadCouponField from './cupons/EadCouponField';

interface Props {
  view: any;
  existingTitle?: boolean;
  bankNotice?: string | null;
  allowCoupon?: boolean;
  bankReasons?: Pick<PaymentMethodReasons, 'PIX' | 'BOLETO'>;
  cartaoEmbutido?: { form: React.ReactNode; tracking: boolean; bankBlockReason: string | null; reason: string | null; amount?: number };
}

export default function EadCheckoutReviewModal({ view, cartaoEmbutido, existingTitle, bankReasons, bankNotice, allowCoupon = true }: Props) {
  const {
    eadCheckoutReview, setEadCheckoutReview, eadPaymentMethod, setEadPaymentMethod,
    setEadInstallments, checkoutMutation, startCheckout, checkoutError,
  } = view;
  const coupon: EadCouponCheckoutState | undefined = allowCoupon ? view.eadCoupon : undefined;
  const quote = coupon?.quote;
  const trackingCard = cartaoEmbutido?.tracking === true;
  const free = !trackingCard && quote?.discountPercent === 100;
  const options = resolveEadCheckoutOptions(eadCheckoutReview.course);
  const bankBlockReason = cartaoEmbutido?.bankBlockReason ?? null;
  const freeReason = free ? 'O cupom cobre o valor integral.' : null;
  const bankOption = (method: 'PIX' | 'BOLETO') => options.options.some(option => option.method === method);
  const reasons: PaymentMethodReasons = {
    PIX: freeReason || bankBlockReason || bankReasons?.PIX || (!bankOption('PIX') || eadCheckoutReview.course.financeiro_config?.metodosRecebimento?.pix === false
      ? 'Pix indisponível nas condições deste curso.' : null),
    BOLETO: freeReason || bankBlockReason || bankReasons?.BOLETO || (!bankOption('BOLETO') ? 'Boleto indisponível nas condições deste curso.' : null),
    CREDIT_CARD: freeReason || (cartaoEmbutido ? cartaoEmbutido.reason : 'Cartão indisponível para este curso.'),
  };
  const preferred = trackingCard ? 'CREDIT_CARD' : eadPaymentMethod as keyof PaymentMethodReasons;
  const selectedMethod = preferred && reasons[preferred] === null ? preferred : studentPaymentMethods.find(method => reasons[method] === null);
  const embeddedCard = selectedMethod === 'CREDIT_CARD' ? cartaoEmbutido?.form : null;
  const amount = embeddedCard ? cartaoEmbutido?.amount ?? options.amount : quote?.payableAmount ?? options.amount;
  const busy = checkoutMutation.isPending || Boolean(coupon?.isRedeeming);
  const needsCouponCheck = Boolean(coupon?.code.trim() && !quote);
  const allowBankAction = free ? !bankBlockReason : Boolean(selectedMethod && selectedMethod !== 'CREDIT_CARD' && !reasons[selectedMethod]);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  const close = () => { if (!busy) setEadCheckoutReview(null); };
  if (typeof document === 'undefined') return null;
  return createPortal((
    <div className="aluno-course-dialog fixed inset-0 z-[99999] flex min-h-dvh w-full items-center justify-center overflow-y-auto overscroll-contain bg-slate-950/75 px-4 py-6 backdrop-blur-sm pointer-events-auto">
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="ead-checkout-title"
        onKeyDown={event => {
          if (event.key === 'Escape') { event.stopPropagation(); close(); }
          if (event.key === 'Tab') {
            const items = dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),a[href],iframe,[tabindex="0"]');
            if (!items?.length) return;
            const first = items[0], last = items[items.length - 1];
            if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
          }
        }} className="relative z-[100000] w-full max-w-xl rounded-[2rem] bg-white shadow-2xl outline-none">
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-5">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.24em] text-emerald-600">{free ? 'Gratuidade EAD' : 'Pagamento EAD'}</p>
            <h3 id="ead-checkout-title" className="mt-1 text-xl font-black uppercase tracking-tight text-[#001a33]">{eadCheckoutReview.course.nome}</h3>
          </div>
          <button type="button" onClick={close} disabled={busy} aria-label="Fechar pagamento EAD"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-100 text-slate-400 outline-none hover:text-slate-700 focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-40 md:h-10 md:w-10"><X size={18} /></button>
        </div>
        <div className="space-y-4 px-6 py-5">
          <div className="rounded-2xl border border-emerald-100 bg-emerald-50/60 p-4">
            <p className="text-[9px] font-black uppercase tracking-widest text-emerald-700">{embeddedCard ? 'Valor da cobrança' : quote ? 'Total a pagar' : 'Valor do curso'}</p>
            <p className="mt-1 text-2xl font-black text-[#001a33]">{formatEadCheckoutMoney(amount)}</p>
          </div>
          {coupon && !trackingCard && <EadCouponField coupon={coupon} disabled={busy} />}
          {bankNotice && !free && !trackingCard && (
            <EadBankPayerNotice message={bankNotice} courseId={eadCheckoutReview.course.id} />
          )}
          <AlunoPaymentMethodChoices reasons={reasons} selected={selectedMethod} busy={busy}
            onSelect={method => { setEadPaymentMethod(method); setEadInstallments(1); }} />
          {embeddedCard || (free || selectedMethod) && <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4 text-xs font-bold leading-relaxed text-slate-600">
            {free ? 'Ao confirmar, o curso será liberado por gratuidade. Nenhuma cobrança será gerada.'
              : selectedMethod === 'PIX' ? 'O QR Code exibido aqui, quando disponibilizado pelo Banese, pertence ao mesmo boleto.'
              : existingTitle ? 'O PDF do boleto registrado será aberto em uma nova aba.'
              : 'O boleto será aberto em uma nova aba. O Pix, quando disponível, pertence à mesma cobrança.'}
          </div>}
          {checkoutError && <div role="alert" className="rounded-2xl border border-red-100 bg-red-50 p-4 text-xs font-bold leading-relaxed text-red-700">{checkoutError}</div>}
        </div>
        <div className="sticky bottom-0 flex flex-col gap-2 border-t border-slate-100 bg-white px-4 py-3 sm:static sm:flex-row sm:justify-end sm:px-6 sm:py-4">
          <button type="button" onClick={close} disabled={busy}
            className="min-h-11 rounded-xl border border-slate-200 bg-white px-5 py-3 text-[10px] font-black uppercase tracking-widest text-slate-500 outline-none hover:text-slate-700 focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 disabled:opacity-40 md:min-h-0">Voltar</button>
          {!embeddedCard && <button type="button" disabled={busy || Boolean(coupon?.isChecking) || needsCouponCheck || !allowBankAction}
            onClick={() => {
              if (!allowBankAction) return;
              if (free) { coupon?.redeemFree(); return; }
              if (!selectedMethod || selectedMethod === 'CREDIT_CARD') return;
              startCheckout(eadCheckoutReview.course, quote ? { id: quote.turmaId } : null,
                buildEadCheckoutSubmission(selectedMethod, 1), quote?.code, quote?.requestId);
            }}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-[10px] font-black uppercase tracking-widest text-white outline-none hover:bg-emerald-700 focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 disabled:bg-slate-300 md:min-h-0">
            {busy ? <Loader2 size={14} className="animate-spin" /> : free ? <Gift size={14} /> : <FileText size={14} />}
            {free ? 'Confirmar curso gratuito' : quote ? `Pagar ${formatEadCheckoutMoney(quote.payableAmount)}` : 'Continuar para pagamento'}
          </button>}
        </div>
      </div>
    </div>
  ), document.body);
}
