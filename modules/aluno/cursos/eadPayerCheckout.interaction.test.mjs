import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React, { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useSearchParams } from 'react-router';

const base = fileURLToPath(new URL('../../../', import.meta.url));
const jsdomModule = process.env.EAD_TEST_JSDOM_MODULE;
const { JSDOM } = await import(jsdomModule ? pathToFileURL(resolve(jsdomModule)).href : 'jsdom');
const create = React.createElement;
const courseId = 'curso-de-teste';
const student = 'aluno-de-teste';
const registeredId = '00000000-0000-4000-8000-000000000001';
const address = { endereco: 'Rua de teste', cep: '49000-000', bairro: 'Centro', cidade: 'Aracaju', uf: 'SE' };

const stubs = {
  'lib/supabase': 'export const supabase = globalThis.__eadPayer.supabase;',
  'asaas.service': 'export const paymentCheckoutService = globalThis.__eadPayer.options;',
  'financeiro.queries': 'export const alunoFinanceiroPaymentOptions = () => ({queryKey:["payment"], queryFn:async()=>null});',
  'banese-payment.utils': 'export const isBanesePayment=()=>false;',
  'useOperationalCardTerms': 'export default () => globalThis.__eadPayer.card;',
  'mercado-pago-card.service': 'export const isOperationalCardId = (id) => Boolean(id);',
  'OperationalCardCheckout': 'export default () => "Cartão disponível";',
  'aluno-course-access.queries': 'export const invalidateAlunoCourseAccessQueries=()=>{};',
  'EadCouponField': 'export default () => "Aplicar cupom";',
  'perfil.service': `export const alunoPerfilService = globalThis.__eadPayer.profile;
    export const alunoPerfilKeys=Object.fromEntries(["profile","documents","vacinaContexts","vacinas"].map(key=>[key,id=>[key,id]]));`,
  'PerfilDadosTab': 'import React from "react"; export default ({onSave,editAddress})=>React.createElement("button",{onClick:()=>onSave(globalThis.__eadPayer.address)},editAddress ? "Salvar endereço" : "Alterar dados");',
  'ToastNotification': 'export default ()=>null; export const useToast=()=>({toast:{success(){},error(){}}});',
  'use-documentos-aluno-realtime': 'export const useDocumentosAlunoRealtime=()=>{};',
  'vacinas.service': 'export const alunoVacinasService={};',
  ...Object.fromEntries(['PerfilDocumentosTab','PerfilGoogleTab','PerfilSenhaTab','PerfilVacinasTab'].map(name=>[name, 'export default ()=>null;'])),
};

async function compile(directory) {
  const outfile = resolve(directory, 'ead-payer.mjs');
  await build({ stdin: { resolveDir: base, contents: `
    export { default as Checkout } from './modules/aluno/cursos/components/EadOperationalCheckoutReview';
    export { default as Profile } from './modules/aluno/perfil/PerfilPage';` },
    bundle: true, outfile, platform: 'node', format: 'esm', packages: 'external', jsx: 'automatic',
    plugins: [{ name: 'ead-profile-fixtures', setup(builder) {
      builder.onResolve({ filter: /^\./ }, ({ path }) => {
        const name = Object.keys(stubs).find(key => path.endsWith('/' + key));
        return name ? { path: name, namespace: 'fixture' } : undefined;
      });
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) =>
        ({ contents: stubs[path], loader: 'js', resolveDir: base }));
    } }],
  });
  return import(pathToFileURL(outfile).href);
}

test('catálogo confere cadastro salvo antes de emitir e preserva as demais formas de pagamento', async () => {
  await mkdir(resolve(base, 'tmp'), { recursive: true });
  const directory = await mkdtemp(resolve(base, 'tmp/test-ead-payer-'));
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/aluno' });
  const previous = new Map();
  for (const key of ['window', 'document', 'HTMLElement', 'Node', 'navigator', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true,
      value: key === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[key] });
  }
  const initial = { nome: 'Aluno de teste', cpf_cnpj: '00000000000' };
  let payer = { ...initial }, readCount = 0, submissionCount = 0, freeCount = 0, saveCount = 0;
  let purchase = null, coupon, failRead = false, deferRead;
  const optionTargets = [];
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0, gcTime: Infinity } } });
  const bankMethods = ['PIX', 'BOLETO'].map(id => ({ id, checkoutMethod: 'BOLETO' }));
  const card = { lookupReady: true, bankBlockReason: null };
  globalThis.__eadPayer = {
    address, card,
    supabase: { from(table) {
      assert.equal(table, 'parceiros');
      const filters = {};
      return { select(columns) { assert.match(columns, /endereco/); return this; },
        eq(key,value) { filters[key]=value; return this; }, abortSignal() { return this; },
        async single() {
          assert.deepEqual(filters, { id: student, tipo: 'Aluno' });
          readCount++;
          if (deferRead) await deferRead;
          return failRead ? { error: Error('offline') } : { data: { ...payer } };
        },
      };
    } },
    options: { async getStudentEadPaymentOptions(id) { optionTargets.push(id); return { options: bankMethods }; } },
    profile: { async getProfile() { return { ...payer }; },
      async updateProfile(id,_current,values) { assert.equal(id,student); saveCount++; Object.assign(payer,values); return { ...payer }; } },
  };
  let root;
  const text = () => document.body.textContent;
  const button = label => [...document.querySelectorAll('button')].find(item => item.textContent.includes(label));
  const step = async fn => act(async () => { fn?.(); await new Promise(done=>setTimeout(done,5)); });
  const until = async predicate => {
    for (let i=0; i<80; i++) { if (predicate()) return; await step(); }
    assert.fail('Estado esperado ausente: ' + text());
  };
  try {
    const { Checkout, Profile } = await compile(directory);
    const { createRoot } = await import('react-dom/client');
    root = createRoot(document.querySelector('#root'));
    function Page() {
      const [query] = useSearchParams();
      if (query.get('module') === 'perfil') return create(Profile, { alunoId: student });
      if (query.get('courseId')) assert.equal(query.get('courseId'),courseId);
      const course = { id:courseId, nome:'Curso teste', modalidade:'EAD', valor:40, eadPurchase:purchase };
      const view = { eadCheckoutReview:{ course }, eadPaymentMethod:'PIX', eadCoupon:coupon,
        setEadCheckoutReview() {}, setEadPaymentMethod() {}, setEadInstallments() {}, checkoutMutation:{ isPending:false },
        startCheckout() { submissionCount++; } };
      return create(Checkout, { view, alunoId:student });
    }
    const render = () => root.render(create(QueryClientProvider,{client:cache},create(MemoryRouter,null,create(Page))));
    let release;
    deferRead = new Promise(done => { release = done; });
    await step(render);
    assert.equal(button('Continuar para pagamento').disabled,true);
    await step(() => { release(); deferRead = null; });
    await until(() => document.querySelector('a[href*="eadAddress"]'));
    assert.match(text(), /rua, CEP válido, bairro, cidade, UF/);
    await step(() => button('Continuar para pagamento').click());
    assert.equal(submissionCount,0);
    await step(() => document.querySelector('a').click());
    await until(() => button('Salvar endereço'));
    await step(() => button('Salvar endereço').click());
    await until(() => button('Continuar para pagamento')?.disabled === false);
    assert.equal(saveCount,1);
    assert.ok(readCount>=2);
    assert.equal(submissionCount,0);
    await step(() => button('Continuar para pagamento').click());
    assert.equal(submissionCount,1);

    payer = { ...initial }; failRead = true;
    await step(() => { void cache.invalidateQueries({ queryKey:['aluno-ead-payment-options',student] }); });
    await until(() => text().includes('Não foi possível conferir'));
    assert.equal(button('Continuar para pagamento').disabled,true);
    coupon={ code:'INTEGRAL', quote:{discountPercent:100, payableAmount:0}, redeemFree(){freeCount++;} };
    await step(render);
    await step(() => button('Confirmar curso gratuito').click());
    assert.equal(freeCount,1);
    coupon=undefined;
    Object.assign(card,{hasOpenAttempt:true,isAvailable:true,storageKey:'teste',terms:{amount:40}});
    await step(render);
    assert.match(text(), /Cartão disponível/);
    Object.assign(card,{hasOpenAttempt:false,isAvailable:false,terms:null});
    purchase={attemptState:'OPEN',canPay:true,receivableId:registeredId};
    const previousReads=readCount;
    await step(render);
    await until(() => button('Continuar para pagamento')?.disabled===false);
    assert.equal(readCount,previousReads);
    assert.deepEqual(optionTargets,[registeredId]);
    purchase={...purchase,attemptState:'RESERVED',canPay:false,canResumeAfterAddress:true};
    coupon={code:'NOVO', quote:{discountPercent:100},redeemFree(){freeCount++;}};
    await step(render);
    assert.equal(button('Confirmar curso gratuito'),undefined);
    assert.equal(button('Continuar para pagamento').disabled,false);
    assert.equal(submissionCount,1);
  } finally {
    if(root) await act(async()=>root.unmount());
    cache.clear();
    dom.window.close();
    delete globalThis.__eadPayer;
    for (const [key,value] of previous) {
      if(value) Object.defineProperty(globalThis,key,value);
      else delete globalThis[key];
    }
    await rm(directory,{recursive:true,force:true});
  }
});
