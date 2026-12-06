const LIVRE_PUBLIC_FIELDS = [
  'maskedStudentCpf',
  'academicPeriodStart',
  'academicPeriodEnd',
  'academicWorkloadHours',
] as const;

const livrePublicFields = new Set<unknown>(LIVRE_PUBLIC_FIELDS);
const MASKED_CPF = /^\*{3}\.\*{3}\.\*{3}-[0-9]{2}$/u;
const CIVIL_DATE = /^\d{4}-\d{2}-\d{2}$/u;
const NAME_TEXT = /^[\p{L}][\p{L}\p{M} .'’\p{Pd}]*$/u;
const MAX_INTEGER_HOURS = 2_147_483_647;

export interface LivrePublicValidation {
  studentName: string | null;
  maskedStudentCpf: string | null;
  academicPeriod: { start: string; end: string } | null;
  academicWorkloadHours: number | null;
}

export const isLivrePublicValidationField = (field: unknown): boolean =>
  livrePublicFields.has(field);

const readStudentName = (value: unknown): string | null => {
  if (typeof value !== 'string' || /[\p{Cc}\p{Cf}]/u.test(value)) return null;
  const name = value.trim();
  return name.length <= 240 && NAME_TEXT.test(name) ? name : null;
};

const readAcademicPeriod = (
  start: unknown,
  end: unknown,
  formatCivilDate: (date: string) => string | null,
): LivrePublicValidation['academicPeriod'] => {
  if (typeof start !== 'string' || typeof end !== 'string'
    || !CIVIL_DATE.test(start) || !CIVIL_DATE.test(end) || start > end) return null;
  const formattedStart = formatCivilDate(start);
  const formattedEnd = formatCivilDate(end);
  return formattedStart && formattedEnd ? { start: formattedStart, end: formattedEnd } : null;
};

/** Campos de saída da RPC pública. O cadastro e os valores legados não são fontes deste perfil. */
export const readLivrePublicValidation = (
  record: Record<string, unknown>,
  fields: readonly unknown[],
  formatCivilDate: (date: string) => string | null,
): LivrePublicValidation => ({
  studentName: fields.includes('studentName') ? readStudentName(record.studentName) : null,
  maskedStudentCpf: fields.includes('maskedStudentCpf')
    && typeof record.maskedStudentCpf === 'string' && MASKED_CPF.test(record.maskedStudentCpf)
    ? record.maskedStudentCpf : null,
  academicPeriod: fields.includes('academicPeriodStart') && fields.includes('academicPeriodEnd')
    ? readAcademicPeriod(record.academicPeriodStart, record.academicPeriodEnd, formatCivilDate)
    : null,
  academicWorkloadHours: fields.includes('academicWorkloadHours')
    && typeof record.academicWorkloadHours === 'number'
    && Number.isInteger(record.academicWorkloadHours)
    && record.academicWorkloadHours > 0 && record.academicWorkloadHours <= MAX_INTEGER_HOURS
    ? record.academicWorkloadHours : null,
});
