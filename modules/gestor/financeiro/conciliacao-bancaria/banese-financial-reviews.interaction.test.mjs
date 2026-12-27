import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import React, { act } from 'react';

const require = createRequire(import.meta.url);
const dependency = process.env.BANESE_TEST_JSDOM_MODULE;
const { JSDOM } = require(dependency ? resolve(dependency) : 'jsdom');
const wait = ms => new Promise(done => setTimeout(done, ms));
const reasons = ['BANK_PAYMENT_IDENTITY_REVIEW', 'MANUAL_REVIEW_REQUIRED', 'BANK_REVIEW_REQUIRED', 'BANK_PAYMENT_VARIANCE'];
const items = Array.from({ length: 21 }, (_, index) => ({
  receivable_id: 'teste-' + index,
  student_name: 'Titular sintético ' + (index + 1),
  class_name: 'Turma exemplo',
  installment: index + 1,
  due_date: '2026-01-01',
  nominal_amount: '210.00',
  reason: reasons[index % 4],
  observed_amount: index === 1 ? '110.00' : 212.36,
  payment_date: '2026-01-02',
  detected_at: '2026-01-03T04:32:00Z',
}));

async function mountPageModule(fixture) {
  const stubs = {
    view: 'export default function AuxiliaryTab() { return null; }',
    supabase: 'export const supabase = fixture.supabase;',
    banking: 'export const integracaoBancariaService = { getOverview: fixture.overview };',
    cnab: 'export const BANESE_CNAB240_OVERVIEW_QUERY_KEY = ["cnab"]; export const baneseCnab240Service = { getOverview: fixture.cnab };',
  };
  const result = await build({
    entryPoints: [fileURLToPath(new URL('../FinanceiroPage.tsx', import.meta.url))],
    write: false, bundle: true, packages: 'external', format: 'cjs', platform: 'node',
    loader: { '.css': 'empty' }, jsx: 'automatic',
    plugins: [{ name: 'local-fixtures', setup(builder) {
      const stub = path => ({ path, namespace: 'fixture' });
      builder.onResolve({ filter: /\/lib\/supabase$/ }, () => stub('supabase'));
      builder.onResolve({ filter: /\/integracao-bancaria\.service$/ }, () => stub('banking'));
      builder.onResolve({ filter: /\/conciliacao-bancaria\.service$/ }, () => stub('cnab'));
      builder.onResolve({ filter: /Tab$/ }, args =>
        args.kind === 'dynamic-import' && !args.path.endsWith('/ConciliacaoBancariaTab') ? stub('view') : undefined);
      builder.onResolve({ filter: /\/(BaneseCnabRemittancePanel|BaneseCnabReturnPanel|ConciliacaoBancariaResumo|ConciliacaoOrigemBaixaPanel|ConciliacaoTransactionsPanel)$/ },
        () => stub('view'));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: stubs[args.path] }));
    } }],
  });
  const module = { exports: {} };
  new Function('module', 'require', 'fixture', result.outputFiles[0].text)(module, require, fixture);
  return module.exports.default;
}

test('alerta e pendências mantêm escopo, distinguem tentativas e não disparam conciliação nem CNAB', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://example.test/gestor' });
  const previous = new Map();
  for (const key of ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true,
      value: key === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[key] });
  }
  const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
  const { createRoot } = require('react-dom/client');
  const client = new QueryClient();
  const root = createRoot(document.getElementById('root'));
  const calls = [];
  const extraReads = [];
  let visible = items;
  let denied = false;
  let onChange;
  const fixture = {
    async overview() { extraReads.push('bank'); return {}; },
    async cnab() { extraReads.push('cnab'); return {}; },
    supabase: {
      channel() {
        return { on(_, config, cb) { onChange = { config, cb }; return this; }, subscribe() {} };
      },
      removeChannel() {},
      async rpc(name, args) {
        calls.push({ name, ...args });
        if (denied) return { error: { code: '42501', message: 'Dados privados' } };
        const { p_page: page, p_page_size: size } = args;
        return { data: { page, page_size: size, total_count: visible.length,
          total_pages: size ? Math.ceil(visible.length / size) : 0,
          items: visible.slice((page - 1) * size, page * size) } };
      },
    },
  };
  const settle = async () => {
    for (let i = 0; i < 3; i++) await act(async () => { await wait(8); });
  };
  const text = () => document.body.textContent;
  const click = async button => {
    assert.ok(button);
    await act(async () => { button.click(); });
    await settle();
  };
  try {
    const Page = await mountPageModule(fixture);
    const render = async (poloId, tabs = ['resumo', 'receber', 'conciliacao-bancaria'], cacheIdentity = 'gestor-a') => {
      await act(async () => root.render(React.createElement(QueryClientProvider, { client },
        React.createElement(Page, { poloId, allowedTabs: tabs, isMatriz: true, cacheIdentity }))));
      await settle();
    };
    await render('a', ['resumo', 'receber']);
    await render('a', ['resumo', 'conciliacao-bancaria']);
    await render(null);
    assert.equal(calls.length, 0);
    await render('a');
    assert.deepEqual(calls, [{ name: 'get_banese_financial_reviews', p_page: 1, p_page_size: 0, p_polo_id: 'a' }]);
    assert.match(text(), /21 títulos precisam de revisão/);
    assert.doesNotMatch(text(), /Titular sintético/);
    await click(document.querySelector('aside button'));
    assert.equal(document.querySelector('[aria-label="Áreas da conciliação bancária"] [aria-selected="true"]').textContent, 'Pendências21');
    assert.equal(calls.at(-1).p_page_size, 20);
    assert.deepEqual(extraReads, []);
    const rows = [...document.querySelectorAll('section[aria-label="Pendências de conciliação"] li')];
    assert.equal(rows.length, 20);
    assert.match(rows[0].textContent, /Informado pelo Banese.*212,36.*02\/01\/2026.*identificação divergente.*03\/01\/2026 às 01:32/);
    assert.match(rows[1].textContent, /Tentativa manual.*110,00.*Data declarada.*Baixa manual não concluída/);
    assert.doesNotMatch(rows[1].textContent, /Informado pelo Banese|Data do pagamento/);
    assert.match(rows[2].textContent, /Pagamento a verificar/);
    assert.doesNotMatch(rows[2].textContent, /212,36/);
    assert.match(rows[3].textContent, /Diferença no valor pago/);
    assert.equal(rows.some(row => row.querySelector('button,a')), false);
    await click(document.querySelector('[aria-label="Próxima página"]'));
    assert.equal(calls.at(-1).p_page, 2);
    assert.match(text(), /Titular sintético 21/);
    visible = [items[0]];
    await render('b');
    assert.equal(calls.at(-1).p_polo_id, 'b');
    assert.equal(calls.at(-1).p_page, 1);
    assert.doesNotMatch(text(), /Titular sintético 21/);
    assert.equal(onChange.config.filter, 'polo_id=eq.b');
    visible = [];
    await act(async () => { onChange.cb(); await wait(2025); });
    await settle();
    assert.match(text(), /Nenhum título aguarda revisão/);
    assert.doesNotMatch(text(), /Titular sintético/);
    denied = true;
    await render('b', undefined, 'outro-gestor');
    assert.match(text(), /Não foi possível consultar as pendências/);
    assert.doesNotMatch(text(), /Nenhum título|Dados privados/);
    await click(document.getElementById('financeiro-resumo-tab'));
    assert.match(text(), /Não foi possível conferir as pendências/);
    denied = false;
    visible = [items[0]];
    await render('c');
    assert.match(text(), /1 título precisa de revisão/);
    await click(document.getElementById('financeiro-conciliacao-bancaria-tab'));
    const subTabs = () => [...document.querySelectorAll('[aria-label="Áreas da conciliação bancária"] button')];
    assert.match(subTabs().find(tab => tab.getAttribute('aria-selected') === 'true').textContent, /Conciliação & baixas/);
    await click(subTabs().find(tab => tab.textContent === 'Pendências1'));
    assert.match(text(), /número do documento diverge/);
    assert.equal(extraReads.includes('cnab'), false);
    await render('b', ['resumo', 'receber']);
    assert.doesNotMatch(text(), /Pendências de conciliação|Ver pendências/);
    assert.ok(calls.every(call => call.name === 'get_banese_financial_reviews'));
  } finally {
    await act(async () => root.unmount());
    client.clear();
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
