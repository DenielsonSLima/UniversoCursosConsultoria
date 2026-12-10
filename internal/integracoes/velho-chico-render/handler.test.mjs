import assert from 'node:assert/strict';
import { test } from 'node:test';
import { routeRenderAsset } from './assets.js';
import { createRaceRenderHandler } from './handler.js';

const ticket = 'a'.repeat(64);
const request = (value, headers = {}) => new Request('https://www.universocc.com.br/api/velho-chico-render', {
  method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ ticket: value }),
});

test('a geração só recebe o snapshot resgatado com um ticket válido, e retorna somente o PDF', async () => {
  const renderPdf = async (input) => {
    assert.deepEqual(input, { fixture: 'snapshot sintético' });
    return new TextEncoder().encode('%PDF-1.7');
  };
  const fetcher = async (url, options) => {
    assert.match(url, /\.supabase\.co\/functions\/v1\/velho-chico-run-certificate\/render-payload$/);
    assert.deepEqual(JSON.parse(options.body), { ticket });
    return Response.json({ fixture: 'snapshot sintético' });
  };
  const response = await createRaceRenderHandler({ renderPdf, fetcher })(request(ticket));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/pdf');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(await response.text(), '%PDF-1.7');
});

test('ticket inválido, origem de navegador e ticket recusado não iniciam a composição', async () => {
  let sourceCalls = 0;
  const handler = createRaceRenderHandler({
    renderPdf: () => assert.fail('chamou o compositor sem ticket'),
    fetcher: () => { sourceCalls += 1; return new Response(null, { status: 404 }); },
  });
  assert.equal((await handler(request('bad'))).status, 404);
  assert.equal((await handler(request(ticket, { origin: 'https://www.universocc.com.br' }))).status, 404);
  assert.equal(sourceCalls, 0);
  assert.equal((await handler(request(ticket))).status, 404);
  assert.equal(sourceCalls, 1);
});

test('o documento de render só lê imagens do bucket público autorizado', async () => {
  let fetches = 0;
  let aborted = 0;
  const intercept = (url, kind) => ({
    url: () => url, resourceType: () => kind, method: () => 'GET',
    respond: async ({ body }) => assert.equal(body.toString(), 'image'),
    abort: async () => { aborted += 1; },
  });
  const fetcher = async (_url, options) => {
    fetches += 1;
    assert.equal(options.redirect, 'error');
    return new Response('image', { headers: { 'content-type': 'image/png' } });
  };
  await routeRenderAsset(intercept('https://other.example/document.png', 'image'), fetcher);
  await routeRenderAsset(intercept('https://kfekgwyqozhicpfuunpo.supabase.co/storage/v1/object/public/assinaturas/x.png', 'image'), fetcher);
  await routeRenderAsset(intercept('https://kfekgwyqozhicpfuunpo.supabase.co/storage/v1/object/public/documentos/template.png', 'script'), fetcher);
  await routeRenderAsset(intercept('https://kfekgwyqozhicpfuunpo.supabase.co/storage/v1/object/public/documentos/template.png', 'image'), fetcher);
  await routeRenderAsset(intercept('https://kfekgwyqozhicpfuunpo.supabase.co/storage/v1/object/public/documentos/template.png', 'fetch'), fetcher);
  assert.equal(aborted, 3);
  assert.equal(fetches, 2);
});
