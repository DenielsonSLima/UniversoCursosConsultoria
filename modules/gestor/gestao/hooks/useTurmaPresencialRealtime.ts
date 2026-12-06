import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../../../lib/supabase';
import { academicLifecycleKeys } from '../tecnicos/detalhes/academic-lifecycle.keys';
import { LIVRE_EVENTO_CERTIFICADOS_SOURCE } from '../livres/detalhes/evento/livre-evento.realtime';

export type TurmaPresencialModalidade = 'LIVRE' | 'ESPECIALIZACAO';

interface UseTurmaPresencialRealtimeParams {
  turmaId: string;
  modalidade: TurmaPresencialModalidade;
  channelPrefix: string;
}

export function useTurmaPresencialRealtime({ turmaId, modalidade, channelPrefix }: UseTurmaPresencialRealtimeParams) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!turmaId) return;

    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let refreshFinanceiro = false;
    let refreshAcademico = false;
    let subscribedOnce = false;
    const eventoKey = academicLifecycleKeys.eventoExtensao(turmaId);
    const turmaKeys = [
      academicLifecycleKeys.turma(turmaId),
      ['turma-plano-financeiro-unico', turmaId] as const,
      ['turma-plano-financeiro-unico', turmaId, 'alunos'] as const,
      ['turma_financeiro_config', turmaId] as const,
      ['turma-financeiro', turmaId] as const,
      ['financeiro-alunos', turmaId] as const,
      ['diario-alunos', turmaId] as const,
    ];

    const scheduleRefresh = (financeiro = false, somenteEvento = false) => {
      refreshFinanceiro ||= financeiro;
      refreshAcademico ||= !somenteEvento;
      if (somenteEvento) {
        void queryClient.invalidateQueries({ queryKey: eventoKey, exact: true, refetchType: 'none' });
      } else {
        turmaKeys.forEach((queryKey) => {
          void queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
        });
      }
      if (financeiro) {
        void queryClient.invalidateQueries({ queryKey: ['financeiro-tecnico-recebiveis'], refetchType: 'none' });
        void queryClient.invalidateQueries({ queryKey: ['financeiro-aluno-receivables'], refetchType: 'none' });
      }
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        if (refreshAcademico) {
          turmaKeys.forEach((queryKey) => {
            void queryClient.refetchQueries({ queryKey, type: 'active', stale: true });
          });
        } else {
          void queryClient.refetchQueries({ queryKey: eventoKey, exact: true, type: 'active', stale: true });
        }
        if (refreshFinanceiro) {
          void queryClient.refetchQueries({ queryKey: ['financeiro-tecnico-recebiveis'], type: 'active', stale: true });
          void queryClient.refetchQueries({ queryKey: ['financeiro-aluno-receivables'], type: 'active', stale: true });
        }
        refreshFinanceiro = false;
        refreshAcademico = false;
      }, 300);
    };

    const channel = supabase
      .channel(`${channelPrefix}-${turmaId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'gestao_realtime_events', filter: `turma_id=eq.${turmaId}` },
        (payload) => {
          if (payload.new.source_table === LIVRE_EVENTO_CERTIFICADOS_SOURCE) {
            if (modalidade === 'LIVRE') scheduleRefresh(false, true);
            return;
          }
          scheduleRefresh();
        },
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'finance_realtime_events', filter: `turma_id=eq.${turmaId}` },
        (payload) => {
          const sourceTable = String((payload.new as { source_table?: unknown } | undefined)?.source_table || '').toLowerCase();
          if (sourceTable === 'contas_receber') scheduleRefresh(true);
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'matricula_movimentacoes', filter: `turma_origem_id=eq.${turmaId}` },
        () => scheduleRefresh(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'matricula_movimentacoes', filter: `turma_destino_id=eq.${turmaId}` },
        () => scheduleRefresh(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'transferencias_academicas', filter: `turma_origem_id=eq.${turmaId}` },
        () => scheduleRefresh(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'transferencias_academicas', filter: `turma_destino_id=eq.${turmaId}` },
        () => scheduleRefresh(),
      )
      .subscribe((status) => {
        if (status !== 'SUBSCRIBED') return;
        if (subscribedOnce) scheduleRefresh(true);
        subscribedOnce = true;
      });

    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      supabase.removeChannel(channel);
    };
  }, [channelPrefix, modalidade, queryClient, turmaId]);
}
