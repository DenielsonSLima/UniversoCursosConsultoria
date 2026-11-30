import { getGatewaySecret } from './credentials.ts';
import type { MercadoPagoOrdersEnvironment } from './mercado-pago-orders-readiness.ts';

const api = 'https://api.mercadopago.com';
const keyNames = ['access_token', 'public_key', 'webhook_secret'] as const;
const publicKeyFormat = /^(?:APP_USR|TEST)-[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$/;

export function isMercadoPagoOrdersPublicKey(value: string, environment: MercadoPagoOrdersEnvironment) {
  return publicKeyFormat.test(value) && (environment === 'sandbox' || value.startsWith('APP_USR-'));
}

export async function loadMercadoPagoOrdersKeys(
  admin: any,
  environment: MercadoPagoOrdersEnvironment,
  provided: Partial<Record<string, string>> = {},
) {
  if (Object.entries(provided).some(([key, value]) => value && !keyNames.some(name => name === key))) {
    throw new Error('Preencha apenas Public Key, Access Token e Webhook Secret do Mercado Pago.');
  }
  const [previousAccess, previousPublic, previousWebhook] = await Promise.all(
    keyNames.map(name => getGatewaySecret(admin, 'mercado_pago', environment, name)),
  );
  const accessToken = provided.access_token || previousAccess;
  const publicKey = provided.public_key || previousPublic;
  const webhookSecret = provided.webhook_secret || previousWebhook;
  if (publicKey && (!isMercadoPagoOrdersPublicKey(publicKey, environment) ||
    [accessToken, webhookSecret, previousAccess, previousWebhook].some(value => value === publicKey))) {
    throw new Error('Informe a Public Key exibida para o ambiente selecionado nas credenciais do Mercado Pago.');
  }
  return { accessToken, publicKey, webhookSecret };
}

export async function verifyMercadoPagoOrdersSeller(input: {
  accessToken: string;
  environment: MercadoPagoOrdersEnvironment;
  expectedMerchantId?: unknown;
  request?: typeof fetch;
}) {
  const { accessToken, environment, expectedMerchantId, request = fetch } = input;
  try {
    const response = await request(`${api}/users/me`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) {
      const account = await response.json();
      const merchantId = String(account?.id ?? '');
      const expected = String(expectedMerchantId ?? '').trim();
      if (/^[0-9]{1,40}$/.test(merchantId) && (!expected || merchantId === expected) && account.site_id === 'MLB' &&
        Array.isArray(account.tags) && account.tags.includes('test_user') === (environment === 'sandbox')) {
        return merchantId;
      }
    }
  } catch {
    // A mensagem da API não é repassada a quem configurou a credencial.
  }
  throw new Error('Não foi possível confirmar a conta vendedora do Mercado Pago para o ambiente selecionado.');
}

export async function testMercadoPagoOrdersCredential(input: {
  keys: Awaited<ReturnType<typeof loadMercadoPagoOrdersKeys>>;
  environment: MercadoPagoOrdersEnvironment;
  expectedMerchantId?: unknown;
  request?: typeof fetch;
}) {
  const { accessToken, publicKey, webhookSecret } = input.keys;
  if (!accessToken || !publicKey || !webhookSecret) {
    throw new Error('Informe Public Key, Access Token e Webhook Secret antes de testar o Mercado Pago.');
  }
  const merchantId = await verifyMercadoPagoOrdersSeller({ ...input, accessToken });
  return { status: 'OK', message: `Conexão validada com a conta vendedora ${merchantId}.`, merchantId };
}
