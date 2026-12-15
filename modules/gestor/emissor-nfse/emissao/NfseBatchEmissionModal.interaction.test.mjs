import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { setTimeout } from 'node:timers';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import React, { act } from 'react';
const jsdomPath = process.env.NFSE_TEST_JSDOM_MODULE;
const { JSDOM } = await import(jsdomPath ? pathToFileURL(resolve(jsdomPath)).href : 'jsdom');
const base = fileURLToPath(new URL('../../../../', import.meta.url));
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const scope = { contextKey: id(1), poloId: id(2), environment: 'PRODUCAO', month: '2026-11' };

test('batch waits for an uncertain note, then automatically sends the remaining approved notes and reports final numbers', async () => {
  await mkdir(resolve(base, 'tmp'), { recursive: true }); const temp = await mkdtemp(resolve(base, 'tmp/nfse-batch-ui-'));
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = await import('react-dom/client');
  const output = resolve(temp, 'test.mjs');
  const compiled = await build({ stdin: { contents: `export {default as Modal} from './modules/gestor/emissor-nfse/emissao/NfseBatchEmissionModal';
    export {default as Toasts,useToast} from './modules/gestor/components/ToastNotification';`, resolveDir: base, loader: 'tsx' },
    bundle: true, write: false, format: 'esm', platform: 'node', packages: 'external', jsx: 'automatic', outfile: output, loader: { '.css': 'empty' },
    plugins: [{ name: 'block-live', setup(builder) { builder.onResolve({ filter: /lib\/supabase$/ }, () => ({ path: 'blocked', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const supabase=new Proxy({},{get(){throw new Error("Live client forbidden")}});', loader: 'js' })); } }] });
  await writeFile(output, compiled.outputFiles[0].contents); const { Modal, Toasts, useToast } = await import(pathToFileURL(output).href);
  const inputs = [10, 11].map(n => ({ source: { kind: 'ACADEMIC_QUEUE', id: id(n) }, label: `ALUNO SINTÉTICO ${n}`, amount: '260.00' }));
  const payload = { issuerName: 'EMITENTE SINTÉTICO', issuerCnpj: '00000000000100', recipientName: 'ALUNO CANÔNICO', recipientDocument: '00000000000',
    modelId: id(3), modelVersion: 3, modelName: 'MODELO SINTÉTICO', amount: '260.00', competenceDate: '2026-11-10', serviceDate: '2026-11-10', series: '49998', nationalServiceCode: '080201',
    nbsCode: '122020000', serviceDescription: 'SERVIÇO SINTÉTICO', opSimpNac: '3', regApTribSN: '1', municipalityCode: '2803401', municipalRegistration: null };
  const calls = []; let lost = true;
  const authorized = previewId => ({ previewId, state: 'AUTHORIZED', message: 'Autorização sintética.', payload, number: previewId === id(30) ? '2' : '3', accessKey: '1'.repeat(50) });
  const service = {
    previewSource: async (...args) => { calls.push({ action: 'PREVIEW_QUEUE', args }); return { previewId: args[2].id === id(10) ? id(30) : id(31), state: 'PREVIEWED', payload,
      expiresAt: new Date(Date.now() + 60_000).toISOString(), capability: { available: true, reason: null } }; },
    issue: async (...args) => { calls.push({ action: 'ISSUE', args }); if (lost) { lost = false; throw new Error('Resposta perdida'); } return authorized(args[2]); },
    reconcile: async (...args) => { calls.push({ action: 'RECONCILE', args }); return authorized(args[2]); },
    observe: async (...args) => { calls.push({ action: 'OBSERVE', args }); return authorized(args[2]); },
  };
  function App() { const { toasts, removeToast, toast } = useToast(); return React.createElement(React.Fragment, null,
    React.createElement(Toasts, { toasts, onRemove: removeToast }), React.createElement(Modal, { scope, items: inputs, service, onClose() {}, onChanged() {}, onNotice: notice => toast[notice.type](notice.title, notice.message) })); }
  const root = createRoot(document.getElementById('root'));
  const settle = async () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  const button = text => [...document.querySelectorAll('button')].find(item => item.textContent.includes(text));
  const click = async item => { assert(item); await act(async () => item.click()); await settle(); };
  try {
    await act(async () => root.render(React.createElement(React.StrictMode, null, React.createElement(App)))); await settle();
    assert(document.querySelector('[role="dialog"]').contains(document.activeElement), 'focus must enter the dialog even while close is disabled');
    assert.equal(calls.filter(call => call.action === 'PREVIEW_QUEUE').length, 1, 'next preview waits for cadence');
    const progress = document.querySelector('progress'); assert(progress);
    assert.equal(progress.hasAttribute('value'), false, 'Preparation has no measurable percentage');
    assert(document.body.textContent.includes('Preparando notas'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 8100)); }); await settle();
    assert.equal(calls.filter(call => call.action === 'PREVIEW_QUEUE').length, 2);
    assert.equal(calls.filter(call => call.action === 'ISSUE').length, 0, 'Opening a batch never dispatches');
    assert.equal(document.querySelectorAll('input[type="checkbox"]').length, 0);
    assert.equal(button('Emitir notas').disabled, false);
    assert.equal(document.querySelector('h2').textContent, 'Emitir notas');
    assert(!button('Atualizar dados do lote')); assert(!button('Consultar esta operação'));
    const expand = button('Ver dados da nota'); assert.equal(expand.getAttribute('aria-expanded'), 'false');
    await click(expand); assert.equal(expand.getAttribute('aria-expanded'), 'true');
    assert.equal(document.getElementById(expand.getAttribute('aria-controls')).hidden, false);
    await click(expand); assert.equal(expand.getAttribute('aria-expanded'), 'false');
    const send = button('Emitir notas'); await act(async () => { send.click(); send.click(); }); await settle();
    assert.equal(calls.filter(call => call.action === 'ISSUE').length, 0, 'issue waits after preview');
    assert(document.body.textContent.includes('Aguardando o intervalo entre envios'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 8100)); }); await settle();
    assert.equal(calls.filter(call => call.action === 'ISSUE').length, 1); assert.equal(button('Emitir notas').disabled, true);
    assert(document.body.textContent.includes('Aguardando retorno fiscal'));
    assert.equal(progress.hasAttribute('value'), false, 'Waiting for the first fiscal result remains indeterminate');
    assert(document.body.textContent.includes('Acompanhando o retorno da mesma DPS'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 1600)); }); await settle();
    const region = document.querySelector('[aria-label="Notificações"]'); assert(region); assert(region.className.includes('sm:right-6'));
    assert(region.textContent.includes('NFS-e nº 2 autorizada'));
    assert.equal(calls.filter(call => call.action === 'OBSERVE').length, 1);
    assert.equal(calls.filter(call => call.action === 'RECONCILE').length, 0);
    assert.equal(progress.value, 1, 'The bar reports real progress once a result is confirmed');
    assert(document.querySelector('.nfse-batch-progress-spinner'), 'Activity remains visible alongside the partial result');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 6600)); }); await settle();
    assert.equal(progress.value, 2);
    assert.equal(document.querySelector('.nfse-batch-progress-spinner'), null);
    assert(document.body.textContent.includes('NFS-e nº 2'));
    assert.equal(calls.filter(call => call.action === 'ISSUE').length, 2, 'The original click authorizes the remaining prepared note');
    assert(document.body.textContent.includes('2 de 2 notas autorizadas'));
    assert(document.querySelector('[aria-label="Notificações"]').textContent.includes('NFS-e nº 3 autorizada'));
    for (let i = 0; i < window.sessionStorage.length; i++) assert.deepEqual(Object.keys(JSON.parse(window.sessionStorage.getItem(window.sessionStorage.key(i)))).sort(), ['previewId', 'requestId']);
  } finally { await act(async () => root.unmount()); dom.window.close(); await rm(temp, { recursive: true, force: true }); }
});

test('explicit service issuance validates and sends once under StrictMode, without a second prepare click', async () => {
  await mkdir(resolve(base, 'tmp'), { recursive: true });
  const temp = await mkdtemp(resolve(base, 'tmp/nfse-direct-ui-'));
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = await import('react-dom/client');
  const output = resolve(temp, 'test.mjs');
  const compiled = await build({ stdin: { contents: `export {default as Modal} from './modules/gestor/emissor-nfse/emissao/NfseBatchEmissionModal';`, resolveDir: base, loader: 'tsx' },
    bundle: true, write: false, format: 'esm', platform: 'node', packages: 'external', jsx: 'automatic', outfile: output, loader: { '.css': 'empty' },
    plugins: [{ name: 'block-live', setup(b) { b.onResolve({ filter: /lib\/supabase$/ }, () => ({ path: 'blocked', namespace: 'fixture' }));
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const supabase=new Proxy({},{get(){throw new Error("Live client forbidden")}});', loader: 'js' })); } }] });
  await writeFile(output, compiled.outputFiles[0].contents); const { Modal } = await import(pathToFileURL(output).href);
  let sent = 0, prepared = 0, finish, cancellationTarget;
  const payload = { issuerName: 'EMITENTE SINTÉTICO', issuerCnpj: '00000000000100', recipientName: 'ALUNO CANÔNICO', recipientDocument: '00000000000',
    modelId: id(3), modelVersion: 3, modelName: 'MODELO SINTÉTICO', amount: '260.00', competenceDate: '2026-11-10', serviceDate: '2026-11-10', series: '49998', nationalServiceCode: '080201',
    nbsCode: '122020000', serviceDescription: 'SERVIÇO SINTÉTICO', opSimpNac: '3', regApTribSN: '1', municipalityCode: '2803401', municipalRegistration: null };
  const service = {
    previewSource: async () => { prepared++; return { previewId: id(30), state: 'PREVIEWED', payload, expiresAt: new Date(Date.now() + 60000).toISOString(), capability: { available: true, reason: null } }; },
    issue: async () => { sent++; return new Promise(resolve => { finish = resolve; }); },
    reconcile: async () => ({ previewId: id(30), state: 'AUTHORIZED', payload, number: '9', message: 'Autorizada' }),
    observe: async () => ({ previewId: id(30), state: 'AUTHORIZED', payload, number: '9', message: 'Autorizada' }),
  };
  const root = createRoot(document.getElementById('root'));
  const settle = async () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  try {
    await act(async () => root.render(React.createElement(React.StrictMode, null, React.createElement(Modal, {
      scope, items: [{ source: { kind: 'PARTNER_SERVICE', id: id(10) }, label: 'Parceiro', amount: '10.00' }], service, issueRequested: true, onCancelOperation: item => { cancellationTarget = item; }, onClose() {}, onChanged() {},
    })))); await settle();
    assert.equal(prepared, 1); assert.equal(sent, 0, 'validated preview respects pacing');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 8100)); }); await settle();
    assert.equal(sent, 1);
    assert(document.querySelector('progress'));
    assert(document.body.textContent.includes('Enviando'));
    const button = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Emitir notas'));
    assert.equal(button.disabled, true);
    await act(async () => { button.click(); button.click(); }); assert.equal(sent, 1);
    await act(async () => finish({ previewId: id(30), state: 'AUTHORIZED', payload, number: '9', message: 'Autorizada' })); await settle();
    assert(document.body.textContent.includes('NFS-e nº 9')); assert.equal(sent, 1);
    const cancel = [...document.querySelectorAll('button')].find(b => b.textContent === 'Cancelar NFS-e');
    assert(cancel.classList.contains('nfse-button-danger'));
    await act(async () => cancel.click());
    assert.equal(cancellationTarget.previewId, id(30)); assert.equal(cancellationTarget.result.state, 'AUTHORIZED');
    assert.equal(sent, 1, 'Opening cancellation must not issue again');
    const unavailable = { ...service, previewSource: async () => ({ previewId: id(31), state: 'PREVIEWED', payload,
      expiresAt: new Date(Date.now() + 60000).toISOString(),
      capability: { available: false, reason: 'FISCAL_GOVERNMENT_PARTICIPANTS_REVIEW_REQUIRED' } }) };
    await act(async () => root.render(React.createElement(Modal, {
      key: 'blocked-preview', scope, items: [{ source: { kind: 'PARTNER_SERVICE', id: id(11) }, label: 'Parceiro bloqueado', amount: '10.00' }],
      service: unavailable, issueRequested: true, onClose() {}, onChanged() {},
    }))); await settle();
    assert.match(document.querySelector('.nfse-batch-progress-summary').textContent, /1 com impedimento/);
    assert.match(document.body.textContent, /confira o CNPJ e o município do tomador no cadastro/);
    assert.equal(document.querySelector('progress').value, 0, 'No fiscal result was recorded for the blocked preview');
    assert.equal([...document.querySelectorAll('button')].find(b => b.textContent === 'Emitir notas (0)').disabled, true);
    assert.equal(sent, 1, 'A blocked preview does not dispatch a second operation');

  } finally { await act(async () => root.unmount()); dom.window.close(); await rm(temp, { recursive: true, force: true }); }
});


test('operation realtime observes queue confirmations immediately, isolates scope and recovers reconnect without retaining disposed callbacks', async () => {
  await mkdir(resolve(base, 'tmp'), { recursive: true });
  const temp = await mkdtemp(resolve(base, 'tmp/nfse-operation-realtime-'));
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = await import('react-dom/client');
  const channels = [], calls = [];
  globalThis.__nfseOperationRealtimeClient = {
    channel() {
      const channel = { bindings: [], closed: false,
        on(type, filter, callback) { this.bindings.push({ type, filter, callback }); return this; },
        subscribe(callback) { this.status = callback; return this; } };
      channels.push(channel); return channel;
    },
    removeChannel(channel) { channel.closed = true; return Promise.resolve('ok'); },
  };
  const output = resolve(temp, 'hook.mjs');
  const compiled = await build({ stdin: { contents: `export {useNfseOperationRealtime} from './modules/gestor/emissor-nfse/emissao/useNfseBatchRealtime';`, resolveDir: base, loader: 'ts' },
    bundle: true, write: false, format: 'esm', platform: 'node', packages: 'external', outfile: output,
    plugins: [{ name: 'synthetic-realtime', setup(builder) {
      builder.onResolve({ filter: /lib\/supabase$/ }, () => ({ path: 'client', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const supabase=globalThis.__nfseOperationRealtimeClient;', loader: 'js' }));
    } }] });
  await writeFile(output, compiled.outputFiles[0].contents);
  const { useNfseOperationRealtime } = await import(pathToFileURL(output).href);
  const changed = immediate => calls.push(immediate);
  function View({ current = scope, enabled = true }) { useNfseOperationRealtime(current, changed, enabled); return null; }
  const root = createRoot(document.getElementById('root'));
  const render = props => act(async () => { root.render(React.createElement(View, props)); });
  const settle = async () => { for (let index = 0; index < 20; index++) await Promise.resolve(); };
  const payload = { new: { version: 1, polo_id: scope.poloId, environment: scope.environment, month: scope.month } };
  const emit = (channel, table, event = payload) => channel.bindings.filter(binding => binding.filter.table === table).forEach(binding => binding.callback(event));
  try {
    await render({}); await settle();
    assert.equal(channels.length, 1);
    const first = channels[0];
    assert(first.bindings.some(binding => binding.filter.table === 'nfse_queue_change_events'));
    assert(first.bindings.every(binding => binding.filter.filter === `polo_id=eq.${scope.poloId}`));
    for (const invalid of [{ polo_id: id(99) }, { environment: 'HOMOLOGACAO' }, { month: '2026-12' }, { version: 2 }])
      emit(first, 'nfse_queue_change_events', { new: { ...payload.new, ...invalid } });
    assert.equal(calls.length, 0);
    emit(first, 'nfse_queue_change_events'); assert.deepEqual(calls, [true], 'A fiscal result bypasses the observer cooldown');
    first.status('CHANNEL_ERROR'); assert.equal(calls.length, 1);
    first.status('SUBSCRIBED'); assert.deepEqual(calls, [true, true], 'Reconnect catches missed canonical results');
    window.dispatchEvent(new dom.window.Event('focus')); assert.equal(calls.at(-1), undefined);
    await render({ current: { ...scope, contextKey: id(80), poloId: id(81) } }); await settle();
    assert.equal(first.closed, true); assert.equal(channels.length, 2);
    const before = calls.length; emit(first, 'nfse_queue_change_events'); first.status('SUBSCRIBED');
    assert.equal(calls.length, before, 'Previous scope cannot update the current observer');
    emit(channels[1], 'nfse_queue_change_events'); assert.equal(calls.length, before);
    emit(channels[1], 'nfse_queue_change_events', { new: { ...payload.new, polo_id: id(81) } });
    assert.equal(calls.at(-1), true);
    await render({ current: scope, enabled: false }); await settle();
    const closedCount = calls.length;
    channels[1].status('SUBSCRIBED'); window.dispatchEvent(new dom.window.Event('online'));
    assert.equal(calls.length, closedCount); assert.equal(channels[1].closed, true);
  } finally {
    await act(async () => root.unmount()); dom.window.close(); delete globalThis.__nfseOperationRealtimeClient;
    await rm(temp, { recursive: true, force: true });
  }
});
