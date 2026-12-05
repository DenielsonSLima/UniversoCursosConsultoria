import { supabase } from '../../../../../../lib/supabase';

interface ConclusaoAdministrativa {
  habilitada: boolean;
  criterio: string | null;
}

export interface ResultadoConclusaoAdministrativa {
  matricula_id: string;
  certificado_id: string;
  codigo_validacao: string;
  reutilizado: boolean;
}

export const livreConclusaoEvidenciaService = {
  async consultar(turmaId: string): Promise<ConclusaoAdministrativa> {
    const { data, error } = await supabase.rpc('get_curso_livre_conclusao_administrativa', {
      p_turma_id: turmaId,
    });
    if (error) throw error;
    const criterio = typeof data?.criterio === 'string' ? data.criterio.trim() : '';
    return { habilitada: data?.habilitada === true && Boolean(criterio), criterio: criterio || null };
  },

  async concluir(matriculaId: string, referencia: string, requestId: string): Promise<ResultadoConclusaoAdministrativa> {
    const { data, error } = await supabase.rpc('concluir_curso_livre_por_evidencia', {
      p_matricula_id: matriculaId,
      p_evidencia_referencia: referencia,
      p_request_id: requestId,
    });
    if (error) throw error;
    if (data?.matricula_id !== matriculaId || typeof data.certificado_id !== 'string'
      || typeof data.codigo_validacao !== 'string' || !data.codigo_validacao.trim()
      || typeof data.reutilizado !== 'boolean') {
      throw new Error('O servidor não confirmou o certificado desta matrícula.');
    }
    return data;
  },
};
