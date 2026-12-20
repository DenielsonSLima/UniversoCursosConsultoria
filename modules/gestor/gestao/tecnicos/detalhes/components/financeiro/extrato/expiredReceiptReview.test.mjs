import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import {
  accounts, createFixture, entry, financeStub, issuedReceivable, silentSupabaseStub, toastStub,
} from './alunoExtrato.settlement.browser.fixture.mjs';

const { JSDOM } = await import(process.env.JSDOM_MODULE_PATH
  ? pathToFileURL(resolve(process.env.JSDOM_MODULE_PATH)).href : 'jsdom');
const directory = dirname(fileURLToPath(import.meta.url));
const stubs = {
  rpc: silentSupabaseStub.replace("if (name !== 'get_aluno_extrato_financeiro')", `
    if (name === 'review_expired_technical_receipt_secure') {
      if (args.p_settlement_id) {
        if (window.casConflict) return { data: null, error: 'changed' };
        window.review = null;
        return { data: { status: 'CLOSED' }, error: null };
      }
      return { data: window.review || { status: 'NONE' }, error: null };
    }
    if (name !== 'get_aluno_extrato_financeiro')`),
  academic: 'export const formatMatricula=()=>"TEST-0001";',
  pdf: 'export const financialReportValueToText=()=>"";',
  toast: toastStub,
  finance: financeStub,
};
const bundle = await build({
  stdin: { contents: entry, loader: 'tsx', resolveDir: directory },
  bundle: true, write: false, format: 'iife', jsx: 'automatic', define: { 'import.meta.env': '{}' },
  plugins: [{ name: 'controlled-receipt-review', setup(plugin) {
    for (const [filter, path] of [
      [/lib\/supabase$/, 'rpc'], [/lib\/academicUtils$/, 'academic'], [/shared\/ToastNotification$/, 'toast'],
      [/financial-report\.vector-pdf\.resources$/, 'pdf'], [/financeiro\.service$/, 'finance'],
    ]) plugin.onResolve({ filter }, () => ({ path, namespace: 'controlled' }));
    plugin.onLoad({ filter: /.*/, namespace: 'controlled' }, ({ path }) => ({
      contents: stubs[path], loader: 'tsx', resolveDir: directory,
    }));
  } }],
});

async function scenario(status, casConflict = false) {
  const dom = new JSDOM('<div id="root"></div>', {
    runScripts: 'outside-only', url: 'https://portal.test/', pretendToBeVisual: true,
  });
  const w = dom.window;
  const row = issuedReceivable({
    gateway_status: 'EXPIRED', emissao_ciclo_status: 'REVISAO',
    operation_capabilities: {
      ...issuedReceivable().operation_capabilities, bankDocumentRestriction: 'EXPIRED',
      canOpenExisting: false, canSettle: true,
    },
  });
  const updatedAt = '2026-12-19T14:00:00Z';
  Object.assign(w, {
    structuredClone, TextEncoder, TextDecoder, fixture: createFixture([row]),
    review: { status, settlementId: 'test', updatedAt, paymentDate: '2026-12-19', paymentMethod: 'PIX', amountCents: 10000 },
    canSettle: true, accounts, casConflict,
  });
  const body = w.document.body;
  const findButton = name => [...body.querySelectorAll('button')].find(b => b.textContent.trim() === name);
  const wait = async fn => {
    for (let i = 0; i < 100; i++) {
      if (fn()) return fn();
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error(`Timeout: ${fn.toString()}\n${body.textContent}`);
  };
  try {
    w.eval(bundle.outputFiles[0].text);
    w.mount();
    (await wait(() => findButton('Receber'))).click();
    if (status === 'BLOCKED') {
      await wait(() => body.textContent.includes('exige conferência financeira'));
      assert.equal(body.querySelector('textarea'), null);
    } else {
      const textarea = await wait(() => body.querySelector('textarea'));
      const button = findButton('Encerrar tentativa anterior');
      assert.equal(button.disabled, true);
      const reason = 'Conferi o histórico da tentativa e o encerramento do boleto.';
      Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value').set.call(textarea, reason);
      textarea.dispatchEvent(new w.Event('input', { bubbles: true }));
      await wait(() => !button.disabled);
      button.click();
      if (casConflict) await wait(() => body.textContent.includes('Encerramento não confirmado'));
      else await wait(() => !body.querySelector('[role="dialog"]'));
      const closure = w.calls.find(c => c.args?.p_settlement_id);
      assert.deepEqual({ ...closure.args }, {
        p_receivable_id: row.id, p_settlement_id: 'test', p_expected_updated_at: updatedAt, p_reason: reason,
      });
      if (!casConflict) {
        (await wait(() => findButton('Receber'))).click();
        await wait(() => body.textContent.includes('Confirmar recebimento'));
        assert.equal(w.calls.filter(c => c.name === 'review_expired_technical_receipt_secure').length, 3);
      }
    }
    assert.equal(w.settlementCalls.length, 0);
  } finally {
    w.queryClient?.clear();
    w.close();
  }
}

test('encerramento exige motivo, fecha sem baixar e consulta o histórico na reabertura', () => scenario('REVIEWABLE'));
test('conflito de versão mantém a revisão aberta e não registra recebimento', () => scenario('REVIEWABLE', true));
test('tentativa incerta não oferece encerramento nem recebimento automático', () => scenario('BLOCKED'));
