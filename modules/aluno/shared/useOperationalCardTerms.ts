import { useCallback, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getOperationalCardTerms, isOperationalCardId, lookupForCardTarget, readOperationalCardStatus,
  type CardCheckoutTarget, type OperationalCardStatus,
} from './mercado-pago-card.service';

export type StoredCardRequest = { requestId: string; sentAt: number | null };
const attemptChanged = 'universo-card-attempt-changed';
const subscribeToAttempt = (notify: () => void) => {
  window.addEventListener(attemptChanged, notify);
  return () => window.removeEventListener(attemptChanged, notify);
};

export function cardCheckoutStorageKey(alunoId: string | undefined, target: CardCheckoutTarget | null) {
  if (!alunoId || !target) return null;
  return `universo.cartao.${alunoId}.${'receivableId' in target ? target.receivableId : `${target.courseId}.`}`;
}

export function readStoredCardRequest(storageKey: string | null): StoredCardRequest | null {
  try {
    const saved = storageKey ? sessionStorage.getItem(storageKey) : null;
    if (!saved) return null;
    if (isOperationalCardId(saved)) return { requestId: saved, sentAt: null };
    const marker = JSON.parse(saved);
    return isOperationalCardId(marker?.requestId)
      ? { requestId: marker.requestId, sentAt: Number.isSafeInteger(marker.sentAt) && marker.sentAt > 0 ? marker.sentAt : null }
      : null;
  } catch {
    return null;
  }
}

export function storeCardRequest(storageKey: string, marker: StoredCardRequest) {
  sessionStorage.setItem(storageKey, JSON.stringify(marker));
  window.dispatchEvent(new Event(attemptChanged));
}

export function clearCardRequest(storageKey: string, requestId: string) {
  try {
    if (readStoredCardRequest(storageKey)?.requestId === requestId) {
      sessionStorage.removeItem(storageKey);
      window.dispatchEvent(new Event(attemptChanged));
    }
  } catch {
    // Keep the reference recoverable by target even when storage is unavailable.
  }
}

export default function useOperationalCardTerms(alunoId: string | undefined, target: CardCheckoutTarget | null, allowQuote = true, blockBankWhileChecking = true) {
  const client = useQueryClient();
  const storageKey = cardCheckoutStorageKey(alunoId, target);
  const query = useQuery({
    queryKey: ['aluno-card-checkout-terms', alunoId, target],
    queryFn: ({ signal }) => target && allowQuote ? getOperationalCardTerms(target, signal) : null,
    enabled: Boolean(storageKey && allowQuote),
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: 1,
  });
  const lookup = useQuery({
    queryKey: ['aluno-card-checkout-status', alunoId, storageKey],
    queryFn: ({ signal }) => target
      ? readOperationalCardStatus(lookupForCardTarget(target), AbortSignal.any([signal, AbortSignal.timeout(26_000)]))
      : null,
    enabled: Boolean(storageKey),
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: 1,
  });
  const publishStatus = useCallback((status: OperationalCardStatus) => {
    const key = ['aluno-card-checkout-status', alunoId, storageKey];
    const current = client.getQueryData<OperationalCardStatus | null>(key);
    if (current && current.requestId !== status.requestId && !current.retryAllowed) return;
    void client.cancelQueries({ queryKey: key, exact: true }, { revert: false });
    client.setQueryData(key, status);
    if (allowQuote && status.retryAllowed) {
      void client.invalidateQueries({ queryKey: ['aluno-card-checkout-terms', alunoId, target], exact: true });
    }
  }, [alunoId, allowQuote, client, storageKey, target]);
  const terms = !allowQuote || query.isError ? null : query.data ?? null;
  const storedId = useSyncExternalStore(subscribeToAttempt, () => readStoredCardRequest(storageKey)?.requestId ?? null, () => null);
  const active = lookup.data && !lookup.data.settled && !lookup.data.retryAllowed && !lookup.data.testConfirmed;
  const hasOpenAttempt = Boolean(active || (storedId && storedId !== lookup.data?.requestId));
  const settled = !hasOpenAttempt && (lookup.data?.settled === true || lookup.data?.testConfirmed === true);
  const lookupPending = lookup.isPending || lookup.isFetching;
  // A known attempt is still binding even when a disabled card route is not.
  const bankBlockReason = hasOpenAttempt ? 'Aguarde a conferência do cartão.'
    : settled ? 'Pagamento já confirmado.'
    : blockBankWhileChecking && lookupPending ? 'Conferindo tentativas anteriores.'
    : blockBankWhileChecking && lookup.isError ? 'A consulta de pagamentos está indisponível.' : null;
  return {
    terms, storageKey,
    lookupStatus: lookup.data ?? null,
    lookupReady: lookup.isSuccess && !lookupPending,
    lookupFailed: lookup.isError,
    refreshTerms: query.refetch,
    publishStatus,
    hasOpenAttempt,
    settled,
    bankBlockReason,
    termsPending: allowQuote && (query.isPending || (query.isFetching && !terms)),
    termsFailed: allowQuote && query.isError,
    isAvailable: Boolean(terms || lookup.data || storedId),
  };
}
