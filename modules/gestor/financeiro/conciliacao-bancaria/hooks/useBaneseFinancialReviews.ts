import { useQuery } from '@tanstack/react-query';
import { retryDatabaseRead } from '../../../../../lib/database-query-retry';
import { financeiroQueryKeys } from '../../financeiro.queryKeys';
import { fetchBaneseFinancialReviews } from '../banese-financial-reviews.service';

export interface ReviewScope {
  poloId: string;
  cacheIdentity: string;
}

export const reviewKeys = (poloId: string) =>
  [...financeiroQueryKeys.conciliacaoBancariaRoot, 'pendencias', poloId] as const;

export function useBaneseFinancialReviews(scope?: ReviewScope, page?: number) {
  return useQuery({
    queryKey: [...reviewKeys(scope?.poloId || ''), scope?.cacheIdentity, page ?? 'count'],
    enabled: Boolean(scope?.cacheIdentity && scope.poloId && scope.poloId !== 'todos'),
    queryFn: () => fetchBaneseFinancialReviews(scope?.poloId || '', page),
    gcTime: 0,
    staleTime: 15_000,
    // Queue or manual-review transitions may not change the receivable itself.
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: (count, error) => {
      if (error && typeof error === 'object' && 'code' in error && error.code === '42501') return false;
      return retryDatabaseRead(count, error);
    },
  });
}
