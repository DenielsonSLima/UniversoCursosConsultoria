import assert from 'node:assert/strict';
import {
  isMercadoPagoOrdersPublicKey, loadMercadoPagoOrdersKeys, testMercadoPagoOrdersCredential,
} from './mercado-pago-orders-credentials.ts';

const publicKey = 'APP_USR-12345678-abcd-4567-8def-123456789abc';
const sandboxKey = 'TEST-23456789-bcde-4678-9ef0-23456789abcd';
const privateToken = 'APP_USR-fixture-non-public-token';
const webhookSecret = 'synthetic-webhook-secret';

const mockVault = (secrets: Record<string, string> = {}) => ({
  rpc(name: string, { p_secret_name }: { p_secret_name: string }) {
    assert.equal(name, 'payment_gateway_get_secret');
    const kind = p_secret_name.replace(/^payment_gateway_mercado_pago_(sandbox|production)_/, '');
    return Promise.resolve({ data: secrets[kind] ?? null, error: null });
  },
});

Deno.test('Aceita apenas a estrutura da chave pública do Mercado Pago e o ambiente correspondente', () => {
  assert.equal(isMercadoPagoOrdersPublicKey(publicKey, 'production'), true);
  assert.equal(isMercadoPagoOrdersPublicKey(publicKey, 'sandbox'), true);
  assert.equal(isMercadoPagoOrdersPublicKey(sandboxKey, 'sandbox'), true);
  assert.equal(isMercadoPagoOrdersPublicKey(sandboxKey, 'production'), false);
  for (const malformed of [privateToken, webhookSecret, `${publicKey}-suffix`, ` ${publicKey}`, 'not-a-key']) {
    assert.equal(isMercadoPagoOrdersPublicKey(malformed, 'sandbox'), false);
  }
});

Deno.test('Recusa o mesmo valor público se ele estiver cadastrado como segredo privado', async () => {
  for (const name of ['access_token', 'webhook_secret']) {
    await assert.rejects(() => loadMercadoPagoOrdersKeys(mockVault({ [name]: publicKey }), 'sandbox', { public_key: publicKey }), /Public Key/);
    await assert.rejects(() => loadMercadoPagoOrdersKeys(mockVault({ public_key: publicKey, [name]: publicKey }), 'sandbox'), /Public Key/);
    await assert.rejects(() => loadMercadoPagoOrdersKeys(mockVault({ public_key: publicKey }), 'sandbox', { [name]: publicKey }), /Public Key/);
  }
  await assert.rejects(() => loadMercadoPagoOrdersKeys(mockVault({}), 'sandbox', { webhook_token: 'not-supported' }), /Preencha apenas/);
  assert.deepEqual(await loadMercadoPagoOrdersKeys(mockVault({ access_token: privateToken }), 'sandbox'), {
    accessToken: privateToken, publicKey: null, webhookSecret: null,
  });
});

Deno.test('Teste administrativo usa `/users/me` e confirma conta, país e ambiente sem repassar dados da API', async () => {
  const keys = await loadMercadoPagoOrdersKeys(mockVault({
    access_token: privateToken, public_key: publicKey, webhook_secret: webhookSecret,
  }), 'sandbox');
  const merchant = { id: '8624', site_id: 'MLB', tags: ['test_user'] };
  const request = async (target: string | URL | Request, init?: RequestInit) => {
    assert.equal(target, 'https://api.mercadopago.com/users/me');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.body, undefined);
    assert.equal(new Headers(init?.headers).get('Authorization'), `Bearer ${privateToken}`);
    return Response.json(merchant);
  };
  assert.deepEqual(await testMercadoPagoOrdersCredential({ keys, environment: 'sandbox', request }), {
    status: 'OK', message: 'Conexão validada com a conta vendedora 8624.', merchantId: '8624',
  });
  await assert.rejects(() => testMercadoPagoOrdersCredential({ keys, environment: 'production', request }), /ambiente/);
  await assert.rejects(() => testMercadoPagoOrdersCredential({ keys, environment: 'sandbox', expectedMerchantId: '1000', request }), /ambiente/);
  await assert.rejects(() => testMercadoPagoOrdersCredential({ keys, environment: 'sandbox',
    request: async () => Response.json({ ...merchant, site_id: 'MLA' }),
  }), /ambiente/);
  await assert.rejects(() => testMercadoPagoOrdersCredential({ keys, environment: 'production',
    request: async () => Response.json({ id: '8624', site_id: 'MLB' }),
  }), /ambiente/);
  await assert.rejects(() => testMercadoPagoOrdersCredential({ keys, environment: 'sandbox',
    request: async () => Response.json({ details: webhookSecret }, { status: 403 }),
  }), (error: Error) => !error.message.includes(webhookSecret) && /ambiente/.test(error.message));
});
