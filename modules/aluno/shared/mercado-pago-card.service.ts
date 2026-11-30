import { supabase } from '../../../lib/supabase';

export type CardCheckoutTarget = { courseId: string; turmaId?: string } | { receivableId: string };
export type OperationalCardLookup = { requestId: string } | { courseId: string } | { receivableId: string };
export type OperationalCardTerms = {
  turmaId: string;
  environment: 'sandbox' | 'production';
  amount: number;
  maxInstallments: number;
  publicKey: string;
  passInstallmentCost: boolean;
};

export type OperationalCardPayment = {
  token: string;
  paymentMethodId: string;
  paymentTypeId: 'credit_card';
  installments: number;
};

export type OperationalCardStatus = {
  environment?: 'sandbox' | 'production';
  requestId: string;
  providerStatus?: string;
  orderId?: string;
  receivableId?: string;
  paidAmount?: number;
  settled?: boolean;
  testConfirmed?: boolean;
  bankCancellationPending?: boolean;
  paymentReviewRequired?: boolean;
  retryAllowed?: boolean;
};

export class OperationalCardSubmissionUnavailable extends Error {}

export const isOperationalCardId = (value: unknown): value is string => typeof value === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

export const lookupForCardTarget = (target: CardCheckoutTarget): OperationalCardLookup => (
  'receivableId' in target ? { receivableId: target.receivableId } : { courseId: target.courseId }
);

const readResponseError = (context: unknown) => context instanceof Response
  ? context.clone().json().catch(() => null) : Promise.resolve(null);

function parseCardStatus(data: any): OperationalCardStatus | null {
  if (data?.success !== true || !isOperationalCardId(data.requestId)
    || (data.environment !== 'production' && data.environment !== 'sandbox')
    || (data.retryAllowed === true && (data.settled === true || data.testConfirmed === true || data.bankCancellationPending === true))) return null;
  return {
    requestId: data.requestId,
    environment: data.environment,
    ...(typeof data.providerStatus === 'string' && { providerStatus: data.providerStatus.toLowerCase() }),
    ...(typeof data.orderId === 'string' && { orderId: data.orderId }),
    ...(isOperationalCardId(data.receivableId) && { receivableId: data.receivableId }),
    ...(typeof data.paidAmount === 'number' && Number.isFinite(data.paidAmount) && { paidAmount: data.paidAmount }),
    settled: data.settled === true,
    testConfirmed: data.environment === 'sandbox' && data.testConfirmed === true,
    bankCancellationPending: data.environment === 'production' && !data.settled && data.bankCancellationPending === true,
    paymentReviewRequired: data.paymentReviewRequired === true,
    retryAllowed: data.retryAllowed === true,
  };
}

async function invokeCardCheckout(action: string, payload: object, signal?: AbortSignal) {
  return supabase.functions.invoke('payment-checkout', { body: { action, ...payload }, signal });
}

export async function getOperationalCardTerms(target: CardCheckoutTarget, signal?: AbortSignal): Promise<OperationalCardTerms | null> {
  const { data, error } = await invokeCardCheckout('mercado-pago-card-terms', target, signal);
  if (error) {
    const status = error.context?.status;
    if ([400, 403, 404, 409, 422].includes(status)) return null;
    throw new Error('Não foi possível consultar a opção de cartão.');
  }
  if (data?.success !== true || data.available !== true || !isOperationalCardId(data.turmaId)) return null;
  if ((data.environment !== 'sandbox' && data.environment !== 'production') || !Number.isFinite(data.amount) || data.amount <= 0
    || !Number.isInteger(data.maxInstallments) || data.maxInstallments < 1 || data.maxInstallments > 12
    || typeof data.publicKey !== 'string' || !data.publicKey.trim() || typeof data.passInstallmentCost !== 'boolean'
    || (!data.passInstallmentCost && data.maxInstallments !== 1)
    || ('receivableId' in target ? data.receivableId !== target.receivableId
      : data.courseId !== target.courseId || Boolean(target.turmaId && target.turmaId !== data.turmaId))) return null;
  return {
    turmaId: data.turmaId,
    environment: data.environment, amount: data.amount, maxInstallments: data.maxInstallments,
    publicKey: data.publicKey, passInstallmentCost: data.passInstallmentCost,
  };
}

export async function submitOperationalCard(target: CardCheckoutTarget, requestId: string, card: OperationalCardPayment,
  terms: Pick<OperationalCardTerms, 'amount' | 'environment' | 'turmaId'>): Promise<OperationalCardStatus> {
  const fixedTarget = 'receivableId' in target ? target : { courseId: target.courseId, turmaId: terms.turmaId };
  const { data, error } = await invokeCardCheckout('mercado-pago-card-submit', {
    ...fixedTarget, requestId, card, expectedAmount: terms.amount, expectedEnvironment: terms.environment,
  }, AbortSignal.timeout(25_000));
  const failure = await readResponseError(error?.context);
  if (failure?.attemptCreated === false) {
    throw new OperationalCardSubmissionUnavailable('As condições do cartão mudaram. Confira o formulário atualizado.');
  }
  const status = error ? null : parseCardStatus(data);
  if (!status || ('receivableId' in target && status.receivableId !== target.receivableId)) {
    throw new Error('O envio aguarda confirmação. Estamos consultando o pagamento.');
  }
  return status;
}

export async function readOperationalCardStatus(lookup: OperationalCardLookup, signal?: AbortSignal): Promise<OperationalCardStatus | null> {
  const { data, error } = await invokeCardCheckout('mercado-pago-card-status', lookup, signal);
  if (error?.context?.status === 404 && (await readResponseError(error.context))?.code === 'card_order_not_found') return null;
  const status = error ? null : parseCardStatus(data);
  if (!status || ('requestId' in lookup && lookup.requestId !== status.requestId)
    || ('receivableId' in lookup && lookup.receivableId !== status.receivableId)) {
    throw new Error('A confirmação do pagamento ainda está indisponível.');
  }
  return status;
}
