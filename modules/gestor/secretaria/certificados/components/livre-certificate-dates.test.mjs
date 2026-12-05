import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const candidate = fileURLToPath(new URL('./certificado-preview.utils.ts', import.meta.url));
const root = process.env.UNIVERSO_SOURCE_ROOT;
const requireFromSource = createRequire(root ? resolve(root, 'package.json') : import.meta.url);
const { build } = requireFromSource('esbuild');
const dependenciesDir = root ? resolve(root, 'modules/gestor/secretaria/certificados/components') : dirname(candidate);
const bundled = await build({
  stdin: { contents: await readFile(candidate, 'utf8'), loader: 'ts', resolveDir: dependenciesDir },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { replaceVarsPlain } = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`
);

const certificate = {
  modalidade: 'LIVRE', data_inscricao: '2026-12-05T14:00:00Z', data_conclusao: '2026-11-29',
  emitido_em: '2026-12-05T14:30:00Z', codigo_validacao: 'CERT-LIV-TESTE',
  aluno: { nome: 'Participante da simulação', cpf_cnpj: null },
  curso: { nome: 'Curso de teste', carga_horaria: 40 },
};
const period = { startedOn: '2026-11-23', completedOn: '2026-11-29' };
const template = '{{data_inicio}} | {{data_fim}} | {{periodo}} | {{data_conclusao}}';

test('o modelo Livre usa o período acadêmico oficial, sem usar a data de cadastro', () => {
  const administrative = {
    ...certificate, metadados: {
      origem: 'EVIDENCIA_ADMINISTRATIVA_CURSO_LIVRE', livreAcademicPeriod: period,
    },
  };
  assert.equal(replaceVarsPlain(template, administrative),
    '23/11/2026 | 29/11/2026 | 23/11/2026 até 29/11/2026 | 29/11/2026');
  assert.equal(administrative.data_inscricao, '2026-12-05T14:00:00Z');
  assert.equal(administrative.emitido_em, '2026-12-05T14:30:00Z');
  assert.equal(replaceVarsPlain('{{codigo_certificado}}', administrative), 'CERT-LIV-TESTE');
});

test('certificados Livre regulares preservam as datas existentes', () => {
  assert.equal(replaceVarsPlain(template, {
    ...certificate, data_conclusao: '2026-12-10',
    metadados: { origem: 'PROVA_FINAL_CURSO_LIVRE' },
  }), '05/12/2026 | 10/12/2026 | 05/12/2026 até 10/12/2026 | 10/12/2026');
});

test('o PDF administrativo não usa o cadastro como fallback para um período inválido', () => {
  assert.throws(() => replaceVarsPlain(template, {
    ...certificate,
    metadados: {
      origem: 'EVIDENCIA_ADMINISTRATIVA_CURSO_LIVRE',
      livreAcademicPeriod: { ...period, completedOn: '2026-11-30' },
    },
  }), /período acadêmico.*inconsistente/);
});
