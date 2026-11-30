import { getCredential } from './credentials.ts';
import { credentialWebhookUrlFor, extractSecretInput, pickMetadata } from './config.ts';
import { loadMercadoPagoOrdersKeys, testMercadoPagoOrdersCredential } from './mercado-pago-orders-credentials.ts';
import type { MercadoPagoOrdersEnvironment } from './mercado-pago-orders-readiness.ts';

export class MercadoPagoConfigurationConflict extends Error {}

async function saveConfiguration(admin: any, rpc: string, payload: Record<string, unknown>) {
  const { data, error } = await admin.rpc(rpc, payload);
  if (error?.code === 'PT409') throw new MercadoPagoConfigurationConflict(error.message);
  if (error || !data?.id) throw new Error('Não foi possível gravar a configuração do Mercado Pago.');
  return data;
}

export async function manageMercadoPagoCredentials(input: {
  admin: any;
  actorId: string;
  action: 'save-credential' | 'test-connection';
  body: Record<string, any>;
  supabaseUrl: string;
}) {
  const { admin, actorId, action, body, supabaseUrl } = input;
  const { environment } = body;
  if (environment !== 'sandbox' && environment !== 'production') {
    throw new Error('Selecione explicitamente o ambiente da credencial Mercado Pago.');
  }
  const current = await getCredential(admin, 'mercado_pago', environment);
  const metadata = pickMetadata(body.metadata);
  const suppliedApplication = String(body.metadata?.applicationId ?? body.metadata?.application_id ?? '').trim();
  const existingApplication = String(current?.metadata?.applicationId ?? current?.metadata?.application_id ?? '');
  if (suppliedApplication && suppliedApplication !== existingApplication) {
    throw new MercadoPagoConfigurationConflict('A identificação da aplicação Mercado Pago exige configuração assistida.');
  }
  const proposedMerchant = String(metadata.merchantId ?? '').trim();
  if (proposedMerchant && !/^[0-9]{1,40}$/.test(proposedMerchant)) {
    throw new Error('Informe o ID numérico da conta vendedora Mercado Pago.');
  }
  const secrets = extractSecretInput(body);
  const keys = await loadMercadoPagoOrdersKeys(admin, environment, secrets);
  const verified = (keys.accessToken && keys.publicKey && keys.webhookSecret) || action === 'test-connection'
    ? await testMercadoPagoOrdersCredential({ keys, environment,
      expectedMerchantId: proposedMerchant || current?.metadata?.merchantId || current?.metadata?.merchant_id,
    }) : null;

  const identity = {
    p_environment: environment, p_expected_id: current?.id ?? null,
    p_expected_updated_at: current?.updated_at ?? null, p_actor_id: actorId,
  };
  if (action === 'test-connection') {
    if (current?.id && !Object.values(secrets).some(Boolean)) {
      await saveConfiguration(admin, 'mercado_pago_save_credentials', {
        ...identity, p_patch: { merchantId: verified?.merchantId, testStatus: verified?.status },
      });
    }
    return { success: true, ...verified };
  }

  const credential = await saveConfiguration(admin, 'mercado_pago_save_credentials', {
    ...identity, p_patch: {
      accessToken: secrets.access_token || undefined, publicKey: secrets.public_key || undefined,
      webhookSecret: secrets.webhook_secret || undefined, merchantId: verified?.merchantId,
      testStatus: verified?.status ?? 'PENDING', notes: typeof metadata.notes === 'string' ? metadata.notes : undefined,
      label: body.label || current?.label,
      webhookUrl: body.webhookUrl || current?.webhook_url || credentialWebhookUrlFor(supabaseUrl, 'mercado_pago', environment),
    },
  });
  return { success: true, credential };
}

export const saveMercadoPagoCardRoute = (input: {
  admin: any; environment: MercadoPagoOrdersEnvironment; modalidade: string;
  credential: { id?: string; updated_at?: string } | null; enabled: boolean; notes: string | null;
}) => saveConfiguration(input.admin, 'mercado_pago_save_card_route', {
  p_environment: input.environment, p_modalidade: input.modalidade,
  p_credential_id: input.credential?.id ?? null, p_expected_updated_at: input.credential?.updated_at ?? null,
  p_enabled: input.enabled, p_notes: input.notes,
});
