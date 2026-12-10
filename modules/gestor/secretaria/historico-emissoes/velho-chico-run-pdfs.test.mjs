import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { PDFDocument } from 'pdf-lib';

const bundled = await build({
  entryPoints: [fileURLToPath(new URL('./velho-chico-run-pdfs.ts', import.meta.url))],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  plugins: [{
    name: 'supabase-fixture',
    setup(plugin) {
      plugin.onResolve({ filter: /\/lib\/supabase$/ }, () => ({ path: 'supabase', namespace: 'fixture' }));
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
        contents: 'export const supabase = globalThis.raceCertificateSupabaseFixture;',
      }));
    },
  }],
});

const output = [];
const published = new Set();
const items = [
  { code: 'CERT-LIV-FIXTURE-A', object_name: 'event/fixture-a.pdf' },
  { code: 'CERT-LIV-FIXTURE-B', object_name: 'event/fixture-b.pdf' },
];
globalThis.raceCertificateSupabaseFixture = {
  rpc(name) {
    assert.equal(name, 'list_velho_chico_run_certificates_to_publish');
    return {
      abortSignal(signal) {
        signal.throwIfAborted();
        return { data: items.filter(item => !published.has(item.object_name)), error: null };
      },
    };
  },
  storage: {
    from(bucket) {
      assert.equal(bucket, 'velho-chico-run-certificates');
      return {
        upload(objectName, blob, options) {
          if (published.has(objectName)) return { error: { status: 409 } };
          published.add(objectName);
          output.push({ objectName, blob, options });
          return { error: null };
        },
      };
    },
  },
};
const {
  listPendingRacePdfs, materializeRacePdfs, storeRacePdf, VELHO_CHICO_RUN_POLO_ID,
} = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);

const document = await PDFDocument.create();
document.addPage().drawText('CERTIFICADO DE TESTE');
const pdf = new Blob([await document.save()], { type: 'application/pdf' });
const validEmission = code => ({
  codigo: code,
  documento: 'certificado_livre',
  polo_id: VELHO_CHICO_RUN_POLO_ID,
  status: 'ATIVO',
  aluno_id: 'fixture-student',
  matricula_id: 'fixture-enrollment',
  dados_emissao: { livreCurriculum: { version: 1 } },
});
const validPreview = emission => ({
  template: { id: 'certificado_livre' },
  certificate: {
    codigo_validacao: emission.codigo,
    modalidade: 'LIVRE',
    status: 'FINALIZADO',
    polo_id: emission.polo_id,
    turma_id: '9fbba3d0-1e2b-4df9-a4de-4cf85502a00b',
    aluno_id: emission.aluno_id,
    matricula_id: emission.matricula_id,
  },
});

function fixture(overrides = {}) {
  const progress = [];
  return {
    progress,
    deps: {
      signal: new AbortController().signal,
      loadEmission: async code => validEmission(code),
      loadPreview: async emission => validPreview(emission),
      buildPdf: async () => pdf,
      upload: storeRacePdf,
      onProgress: state => progress.push(state),
      ...overrides,
    },
  };
}

test('prepares issued PDFs one at a time and resumes without replacing stored documents', async () => {
  const first = fixture({
    buildPdf: async emission => {
      if (emission.codigo === items[1].code) throw new Error('Synthetic compositor failure');
      return pdf;
    },
  });
  await materializeRacePdfs(await listPendingRacePdfs(first.deps.signal), first.deps);
  assert.deepEqual(first.progress.at(-1), { total: 2, prepared: 1, alreadyStored: 0, failed: 1 });
  assert.deepEqual(await listPendingRacePdfs(first.deps.signal), [items[1]]);
  assert.equal(output[0].blob, pdf);
  assert.deepEqual(output[0].options, { contentType: 'application/pdf', cacheControl: '0', upsert: false });

  const next = fixture();
  await materializeRacePdfs(await listPendingRacePdfs(next.deps.signal), next.deps);
  assert.deepEqual(next.progress.at(-1), { total: 1, prepared: 1, alreadyStored: 0, failed: 0 });
  assert.deepEqual(await listPendingRacePdfs(next.deps.signal), []);
  assert.equal(await storeRacePdf(items[1].object_name, pdf), 'existing');
  assert.equal(output.length, 2);
});

test('refuses a certificate from a different class before rendering', async () => {
  let rendered = false;
  const { deps, progress } = fixture({
    loadPreview: async emission => {
      const preview = validPreview(emission);
      preview.certificate.turma_id = 'other-class';
      return preview;
    },
    buildPdf: async () => {
      rendered = true;
      return pdf;
    },
  });
  await materializeRacePdfs([items[0]], deps);
  assert.equal(rendered, false);
  assert.deepEqual(progress.at(-1), { total: 1, prepared: 0, alreadyStored: 0, failed: 1 });
});

test('does not start an upload after cancellation during rendering', async () => {
  const controller = new AbortController();
  let uploaded = false;
  const { deps } = fixture({
    signal: controller.signal,
    buildPdf: async () => {
      controller.abort();
      return pdf;
    },
    upload: async () => {
      uploaded = true;
      return 'stored';
    },
  });
  await assert.rejects(materializeRacePdfs([items[0]], deps), { name: 'AbortError' });
  assert.equal(uploaded, false);
});
