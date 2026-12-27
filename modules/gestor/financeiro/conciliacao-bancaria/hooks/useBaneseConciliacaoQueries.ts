import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { retryDatabaseRead } from '../../../../../lib/database-query-retry';
import { supabase } from '../../../../../lib/supabase';
import { integracaoBancariaService } from '../../../configuracoes/integracao-bancaria/integracao-bancaria.service';
import { financeiroQueryKeys } from '../../financeiro.queryKeys';
import {
  fetchConciliacaoDiagnosticsData,
  fetchConciliacaoListData,
  fetchConciliacaoOverviewData,
  type CanalBaixaConciliacao,
  type ConciliacaoChannelCounts,
  type SourceSystemConciliacao,
} from '../conciliacao-bancaria.fetch';
import {
  BANESE_CNAB240_OVERVIEW_QUERY_KEY,
  baneseCnab240Service,
} from '../conciliacao-bancaria.service';
import { EMPTY_API_SYNC_SUMMARY } from '../conciliacao-bancaria.utils';
import { reviewKeys } from './useBaneseFinancialReviews';

export interface UseBaneseConciliacaoQueriesParams {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: string;
  canal?: CanalBaixaConciliacao | 'TODOS';
  sourceSystem?: SourceSystemConciliacao;
  poloId?: string | null;
  settlementStartDate?: string;
  settlementEndDate?: string;
  diagnosticsEnabled?: boolean;
  cnabEnabled?: boolean;
  receiptsEnabled?: boolean;
}

const DEFAULT_CHANNEL_COUNTS: ConciliacaoChannelCounts = {
  totalCount: 0,
  pendenteCount: 0,
  apiCount: 0,
  cnabCount: 0,
  caixaCount: 0,
  historicoCount: 0,
  proescCount: 0,
  mpCount: 0,
  outroCount: 0,
};

const CONCILIACAO_OVERVIEW_QUERY_KEY = [
  ...financeiroQueryKeys.conciliacaoBancariaRoot,
  'overview',
] as const;
const REALTIME_INVALIDATION_DEBOUNCE_MS = 2_000;

export const useBaneseConciliacaoQueries = (params?: UseBaneseConciliacaoQueriesParams) => {
  const queryClient = useQueryClient();
  const page = params?.page ?? 1;
  const pageSize = params?.pageSize ?? 20;
  const search = params?.search ?? '';
  const status = params?.status ?? 'TODOS';
  const canal = params?.canal ?? 'TODOS';
  const sourceSystem = params?.sourceSystem ?? 'ALL';
  const poloId = params?.poloId ?? null;
  const settlementStartDate = params?.settlementStartDate ?? '';
  const settlementEndDate = params?.settlementEndDate ?? '';
  const diagnosticsEnabled = params?.diagnosticsEnabled === true;
  const receivablesRealtimeFilter = poloId ? `polo_id=eq.${poloId}` : undefined;
  const receivablesInvalidationTimerRef = useRef<number | null>(null);

  const bankingOverviewQuery = useQuery({
    queryKey: ['integracao_bancaria'],
    queryFn: integracaoBancariaService.getOverview,
    enabled: params?.receiptsEnabled !== false,
    staleTime: 30_000,
  });

  const cnabOverviewQuery = useQuery({
    queryKey: BANESE_CNAB240_OVERVIEW_QUERY_KEY,
    queryFn: baneseCnab240Service.getOverview,
    staleTime: 30_000,
    retry: false,
    enabled: params?.cnabEnabled === true,
  });

  const activeEnvironment = bankingOverviewQuery.data?.activeEnvironment;
  const conciliacaoQueryKey = useMemo(
    () => [
      ...financeiroQueryKeys.conciliacaoBancariaItems(null),
      activeEnvironment || 'environment-pending',
      page,
      pageSize,
      search.trim(),
      status,
      canal,
      sourceSystem,
      poloId || 'all-authorized-polos',
      settlementStartDate,
      settlementEndDate,
    ] as const,
    [
      activeEnvironment,
      page,
      pageSize,
      search,
      status,
      canal,
      sourceSystem,
      poloId,
      settlementStartDate,
      settlementEndDate,
    ],
  );

  const dataQuery = useQuery({
    queryKey: conciliacaoQueryKey,
    retry: retryDatabaseRead,
    queryFn: () => fetchConciliacaoListData({
      environment: activeEnvironment!,
      page,
      pageSize,
      search,
      status,
      canal,
      sourceSystem,
      poloId,
      settlementStartDate,
      settlementEndDate,
    }),
    enabled: Boolean(activeEnvironment) && params?.receiptsEnabled !== false,
    refetchOnWindowFocus: true,
  });

  const overviewDataQuery = useQuery({
    queryKey: [
      ...CONCILIACAO_OVERVIEW_QUERY_KEY,
      activeEnvironment || 'environment-pending',
    ],
    queryFn: () => fetchConciliacaoOverviewData(activeEnvironment!),
    enabled: Boolean(activeEnvironment) && diagnosticsEnabled,
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: true,
  });

  const diagnosticsDataQuery = useQuery({
    queryKey: [
      ...financeiroQueryKeys.conciliacaoBancariaTransacoes(null),
      activeEnvironment || 'environment-pending',
    ],
    queryFn: () => fetchConciliacaoDiagnosticsData(activeEnvironment!),
    enabled: Boolean(activeEnvironment) && diagnosticsEnabled,
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: true,
  });

  const invalidateListAndOverview = useCallback(async () => {
    await Promise.allSettled([
      queryClient.invalidateQueries({
        queryKey: financeiroQueryKeys.conciliacaoBancariaItems(null),
        refetchType: 'active',
      }),
      queryClient.invalidateQueries({
        queryKey: CONCILIACAO_OVERVIEW_QUERY_KEY,
        refetchType: 'active',
      }),
    ]);
  }, [queryClient]);

  const invalidateActiveList = useCallback(() => queryClient.invalidateQueries({
    queryKey: financeiroQueryKeys.conciliacaoBancariaItems(null),
    refetchType: 'active',
  }), [queryClient]);

  const invalidateDiagnostics = useCallback(() => queryClient.invalidateQueries({
    queryKey: financeiroQueryKeys.conciliacaoBancariaTransacoes(null),
    refetchType: 'active',
  }), [queryClient]);

  const invalidateConciliacao = useCallback(async () => {
    await Promise.allSettled([
      invalidateListAndOverview(),
      invalidateDiagnostics(),
    ]);
  }, [invalidateDiagnostics, invalidateListAndOverview]);

  const scheduleReceivablesInvalidation = useCallback(() => {
    if (receivablesInvalidationTimerRef.current !== null) {
      window.clearTimeout(receivablesInvalidationTimerRef.current);
    }
    receivablesInvalidationTimerRef.current = window.setTimeout(() => {
      receivablesInvalidationTimerRef.current = null;
      void invalidateActiveList();
      if (poloId) void queryClient.invalidateQueries({ queryKey: reviewKeys(poloId), refetchType: 'active' });
    }, REALTIME_INVALIDATION_DEBOUNCE_MS);
  }, [invalidateActiveList, poloId, queryClient]);

  const invalidateCnabOverview = useCallback(() => queryClient.invalidateQueries({
    queryKey: BANESE_CNAB240_OVERVIEW_QUERY_KEY,
    refetchType: 'active',
  }), [queryClient]);

  const invalidateAll = useCallback(async () => {
    await Promise.allSettled([
      invalidateConciliacao(),
      invalidateCnabOverview(),
    ]);
  }, [invalidateCnabOverview, invalidateConciliacao]);

  useEffect(() => {
    const channel = supabase
      .channel('financeiro_conciliacao_bancaria_global')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'contas_receber',
          filter: receivablesRealtimeFilter,
        },
        scheduleReceivablesInvalidation,
      );

    channel.subscribe();
    return () => {
      if (receivablesInvalidationTimerRef.current !== null) {
        window.clearTimeout(receivablesInvalidationTimerRef.current);
        receivablesInvalidationTimerRef.current = null;
      }
      void supabase.removeChannel(channel);
    };
  }, [receivablesRealtimeFilter, scheduleReceivablesInvalidation]);

  const overviewSummary = overviewDataQuery.data?.summary || {
    totalPendentes: 0,
    valorPendentes: null,
    totalPagoHoje: 0,
    totalComErro: 0,
    apiSync: { ...EMPTY_API_SYNC_SUMMARY },
    cnab240Sync: { ...EMPTY_API_SYNC_SUMMARY },
  };
  const diagnosticsError = diagnosticsDataQuery.data?.error
    || (diagnosticsDataQuery.isError
      ? 'O diagnóstico bancário não pôde ser carregado neste momento.'
      : null);
  const overviewError = overviewDataQuery.isError
    ? 'Os indicadores consolidados da conciliação estão temporariamente indisponíveis. A lista abaixo continua filtrada normalmente.'
    : null;

  return {
    activeEnvironment,
    bankingOverviewQuery,
    cnabOverviewQuery,
    conciliacaoQueryKey,
    dataQuery,
    overviewDataQuery,
    diagnosticsDataQuery,
    invalidateAll,
    invalidateConciliacao,
    receivables: dataQuery.data?.receivables || [],
    transactions: diagnosticsDataQuery.data?.transactions || [],
    channelCounts: dataQuery.data?.receiptChannelCounts
      || DEFAULT_CHANNEL_COUNTS,
    totalCount: dataQuery.data?.totalCount || 0,
    page: dataQuery.data?.page || page,
    pageSize: dataQuery.data?.pageSize || pageSize,
    totalPages: dataQuery.data?.totalPages || 1,
    overviewError,
    diagnosticsError,
    transactionsError: diagnosticsDataQuery.data?.transactionsError || null,
    summary: {
      ...overviewSummary,
      apiSync: diagnosticsDataQuery.data?.apiSync || overviewSummary.apiSync,
      cnab240Sync: diagnosticsDataQuery.data?.cnab240Sync || overviewSummary.cnab240Sync,
    },
  };
};

export type BaneseConciliacaoQueries = ReturnType<typeof useBaneseConciliacaoQueries>;
