import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { supabase } from '../../../../../../../../lib/supabase';

type Attempt = {
  status: 'REVIEWABLE';
  settlementId: string;
  updatedAt: string;
  paymentDate: string;
  paymentMethod: string;
  amountCents: number;
};
type Review = Attempt | { status: 'NONE' | 'BLOCKED' };
interface Props {
  receivableId: string;
  onClose: () => void;
  onReviewed: () => void;
  children: React.ReactNode;
}

const formatMoney = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

async function checkReview(id: string): Promise<Review> {
  const { data, error } = await supabase.rpc('review_expired_technical_receipt_secure', { p_receivable_id: id });
  if (error || !data || !['NONE', 'BLOCKED', 'REVIEWABLE'].includes(data.status)) {
    throw new Error('Não foi possível verificar a tentativa anterior. Confira o acesso ao Financeiro e abra o recebimento novamente.');
  }
  return data;
}

async function closeReview(id: string, attempt: Attempt, reason: string) {
  const { data, error } = await supabase.rpc('review_expired_technical_receipt_secure', {
    p_receivable_id: id, p_settlement_id: attempt.settlementId,
    p_expected_updated_at: attempt.updatedAt, p_reason: reason.trim(),
  });
  if (error || data?.status !== 'CLOSED') {
    throw new Error('Encerramento não confirmado. Reabra o recebimento para conferir a situação atual.');
  }
}

export const ExpiredReceiptReview: React.FC<Props> = ({ receivableId, onClose, onReviewed, children }) => {
  const [reason, setReason] = useState('');
  const titleId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const lookup = useQuery({
    queryKey: ['technical-receipt-review', receivableId],
    queryFn: () => checkReview(receivableId),
    retry: false, staleTime: Infinity, gcTime: 0, refetchOnMount: 'always',
  });
  const close = useMutation({
    mutationFn: (attempt: Attempt) => closeReview(receivableId, attempt, reason),
    retry: false, onSuccess: onReviewed,
  });
  const current = lookup.isSuccess && !lookup.isFetching ? lookup.data : null;
  const regular = current?.status === 'NONE';
  const attempt = current?.status === 'REVIEWABLE' ? current : null;
  useEffect(() => {
    if (regular) return;
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    return () => previous?.focus?.();
  }, [regular]);
  if (regular) return <>{children}</>;
  return createPortal(
    <div className="financial-dialog-overlay fixed inset-0 z-[9999] flex items-center justify-center bg-[#001225]/70 p-3">
      <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId}
        aria-busy={lookup.isFetching || close.isPending}
        onKeyDown={event => {
          if (event.key === 'Escape' && !close.isPending) onClose();
          if (event.key !== 'Tab') return;
          const container: HTMLElement = event.currentTarget;
          const fields = Array.from(container.querySelectorAll<HTMLElement>('button:enabled,textarea:enabled'));
          if (!fields.length) { event.preventDefault(); return; }
          const current = fields.indexOf(document.activeElement as HTMLElement);
          if (current < 0 || (event.shiftKey ? current === 0 : current === fields.length - 1)) {
            event.preventDefault();
            fields[event.shiftKey ? fields.length - 1 : 0].focus();
          }
        }}
        className="financial-dialog max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-xl bg-white p-5 text-[13px] text-slate-700 shadow-lg">
        <header className="flex items-center justify-between gap-2">
          <h3 id={titleId} className="text-lg font-semibold text-[#001a33]">Revisar tentativa de recebimento</h3>
          <button type="button" aria-label="Fechar" onClick={onClose} disabled={close.isPending} className="rounded-lg p-2">
            <X size={18} />
          </button>
        </header>
        {lookup.isFetching && <p role="status" className="mt-3">Consultando o histórico da cobrança…</p>}
        {lookup.isError && <p role="alert" className="mt-3">{lookup.error.message}</p>}
        {current?.status === 'BLOCKED' && (
          <p role="alert" className="mt-3">A tentativa anterior exige conferência financeira. Confira a conciliação antes de prosseguir.</p>
        )}
        {attempt && (
          <form className="mt-3 space-y-3" onSubmit={event => {
            event.preventDefault();
            if (!close.isPending && reason.trim().length >= 10) close.mutate(attempt);
          }}>
            <p>A tentativa anterior parou antes do cancelamento porque o boleto já havia expirado no Banese.</p>
            <p className="rounded-lg bg-slate-50 p-3 font-medium">
              {formatMoney.format(attempt.amountCents / 100)} · {attempt.paymentMethod} · {attempt.paymentDate.split('-').reverse().join('/')}
            </p>
            <p>Encerrar esta tentativa mantém o débito em aberto. Para registrar um recebimento, confira o comprovante e use Receber novamente.</p>
            <label className="block font-medium">Motivo do encerramento
              <textarea required minLength={10} maxLength={300} disabled={close.isPending} value={reason}
                onChange={event => setReason(event.target.value)} placeholder="Descreva o que foi conferido"
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base font-normal sm:text-[13px]" />
              <span className="text-xs font-normal text-slate-500">Use de 10 a 300 caracteres. Evite dados pessoais e bancários.</span>
            </label>
            {close.isError && <p role="alert" className="text-rose-700">{close.error.message}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" disabled={close.isPending} onClick={onClose} className="min-h-11 rounded-lg border px-3 sm:min-h-[38px]">Voltar</button>
              <button type="submit" disabled={close.isPending || reason.trim().length < 10}
                className="min-h-11 rounded-lg bg-[#001a33] px-4 font-medium text-white disabled:opacity-50 sm:min-h-[38px]">
                {close.isPending ? 'Encerrando…' : 'Encerrar tentativa anterior'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>, document.body,
  );
};
