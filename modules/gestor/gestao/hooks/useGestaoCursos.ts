import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../../../lib/supabase';
import { createRealtimeInvalidationController } from '../../../shared/realtime/realtime-invalidation';
import { gestaoQueryKeys } from '../gestao.query-keys';
import { gestaoService } from '../gestao.service';
import type { Turma } from '../gestao.types';

export const useGestaoCursos = (modalidade: Turma['modalidade']) => {
  const queryClient = useQueryClient();

  useEffect(() => {
    const queryKey = gestaoQueryKeys.coursesByModality(modalidade);
    const invalidation = createRealtimeInvalidationController({
      invalidate: async () => {
        const state = queryClient.getQueryState(queryKey);
        if (state?.fetchStatus === 'fetching' && state.data === undefined) {
          await queryClient.cancelQueries({ queryKey, exact: true });
        }
        await queryClient.invalidateQueries({ queryKey, exact: true });
      },
    });
    const courseScope = { schema: 'public', table: 'cursos', filter: `modalidade=eq.${modalidade}` };
    const channel = supabase
      .channel(`gestao-catalogo-cursos-${modalidade}`)
      .on('postgres_changes', { ...courseScope, event: 'INSERT' }, invalidation.schedule)
      .on('postgres_changes', { ...courseScope, event: 'UPDATE' }, invalidation.schedule)
      .on('postgres_changes', { schema: 'public', table: 'cursos', event: 'DELETE' }, invalidation.schedule)
      .subscribe(invalidation.onChannelStatus);

    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') invalidation.schedule();
    };
    document.addEventListener('visibilitychange', refreshWhenVisible);

    return () => {
      document.removeEventListener('visibilitychange', refreshWhenVisible);
      invalidation.dispose();
      void supabase.removeChannel(channel);
    };
  }, [modalidade, queryClient]);

  return useQuery({
    queryKey: gestaoQueryKeys.coursesByModality(modalidade),
    queryFn: () => gestaoService.getCursosByModalidade(modalidade),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 30 * 60_000,
  });
};
