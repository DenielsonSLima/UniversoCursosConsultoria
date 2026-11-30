import { createElement, useEffect, useId, useRef, useState } from 'react';
import { mountMercadoPagoCardBrick, type MercadoPagoCardBrick } from '../../shared/payments/mercado-pago-card-brick';
import {
  lookupForCardTarget, OperationalCardSubmissionUnavailable, readOperationalCardStatus, submitOperationalCard,
  type CardCheckoutTarget, type OperationalCardStatus, type OperationalCardTerms,
} from './mercado-pago-card.service';
import { clearCardRequest, readStoredCardRequest, storeCardRequest, type StoredCardRequest } from './useOperationalCardTerms';

const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const statusRetryDelays = [2_000, 4_000, 6_000, 8_000, 10_000, 12_000];
const reviewWait = 35_000;
const isTestPayment = (status?: OperationalCardStatus | null) => status?.environment === 'sandbox' && status.testConfirmed === true;
const canRestart = (status?: OperationalCardStatus | null) => status?.retryAllowed === true && !status.settled && !isTestPayment(status);
const isRejected = (status?: OperationalCardStatus | null) => ['failed', 'rejected', 'canceled', 'cancelled', 'expired'].includes(status?.providerStatus || '');
const statusSignal = (signal?: AbortSignal) => signal
  ? AbortSignal.any([signal, AbortSignal.timeout(26_000)]) : AbortSignal.timeout(26_000);

type Props = {
  target: CardCheckoutTarget;
  terms: OperationalCardTerms | null;
  storageKey: string;
  lookupStatus: OperationalCardStatus | null;
  lookupReady: boolean;
  lookupFailed: boolean;
  refreshTerms: () => Promise<{ data?: OperationalCardTerms | null; isError: boolean }>;
  publishStatus?: (status: OperationalCardStatus) => void;
  onConfirmed: () => void;
};

function OperationalCardPanel({
  target, terms, storageKey, lookupStatus, lookupReady, lookupFailed, refreshTerms, publishStatus, onConfirmed,
}: Props) {
  const id = `universo-card-${useId().replace(/[^a-z0-9-]/gi, '')}`;
  const [marker, setMarker] = useState(() => readStoredCardRequest(storageKey));
  const [lastStatus, setLastStatus] = useState<OperationalCardStatus>();
  const [dismissedRelease, setDismissedRelease] = useState<string>();
  const [reenterRequest, setReenterRequest] = useState(false);
  const [retrySameRequest, setRetrySameRequest] = useState(false);
  const [checkingTerms, setCheckingTerms] = useState(false);
  const [checkedTarget, setCheckedTarget] = useState(false);
  const [checksExhausted, setChecksExhausted] = useState(false);
  const [sending, setSending] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const initializedAt = useRef(Date.now());
  const busy = useRef(false);
  const reported = useRef<string | undefined>(undefined);
  const published = useRef<string | undefined>(undefined);
  const notify = useRef(onConfirmed);
  notify.current = onConfirmed;

  const discovered = lookupStatus?.requestId === dismissedRelease ? null : lookupStatus;
  const requestId = marker?.requestId ?? discovered?.requestId;
  const status = lastStatus?.requestId === requestId ? lastStatus
    : discovered?.requestId === requestId ? discovered : null;
  const testPaid = isTestPayment(status);
  const confirmed = status?.settled === true;
  const released = canRestart(status);
  const reuseId = reenterRequest && !status ? marker?.requestId : undefined;
  const canShowNewForm = (lookupReady || checkedTarget) && !requestId;
  const showForm = Boolean(terms && !checkingTerms && (reuseId || canShowNewForm));

  useEffect(() => {
    if (!discovered || marker) return;
    setMarker({ requestId: discovered.requestId, sentAt: null });
    setLastStatus(discovered);
  }, [discovered, marker]);

  useEffect(() => {
    if (!requestId || !status || (!confirmed && !testPaid && !released)) return;
    const transition = `${requestId}:${released ? 'released' : 'confirmed'}`;
    if (published.current !== transition) {
      published.current = transition;
      publishStatus?.(status);
    }
    clearCardRequest(storageKey, requestId);
    if (confirmed && reported.current !== requestId) {
      reported.current = requestId;
      notify.current();
    }
  }, [confirmed, publishStatus, released, requestId, status, storageKey, testPaid]);

  useEffect(() => {
    if (!marker || !requestId || sending || confirmed || testPaid || released || reuseId || retrySameRequest) return;
    const controller = new AbortController();
    let timer: number;
    async function check(index: number) {
      try {
        let result = await readOperationalCardStatus({ requestId: requestId! }, statusSignal(controller.signal));
        if (controller.signal.aborted) return;
        if (!result || ('receivableId' in target && result.receivableId !== target.receivableId)) {
          result = await readOperationalCardStatus(lookupForCardTarget(target), statusSignal(controller.signal));
          if (controller.signal.aborted) return;
          if (canRestart(result) && result?.requestId !== requestId) result = null;
          const age = Date.now() - (marker?.sentAt ?? initializedAt.current);
          if (!result && marker && age >= reviewWait) {
            setRetrySameRequest(true);
            return;
          }
        }
        if (result) {
          if (result.requestId !== requestId) {
            const canonical: StoredCardRequest = { requestId: result.requestId, sentAt: null };
            rememberWhenCurrent(storageKey, requestId!, canonical);
            setMarker(canonical);
          }
          setLastStatus(result);
          if (result.settled || isTestPayment(result) || canRestart(result)) return;
        }
      } catch {
        if (controller.signal.aborted) return;
      }
      if (index < statusRetryDelays.length) timer = window.setTimeout(() => void check(index + 1), statusRetryDelays[index]);
      else setChecksExhausted(true);
    }
    void check(0);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [confirmed, marker, released, requestId, retrySameRequest, reuseId, sending, storageKey, target, testPaid]);

  const reopen = async () => {
    if (!requestId || checkingTerms || (!released && !retrySameRequest)) return;
    setCheckingTerms(true);
    setError('');
    try {
      const latest = await readOperationalCardStatus(lookupForCardTarget(target), statusSignal());
      if (latest && !canRestart(latest)) {
        const canonical: StoredCardRequest = { requestId: latest.requestId, sentAt: null };
        rememberWhenCurrent(storageKey, requestId, canonical);
        setMarker(canonical);
        setLastStatus(latest);
        setRetrySameRequest(false);
        return;
      }
      const updated = await refreshTerms();
      if (updated.isError || !updated.data) {
        setError('O cartão está indisponível para esta cobrança. Confira os outros meios disponíveis.');
        return;
      }
      if (released || latest?.requestId === requestId) {
        clearCardRequest(storageKey, requestId);
        setDismissedRelease(requestId);
        setMarker(null);
        setLastStatus(undefined);
      } else {
        setReenterRequest(true);
      }
      setCheckedTarget(true);
      setRetrySameRequest(false);
      setChecksExhausted(false);
    } catch {
      setError('Não foi possível conferir as condições do cartão. Abra este pagamento novamente em instantes.');
    } finally {
      setCheckingTerms(false);
    }
  };

  useEffect(() => {
    if (!terms || !showForm) return;
    const controller = new AbortController();
    let brick: MercadoPagoCardBrick | undefined;
    setReady(false);
    void mountMercadoPagoCardBrick(id, { ...terms, submitLabel: terms.environment === 'sandbox' ? 'Pagar em teste' : 'Pagar com cartão' }, {
      onReady: () => { if (!controller.signal.aborted) setReady(true); },
      onError: () => { if (!controller.signal.aborted) setError('Não foi possível carregar o formulário do cartão.'); },
      onSubmit: async (form, info) => {
        const saved = readStoredCardRequest(storageKey);
        if (controller.signal.aborted || busy.current || (saved && saved.requestId !== reuseId)) return;
        const installments = Number(form.installments);
        if (!form.token || !form.payment_method_id || info?.paymentTypeId !== 'credit_card'
          || !Number.isInteger(installments) || installments < 1 || installments > terms.maxInstallments) {
          setError('Confira o cartão de crédito e a quantidade de parcelas.');
          return;
        }
        const requestId = reuseId ?? crypto.randomUUID();
        const current: StoredCardRequest = { requestId, sentAt: Date.now() };
        try {
          storeCardRequest(storageKey, current);
        } catch {
          setError('O navegador precisa guardar a referência do pagamento antes de enviar.');
          return;
        }
        busy.current = true;
        setMarker(current);
        setLastStatus(undefined);
        setReenterRequest(false);
        setRetrySameRequest(false);
        setChecksExhausted(false);
        setSending(true);
        setError('');
        try {
          const result = await submitOperationalCard(target, requestId, {
            token: form.token, paymentMethodId: form.payment_method_id, paymentTypeId: 'credit_card', installments,
          }, terms);
          if (result.requestId !== requestId) {
            const canonical: StoredCardRequest = { requestId: result.requestId, sentAt: null };
            rememberWhenCurrent(storageKey, requestId, canonical);
            setMarker(canonical);
          }
          setLastStatus(result);
        } catch (failure) {
          if (failure instanceof OperationalCardSubmissionUnavailable) {
            // An earlier request with the same identifier can still be in transit.
            if (!reuseId) {
              clearCardRequest(storageKey, requestId);
              setMarker(null);
            }
            setError(failure.message);
            setCheckingTerms(true);
            try {
              const updated = await refreshTerms();
              if (updated.isError || !updated.data) setError('O cartão está indisponível para esta cobrança.');
            } finally {
              setCheckingTerms(false);
            }
          }
        } finally {
          busy.current = false;
          setSending(false);
        }
      },
    }, controller.signal).then(instance => {
      if (controller.signal.aborted) instance?.unmount();
      else brick = instance;
    }).catch(() => {
      if (!controller.signal.aborted) setError('Não foi possível abrir o formulário do cartão.');
    });
    return () => { controller.abort(); brick?.unmount(); };
  }, [id, refreshTerms, reuseId, showForm, storageKey, target, terms]);

  return <section aria-label="Pagamento com cartão" className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3 text-sm">
    {showForm && terms && <>
      <p className="text-xs text-slate-600">{terms.environment === 'sandbox' ? 'Ambiente de teste. ' : ''}
        Valor da cobrança {currency.format(terms.amount)}. {terms.maxInstallments === 1 ? 'Pagamento em 1x.'
          : `Até ${terms.maxInstallments}x. O Mercado Pago mostra as opções do cartão, os juros e o total antes de pagar.`}</p>
      {!ready && !error && <p role="status" className="text-xs text-slate-600">Carregando formulário seguro…</p>}
      <div id={id} />
    </>}
    {confirmed && <p role="status">Pagamento confirmado{status?.paidAmount ? ` · ${currency.format(status.paidAmount)}` : ''}.</p>}
    {testPaid && <p role="status">Pagamento de teste confirmado no Mercado Pago.</p>}
    {released && <p role="status">{isRejected(status) ? 'O pagamento foi recusado.' : 'A tentativa anterior foi encerrada.'} Você pode usar um cartão de crédito.</p>}
    {retrySameRequest && !released && <p role="status">O envio anterior ainda não foi localizado. Você pode preencher o cartão novamente para retomar a mesma tentativa.</p>}
    {(released || retrySameRequest) && <button type="button" disabled={checkingTerms} onClick={() => { void reopen(); }}
      className="min-h-10 rounded-lg bg-[#001a33] px-3 text-sm font-medium text-white disabled:opacity-50">
      {checkingTerms ? 'Conferindo…' : released ? 'Pagar com cartão' : 'Retomar pagamento'}
    </button>}
    {requestId && !confirmed && !testPaid && !released && !retrySameRequest && !reuseId && <p role="status" className="text-xs text-slate-600">
      {sending ? 'Enviando pagamento…' : status?.bankCancellationPending ? 'Cartão confirmado. Aguardando a confirmação do cancelamento do BolePix.'
        : checksExhausted ? 'O pagamento segue em conferência. Reabra esta cobrança mais tarde para acompanhar.'
        : status?.paymentReviewRequired || isRejected(status) ? 'O pagamento está em conferência.' : 'Aguardando confirmação do Mercado Pago.'}
    </p>}
    {!requestId && !canShowNewForm && !lookupFailed && <p role="status" className="text-xs text-slate-600">Conferindo tentativas de cartão…</p>}
    {!requestId && !canShowNewForm && lookupFailed && <p role="alert">Não foi possível conferir tentativas anteriores. Reabra o pagamento em instantes.</p>}
    {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
  </section>;
}

export default function OperationalCardCheckout(props: Props) {
  return createElement(OperationalCardPanel, { ...props, key: props.storageKey });
}

function rememberWhenCurrent(storageKey: string, previousId: string, marker: StoredCardRequest) {
  try {
    const stored = readStoredCardRequest(storageKey);
    if (!stored || stored.requestId === previousId) storeCardRequest(storageKey, marker);
  } catch {
    // The server can recover this canonical reference by the student's payment target.
  }
}
