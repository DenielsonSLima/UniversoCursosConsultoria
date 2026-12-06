import { formatCpf } from '../../../../../lib/documentFormatters';
import { prepareStudentIdentityTemplate } from '../../../../shared/utils/student-document-presentation';
import { getDocumentValidationUrl } from '../../../../shared/document-validation/document-validation.url';
import { resolveStudentIdentityDocument } from '../../../../shared/utils/studentIdentityDocument';
import { upgradeEadCertificatePeriodText } from '../../../cadastros/modelos-documentos/diploma/components/diploma-preview.model';
import { CertificadoAcademico } from '../certificados.types';
import { curriculumTextToHtml, escapeCurriculumHtml, getCertificateCurriculumText, getEadCertificateCurriculum } from './ead-certificate-curriculum';
import { buildEadCertificateIdentityVars, prepareEadCertificateIdentityTemplate } from './ead-certificate-identity';

const formatCertificateDate = (date?: string | null) =>
  date ? new Date(date.includes('T') ? date : `${date}T12:00:00`).toLocaleDateString('pt-BR') : '';

const formatEadIssueDate = (date?: string | null, long = false) =>
  date ? new Date(date).toLocaleDateString('pt-BR', {
    timeZone: 'America/Maceio',
    ...(long ? { day: 'numeric', month: 'long', year: 'numeric' } as const : {}),
  }) : '';

const enrollmentDayInSergipe = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Maceio',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export const getEadScheduledPeriod = (enrollmentDate: string | null) => {
  if (!enrollmentDate) return null;
  const enrollment = new Date(enrollmentDate);
  if (!Number.isFinite(enrollment.getTime())) return null;
  const startDay = /^\d{4}-\d{2}-\d{2}$/.test(enrollmentDate)
    ? enrollmentDate : enrollmentDayInSergipe.format(enrollment);
  const end = new Date(`${startDay}T00:00:00Z`);
  if (end.toISOString().slice(0, 10) !== startDay) return null;
  end.setUTCDate(end.getUTCDate() + 7);
  return {
    enrollmentDate: formatCertificateDate(startDay),
    scheduledEndDate: formatCertificateDate(end.toISOString().slice(0, 10)),
  };
};

const readEadStudyStart = (certificate: CertificadoAcademico): string | null => {
  const period = certificate.metadados?.eadStudyPeriod;
  if (!period || typeof period !== 'object' || Array.isArray(period)) return null;
  const { startedOn, completedOn, source } = period as Record<string, unknown>;
  if (source !== 'VERIFIED_STUDY_ACTIVITY' && source !== 'DOCUMENTARY_CORRECTION') return null;
  if (typeof startedOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(startedOn)
    || completedOn !== certificate.data_conclusao || startedOn > certificate.data_conclusao) return null;
  return startedOn;
};

const readLivreAcademicStart = (certificate: CertificadoAcademico): string | null => {
  if (certificate.metadados?.origem !== 'EVIDENCIA_ADMINISTRATIVA_CURSO_LIVRE') return null;
  const period = certificate.metadados.livreAcademicPeriod;
  if (!period || typeof period !== 'object' || Array.isArray(period)) {
    throw new Error('O período acadêmico do certificado Livre está indisponível.');
  }
  const { startedOn, completedOn } = period as Record<string, unknown>;
  if (typeof startedOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(startedOn)
    || completedOn !== certificate.data_conclusao || startedOn > certificate.data_conclusao) {
    throw new Error('O período acadêmico do certificado Livre é inconsistente.');
  }
  return startedOn;
};

const formatCertificateDateLong = (date?: string | null) =>
  date
    ? new Date(date.includes('T') ? date : `${date}T12:00:00`).toLocaleDateString('pt-BR', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      })
    : '';

const highlightApprovalStatus = (html: string) =>
  String(html || '').replace(
    /\s*-\s*Aprovado\b/gi,
    '<br /><br /><span style="display:inline-block;padding:4px 12px;border-radius:999px;background:#001a33;color:#ffffff;font-weight:900;letter-spacing:0.12em;text-transform:uppercase;">APROVADO</span>',
  );

const getTechnicalCourseTitle = (courseName?: string | null) => {
  const normalized = String(courseName || '').trim();
  if (!normalized) return 'TÉCNICO EM __________________';
  const title = /^t[eé]cnico\s+em\s+/i.test(normalized)
    ? normalized
    : `Técnico em ${normalized}`;
  return title.toLocaleUpperCase('pt-BR');
};

const inferTechnologicalAxis = (certificado: CertificadoAcademico) => {
  const configured = certificado.curso?.ead_config?.eixo_tecnologico
    || certificado.curso?.ead_config?.eixoTecnologico;
  if (configured) return String(configured).toLocaleLowerCase('pt-BR');

  const courseContext = `${certificado.curso?.nome || ''} ${certificado.curso?.area || ''}`;
  if (/enfermagem|radiologia|sa[uú]de|odont|farm[aá]cia/i.test(courseContext)) {
    return 'ambiente e saúde';
  }

  return '________________';
};

const formatLivreCpf = (value: string): string =>
  /^\d{11}$/.test(value.trim()) ? formatCpf(value) : value;

const buildCertificateTemplateVars = (certificado: CertificadoAcademico) => {
  const isEad = certificado.modalidade === 'EAD';
  const isLivre = certificado.modalidade === 'LIVRE';
  const scheduledPeriod = isEad ? getEadScheduledPeriod(certificado.data_inscricao) : null;
  const studyStart = isEad ? readEadStudyStart(certificado) : null;
  const livreAcademicStart = isLivre ? readLivreAcademicStart(certificado) : null;
  const dataInicio = isEad
    ? formatCertificateDate(studyStart) || 'A comprovar'
    : formatCertificateDate(livreAcademicStart || certificado.data_inscricao);
  const dataFim = formatCertificateDate(certificado.data_conclusao);
  const dataFimExtenso = formatCertificateDateLong(certificado.data_conclusao);
  const identity = resolveStudentIdentityDocument(certificado.aluno);
  const cpf = certificado.aluno?.cpf_cnpj || '';
  const identityNumber = isLivre && identity.isCin ? formatLivreCpf(identity.number) : identity.number;
  const curriculum = getEadCertificateCurriculum(certificado);

  return {
    nome_aluno: certificado.aluno?.nome || '',
    cpf: isLivre ? formatLivreCpf(cpf) : cpf,
    curso_nome: certificado.curso?.nome || '',
    curso_titulo: getTechnicalCourseTitle(certificado.curso?.nome),
    carga_horaria: String(curriculum ? curriculum.totalHours ?? '' : certificado.curso?.carga_horaria || ''),
    rg: identityNumber || '________________',
    naturalidade: certificado.aluno?.naturalidade || '________________',
    data_nascimento: formatCertificateDate(certificado.aluno?.data_nascimento) || '________________',
    eixo_tecnologico: inferTechnologicalAxis(certificado),
    cidade: certificado.polo?.cidade || 'Não informado',
    uf: certificado.polo?.estado || 'Não informado',
    cidade_uf: `${certificado.polo?.cidade || 'Não informado'}/${certificado.polo?.estado || 'Não informado'}`,
    data_inicio: dataInicio,
    data_fim: dataFim,
    periodo: isEad && !studyStart ? `Início a comprovar · conclusão em ${dataFim}`
      : dataInicio && dataFim ? `${dataInicio} até ${dataFim}` : dataFim,
    ...(isEad ? {
      periodo_previsto_ead: scheduledPeriod ? `${scheduledPeriod.enrollmentDate} a ${scheduledPeriod.scheduledEndDate}` : '',
      data_emissao: formatEadIssueDate(certificado.emitido_em),
      data_emissao_extenso: formatEadIssueDate(certificado.emitido_em, true),
    } : {}),
    data_conclusao: dataFim,
    data_conclusao_extenso: dataFimExtenso || dataFim,
    grade_curricular: curriculumTextToHtml(getCertificateCurriculumText(certificado)),
    livro_registro: `Certificado Expedido N° ${certificado.certificado_numero || '____'} · Página ${certificado.pagina_livro || '____'} · Livro ${certificado.livro_registro || '____'}`,
    certificado_numero: certificado.certificado_numero || '____',
    codigo_certificado: certificado.codigo_validacao || certificado.certificado_numero || '____',
    pagina_livro: certificado.pagina_livro || '____',
    livro: certificado.livro_registro || '____',
    validacao_sistec: certificado.validacao_sistec || '________________',
    ensino_medio_estabelecimento: certificado.ensino_medio_estabelecimento || 'Não informado',
    ensino_medio_localidade_uf: certificado.ensino_medio_localidade_uf || 'Não informado',
    ensino_medio_ano_conclusao: certificado.ensino_medio_ano_conclusao || 'Não informado',
    url_validacao: getDocumentValidationUrl(certificado.codigo_validacao || ''),
  };
};

export const buildEadCertificateTemplateVars = (
  certificado: CertificadoAcademico,
  input: {
    curriculumText?: string;
    totalHours?: number | null;
    validationCode?: string;
    signatureVars?: Record<string, string>;
  } = {},
): Record<string, string> => {
  if (certificado.modalidade !== 'EAD') throw new Error('Adapter exclusivo do certificado EAD.');
  const original = buildCertificateTemplateVars(certificado);
  const code = input.validationCode ?? certificado.codigo_validacao ?? '';
  const values = {
    ...original,
    ...input.signatureVars,
    ...buildEadCertificateIdentityVars(certificado),
    grade_curricular: input.curriculumText ?? getCertificateCurriculumText(certificado),
    carga_horaria: input.totalHours === undefined ? original.carga_horaria : String(input.totalHours ?? ''),
    codigo_certificado: code,
    codigo_validacao: code,
    url_validacao: getDocumentValidationUrl(code),
  };
  return values;
};

export const prepareEadCertificateTemplate = (text: string, certificado: CertificadoAcademico): string => {
  let template = upgradeEadCertificatePeriodText(text);
  if (template.includes('{{periodo_previsto_ead}}') && !getEadScheduledPeriod(certificado.data_inscricao)) {
    template = template.replace(/(?:<br\s*\/?>)?Período previsto do curso · \{\{periodo_previsto_ead\}\}\./gi, '');
  }
  if (!readEadStudyStart(certificado)) {
    template = template.replace(/No período de \{\{data_inicio\}\} até \{\{data_fim\}\}\./gi,
      'Início a comprovar. Conclusão em {{data_fim}}.');
  }
  return prepareEadCertificateIdentityTemplate(template, certificado);
};

export const replaceEadCertificateVars = (
  text: string,
  certificado: CertificadoAcademico,
  values: Record<string, string>,
  strong = true,
): string => {
  const template = prepareEadCertificateTemplate(text, certificado);
  const configuredHtml = strong ? highlightApprovalStatus(template) : template;
  return configuredHtml.replace(/\{\{([\w]+)\}\}/g, (token, key: string) => {
    if (!Object.prototype.hasOwnProperty.call(values, key)) return token;
    if (!strong) return values[key];
    const html = key === 'grade_curricular' ? curriculumTextToHtml(values[key]) : escapeCurriculumHtml(values[key]);
    return `<strong>${html}</strong>`;
  });
};

export const parseProgrammaticRows = (content: string) => {
  const plain = String(content || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ');

  return plain
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line && !/^conte[uú]do program[aá]tico:?$/i.test(line))
    .map((line) => {
      const parts = line.split(/\s+-\s+/).map((part) => part.trim()).filter(Boolean);
      if (parts.length < 2) return null;

      return {
        nome: parts[0],
        carga: parts[1] || '',
        status: parts.slice(2).join(' - '),
      };
    })
    .filter(Boolean) as Array<{ nome: string; carga: string; status: string }>;
};

const replaceCertificateVars = (
  text: string,
  certificado: CertificadoAcademico,
  extraVars: Record<string, string>,
  strong: boolean,
) => Object.entries({ ...buildCertificateTemplateVars(certificado), ...extraVars }).reduce(
  (result, [key, value]) => result.replace(
    new RegExp(`{{${key}}}`, 'g'),
    () => strong ? `<strong>${value}</strong>` : value,
  ),
  prepareStudentIdentityTemplate(text || '', resolveStudentIdentityDocument(certificado.aluno).isCin),
);

export const replaceVars = (
  text: string,
  certificado: CertificadoAcademico,
  extraVars: Record<string, string> = {},
) => {
  const html = replaceCertificateVars(text, certificado, extraVars, true);
  return certificado.modalidade === 'EAD' && text.includes('{{grade_curricular}}')
    ? html : highlightApprovalStatus(html);
};

export const replaceVarsPlain = (
  text: string,
  certificado: CertificadoAcademico,
  extraVars: Record<string, string> = {},
) => replaceCertificateVars(text, certificado, extraVars, false);
