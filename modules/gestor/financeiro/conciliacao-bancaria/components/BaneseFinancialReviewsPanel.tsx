import React, { useEffect, useState } from 'react';
import {
  formatConciliacaoCurrency as money,
  formatConciliacaoDate as date,
  formatConciliacaoDateTime as dateTime,
} from '../conciliacao-bancaria.formatters';
import type { FinancialReview, FinancialReviewReason } from '../banese-financial-reviews.service';
import { useBaneseFinancialReviews, type ReviewScope } from '../hooks/useBaneseFinancialReviews';
import ConciliacaoPagination from './ConciliacaoPagination';

const reasons: Record<FinancialReviewReason, { title: string; detail: string }> = {
  BANK_PAYMENT_IDENTITY_REVIEW: {
    title: 'Pagamento com identificação divergente',
    detail: 'O Banese informou um pagamento, mas o número do documento diverge entre as consultas. Confira o vínculo antes da baixa.',
  },
  BANK_PAYMENT_VARIANCE: {
    title: 'Diferença no valor pago',
    detail: 'O pagamento informado pelo Banese diverge do valor esperado para a data. Confira o cálculo antes da baixa.',
  },
  BANK_REVIEW_REQUIRED: {
    title: 'Consulta bancária em revisão',
    detail: 'A conciliação automática parou. Confira a situação do boleto e os pagamentos efetivados antes de cobrar.',
  },
  MANUAL_REVIEW_REQUIRED: {
    title: 'Baixa manual não concluída',
    detail: 'O valor foi informado pelo operador. Confira o comprovante e os outros lançamentos para evitar duplicidade.',
  },
};

const ReviewItem: React.FC<{ row: FinancialReview }> = ({ row }) => {
  const reason = reasons[row.reason];
  const manual = row.reason === 'MANUAL_REVIEW_REQUIRED';
  const bankPayment = row.reason === 'BANK_PAYMENT_IDENTITY_REVIEW' || row.reason === 'BANK_PAYMENT_VARIANCE';
  const installment = row.installment == null ? null : `Parcela ${row.installment}`;
  return (
    <li className="grid min-w-0 gap-3 p-4 text-[13px] leading-5 text-slate-700 lg:grid-cols-[1fr_1fr_1.4fr] lg:gap-5">
      <div className="min-w-0 break-words">
        <p className="font-semibold text-slate-900">{row.student_name || 'Titular não identificado'}</p>
        <p>{[row.class_name, installment].filter(Boolean).join(' · ')}</p>
        <p className="text-xs leading-5 text-slate-600">Vencimento em {date(row.due_date)}</p>
      </div>
      <div>
        <p>Valor original <strong className="font-medium">{row.nominal_amount == null ? 'indisponível' : money(row.nominal_amount)}</strong></p>
        {manual || bankPayment ? (
          <>
            <p>{manual ? 'Tentativa manual' : 'Informado pelo Banese'}{' '}
              <strong className="font-semibold text-slate-900">
                {row.observed_amount == null ? 'sem valor disponível' : money(row.observed_amount)}
              </strong>
            </p>
            {row.payment_date && (
              <p className="text-xs leading-5 text-slate-600">
                {manual ? 'Data declarada' : 'Data do pagamento'} · {date(row.payment_date)}
              </p>
            )}
          </>
        ) : <p className="text-xs text-slate-600">Pagamento a verificar</p>}
      </div>
      <div>
        <h4 className={bankPayment ? 'font-semibold text-rose-800' : 'font-semibold text-amber-800'}>{reason.title}</h4>
        <p className="text-xs leading-5">{reason.detail}</p>
        {row.detected_at && <p className="mt-1 text-xs text-slate-500">Identificado em {dateTime(row.detected_at)}</p>}
      </div>
    </li>
  );
};

const BaneseFinancialReviewsPanel: React.FC<{ scope: ReviewScope }> = ({ scope }) => {
  const [page, setPage] = useState(1);
  const query = useBaneseFinancialReviews(scope, page);
  const result = query.data;
  const lastPage = Math.max(1, result?.total_pages ?? page);
  useEffect(() => {
    if (page > lastPage) setPage(lastPage);
  }, [lastPage, page]);

  return (
    <section aria-label="Pendências de conciliação" className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white">
      <header className="border-b border-slate-100 px-4 py-3">
        <h3 className="text-sm font-semibold text-slate-900">Pendências de conciliação</h3>
        <p className="mt-1 text-xs leading-5 text-slate-600">Boletos Banese e baixas manuais em revisão neste polo. A lista é atualizada automaticamente.</p>
      </header>
      {query.isError ? (
        <p role="alert" className="bg-rose-50 p-4 text-[13px] text-rose-800">Não foi possível consultar as pendências deste polo.</p>
      ) : !result || page > lastPage ? (
        <p role="status" className="p-4 text-[13px] text-slate-600">Consultando pendências…</p>
      ) : result.total_count === 0 ? (
        <p role="status" className="p-4 text-[13px] text-slate-600">Nenhum título aguarda revisão neste polo.</p>
      ) : (
        <>
          <ul className="divide-y divide-slate-100">
            {result.items.map(row => <ReviewItem key={row.receivable_id} row={row} />)}
          </ul>
          <ConciliacaoPagination page={result.page} pageSize={result.page_size} totalItems={result.total_count}
            totalPages={result.total_pages} onPageChange={setPage} className="[&>div]:max-w-full [&>div]:flex-wrap" />
        </>
      )}
    </section>
  );
};

export default BaneseFinancialReviewsPanel;
