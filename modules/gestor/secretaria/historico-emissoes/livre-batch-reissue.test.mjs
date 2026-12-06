import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { build } = require('esbuild');
const { PDFDocument, PDFArray, decodePDFRawStream } = require('pdf-lib');
const corePath = fileURLToPath(new URL('./livre-batch-reissue.ts', import.meta.url));
const bundled = await build({
  stdin: { contents: await readFile(corePath, 'utf8'), loader: 'ts', resolveDir: dirname(corePath) },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const { runLivreReissues, loadLivreBatchSelection, mergeLivreReissuePdfs } = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`
);

const poloId = 'polo-livre-teste';
const issuedAt = '2026-11-30T12:00:00Z';
const reissuedAt = '2026-12-06T13:00:00Z';

const makeEmission = (tag, changes = {}) => ({
  id: `doc-${tag}`,
  identidade: `identidade-${tag}`,
  codigo: `CERT-LIV-TESTE-${tag}`,
  documento: 'certificado_livre',
  matricula_id: `matricula-${tag}`,
  aluno_id: `aluno-${tag}`,
  polo_id: poloId,
  periodo_referencia: null,
  referencia_externa: null,
  status: 'ATIVO',
  emitido_em: issuedAt,
  ultima_emissao_em: issuedAt,
  validade_ate: null,
  revogado_em: null,
  emitido_por: null,
  quantidade_emissoes: 1,
  validacao_publica: true,
  dados_emissao: { livreCurriculum: { version: 1, totalHours: 40 } },
  ...changes,
});

const printableDocument = await PDFDocument.create();
printableDocument.addPage([740, 480]).drawText('CERTIFICADO DE TESTE', { x: 26, y: 37 });
const printableBytes = await printableDocument.save();
const printablePdf = () => new Blob([printableBytes], { type: 'application/pdf' });
const preparedIssue = (item, changes = {}) => ({
  code: item.codigo,
  type: item.documento,
  issuedAt,
  policyVersion: 1,
  issueCount: item.quantidade_emissoes + 1,
  lastIssuedAt: reissuedAt,
  expiresAt: null,
  validationPublic: item.validacao_publica,
  ...changes,
});

function fixture(items, overrides = {}) {
  const steps = [];
  const successes = [];
  const failures = [];
  const progress = [];
  const ctrl = new AbortController();
  const keys = new Map();
  const requests = new Map();
  const byCode = new Map(items.map(item => [item.codigo, item]));
  const deps = {
    poloId,
    signal: ctrl.signal,
    getRequest(item) {
      steps.push(['request', item.id]);
      if (!keys.has(item.id)) keys.set(item.id, `reissue-key-${keys.size + 1}`);
      const request = {
        type: item.documento,
        enrollmentId: item.matricula_id,
        idempotencyKey: keys.get(item.id),
      };
      requests.set(request.idempotencyKey, item);
      return request;
    },
    async prepare(request) {
      const item = requests.get(request.idempotencyKey);
      steps.push(['prepare', item.id]);
      return preparedIssue(item);
    },
    async loadEmission(code) {
      const item = byCode.get(code);
      assert.ok(item, 'o backend deve ser consultado pelo código de uma emissão selecionada');
      steps.push(['read', item.id]);
      return { ...item };
    },
    async loadPreview(item) {
      steps.push(['preview', item.id]);
      return { template: { id: 'certificado_livre' }, certificate: null, watermark: null, polo: null, academicData: null };
    },
    async buildPdf(item) {
      steps.push(['pdf', item.id]);
      return printablePdf();
    },
    async confirm(request) {
      const item = requests.get(request.idempotencyKey);
      steps.push(['confirm', item.id]);
      return preparedIssue(item);
    },
    onSuccess(item, blob) {
      successes.push({ id: item.id, blob });
      steps.push(['success', item.id]);
    },
    onFailure(item, error) {
      failures.push({ id: item.id, error });
      steps.push(['failure', item.id]);
    },
    onProgress(processed) { progress.push(processed); },
    ...overrides,
  };
  return { deps, steps, progress, successes, failures, ctrl, keys };
}

test('o lote processa na ordem, confirma após o PDF e prossegue após falha individual', async () => {
  const items = [makeEmission('A'), makeEmission('B'), makeEmission('C')];
  const f = fixture(items);
  const build = f.deps.buildPdf;
  const blobById = new Map();
  f.deps.buildPdf = async (item, preview) => {
    const blob = await build(item, preview);
    if (item.id === 'doc-B') throw new Error('O QR do certificado ainda não foi carregado.');
    blobById.set(item.id, blob);
    return blob;
  };

  await runLivreReissues(items, f.deps);

  assert.deepEqual(f.steps, [
    ['request', 'doc-A'], ['prepare', 'doc-A'], ['read', 'doc-A'], ['preview', 'doc-A'],
    ['pdf', 'doc-A'], ['confirm', 'doc-A'], ['success', 'doc-A'],
    ['request', 'doc-B'], ['prepare', 'doc-B'], ['read', 'doc-B'], ['preview', 'doc-B'],
    ['pdf', 'doc-B'], ['failure', 'doc-B'],
    ['request', 'doc-C'], ['prepare', 'doc-C'], ['read', 'doc-C'], ['preview', 'doc-C'],
    ['pdf', 'doc-C'], ['confirm', 'doc-C'], ['success', 'doc-C'],
  ]);
  assert.deepEqual(f.progress, [1, 2, 3]);
  assert.equal(f.failures[0].id, 'doc-B');
  assert.match(String(f.failures[0].error), /QR/);
  assert.deepEqual(f.successes.map(({ id }) => id), ['doc-A', 'doc-C']);
  for (const { id, blob } of f.successes) assert.equal(blob, blobById.get(id));
});

test('o lote não tenta reemitir registros de outra modalidade, outro polo ou revogados', async () => {
  const items = [
    makeEmission('OUTRO-TIPO', { documento: 'certificado_ead' }),
    makeEmission('OUTRO-POLO', { polo_id: 'polo-diferente' }),
    makeEmission('REVOGADO', { status: 'REVOGADO' }),
  ];
  const f = fixture(items);
  await runLivreReissues(items, f.deps);

  assert.deepEqual(f.failures.map(record => record.id), items.map(item => item.id));
  assert.deepEqual(f.steps.map(([step]) => step), ['failure', 'failure', 'failure']);
  assert.deepEqual(f.successes, []);
});

test('a divergência de código impede confirmação e entrega do PDF', async () => {
  const original = makeEmission('CODIGO');
  const f = fixture([original]);
  const prepare = f.deps.prepare;
  f.deps.prepare = async request => ({
    ...await prepare(request),
    code: 'CERT-LIV-TESTE-OUTRO-CODIGO',
  });
  f.deps.loadEmission = async (code) => {
    f.steps.push(['read', original.id]);
    return makeEmission('CODIGO', { codigo: code });
  };

  await runLivreReissues([original], f.deps);

  assert.deepEqual(f.failures.map(record => record.id), [original.id]);
  assert.deepEqual(f.successes, []);
  assert.equal(f.steps.some(([step]) => ['preview', 'pdf', 'confirm'].includes(step)), false);
});

test('a consulta canônica protege identidade e escopo mesmo quando o código coincide', async () => {
  const alterations = [
    { id: 'documento-inconsistente' },
    { aluno_id: 'aluno-inconsistente' },
    { matricula_id: 'matricula-inconsistente' },
    { polo_id: 'polo-inconsistente' },
    { documento: 'certificado_ead' },
    { status: 'REVOGADO' },
    { codigo: 'CERT-LIV-TESTE-DIFERENTE' },
  ];
  for (const changes of alterations) {
    const item = makeEmission('ESCOPO');
    const f = fixture([item]);
    const load = f.deps.loadEmission;
    f.deps.loadEmission = async code => ({ ...await load(code), ...changes });

    await runLivreReissues([item], f.deps);

    assert.deepEqual(f.failures.map(record => record.id), [item.id]);
    assert.equal(f.steps.some(([step]) => ['preview', 'pdf', 'confirm'].includes(step)), false);
    assert.deepEqual(f.successes, []);
  }
});

test('a preparação não confirma um PDF vazio e não entrega um retorno divergente', async () => {
  const items = [makeEmission('VAZIO'), makeEmission('DIVERGENTE')];
  const f = fixture(items);
  const build = f.deps.buildPdf;
  f.deps.buildPdf = async (item, preview) => item.id === 'doc-VAZIO'
    ? new Blob([], { type: 'application/pdf' }) : build(item, preview);
  const confirm = f.deps.confirm;
  f.deps.confirm = async request => ({ ...await confirm(request), issueCount: 3 });

  await runLivreReissues(items, f.deps);

  assert.deepEqual(f.failures.map(record => record.id), items.map(item => item.id));
  assert.deepEqual(f.steps.filter(([step]) => step === 'confirm'), [['confirm', 'doc-DIVERGENTE']]);
  assert.deepEqual(f.successes, []);
});

test('o cancelamento durante a composição impede confirmação e não começa o próximo item', async () => {
  const items = [makeEmission('PRIMEIRO'), makeEmission('CANCELADO'), makeEmission('DEPOIS')];
  const f = fixture(items);
  const build = f.deps.buildPdf;
  f.deps.buildPdf = async (item, preview) => {
    const blob = await build(item, preview);
    if (item.id === 'doc-CANCELADO') f.ctrl.abort();
    return blob;
  };

  try {
    await runLivreReissues(items, f.deps);
  } catch (error) {
    assert.equal(error.name, 'AbortError');
  }

  assert.deepEqual(f.successes.map(({ id }) => id), ['doc-PRIMEIRO']);
  assert.deepEqual(f.steps.filter(([step]) => step === 'confirm'), [['confirm', 'doc-PRIMEIRO']]);
  assert.equal(f.steps.some(([, id]) => id === 'doc-DEPOIS'), false);
});

test('a nova tentativa usa a mesma chave quando a confirmação pode ter sido gravada', async () => {
  const item = makeEmission('IDEMPOTENCIA');
  const f = fixture([item]);
  const prepareKeys = [];
  const confirmedKeys = new Set();
  let committedCount = 0;
  const prepare = f.deps.prepare;
  const confirm = f.deps.confirm;
  f.deps.prepare = async request => {
    prepareKeys.push(request.idempotencyKey);
    return prepare(request);
  };
  f.deps.confirm = async request => {
    const issue = await confirm(request);
    if (!confirmedKeys.has(request.idempotencyKey)) {
      confirmedKeys.add(request.idempotencyKey);
      committedCount += 1;
      throw new Error('Resposta de confirmação perdida após gravação.');
    }
    return issue;
  };

  await runLivreReissues([item], f.deps);
  await runLivreReissues([item], f.deps);

  assert.equal(prepareKeys.length, 2);
  assert.equal(prepareKeys[0], prepareKeys[1]);
  assert.equal(committedCount, 1);
  assert.deepEqual(f.failures.map(({ id }) => id), [item.id]);
  assert.deepEqual(f.successes.map(({ id }) => id), [item.id]);
});

test('selecionar todos mantém ordem entre páginas e rejeita resultados que mudaram', async () => {
  const all = Array.from({ length: 103 }, (_, index) => makeEmission(String(index + 1)));
  const load = async (page, size) => ({
    emissions: all.slice((page - 1) * size, page * size),
    total: all.length,
  });
  const calls = [];
  const signal = new AbortController().signal;
  const selected = await loadLivreBatchSelection(async (page, size) => {
    calls.push(page);
    return load(page, size);
  }, poloId, signal);

  assert.deepEqual(calls, [1, 2]);
  assert.deepEqual(selected.map(item => item.id), all.map(item => item.id));
  await assert.rejects(loadLivreBatchSelection(async (page, size) => {
    const result = await load(page, size);
    return page === 1 ? result : { ...result, emissions: [all[0], ...result.emissions.slice(1)] };
  }, poloId, signal), /resultado mudou/i);
});

async function nativePdf(pages) {
  const pdf = await PDFDocument.create();
  for (const source of pages) {
    const page = pdf.addPage(source.size);
    page.drawText(source.label, { x: 26, y: 37, size: 12 });
  }
  return new Blob([await pdf.save()], { type: 'application/pdf' });
}

test('juntar os PDFs preserva a página, o texto nativo e a ordem dos documentos', async () => {
  const first = [{ size: [740, 480], label: 'FRENTE-A' }, { size: [740, 480], label: 'VERSO-A' }];
  const second = [{ size: [820, 560], label: 'FRENTE-B' }];
  const entries = await Promise.all([nativePdf(first), nativePdf(second)]);
  const merged = await mergeLivreReissuePdfs(entries);

  assert.equal(await mergeLivreReissuePdfs(entries.slice(0, 1)), entries[0]);
  assert.equal(merged.type, 'application/pdf');
  const pdf = await PDFDocument.load(await merged.arrayBuffer());
  const pages = pdf.getPages();
  assert.equal(pages.length, 3);
  for (const [index, source] of [...first, ...second].entries()) {
    const page = pages[index];
    assert.deepEqual(page.getSize(), { width: source.size[0], height: source.size[1] });
    const contents = page.node.Contents();
    assert.ok(contents instanceof PDFArray);
    const stream = pdf.context.lookup(contents.get(0));
    const operators = Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1');
    assert.match(operators, /\bBT\b/);
    assert.match(operators, /\bTj\b/);
    assert.ok(operators.toLowerCase().includes(Buffer.from(source.label).toString('hex')));
  }
});
