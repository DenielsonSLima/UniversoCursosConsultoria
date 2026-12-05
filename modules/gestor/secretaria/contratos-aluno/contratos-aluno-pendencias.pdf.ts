import type { jsPDF } from 'jspdf';
import { downloadPdfBlob } from '../../../shared/pdf/download-pdf-blob.ts';
import type { ContratoAlunoGuardianPending } from './types/contratos-aluno.types.ts';

const REPORT_TITLE = 'Alunos menores com responsável legal pendente';
const REPORT_INSTRUCTION = 'Cadastre o nome e o CPF do responsável legal para emitir os contratos pendentes.';
const REPORT_FILENAME = 'contratos-aluno-pendencias-de-responsaveis';
const FONT_FILE = 'Inter-Regular.ttf';
const BODY_FONT = 'Inter';
const MARGIN = 16;
const LINE_HEIGHT = 4.6;
const ROW_PADDING = 4;
const FIRST_ROW_Y = 50;
const COLUMNS = [
  { label: 'Aluno', x: 16, width: 63 },
  { label: 'Matrícula', x: 79, width: 31 },
  { label: 'Turma', x: 110, width: 38 },
  { label: 'Curso', x: 148, width: 46 },
];

class UnsupportedReportCharacters extends Error {}

const getCountLabel = (count: number) => count === 1 ? '1 matrícula pendente' : `${count} matrículas pendentes`;

const getReportRows = (pending: readonly ContratoAlunoGuardianPending[]) => pending.map(({
  alunoNome,
  matriculaCodigo,
  turma,
  curso,
}) => [alunoNome, matriculaCodigo, turma, curso].map((value) => (
  (value ?? '').normalize('NFC').replace(/\s+/gu, ' ').trim() || '-'
)));

const setBodyFont = (pdf: jsPDF) => {
  pdf.setFont(BODY_FONT, 'normal').setFontSize(10).setTextColor('#1e293b');
};

const installReportFont = async (pdf: jsPDF, suppliedFont?: Uint8Array) => {
  let bytes = suppliedFont;
  if (!bytes) {
    const response = await fetch(`/fonts/${FONT_FILE}`);
    if (!response.ok) throw new Error('Não foi possível carregar a fonte do relatório.');
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  if (!bytes.length) throw new Error('A fonte do relatório está vazia.');

  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  pdf.addFileToVFS(FONT_FILE, btoa(binary));
  pdf.addFont(FONT_FILE, BODY_FONT, 'normal');
  setBodyFont(pdf);
};

const assertFontCoverage = (pdf: jsPDF, rows: readonly string[][]) => {
  const font = pdf.getFont().metadata as { characterToGlyph?: (codePoint: number) => number } | undefined;
  if (!font?.characterToGlyph) throw new Error('Não foi possível validar a fonte do relatório.');

  for (const row of rows) {
    for (const cell of row) {
      for (const character of cell) {
        const codePoint = character.codePointAt(0)!;
        if (codePoint > 0xffff || !font.characterToGlyph(codePoint)) {
          throw new UnsupportedReportCharacters('A fonte do PDF não cobre todos os caracteres da lista.');
        }
      }
    }
  }
};

const drawHeading = (pdf: jsPDF, count: number) => {
  pdf.setFont('helvetica', 'bold').setFontSize(17).setTextColor('#001a33');
  pdf.text(REPORT_TITLE, MARGIN, 22);
  pdf.setFont('helvetica', 'normal').setFontSize(10).setTextColor('#334155');
  pdf.text(REPORT_INSTRUCTION, MARGIN, 30);
  pdf.text(getCountLabel(count), MARGIN, 36);

  pdf.setFillColor('#eaf1f8').rect(MARGIN, 42, 178, 8, 'F');
  pdf.setFont('helvetica', 'bold').setFontSize(10).setTextColor('#001a33');
  COLUMNS.forEach(({ label, x }) => pdf.text(label, x + 2, 47.2));
  setBodyFont(pdf);

  return FIRST_ROW_Y;
};

export const createContratosAlunoPendenciasPdf = async (
  pending: readonly ContratoAlunoGuardianPending[],
  fontData?: Uint8Array,
) => {
  if (!pending.length) throw new Error('Nenhuma pendência de responsável legal para exportar.');

  const rows = getReportRows(pending);
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true, putOnlyUsedFonts: true });
  pdf.setProperties({ title: REPORT_TITLE, subject: 'Pendências de emissão de contratos de aluno' });
  await installReportFont(pdf, fontData);
  assertFontCoverage(pdf, rows);

  const pageHeight = pdf.internal.pageSize.getHeight();
  const bottom = pageHeight - 20;
  const availableLines = (top: number) => Math.floor((bottom - top - ROW_PADDING) / LINE_HEIGHT);
  const linesPerPage = availableLines(FIRST_ROW_Y);
  const nextPage = () => {
    pdf.addPage();
    return drawHeading(pdf, pending.length);
  };
  let y = drawHeading(pdf, pending.length);

  for (const row of rows) {
    const cells = COLUMNS.map(({ width }, index) => pdf.splitTextToSize(row[index], width - 4) as string[]);
    const lineCount = Math.max(...cells.map((lines) => lines.length));
    const remaining = availableLines(y);
    if (remaining < 1 || (lineCount > remaining && lineCount <= linesPerPage)) y = nextPage();

    for (let offset = 0; offset < lineCount;) {
      if (offset > 0) {
        y = nextPage();
        pdf.setFontSize(9).text('Continuação da linha anterior', MARGIN + 2, y + 4.5);
        pdf.setFontSize(10);
        y += 6;
      }

      const linesHere = Math.min(lineCount - offset, availableLines(y));
      cells.forEach((lines, index) => {
        const x = COLUMNS[index].x + 2;
        lines.slice(offset, offset + linesHere).forEach((line, lineIndex) => {
          pdf.text(line, x, y + 4.7 + lineIndex * LINE_HEIGHT);
        });
      });
      y += linesHere * LINE_HEIGHT + ROW_PADDING;
      offset += linesHere;
      pdf.setDrawColor('#cbd5e1').setLineWidth(0.2).line(MARGIN, y, 194, y);
    }
  }

  const pageCount = pdf.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    pdf.setPage(page).setFont('helvetica', 'normal').setTextColor('#475569').setFontSize(9);
    pdf.text(`Página ${page} de ${pageCount}`, 194, pageHeight - 12, { align: 'right' });
  }

  return { blob: pdf.output('blob'), fileName: `${REPORT_FILENAME}.pdf` };
};

export const createContratosAlunoPendenciasFile = async (
  pending: readonly ContratoAlunoGuardianPending[],
  fontData?: Uint8Array,
) => {
  try {
    return await createContratosAlunoPendenciasPdf(pending, fontData);
  } catch (error) {
    if (!(error instanceof UnsupportedReportCharacters)) throw error;

    const rows = getReportRows(pending).map(([name, enrollment, className, course]) => (
      `${name}\nMatrícula: ${enrollment} | Turma: ${className} | Curso: ${course}`
    ));
    const text = [REPORT_TITLE, REPORT_INSTRUCTION, getCountLabel(pending.length), '', rows.join('\n\n')].join('\n');
    return { blob: new Blob(['\uFEFF', text], { type: 'text/plain;charset=utf-8' }), fileName: `${REPORT_FILENAME}.txt` };
  }
};

const downloadTextBlob = (blob: Blob, fileName: string) => {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  }
};

export const downloadContratosAlunoPendenciasFile = async (
  pending: readonly ContratoAlunoGuardianPending[],
  signal?: AbortSignal,
) => {
  if (signal?.aborted) return null;
  const { blob, fileName } = await createContratosAlunoPendenciasFile(pending);
  if (signal?.aborted) return null;
  if (blob.type === 'application/pdf') {
    downloadPdfBlob(blob, fileName);
    return 'pdf';
  }
  downloadTextBlob(blob, fileName);
  return 'txt';
};
