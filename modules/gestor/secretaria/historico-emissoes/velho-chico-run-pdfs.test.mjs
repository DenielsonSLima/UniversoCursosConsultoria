import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('a preparação de PDFs da corrida nunca depende de uma ação no Histórico de Emissões', async () => {
  const history = await read('./components/LivreHistoryBatch.tsx');
  assert.doesNotMatch(history, /Preparar PDFs da Velho Chico Run|list_velho_chico_run_certificates_to_publish/);
  assert.match(history, /Emitir segundas vias em lote/);
});

test('a geração automática usa a grade da emissão e o compositor oficial', async () => {
  const renderer = await read('../certificados/server-render/race-certificate-renderer.tsx');
  assert.match(renderer, /<CertificadoPreview\b/);
  assert.match(renderer, /livreCurriculumSnapshot=\{livreCurriculum\}/);
  assert.match(renderer, /buildEadCertificatePdf\(host,/);
});
