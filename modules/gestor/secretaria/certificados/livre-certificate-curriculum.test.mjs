import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  getLivreCertificateCurriculum,
  hasLivreCertificateCurriculum,
  isLivreCurriculumTableBlock,
  selectLivreCertificateModel,
} from './components/livre-certificate-curriculum.ts';

const snapshot = {
  version: 1,
  courseId: 'corrida-de-rua',
  fingerprint: 'fixture-sha',
  totalHours: 40,
  rows: Array.from({ length: 10 }, (_, index) => ({
    encontro: index + 1,
    titulo: `Atividade ${index + 1}`,
    cargaHoraria: 4,
  })),
};

test('consumes the ordered frozen 10 × 4 h curriculum without rebuilding the payload', () => {
  assert.equal(getLivreCertificateCurriculum(snapshot, snapshot.courseId), snapshot);
  assert.equal(getLivreCertificateCurriculum(snapshot, 'outro-curso'), null);
  assert.equal(getLivreCertificateCurriculum({ ...snapshot, totalHours: 39 }, snapshot.courseId), null);
  assert.equal(getLivreCertificateCurriculum({ ...snapshot, fingerprint: '' }, snapshot.courseId), null);
  assert.equal(getLivreCertificateCurriculum({ ...snapshot, rows: snapshot.rows.toReversed() }, snapshot.courseId), null);
});

test('uses the persisted Livre model and opts in only from a saved snapshot', () => {
  const livre = { id: 'certificado_livre', tipoCurso: 'Cursos Livres' };
  assert.equal(selectLivreCertificateModel([{ id: 'certificado_ead' }, livre]), livre);
  assert.equal(hasLivreCertificateCurriculum({ modalidade: 'LIVRE', metadados: { livreCurriculum: snapshot } }), true);
  assert.equal(hasLivreCertificateCurriculum({ modalidade: 'LIVRE', metadados: {} }), false);
  assert.equal(hasLivreCertificateCurriculum({ modalidade: 'EAD', metadados: { livreCurriculum: snapshot } }), false);

  const block = { type: 'table', page: 'verso', visible: true, content: '{{grade_curricular}}' };
  assert.equal(isLivreCurriculumTableBlock(block), true);
  assert.equal(isLivreCurriculumTableBlock({ ...block, page: 'frente' }), false);
  assert.equal(isLivreCurriculumTableBlock({ ...block, visible: false }), false);
  assert.equal(isLivreCurriculumTableBlock({ ...block, content: 'Outra tabela' }), false);
});

test('preview and second copy share the native PDF and the second copy uses the emission snapshot', async () => {
  const read = path => readFile(new URL(path, import.meta.url), 'utf8');
  const [central, pdfView, historyPage, historyPdf, historyDocument, pdf] = await Promise.all([
    read('./SecretariaCertificadosPage.tsx'),
    read('./useEadCertificatePdf.tsx'),
    read('../historico-emissoes/SecretariaHistoricoEmissoesPage.tsx'),
    read('../historico-emissoes/ead-history-pdf.ts'),
    read('../historico-emissoes/components/EmissionDocumentPages.tsx'),
    read('./ead-certificate-pdf.ts'),
  ]);
  assert.match(central, /selectLivreCertificateModel\(persistedPreviewTemplates\.models\)/);
  assert.match(central, /usesCertificatePdf \? <>{certificatePdf\.source}/);
  assert.match(pdfView, /buildEadCertificatePdf\(sourceRef\.current, title\)/);
  assert.match(pdfView, /downloadPdfBlob\(current\.blob/);
  assert.match(pdfView, /printPdfBlob\(current\.blob/);
  assert.match(historyPage, /usesCertificatePdf\(preparedEmission\)/);
  assert.match(historyPdf, /cached\?\.emissionKey === emissionKey/);
  assert.match(historyPdf, /buildEadCertificatePdf\(container, title\)/);
  assert.match(historyDocument, /livreCurriculumSnapshot=\{emission\.documento === 'certificado_livre'\s+\? emission\.dados_emissao\?\.livreCurriculum \?\? null/);
  assert.match(pdf, /validateLivreCurriculumBounds\(page, origin\)/);
});
