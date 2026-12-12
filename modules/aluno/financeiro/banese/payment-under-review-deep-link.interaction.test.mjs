import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const { JSDOM } = require(process.env.JSDOM_MODULE_PATH || 'jsdom');

test('O atalho do boleto em revisão descarta detalhes pagáveis antigos no cache', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'banese-deep-link-'));
  const bundle = join(dir,'fixture.cjs');
  const dom = new JSDOM('<main id="root"></main>', { url:'https://example.invalid' });
  const globals = ['window','document','HTMLElement','Element','Node','navigator','location','IS_REACT_ACT_ENVIRONMENT','fetch',
    'BroadcastChannel','MessageChannel'];
  const before = Object.fromEntries(globals.map(key => [key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  const channels = [];
  let networkCalls = 0;
  let app;
  let cache;
  let act;
  try {
    for (const key of globals.slice(0,7)) Object.defineProperty(globalThis,key,{
      value:key === 'window' ? dom.window : dom.window[key],configurable:true,
    });
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    // Auth and bundled React.act create Node-backed ports outside JSDOM's lifetime.
    globalThis.BroadcastChannel = class extends BroadcastChannel {
      constructor(name) { super(name); channels.push(this); }
    };
    globalThis.MessageChannel = class extends MessageChannel {
      constructor() { super(); channels.push(this.port1, this.port2); }
    };
    globalThis.fetch = async () => { networkCalls++; throw Error('Rede desativada no teste'); };
    dom.window.matchMedia = () => ({ matches:false,addEventListener(){},removeEventListener(){} });
    await build({
      stdin: { contents:`
        export {default as React, act} from 'react';
        export {createRoot} from 'react-dom/client';
        export {MemoryRouter} from 'react-router';
        export {QueryClient, QueryClientProvider} from '@tanstack/react-query';
        export {default as FinanceiroPage} from './FinanceiroPage';
        export {alunoFinanceiroKeys} from './financeiro.queries';`,
        resolveDir:resolve(import.meta.dirname,'..'),
      },
      define:{'import.meta.env':JSON.stringify({ VITE_SUPABASE_URL:'https://example.invalid',VITE_SUPABASE_ANON_KEY:'fixture' })},
      outfile:bundle, bundle:true, platform:'node',format:'cjs',jsx:'automatic',logLevel:'silent',
    });
    const api = require(bundle);
    act = api.act;
    const h = api.React.createElement;
    cache = new api.QueryClient({defaultOptions:{queries:{retry:false}}});
    const item = {id:'title',statusCode:'EM_REVISAO',status:'EM_REVISAO',gateway_provider:'banese_card',
      gateway_environment:'production',gateway_payment_method:'BOLETO',gateway_boleto_linha_digitavel:'9'.repeat(47),
      gateway_boleto_codigo_barras:'9'.repeat(44)};
    const filters = {search:'',startDate:'',endDate:'',modality:'TODOS',status:'ABERTO',page:1,pageSize:8};
    cache.setQueryData(api.alunoFinanceiroKeys.detail('student',item.id),item);
    cache.setQueryData(api.alunoFinanceiroKeys.list('student',filters),{ items:[item],summary:{},pagination:{currentPage:1} });
    cache.setQueryData(['aluno-banese-payment','student',item.id],[{...item,status:'PENDENTE'}]);
    app = api.createRoot(document.getElementById('root'));
    await act(async () => app.render(h(api.QueryClientProvider,{client:cache},
      h(api.MemoryRouter,{initialEntries:['/?module=financeiro&banesePayment=title']},h(api.FinanceiroPage,{alunoId:'student'})))));
    assert.match(document.body.textContent,/Pagamento confirmado pelo Banese/);
    assert.ok(document.querySelector('[aria-label="Voltar para o financeiro"]'));
    assert.equal(document.querySelectorAll('iframe,embed,object,canvas').length,0);
    assert.doesNotMatch(document.body.textContent,/Copiar|Baixar boleto|Abrir boleto|Tentar novamente/i);
    assert.equal(networkCalls,0);
  } finally {
    if (app) await act(async () => app.unmount());
    cache?.clear();
    dom.window.close();
    for (const channel of channels) channel.close();
    for (const key of globals) {
      if (before[key]) Object.defineProperty(globalThis,key,before[key]);
      else delete globalThis[key];
    }
    await rm(dir,{recursive:true,force:true});
  }
});
