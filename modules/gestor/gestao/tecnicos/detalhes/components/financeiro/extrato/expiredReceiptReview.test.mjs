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
  rpc: silentSupabaseStub.replace('if (window.fixture.documentError)', `
    if (window.expiredOnOpen) {
      window.fixture = window.expiredOnOpen;
      return { data: null, error: { context: { status: 409, json: async () => ({
        code: 'TECHNICAL_60_DAYS_PASSED', error: 'Já passaram 60 dias do vencimento. Procure o Financeiro.',
      }) } } };
    }
    if (window.fixture.documentError)`).replace("if (name !== 'get_aluno_extrato_financeiro')", `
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
  stdin: { contents: entry.replace('<Statement matriculaId=', '<Statement canAccessRenegotiations={window.financeAccess} matriculaId='),
    loader: 'tsx', resolveDir: directory },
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

for (const mode of ['permitted', 'no-finance', 'imported', 'agreement', 'history', 'stale-link']) {
  test(`prazo técnico no extrato, sem lançamento ou reemissão — ${mode}`, async () => {
    const dom = new JSDOM('<div id="root"></div>', {
      runScripts: 'outside-only', url: 'https://portal.test/gestor', pretendToBeVisual: true,
    });
    const w = dom.window;
    const expired = createFixture([issuedReceivable({
      operation_capabilities: {
        ...issuedReceivable().operation_capabilities, bankDocumentRestriction: 'TECHNICAL_60_DAYS_PASSED',
        bankDocumentReviewOnly: mode === 'imported', canRenegotiate: mode !== 'agreement',
        provenanceKind: mode === 'imported' ? 'BANESE_LEGACY_IMPORTED'
          : mode === 'history' ? 'MANUAL_PAYMENT_LEDGER' : 'NATIVE_ISSUED',
        canOpenExisting: false, pastDue: true,
      },
    })]);
    const stale = mode === 'stale-link';
    const tab = w.document.implementation.createHTMLDocument();
    Object.assign(w, { structuredClone, TextEncoder, TextDecoder, accounts, canSettle: mode !== 'no-finance',
      financeAccess: mode !== 'no-finance', fixture: stale ? createFixture() : expired,
      expiredOnOpen: stale ? expired : null, open: () => ({ document: tab }) });
    const { body } = w.document;
    const button = label => [...body.querySelectorAll('button')].find(b => b.textContent.trim() === label);
    const waitFor = async fn => {
      for (let i = 0; i < 80; i++) {
        if (fn()) return;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      assert.fail(body.textContent);
    };
    try {
      w.eval(bundle.outputFiles[0].text);
      w.mount();
      if (stale) {
        await waitFor(() => button('Abrir boleto'));
        button('Abrir boleto').click();
      }
      await waitFor(() => body.querySelector('tbody')?.textContent.includes('60 dias do vencimento'));
      const canReceive = !['imported', 'no-finance', 'history'].includes(mode);
      assert.equal(Boolean(button('Receber')), canReceive);
      assert.equal(Boolean(button('Abrir boleto')), false);
      assert.equal(Boolean(body.querySelector('a[href="?financeiroSecao=renegociacoes"]')), canReceive && mode !== 'agreement');
      assert.equal(body.textContent.includes('baixa manual'), canReceive);
      assert.match(body.textContent, /saldo continua em aberto/);
      if (stale) {
        assert.match(tab.body.textContent, /60 dias do vencimento/);
        assert.equal(w.otherQueryInvalidated(), false);
      }
      assert.equal(w.calls.filter(c => c.kind === 'function').length, stale ? 1 : 0);
      assert.equal(w.settlementCalls.length, 0);
    } finally {
      w.queryClient?.clear();
      w.close();
    }
  });
}
