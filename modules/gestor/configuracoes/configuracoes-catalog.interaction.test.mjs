import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import React, { act } from 'react';
import { build } from 'esbuild';

const base = fileURLToPath(new URL('../../../', import.meta.url));
const requireForTest = createRequire(import.meta.url);
const { JSDOM } = requireForTest(process.env.CONFIG_JSDOM_PATH || 'jsdom');
const dashboardKey = ['configuracoes', 'consulta-api-banese'];

test('Configurações abre a grade quando as disponibilidades iniciais estão resolvidas', async () => {
  await mkdir(resolve(base, 'tmp'), { recursive: true });
  const temp = await mkdtemp(resolve(base, 'tmp/configuracoes-catalog-'));
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' });
  const previous = new Map();
  for (const key of [
    'window', 'document', 'HTMLElement', 'Node', 'navigator', 'IS_REACT_ACT_ENVIRONMENT',
    '__configuracoesDashboard',
  ]) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value: key === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[key],
    });
  }

  let root;
  let client;
  try {
    const outfile = resolve(temp, 'catalog.mjs');
    await build({
      entryPoints: [resolve(base, 'modules/gestor/configuracoes/ConfiguracoesPage.tsx')],
      outfile, bundle: true, platform: 'node', format: 'esm', packages: 'external',
      jsx: 'automatic', loader: { '.css': 'empty' },
      plugins: [{
        name: 'isolated-configuracoes-catalog',
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, args => {
            if (args.kind === 'dynamic-import') return { path: 'section', namespace: 'fixture' };
            if (args.path.endsWith('consulta-api-banese.service')) return { path: 'banese', namespace: 'fixture' };
          });
          builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({
            loader: 'js',
            contents: args.path === 'section' ? 'export default () => null;' : `
              export const banesePollingQueryKey = ${JSON.stringify(dashboardKey)};
              export const consultaApiBaneseService = {
                getDashboard: () => globalThis.__configuracoesDashboard,
              };
            `,
          }));
        },
      }],
    });
    const { default: ConfiguracoesPage } = await import(pathToFileURL(outfile).href);
    const { createRoot } = await import('react-dom/client');
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    root = createRoot(document.getElementById('root'));

    const render = async (access) => act(async () => root.render(
      React.createElement(QueryClientProvider, { client }, React.createElement(ConfiguracoesPage, {
        isMatriz: true,
        authUserId: 'usuario-ficticio',
        contextKey: 'contexto-ficticio',
        ...access,
      })),
    ));
    const titles = () => [...document.querySelectorAll('.config-catalog-item h3')]
      .map(title => title.textContent);
    const settle = () => act(async () => { await new Promise(done => setTimeout(done, 20)); });

    const initial = Promise.withResolvers();
    globalThis.__configuracoesDashboard = initial.promise;
    await render({ isNfseAccessChecking: true });
    assert.equal(document.querySelector('h2')?.textContent, 'Configurações');
    assert(document.querySelector('[role="status"]'));
    assert.deepEqual(titles(), []);

    initial.resolve({ available: true });
    await settle();
    assert.equal(client.getQueryState(dashboardKey)?.status, 'success');
    assert.deepEqual(titles(), [], 'Banese resolvido ainda aguarda a NFS-e');

    await render({ canAccessNfse: true });
    const fullCatalog = titles();
    assert.deepEqual(fullCatalog.slice(0, 3), ['Dados da Empresa', 'Polos e Filiais', 'NFS-e Portal Contribuinte']);
    assert.deepEqual(fullCatalog.slice(-2), ['Consulta API Banese', 'Status da API']);

    const refresh = Promise.withResolvers();
    globalThis.__configuracoesDashboard = refresh.promise;
    let refreshing;
    await act(async () => { refreshing = client.invalidateQueries({ queryKey: dashboardKey }); });
    assert.equal(client.getQueryState(dashboardKey)?.fetchStatus, 'fetching');
    assert.deepEqual(titles(), fullCatalog, 'A atualização de dados em segundo plano preserva a grade');
    await act(async () => { refresh.resolve({ available: true }); await refreshing; });

    await act(async () => root.render(null));
    client.clear();
    const failure = Promise.withResolvers();
    globalThis.__configuracoesDashboard = failure.promise;
    await render({});
    assert.deepEqual(titles(), [], 'A grade também aguarda quando apenas Banese está pendente');
    failure.reject(new Error('Resposta Banese indisponível'));
    await settle();
    assert(titles().includes('Dados da Empresa'));
    assert(!titles().includes('Consulta API Banese'));
    assert(!titles().includes('NFS-e Portal Contribuinte'));
  } finally {
    if (root) await act(async () => root.unmount());
    client?.clear();
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
    await rm(temp, { recursive: true, force: true });
  }
});
