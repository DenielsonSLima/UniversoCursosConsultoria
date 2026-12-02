import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire, Module } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const jsdomPath = process.env.NFSE_TEST_JSDOM_MODULE;
const { JSDOM } = await import(jsdomPath ? pathToFileURL(resolve(jsdomPath)).href : 'jsdom');
const require = createRequire(import.meta.url);

const alunoId = '30000000-0000-4000-8000-000000000001';
const courseId = '30000000-0000-4000-8000-000000000002';
const turmaId = '30000000-0000-4000-8000-000000000003';
const receivableId = '30000000-0000-4000-8000-000000000004';
const requestId = '30000000-0000-4000-8000-000000000005';
const boleto = { digitableLine: '1'.repeat(47), barcode: '2'.repeat(44) };
const item = {
  id: receivableId, cursoId: courseId, turma_id: turmaId, modalidade: 'TECNICO', descricao: 'Mensalidade fictícia',
  gateway_provider: 'banese_card', gateway_environment: 'production', gateway_payment_method: 'BOLETO',
  gateway_status: 'PENDING', gateway_boleto_linha_digitavel: boleto.digitableLine, gateway_boleto_codigo_barras: boleto.barcode,
  valor: 99.9, valor_pago: 0, status: 'PENDENTE', statusCode: 'ABERTO', data_vencimento: '2026-11-30',
  financialSummary: { highlightValue: 99.9 },
};
const ok = (data) => ({ data, error: null });
const unavailable = (status, code) => ({ data: null, error: { context: Response.json({ code }, { status }) } });
const statusResponse = (options = {}) => ok({
  success: true, requestId, receivableId, environment: 'production', providerStatus: 'failed', ...options,
});
const fixture = { calls: [], sdk: [], bank: [], respond: null };

test('student payment choices preserve the same Banese title and recover after safe card release', async () => {
  const dom = new JSDOM('<main></main>', { url: 'http://localhost/' });
  const environment = new Map();
  const browserGlobals = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'sessionStorage', 'Event', 'fetch',
    'IS_REACT_ACT_ENVIRONMENT', '__studentCheckoutFixture'];
  for (const key of browserGlobals) {
    environment.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    const value = key === 'window' ? dom.window
      : key === 'IS_REACT_ACT_ENVIRONMENT' ? true
      : key === '__studentCheckoutFixture' ? fixture
      : key === 'fetch' ? () => { throw new Error('Live requests are forbidden in this test'); } : dom.window[key];
    Object.defineProperty(globalThis, key, { value, configurable: true });
  }
  const timers = new Map();
  let lastTimer = 0;
  dom.window.setTimeout = callback => { timers.set(++lastTimer, callback); return lastTimer; };
  dom.window.clearTimeout = id => { timers.delete(id); };
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false }, mutations: { gcTime: Infinity } } });
  const root = createRoot(document.querySelector('main'));
  const { act, createElement: h, useEffect } = React;
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        export {default as Catalog} from './modules/aluno/cursos/components/EadOperationalCheckoutReview';
        export {default as FinanceModal} from './modules/aluno/financeiro/AlunoEadPaymentChoiceModal';
        export {default as useFinance} from './modules/aluno/financeiro/useAlunoEadPayment';
        export {default as Card} from './modules/aluno/shared/OperationalCardCheckout';
      `,
    },
    bundle: true, packages: 'external', format: 'cjs', platform: 'node', jsx: 'automatic', write: false, loader: { '.css': 'empty' },
    define: { 'import.meta.env': '{}' },
    plugins: [{ name: 'student-checkout-fixtures', setup(builder) {
      builder.onResolve({ filter: /lib\/supabase$/ }, () => ({ path: 'supabase', namespace: 'fixture' }));
      builder.onResolve({ filter: /mercado-pago-card-brick$/ }, () => ({ path: 'brick', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ contents: path === 'supabase'
        ? `export const supabase = { functions: { invoke: async (name, options) => {
            const f = globalThis.__studentCheckoutFixture; f.calls.push({name, body:options.body});
            return await f.respond(name, options.body);
          } } };`
        : `export const mountMercadoPagoCardBrick = async (_id, terms, callbacks) => {
            globalThis.__studentCheckoutFixture.sdk.push({terms, callbacks}); callbacks.onReady(); return {unmount(){}};
          };` }));
    } }],
  });
  const filename = join(process.cwd(), 'student-checkout-fixture.cjs');
  const loaded = new Module(filename);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(process.cwd());
  loaded._compile(bundle.outputFiles[0].text, filename);
  const { Card, Catalog, FinanceModal, useFinance } = loaded.exports;
  const settle = () => act(() => new Promise(resolveWait => globalThis.setTimeout(resolveWait, 25)));
  const render = async element => {
    await act(async () => root.render(h(QueryClientProvider, { client }, element)));
    await settle();
  };
  const choice = (label) => [...document.querySelectorAll('[aria-pressed]')].find(node => node.firstElementChild?.textContent.trim() === label);
  const primary = (label) => [...document.querySelectorAll('button')].find(node => node.textContent.trim() === label);
  const click = async node => { assert.ok(node); await act(async () => node.click()); await settle(); };

  try {
    let pendingDiscovery;
    let catalogReleased = false;
    let bankStarts = 0;
    fixture.respond = (_name, body) => {
      if (body.action === 'mercado-pago-card-terms') return unavailable(409, 'card_checkout_unavailable');
      if (body.action === 'mercado-pago-card-status' && body.courseId) {
        return new Promise(resolve => { pendingDiscovery = resolve; });
      }
      if (body.requestId === requestId) return statusResponse({ retryAllowed: catalogReleased });
      throw new Error('Unexpected catalog request');
    };
    await render(h(Catalog, { alunoId, view: {
      eadCheckoutReview: { course: { id: courseId, nome: 'EAD fictício', valor: 99.9, financeiro_config: {} } },
      eadPaymentMethod: 'PIX', checkoutMutation: { isPending: false }, setEadCheckoutReview() {},
      setEadPaymentMethod() {}, setEadInstallments() {}, startCheckout() { bankStarts++; },
    } }));
    assert.equal(document.querySelectorAll('[aria-pressed]').length, 3);
    assert.equal(choice('Pix').disabled, false);
    assert.equal(choice('Boleto').disabled, false);
    assert.equal(choice('Cartão de crédito').disabled, true);
    assert.equal(primary('Continuar para pagamento').disabled, false);
    await click(primary('Continuar para pagamento'));
    assert.equal(bankStarts, 1);
    assert.equal(fixture.calls.some(({body}) => body.action === 'mercado-pago-card-terms'), false);
    await act(async () => pendingDiscovery(statusResponse()));
    await settle();
    assert.ok(choice('Pix').disabled);
    assert.match(choice('Boleto').textContent, /Aguarde a conferência/);
    assert.equal(choice('Cartão de crédito').getAttribute('aria-pressed'), 'true');
    catalogReleased = true;
    const polls = [...timers.values()];
    timers.clear();
    await act(async () => { polls.forEach(poll => poll()); });
    await settle();
    assert.equal(choice('Pix').disabled, false);
    assert.equal(choice('Boleto').disabled, false);
    assert.equal(choice('Cartão de crédito').disabled, true);
    await click(primary('Continuar para pagamento'));
    assert.equal(bankStarts, 2);

    let pixAvailable = false;
    let awaitingBankCancellation = false;
    fixture.respond = (name, body) => {
      if (name === 'banese-student-payment' && body.receivableId === receivableId) {
        const charge = {
          id: receivableId, description: item.descricao, amount: 99.9, amountPaid: 0, status: 'PENDENTE',
          bankStatus: 'PENDING', environment: 'production', boleto, financialTerms: { confirmed: true },
          pix: pixAvailable ? {
            copyAndPaste: '00020126330014BR.GOV.BCB.PIX0111123456789015204000053039865802BR5908UNIVERSO6007JAPOATA6304A80F',
            qrCodeImage: 'data:image/png;base64,iVBORw0KGgoAAAA',
          } : {},
        };
        return ok({ data: { payment: charge, installments: [charge], group: { marker: 'fixture' }, payer: { name: 'Aluno fictício' } } });
      }
      if (body.action === 'mercado-pago-card-terms') {
        assert.deepEqual(body, { action: 'mercado-pago-card-terms', receivableId });
        return ok({ success: true, available: true, environment: 'production', turmaId, receivableId,
          amount: 99.9, maxInstallments: 1, publicKey: 'public-key', passInstallmentCost: false });
      }
      if (body.action === 'mercado-pago-card-status') return awaitingBankCancellation
        ? statusResponse({ providerStatus: 'processed', bankCancellationPending: true, settled: false })
        : unavailable(404, 'card_order_not_found');
      throw new Error('The registered title must never be issued again');
    };
    function FinanceTest({ payment = item } = {}) {
      const finance = useFinance({ alunoId, queryClient: client, invalidateFinance() {}, showNotice() {},
        openRegisteredBanese: (title, presentation) => fixture.bank.push({ id: title.id, presentation }) });
      useEffect(() => { finance.open(payment); }, []);
      if (!finance.selectedPayment) return null;
      return h(FinanceModal, {
        item: payment, method: finance.method, disabledReasons: finance.disabledReasons, optionsError: finance.paymentOptionsError,
        isStarting: finance.isStarting, onMethodChange: finance.setMethod, onClose: finance.close,
        onRetryOptions: finance.retryPaymentOptions, onStart: finance.start,
        cardForm: finance.card.isAvailable && h(Card, {
          target: finance.cardTarget, storageKey: finance.card.storageKey, terms: finance.card.terms,
          lookupStatus: finance.card.lookupStatus, lookupReady: finance.card.lookupReady, lookupFailed: finance.card.lookupFailed,
          refreshTerms: finance.card.refreshTerms, publishStatus: finance.card.publishStatus, onConfirmed() {},
        }),
      });
    }
    await render(h(FinanceTest));
    assert.equal(document.querySelectorAll('[aria-pressed]').length, 3);
    assert.match(choice('Pix').textContent, /ainda não disponibilizou/);
    assert.equal(choice('Pix').disabled, true);
    assert.equal(choice('Boleto').disabled, false);
    assert.equal(choice('Cartão de crédito').disabled, false);
    await click(choice('Boleto'));
    await click(primary('Continuar pagamento'));
    assert.deepEqual(fixture.bank, [{ id: receivableId, presentation: 'BOLETO' }]);
    pixAvailable = true;
    await render(null);
    await client.invalidateQueries({ queryKey: ['aluno-banese-payment', alunoId, receivableId] });
    await render(h(FinanceTest));
    assert.equal(choice('Pix').disabled, false);
    await click(choice('Pix'));
    await click(primary('Continuar pagamento'));
    assert.deepEqual(fixture.bank.at(-1), { id: receivableId, presentation: 'PIX' });
    assert.equal(fixture.calls.some(({ name, body }) => name === 'payment-checkout' && !body.action), false);

    awaitingBankCancellation = true;
    await render(null);
    await render(h(FinanceTest));
    assert.ok(choice('Pix').disabled);
    assert.ok(choice('Boleto').disabled);
    assert.match(document.body.textContent, /Cartão confirmado\. Aguardando a confirmação do cancelamento do BolePix\./);
    assert.doesNotMatch(document.body.textContent, /Pagamento confirmado/);

    // The disabled EAD card endpoint may be unavailable, while the already
    // registered BolePix remains valid and must open without a second issue.
    const eadItem = { ...item, modalidade: 'EAD' };
    await render(null);
    client.removeQueries({ queryKey: ['aluno-card-checkout-status'] });
    const respondForRegistered = fixture.respond;
    const previousCalls = fixture.calls.length;
    let finishLegacyRead;
    let legacyReadFailed = false;
    fixture.respond = (name, body) => body.action === 'mercado-pago-card-status'
      ? legacyReadFailed ? unavailable(503, 'card_lookup_unavailable')
        : new Promise(resolve => { finishLegacyRead = resolve; })
      : respondForRegistered(name, body);
    await render(h(FinanceTest, { payment: eadItem }));
    assert.equal(choice('Boleto').disabled, false);
    assert.equal(choice('Cartão de crédito').disabled, true);
    legacyReadFailed = true;
    await act(async () => {
      finishLegacyRead(unavailable(503, 'card_lookup_unavailable'));
      await new Promise(resolveWait => globalThis.setTimeout(resolveWait, 1100));
    });
    await settle();
    assert.equal(client.getQueryState(['aluno-card-checkout-status', alunoId, `universo.cartao.${alunoId}.${receivableId}`])?.status, 'error');
    assert.equal(choice('Boleto').disabled, false);
    await click(choice('Boleto'));
    await click(primary('Continuar pagamento'));
    assert.deepEqual(fixture.bank.at(-1), { id: receivableId, presentation: 'BOLETO' });
    assert.equal(fixture.calls.slice(previousCalls).some(({body}) => body.action === 'mercado-pago-card-terms'), false);
    assert.equal(fixture.calls.some(({name, body}) => name === 'payment-checkout' && !body.action), false);

  } finally {
    await act(async () => root.unmount());
    client.clear();
    dom.window.close();
    for (const [key, descriptor] of environment) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});
