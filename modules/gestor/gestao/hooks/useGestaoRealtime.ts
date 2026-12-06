import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../../../lib/supabase';
import { gestaoQueryKeys } from '../gestao.query-keys';
import { LIVRE_EVENTO_CERTIFICADOS_SOURCE } from '../livres/detalhes/evento/livre-evento.realtime';

export const useGestaoRealtime = (poloId?: string) => {
  const queryClient = useQueryClient();

  useEffect(() => {
    let refreshTimer: number | undefined;

    const refresh = () => {
      if (refreshTimer) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        void Promise.all([
          queryClient.invalidateQueries({ queryKey: gestaoQueryKeys.summaries() }),
          queryClient.invalidateQueries({ queryKey: gestaoQueryKeys.activeClassesRoot() }),
          queryClient.invalidateQueries({ queryKey: gestaoQueryKeys.classes() }),
        ]);
      }, 250);
    };

    const eventConfig: {
      event: 'INSERT';
      schema: 'public';
      table: 'gestao_realtime_events';
      filter?: string;
    } = {
      event: 'INSERT',
      schema: 'public',
      table: 'gestao_realtime_events',
    };
    if (poloId) eventConfig.filter = `polo_id=eq.${poloId}`;

    const channel = supabase
      .channel(`gestao-resumo-${poloId || 'global'}`)
      .on('postgres_changes', eventConfig, (payload) => {
        if (payload.new.source_table !== LIVRE_EVENTO_CERTIFICADOS_SOURCE) refresh();
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') refresh();
      });
    const onVisible = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      if (refreshTimer) window.clearTimeout(refreshTimer);
      document.removeEventListener('visibilitychange', onVisible);
      supabase.removeChannel(channel);
    };
  }, [poloId, queryClient]);
};
