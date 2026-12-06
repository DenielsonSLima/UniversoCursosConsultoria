import { supabase } from '../../../../../../lib/supabase';

interface EventoAtividade {
  encontro: number;
  titulo: string;
  cargaHoraria: number;
}

export interface LivreEvento {
  cargaHoraria: number;
  programacao: EventoAtividade[];
  participantes: number;
  certificados: number;
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export function parseLivreEvento(payload: unknown): LivreEvento {
  const result = payload as Partial<LivreEvento> | null;
  const cargaHoraria = result?.cargaHoraria;
  const participantes = result?.participantes;
  const certificados = result?.certificados;
  const programacao = result?.programacao;

  if (!isCount(cargaHoraria) || cargaHoraria === 0
    || !isCount(participantes) || !isCount(certificados) || certificados > participantes
    || !Array.isArray(programacao) || !programacao.length
    || programacao.some((item, index) => !item || item.encontro !== index + 1
      || typeof item.titulo !== 'string' || !item.titulo.trim()
      || !isCount(item.cargaHoraria) || item.cargaHoraria === 0)
    || programacao.reduce((total, item) => total + item.cargaHoraria, 0) !== cargaHoraria) {
    throw new Error('A programação e os totais do evento estão indisponíveis.');
  }

  return { cargaHoraria, participantes, certificados, programacao };
}

export async function getLivreEvento(turmaId: string): Promise<LivreEvento> {
  const { data, error } = await supabase.rpc('get_gestao_curso_livre_evento', {
    p_turma_id: turmaId,
  });
  if (error) throw error;
  return parseLivreEvento(data);
}
