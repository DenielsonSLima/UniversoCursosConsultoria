import { supabase } from '../../../../lib/supabase';

export type FinancialReviewReason =
  | 'BANK_PAYMENT_IDENTITY_REVIEW'
  | 'BANK_PAYMENT_VARIANCE'
  | 'BANK_REVIEW_REQUIRED'
  | 'MANUAL_REVIEW_REQUIRED';

export interface FinancialReview {
  receivable_id: string;
  student_name: string | null;
  class_name: string | null;
  installment: number | null;
  due_date: string | null;
  nominal_amount: number | null;
  reason: FinancialReviewReason;
  observed_amount: number | null;
  payment_date: string | null;
  detected_at: string | null;
}

export interface FinancialReviewPage {
  items: FinancialReview[];
  total_count: number;
  page: number;
  page_size: number;
  total_pages: number;
}

const invalidResponse = () => new Error('Resposta inválida ao consultar pendências de conciliação.');

function nonnegativeInteger(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw invalidResponse();
  return value;
}

function optionalMoney(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(\.\d+)?$/.test(value))) {
    throw invalidResponse();
  }
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) throw invalidResponse();
  return amount;
}

const optionalText = (value: unknown) => typeof value === 'string' ? value.trim() || null : null;

function parseReview(value: unknown): FinancialReview {
  if (!value || typeof value !== 'object') throw invalidResponse();
  const row = value as Record<string, unknown>;
  const reason = row.reason;
  if (typeof row.receivable_id !== 'string' || !row.receivable_id ||
    (reason !== 'BANK_PAYMENT_IDENTITY_REVIEW' && reason !== 'BANK_PAYMENT_VARIANCE' &&
     reason !== 'BANK_REVIEW_REQUIRED' && reason !== 'MANUAL_REVIEW_REQUIRED')) throw invalidResponse();
  return {
    receivable_id: row.receivable_id,
    student_name: optionalText(row.student_name),
    class_name: optionalText(row.class_name),
    installment: row.installment == null ? null : nonnegativeInteger(row.installment),
    due_date: optionalText(row.due_date),
    nominal_amount: optionalMoney(row.nominal_amount),
    reason,
    observed_amount: optionalMoney(row.observed_amount),
    payment_date: optionalText(row.payment_date),
    detected_at: optionalText(row.detected_at),
  };
}

// The alert requests only the count. Detail is fetched on opening the review tab.
export async function fetchBaneseFinancialReviews(poloId: string, page?: number): Promise<FinancialReviewPage> {
  if (!poloId || poloId === 'todos') throw new Error('Selecione um polo para consultar as pendências.');
  const pageSize = page === undefined ? 0 : 20;
  const { data, error } = await supabase.rpc('get_banese_financial_reviews', {
    p_polo_id: poloId,
    p_page: page ?? 1,
    p_page_size: pageSize,
  });
  if (error) throw error;
  if (!data || !Array.isArray(data.items) || data.page_size !== pageSize ||
      data.items.length > pageSize || nonnegativeInteger(data.page) < 1) throw invalidResponse();
  return {
    items: data.items.map(parseReview),
    total_count: nonnegativeInteger(data.total_count),
    page: data.page,
    page_size: pageSize,
    total_pages: nonnegativeInteger(data.total_pages),
  };
}
