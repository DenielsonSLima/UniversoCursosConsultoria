import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React, { act } from 'react';

const jsdom = process.env.NFSE_TEST_JSDOM_MODULE;
const { JSDOM } = await import(jsdom ? pathToFileURL(resolve(jsdom)).href : 'jsdom');
const base = fileURLToPath(new URL('../../../../../', import.meta.url));
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const scope = { contextKey: id(1), poloId: id(2), environment: 'PRODUCAO', month: '2027-01' };
const legacy = {
  opSimpNac: '3', regEspTrib: '0', regApTribSN: '1', municipalityCode: '2803401', municipalRegistration: null,
  canManage: true, version: 1, configured: true, certificate: { configured: false },
  portalAccess: 'CERTIFICATE', credentialSource: 'MATRIZ',
};

test('IBS/CBS configuration preserves the separate Simples assessment and rejects stale drafts', async t => {
  await mkdir(resolve(base, 'tmp'), { recursive: true });
  const temp = await mkdtemp(resolve(base, 'tmp/nfse-regime-ui-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
    MutationObserver: dom.window.MutationObserver, IS_REACT_ACT_ENVIRONMENT: true });
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  const { createRoot } = await import('react-dom/client');
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
  const bundle = resolve(temp, 'test.mjs');
  const compiled = await build({
    entryPoints: [fileURLToPath(new URL('./NfseConfigurationForm.tsx', import.meta.url))],
    bundle: true, format: 'esm', write: false, platform: 'node', packages: 'external', jsx: 'automatic', outfile: bundle,
    loader: { '.css': 'empty' },
    plugins: [{ name: 'block-remote-configuration', setup(builder) {
      builder.onResolve({ filter: /lib\/supabase$/ }, () => ({ path: 'blocked', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
        contents: 'export const supabase = { rpc: (name, args) => ({ retry: () => globalThis.fixtureSave(name, args) }) };',
      }));
    } }],
  });
  await writeFile(bundle, compiled.outputFiles[0].contents);
  const { default: Form } = await import(pathToFileURL(bundle).href);
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 } } });
  const calls = [];
  globalThis.fixtureSave = async (name, args) => {
    calls.push({ name, args });
    return { data: { scope, version: 1, data: { id: scope.poloId, version: args.p_expected_version + 1, message: 'OK' } } };
  };
  const root = createRoot(document.getElementById('root'));
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    dom.window.close();
    delete globalThis.fixtureSave;
  });
  const render = (configuration, activePolo = true) => act(async () => {
    root.render(React.createElement(QueryClientProvider, { client }, React.createElement(Form, { configuration, scope, activePolo })));
  });
  const click = element => act(async () => { assert(element); element.click(); });
  const field = label => document.querySelector(`input[aria-label="${label}"]`);
  const regime = () => field('Apuração do IBS e da CBS');
  const assessment = () => field('Apuração tributária do Simples');
  const save = () => document.querySelector('button[type="submit"]');
  const options = () => [...document.querySelectorAll('[role=option]')];
  const choose = async (input, label) => {
    await click(input);
    await click(options().find(item => item.textContent === label));
  };
  const press = key => act(async () => {
    regime().dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true }));
  });
  const type = value => act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(regime(), value);
    regime().dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });

  await render(legacy);
  assert.equal(regime().value, 'Não confirmada');
  assert.match(document.body.textContent, /Confirme o regime com a contabilidade/);
  assert(save().disabled);
  await click(regime());
  assert.equal(options().length, 3);
  await type('inválido');
  assert.equal(options().length, 0);
  await press('Escape');
  assert.equal(regime().value, 'Não confirmada');
  assert(save().disabled);
  await click(regime());
  await act(async () => document.body.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true })));
  assert.equal(options().length, 0);
  await click(regime());
  await type('simples');
  assert.equal(options().length, 1);
  await press('ArrowDown');
  await press('Enter');
  assert.equal(regime().value, 'Dentro do Simples Nacional');
  assert.match(document.body.textContent, /01\/03\/2027/);
  assert.equal(assessment().value, 'Tributos federais e ISSQN no Simples Nacional');
  await click(save());
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'save_nfse_configuration_secure');
  assert.equal(calls[0].args.p_definition.ibsCbsRegime, 'SIMPLES');
  assert.equal(calls[0].args.p_definition.regApTribSN, '1');
  assert.equal(calls[0].args.p_expected_version, 1);

  const current = { ...legacy, version: 2, ibsCbsRegime: 'SIMPLES' };
  await render(current);
  await choose(regime(), 'Dentro do Simples Nacional');
  assert(save().disabled, 'selecionar novamente o valor atual não deve criar outra versão');
  await choose(regime(), 'Regime regular de IBS e CBS');
  await choose(regime(), 'Dentro do Simples Nacional');
  assert(save().disabled, 'desfazer a mudança não deve invalidar prévias');
  await choose(field('Opção pelo Simples Nacional'), 'Optante · ME/EPP');
  assert.equal(regime().value, 'Dentro do Simples Nacional');
  assert(save().disabled);
  await choose(regime(), 'Regime regular de IBS e CBS');
  assert.match(document.body.textContent, /01\/01\/2027/);
  const newer = { ...current, version: 3, regApTribSN: '2' };
  await render(newer);
  assert.match(document.body.textContent, /parâmetros mudaram durante a edição/);
  assert(save().disabled && regime().disabled);
  await click([...document.querySelectorAll('button')].find(node => node.textContent === 'Descartar edição'));
  assert.equal(regime().value, 'Dentro do Simples Nacional');
  assert.match(assessment().value, /legislação municipal/);
  await choose(field('Opção pelo Simples Nacional'), 'Não optante');
  assert.equal(regime(), null);
  assert.equal(assessment(), null);
  await click(save());
  assert.equal(calls.length, 2);
  assert.equal(calls[1].args.p_definition.ibsCbsRegime, null);
  assert.equal(calls[1].args.p_definition.regApTribSN, null);
  assert.equal(calls[1].args.p_expected_version, 3);
  await render(newer);
  await choose(regime(), 'Regime regular de IBS e CBS');
  let conflicts = 0;
  globalThis.fixtureSave = async () => {
    conflicts++;
    return { error: { code: '40001', message: 'SENTINEL' } };
  };
  await click(save());
  assert.match(document.body.textContent, /parâmetros mudaram durante a edição/);
  assert.doesNotMatch(document.body.textContent, /SENTINEL|disponibilidade do acesso/);
  assert(save().disabled && regime().disabled);
  await click(save());
  assert.equal(conflicts, 1);
  await click([...document.querySelectorAll('button')].find(node => node.textContent === 'Descartar edição'));
  await render({ ...newer, canManage: false });
  assert(regime().disabled && save().disabled);
  await render(newer, false);
  assert(regime().disabled && save().disabled);
});
