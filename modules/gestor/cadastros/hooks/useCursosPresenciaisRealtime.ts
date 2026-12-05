import { useEffect } from 'react';
import { supabase } from '../../../../lib/supabase';
import { createRealtimeInvalidationController } from '../../../shared/realtime/realtime-invalidation';

export type CursoPresencialModalidade = 'LIVRE' | 'ESPECIALIZACAO';

interface UseCursosPresenciaisRealtimeParams {
  channelName: string;
  modalidade: CursoPresencialModalidade;
  onChange: () => void;
}

export function useCursosPresenciaisRealtime({ channelName, modalidade, onChange }: UseCursosPresenciaisRealtimeParams) {
  useEffect(() => {
    const invalidation = createRealtimeInvalidationController({ invalidate: onChange });
    const courseScope = { schema: 'public', table: 'cursos', filter: `modalidade=eq.${modalidade}` };
    const coursesChannel = supabase
      .channel(channelName)
      .on('postgres_changes', { ...courseScope, event: 'INSERT' }, invalidation.schedule)
      .on('postgres_changes', { ...courseScope, event: 'UPDATE' }, invalidation.schedule)
      .on('postgres_changes', { schema: 'public', table: 'cursos', event: 'DELETE' }, invalidation.schedule)
      .subscribe(invalidation.onChannelStatus);

    const classesChannel = supabase
      .channel(`${channelName}-turmas`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'turmas' }, invalidation.schedule)
      .subscribe(invalidation.onChannelStatus);

    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') invalidation.schedule();
    };
    document.addEventListener('visibilitychange', refreshWhenVisible);

    return () => {
      document.removeEventListener('visibilitychange', refreshWhenVisible);
      invalidation.dispose();
      void supabase.removeChannel(coursesChannel);
      void supabase.removeChannel(classesChannel);
    };
  }, [channelName, modalidade, onChange]);
}
