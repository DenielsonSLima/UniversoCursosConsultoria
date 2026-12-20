import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import React, { act } from 'react';

const jsdomPath = process.env.NFSE_TEST_JSDOM_MODULE;
const { JSDOM } = await import(jsdomPath ? pathToFileURL(resolve(jsdomPath)).href : 'jsdom');

test('the saved retired cIndOp stays visible and disabled until an explicit replacement is chosen', async () => {
  const base = fileURLToPath(new URL('../../../../', import.meta.url));
  await mkdir(resolve(base, 'tmp'), { recursive: true });
  const directory = await mkdtemp(resolve(base, 'tmp/nfse-indop-'));
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { pretendToBeVisual: true });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
    MutationObserver: dom.window.MutationObserver, MouseEvent: dom.window.MouseEvent, IS_REACT_ACT_ENVIRONMENT: true });
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(document.getElementById('root'));
  try {
    const outfile = resolve(directory, 'test.mjs');
    const result = await build({ stdin: { resolveDir: fileURLToPath(new URL('./', import.meta.url)), contents: `
      export {default as Field} from './NfseFiscalCodeField';
      export {loadNfseFiscalCatalogs} from './services/nfse-fiscal-catalogs.service';` },
      bundle: true, write: false, outfile, format: 'esm', platform: 'node', packages: 'external',
      jsx: 'automatic', loader: { '.css': 'empty' } });
    await writeFile(outfile, result.outputFiles[0].contents);
    const { Field, loadNfseFiscalCatalogs } = await import(pathToFileURL(outfile).href);
    const catalogs = await loadNfseFiscalCatalogs();
    const changes = [];
    await act(async () => root.render(React.createElement(Field, { id: 'indop', label: 'Indicador da operação',
      value: '030103', options: catalogs.operationIndicators, retiredOptions: catalogs.retiredOperationIndicators,
      onChange: value => changes.push(value), required: true, loading: false, error: false })));
    const input = document.getElementById('indop');
    assert.match(input.value, /030103 · Código anterior · .*Endereço do destinatário/);
    assert(document.getElementById('indop-validation'));
    await act(async () => input.click());
    const options = [...document.querySelectorAll('[role="option"]')];
    const previous = options.find(option => option.textContent.startsWith('030103'));
    assert.equal(previous.getAttribute('aria-disabled'), 'true');
    await act(async () => previous.click());
    assert.deepEqual(changes, []);
    await act(async () => options.find(option => option.textContent.startsWith('030102')).click());
    assert.deepEqual(changes, ['030102']);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    await rm(directory, { recursive: true, force: true });
  }
});
