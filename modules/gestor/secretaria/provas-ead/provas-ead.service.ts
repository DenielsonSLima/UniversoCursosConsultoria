import { supabase } from '../../../../lib/supabase';

interface EadEnrollment {
  matriculaId: string;
  alunoNome: string;
  cursoNome: string;
  turmaNome: string;
}

export interface EadExamWait extends EadEnrollment {
  iniciadoEm: string;
  liberaEm: string;
}

export interface EadExamHistory extends EadEnrollment {
  liberadoEm: string;
  liberadoPor: string | null;
  justificativa: string;
}

interface ExamPage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

interface EarlyEadExamRelease {
  matriculaId: string;
  liberadoEm: string;
}

const validDate = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value));

const validEnrollment = (row: unknown): row is EadEnrollment => {
  if (!row || typeof row !== 'object') return false;
  const item = row as Partial<EadEnrollment>;
  return [item.matriculaId, item.alunoNome, item.cursoNome, item.turmaNome]
    .every(value => typeof value === 'string');
};

const validWait = (row: unknown): row is EadExamWait =>
  validEnrollment(row) && 'iniciadoEm' in row && validDate(row.iniciadoEm)
    && 'liberaEm' in row && validDate(row.liberaEm);

const validRelease = (row: unknown): row is EadExamHistory =>
  validEnrollment(row) && 'liberadoEm' in row && validDate(row.liberadoEm)
    && 'liberadoPor' in row && (row.liberadoPor === null || typeof row.liberadoPor === 'string')
    && 'justificativa' in row && typeof row.justificativa === 'string';

async function listExams<T>(
  procedure: 'secretaria_listar_provas_ead_em_carencia' | 'secretaria_historico_liberacoes_provas_ead',
  validate: (row: unknown) => row is T,
  poloId: string,
  search: string,
  page: number,
  signal: AbortSignal,
): Promise<ExamPage<T>> {
  const { data, error } = await supabase.rpc(procedure, {
    p_polo_id: poloId,
    p_busca: search,
    p_pagina: page,
  }).abortSignal(signal);
  if (error) throw error;
  if (!data || !Array.isArray(data.items) || !data.items.every(validate)
    || !Number.isSafeInteger(data.total) || data.total < 0
    || !Number.isSafeInteger(data.page) || data.page < 1
    || !Number.isSafeInteger(data.pageSize) || data.pageSize < 1) {
    throw new Error('O servidor retornou uma lista de provas incompleta.');
  }
  return data;
}

export const listEadExamsInWait = (poloId: string, search: string, page: number, signal: AbortSignal) =>
  listExams('secretaria_listar_provas_ead_em_carencia', validWait, poloId, search, page, signal);

export const listEadExamHistory = (poloId: string, search: string, page: number, signal: AbortSignal) =>
  listExams('secretaria_historico_liberacoes_provas_ead', validRelease, poloId, search, page, signal);

export async function releaseEadExamEarly(
  poloId: string,
  matriculaId: string,
  reason: string,
): Promise<EarlyEadExamRelease> {
  const { data, error } = await supabase.rpc('secretaria_liberar_prova_ead_antecipada', {
    p_polo_id: poloId,
    p_matricula_id: matriculaId,
    p_motivo: reason,
  });
  if (error) throw error;
  if (data?.matriculaId !== matriculaId || !validDate(data.liberadoEm)) {
    throw new Error('O servidor não confirmou a liberação da prova.');
  }
  return data;
}
