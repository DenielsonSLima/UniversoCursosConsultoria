import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const directory = fileURLToPath(new URL('.', import.meta.url));
const root = fileURLToPath(new URL('../../../../../../', import.meta.url));

const turma = {
  id: 'turma-teste',
  codigo: 'LIV-EVENTO',
  nome: 'Evento sintético',
  cursoNome: 'Extensão',
  poloNome: 'Polo de teste',
  turno: 'INTEGRAL',
  status: 'FINALIZADA',
  eventoExtensao: true,
  dataInicio: '2026-11-23',
  dataPrevisaoTermino: '2026-11-29',
};

const evento = {
  cargaHoraria: 40,
  participantes: 65,
  certificados: 64,
  certificadosEmitidos: 65,
  certificadosAtivos: 64,
  programacao: Array.from({ length: 10 }, (_, index) => ({
    encontro: index + 1,
    titulo: `Atividade ${index + 1}`,
    cargaHoraria: 4,
  })),
};

test('o evento apresenta somente as áreas autorizadas e mantém o fluxo regular', async (t) => {
  await mkdir(resolve(root, 'tmp'), { recursive: true });
  const work = await mkdtemp(resolve(root, 'tmp/livre-evento-ui-'));
  t.after(() => rm(work, { recursive: true, force: true }));

  const outfile = resolve(work, 'fixture.mjs');
  const bundle = await build({
    stdin: {
      resolveDir: directory,
      contents: `
        export { default as Details } from '../TurmaLivreDetalhes';
        export { parseLivreEvento } from './livre-evento.service';
        export { academicLifecycleKeys } from '../../../tecnicos/detalhes/academic-lifecycle.keys';
      `,
    },
    bundle: true,
    write: false,
    outfile,
    format: 'esm',
    platform: 'node',
    packages: 'external',
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    plugins: [{
      name: 'isolated-livre-evento',
      setup(builder) {
        builder.onResolve({ filter: /lib\/supabase$|academic-lifecycle\.service$|useTurmaLivreRealtime$|^\.\/components\/(diarios\/)?Turma/ },
          ({ path }) => ({ path, namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
          contents: path.endsWith('useTurmaLivreRealtime')
            ? 'export const useTurmaLivreRealtime = () => {};'
            : path.endsWith('academic-lifecycle.service')
              ? 'export const academicLifecycleService = { getStudents: () => { throw Error("unexpected call"); } };'
              : path.endsWith('supabase')
                ? 'export const supabase = { rpc: () => { throw Error("unexpected call"); } };'
                : `export default function Regular() { return "${path.split('/').at(-1)}"; }`,
        }));
      },
    }],
  });
  await writeFile(outfile, bundle.outputFiles.find((file) => file.path === outfile).contents);
  const { Details, parseLivreEvento, academicLifecycleKeys } = await import(pathToFileURL(outfile).href);

  const client = new QueryClient();
  client.setQueryData(academicLifecycleKeys.eventoExtensao(turma.id), evento);
  client.setQueryData(academicLifecycleKeys.alunos(turma.id), [{
    matricula_id: 'matricula-teste',
    nome: 'Participante sintético',
    cpf: '01234567890',
    status: 'CONCLUIDO',
  }, {
    matricula_id: 'matricula-sem-cpf',
    nome: 'Sem documento',
    cpf: null,
    status: 'ATIVO',
  }]);
  t.after(() => client.clear());

  const render = (tabs, value = turma) => renderToStaticMarkup(React.createElement(QueryClientProvider, { client },
    React.createElement(Details, {
      turma: value,
      onBack: () => {},
      permissions: { modules: ['gestao'], financeiroTabs: [], tabs: { gestao: tabs }, allPolos: false },
      gestorContextId: 'gestor-teste',
    }),
  ));
  const allTabs = ['resumo', 'alunos', 'grade', 'diarios', 'financeiro', 'configuracoes'];

  const summary = render(allTabs);
  assert.match(summary, /FINALIZADA/);
  assert.match(summary, /Evento de extensão/);
  assert.match(summary, /23\/11\/2026 a 29\/11\/2026/);
  assert.match(summary, /40 h/);
  assert.match(summary, /Certificados emitidos<\/dt><dd[^>]*>65<\/dd><dd[^>]*>64 ativos<\/dd>/);
  assert.match(summary, /Participantes confirmados/);
  assert.match(summary, /Conclusão registrada por evidência administrativa/);
  assert.doesNotMatch(summary, /Diários|Financeiro|Grade &amp; Profs|Configurações|Turno|INTEGRAL|TurmaResumo/);

  const program = render(['grade', 'financeiro']);
  assert.match(program, /Atividade 1</);
  assert.match(program, /Atividade 10</);
  assert.match(program, /40 h/);
  assert.doesNotMatch(program, /Certificados emitidos|Financeiro/);

  const roster = render(['alunos']);
  assert.match(roster, />Participante<\/th><th[^>]*>CPF<\/th><th[^>]*>Situação<\/th>/);
  assert.match(roster, /Participante sintético<\/th><td[^>]*>012\.345\.678-90<\/td><td[^>]*>Concluído</);
  assert.match(roster, /Sem documento<\/th><td[^>]*>—<\/td><td[^>]*>Registrado</);
  assert.doesNotMatch(roster, /Frequência|Transferir|Concluir com evidência|Adicionar participantes/);

  assert.match(render(['financeiro']), /Nenhuma área da turma liberada/);

  const regular = render(allTabs, { ...turma, status: 'EM_ANDAMENTO', eventoExtensao: false });
  assert.match(regular, /Diários/);
  assert.match(regular, /Grade &amp; Profs/);
  assert.match(regular, /Financeiro/);
  assert.match(regular, /Configurações/);
  assert.match(regular, /TurmaResumo/);
  assert.doesNotMatch(regular, /Evento de extensão|Programação|Certificados emitidos/);

  assert.deepEqual(parseLivreEvento(evento), evento);
  assert.throws(() => parseLivreEvento({ ...evento, cargaHoraria: 39 }));
  assert.deepEqual(parseLivreEvento({ ...evento, certificados: 0, certificadosAtivos: 0 }), {
    ...evento, certificados: 0, certificadosAtivos: 0,
  });
  assert.throws(() => parseLivreEvento({ ...evento, certificados: 65 }));
  assert.throws(() => parseLivreEvento({ ...evento, certificadosEmitidos: 66 }));
  assert.throws(() => parseLivreEvento({ ...evento, certificados: 66, certificadosAtivos: 66 }));
  assert.throws(() => parseLivreEvento({ ...evento, certificadosEmitidos: '65' }));
  assert.throws(() => parseLivreEvento(null));
});
