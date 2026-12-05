import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import test from 'node:test';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  createContratosAlunoPendenciasFile,
  createContratosAlunoPendenciasPdf,
  downloadContratosAlunoPendenciasFile,
} from './contratos-aluno-pendencias.pdf.ts';

const require = createRequire(import.meta.url);
const standardFontDataUrl = `${dirname(require.resolve('pdfjs-dist/package.json'))}/standard_fonts/`;
const inter = await readFile(new URL('../../../../public/fonts/Inter-Regular.ttf', import.meta.url));
const enrollment = {
  matriculaId: 'UUID-privado-0000',
  matriculaCodigo: 'UC-TESTE-100',
  alunoNome: 'Pessoa de Teste',
  turma: 'Turma 01',
  curso: 'Curso de Teste',
};

const extractPageText = async (blob: Blob) => {
  const task = getDocument({ data: new Uint8Array(await blob.arrayBuffer()), standardFontDataUrl });
  try {
    const document = await task.promise;
    const pages: string[] = [];
    for (let index = 1; index <= document.numPages; index += 1) {
      const page = await document.getPage(index);
      const { items } = await page.getTextContent();
      const text = items.flatMap((item) => 'str' in item ? [item.str] : []).join(' ').replace(/\s+/gu, ' ');
      assert.match(text, /Alunos menores com responsável legal pendente/u);
      assert.match(text, /Cadastre o nome e o CPF do responsável legal/u);
      assert.match(text, /Aluno Matrícula Turma Curso/u);
      assert.ok(text.includes(`Página ${index} de ${document.numPages}`));
      const { fnArray } = await page.getOperatorList();
      assert.ok(!fnArray.includes(OPS.paintImageXObject));
      assert.ok(!fnArray.includes(OPS.paintInlineImageXObject));
      pages.push(text);
    }
    return pages;
  } finally {
    await task.destroy();
  }
};

test('o relatório multipágina mantém texto selecionável e omite identificadores internos', async () => {
  const pending = Array.from({ length: 47 }, (_, index) => ({
    matriculaId: `UUID-privado-${index}`,
    matriculaCodigo: index === 0 ? '' : `UC-TESTE-${index.toString().padStart(2, '0')}`,
    alunoNome: `José da Conceição Teste ${index.toString().padStart(2, '0')}`,
    turma: 'Turma 01',
    curso: 'Curso Técnico em Administração e Gestão de Processos Educacionais',
  }));
  pending[0].alunoNome = 'Ana da Conceição e Albuquerque dos Santos Oliveira de Santana';
  pending[1].alunoNome = 'Ana Łucja Šimůnek';
  pending[2].alunoNome = 'Анастасия Ribeiro';

  const { blob, fileName } = await createContratosAlunoPendenciasFile(pending, inter);
  assert.equal(blob.type, 'application/pdf');
  assert.equal(fileName, 'contratos-aluno-pendencias-de-responsaveis.pdf');
  const pages = await extractPageText(blob);
  assert.ok(pages.length > 1);
  const text = pages.join(' ');
  pending.forEach(({ alunoNome, matriculaCodigo, matriculaId }) => {
    assert.ok(text.includes(alunoNome), alunoNome);
    if (matriculaCodigo) assert.ok(text.includes(matriculaCodigo), matriculaCodigo);
    assert.ok(!text.includes(matriculaId));
  });
  assert.ok(text.includes(pending[0].curso));
});

test('uma linha mais alta do que a página continua sem omitir o texto nem outras matrículas', async () => {
  const markers = Array.from({ length: 130 }, (_, index) => `Componente${String(index).padStart(3, '0')}`);
  const { blob } = await createContratosAlunoPendenciasPdf([
    enrollment,
    { ...enrollment, alunoNome: 'Pessoa com curso longo', curso: markers.join(' ') },
    { ...enrollment, alunoNome: 'Pessoa após a linha longa' },
  ], inter);
  const pages = await extractPageText(blob);
  assert.ok(pages.some((page) => page.includes('Continuação da linha anterior')));
  const text = pages.join(' ');
  assert.deepEqual(text.match(/Componente\d{3}/gu), markers);
  for (const name of ['Pessoa de Teste', 'Pessoa com curso longo', 'Pessoa após a linha longa']) {
    assert.ok(text.includes(name), name);
  }
});

test('caracteres que a fonte não cobre mantêm o nome integral na lista UTF-8', async () => {
  const alunoNome = 'João 李 عبد الله';
  const { blob, fileName } = await createContratosAlunoPendenciasFile([
    enrollment,
    { ...enrollment, alunoNome },
  ], inter);
  assert.equal(blob.type, 'text/plain;charset=utf-8');
  assert.equal(fileName, 'contratos-aluno-pendencias-de-responsaveis.txt');
  const text = await blob.text();
  assert.ok(text.includes(alunoNome));
  assert.ok(text.includes(enrollment.alunoNome));
  assert.ok(text.includes(enrollment.matriculaCodigo));
  assert.ok(!text.includes(enrollment.matriculaId));
});

test('um cancelamento enquanto o arquivo é preparado impede o início do download', async (context) => {
  const controller = new AbortController();
  let deliverResponse!: (response: Response) => void;
  let signalStarted!: () => void;
  const response = new Promise<Response>((resolve) => { deliverResponse = resolve; });
  const started = new Promise<void>((resolve) => { signalStarted = resolve; });
  context.mock.method(globalThis, 'fetch', async () => {
    signalStarted();
    return response;
  });

  const download = downloadContratosAlunoPendenciasFile([enrollment], controller.signal);
  await started;
  controller.abort();
  deliverResponse(new Response(new Uint8Array(inter).buffer));
  assert.equal(await download, null);
});

test('sem pendências, o exportador deixa explícito que não há relatório para gerar', async () => {
  await assert.rejects(createContratosAlunoPendenciasPdf([]), /Nenhuma pendência de responsável legal/u);
});
