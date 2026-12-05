import type { CertificadoAcademico, LivreCertificateCurriculum } from '../certificados.types';

export const INVALID_LIVRE_CERTIFICATE_CURRICULUM =
  'O conteúdo programático registrado para este certificado é inválido.';
export const MISSING_LIVRE_CERTIFICATE_CURRICULUM_BLOCK =
  'O modelo de Cursos Livres precisa de um bloco de grade curricular visível no verso.';

export const hasLivreCertificateCurriculum = (certificate: CertificadoAcademico | null): boolean =>
  certificate?.modalidade === 'LIVRE' && certificate.metadados?.livreCurriculum != null;

export const getLivreCertificateCurriculum = (
  snapshot: unknown,
  courseId: string,
): LivreCertificateCurriculum | null => {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const value = snapshot as LivreCertificateCurriculum;
  if (value.version !== 1 || !courseId || value.courseId !== courseId
    || typeof value.fingerprint !== 'string' || !value.fingerprint.trim()
    || !Number.isFinite(value.totalHours) || value.totalHours <= 0
    || !Array.isArray(value.rows) || !value.rows.length) return null;
  if (value.rows.some((row, index) => !row || row.encontro !== index + 1
    || typeof row.titulo !== 'string' || !row.titulo.trim()
    || !Number.isFinite(row.cargaHoraria) || row.cargaHoraria <= 0)) return null;

  const rowHours = value.rows.reduce((total, row) => total + row.cargaHoraria, 0);
  return Math.abs(rowHours - value.totalHours) < 0.00001 ? value : null;
};

export const isLivreCurriculumTableBlock = (block: {
  type?: string;
  page?: string;
  visible?: boolean;
  content?: string;
}): boolean => (
  block.type === 'table'
  && block.page === 'verso'
  && Boolean(block.visible && typeof block.content === 'string'
    && block.content.includes('{{grade_curricular}}'))
);

export const selectLivreCertificateModel = <T extends { id?: string; tipoCurso?: string }>(
  models: T[],
): T | undefined => (
  models.find(model => model.id === 'certificado_livre')
  || models.find(model => model.tipoCurso === 'Cursos Livres')
);
