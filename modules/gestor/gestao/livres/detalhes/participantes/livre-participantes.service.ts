import { supabase } from '../../../../../../lib/supabase';
import type {
  ContextoParticipantesLivre,
  EntradaParticipanteLivre,
  ResultadoParticipanteLivre,
  SituacaoParticipanteLivre,
} from './livre-participantes.types';

const PREVIA = new Set<SituacaoParticipanteLivre>(['NOVO', 'VINCULAVEL', 'EXISTENTE', 'PENDENCIA']);
const CONFIRMACAO = new Set<SituacaoParticipanteLivre>(['MATRICULADO', 'EXISTENTE', 'PENDENCIA']);

const lerLote = (
  raw: unknown,
  tamanho: number,
  estados: ReadonlySet<SituacaoParticipanteLivre>,
): ResultadoParticipanteLivre[] => {
  const items = (raw as { itens?: unknown } | null)?.itens;
  if (!Array.isArray(items) || items.length !== tamanho) {
    throw new Error('O servidor não retornou o resultado completo da lista.');
  }

  const ordem = new Map<number, ResultadoParticipanteLivre>();
  for (const row of items) {
    if (!row || !Number.isInteger(row.index) || row.index < 0 || row.index >= tamanho
      || ordem.has(row.index) || !estados.has(row.status)) {
      throw new Error('Não foi possível conferir a ordem dos participantes no resultado.');
    }
    ordem.set(row.index, {
      index: row.index,
      status: row.status,
      aluno_id: typeof row.aluno_id === 'string' ? row.aluno_id : null,
      matricula_id: typeof row.matricula_id === 'string' ? row.matricula_id : null,
      mensagem: typeof row.mensagem === 'string' ? row.mensagem : null,
    });
  }
  return Array.from(ordem.values()).sort((left, right) => left.index - right.index);
};

export const livreParticipantesService = {
  async contexto(turmaId: string): Promise<ContextoParticipantesLivre> {
    const { data, error } = await supabase.rpc('obter_contexto_participantes_curso_livre_administrativo_secure', {
      p_turma_id: turmaId,
    });
    if (error) throw error;
    if (!data || typeof data.canManage !== 'boolean' || !Number.isInteger(data.vagasDisponiveis)) {
      throw new Error('O servidor não confirmou o contexto da turma.');
    }
    return { canManage: data.canManage, vagasDisponiveis: data.vagasDisponiveis };
  },

  async prever(turmaId: string, participantes: EntradaParticipanteLivre[]) {
    const { data, error } = await supabase.rpc('prever_participantes_curso_livre_administrativo_secure', {
      p_turma_id: turmaId,
      p_participantes: participantes,
    });
    if (error) throw error;
    return lerLote(data, participantes.length, PREVIA);
  },

  async confirmar(turmaId: string, participantes: EntradaParticipanteLivre[], requestId: string) {
    const { data, error } = await supabase.rpc('matricular_participantes_curso_livre_administrativo_secure', {
      p_turma_id: turmaId,
      p_participantes: participantes,
      p_request_id: requestId,
    });
    if (error) throw error;
    return lerLote(data, participantes.length, CONFIRMACAO);
  },
};
