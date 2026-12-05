export const LIMITE_PARTICIPANTES = 100;

export type EntradaParticipanteLivre =
  | { nome: string; cpf: string }
  | { aluno_id: string };

export interface LinhaParticipanteLivre {
  participante: EntradaParticipanteLivre;
  nomeExibicao: string;
  linhaOrigem?: number;
}

export type SituacaoParticipanteLivre =
  | 'NOVO'
  | 'VINCULAVEL'
  | 'EXISTENTE'
  | 'PENDENCIA'
  | 'MATRICULADO';

export interface ResultadoParticipanteLivre {
  index: number;
  status: SituacaoParticipanteLivre;
  aluno_id?: string | null;
  matricula_id?: string | null;
  mensagem?: string | null;
}

export interface ContextoParticipantesLivre {
  canManage: boolean;
  vagasDisponiveis: number;
}
