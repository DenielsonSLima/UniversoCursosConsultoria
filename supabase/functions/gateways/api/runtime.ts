import { saveGatewayRuntimeConfig } from "../runtime-config.ts";
import { getPaymentIssuerOverview } from "./issuer.ts";
import { isCredentialConfiguredForRoute } from "./credentials.ts";
import type { Environment } from "./config.ts";
import { mercadoPagoOrdersCheckoutEnabled } from './mercado-pago-orders-readiness.ts';
import { loadMercadoPagoOrdersKeys } from './mercado-pago-orders-credentials.ts';

async function hasVerifiedMercadoPagoRoute(admin: any, environment: Environment) {
  const { data: routes, error } = await admin.from('payment_gateway_routes').select('credential_id')
    .eq('provider_code', 'mercado_pago').eq('payment_method', 'CREDIT_CARD').eq('environment', environment)
    .eq('enabled', true).in('modalidade', ['EAD', 'TECNICO', 'LIVRE', 'ESPECIALIZACAO']);
  if (error) throw error;
  const ids = [...new Set((routes || []).map((route: { credential_id?: string }) => route.credential_id).filter(Boolean))];
  if (!ids.length) return false;
  const { data: credentials, error: credentialError } = await admin.from('payment_gateway_credentials').select('*')
    .eq('provider_code', 'mercado_pago').eq('environment', environment).in('id', ids);
  if (credentialError) throw credentialError;
  for (const credential of credentials || []) {
    if (credential.last_test_status === 'OK'
      && await isCredentialConfiguredForRoute(admin, 'mercado_pago', environment, 'CREDIT_CARD', credential)) {
      const keys = await loadMercadoPagoOrdersKeys(admin, environment).catch(() => null);
      if (keys?.accessToken && keys.publicKey && keys.webhookSecret) return true;
    }
  }
  return false;
}

const assertEnabledEnvironmentReady = async (admin: any, environment: Environment) => {
  const { config: issuer } = await getPaymentIssuerOverview(admin);
  if (!issuer?.active || !issuer.applies_to_all_polos || !issuer.issuer) {
    throw new Error("O emissor financeiro global deve ser uma matriz ativa antes de ativar a integracao.");
  }
  const { data: routes, error: routeError } = await admin
    .from("payment_gateway_routes")
    .select("modalidade, provider_code, payment_method, environment, credential_id, enabled")
    .eq("provider_code", "banese_card")
    .eq("payment_method", "BOLETO")
    .eq("environment", environment)
    .eq("enabled", true)
    .in("modalidade", environment === "production"
      ? ["EAD", "TECNICO", "OUTROS_CREDITOS"] : ["EAD"]);
  if (routeError) throw routeError;
  const credentialIds = [...new Set((routes || []).map((route: any) => route.credential_id).filter(Boolean))];
  if (credentialIds.length === 0) {
    if (mercadoPagoOrdersCheckoutEnabled(environment)) {
      if (await hasVerifiedMercadoPagoRoute(admin, environment)) return;
      throw new Error('Ative uma rota homologada com credencial validada no ambiente selecionado.');
    }
    throw new Error("Ative uma rota de boleto Banese homologada neste ambiente antes de ativar a integracao.");
  }
  const { data: credentials, error: credentialError } = await admin
    .from("payment_gateway_credentials")
    .select("*")
    .eq("provider_code", "banese_card")
    .eq("environment", environment)
    .in("id", credentialIds);
  if (credentialError) throw credentialError;
  for (const credential of credentials || []) {
    if (await isCredentialConfiguredForRoute(admin, "banese_card", environment, "BOLETO", credential)) {
      return;
    }
  }
  if (mercadoPagoOrdersCheckoutEnabled(environment) && await hasVerifiedMercadoPagoRoute(admin, environment)) return;
  throw new Error("A credencial Banese do ambiente selecionado nao esta pronta para ativar a integracao.");
};

// Esta ação altera somente o interruptor e o ambiente; nunca prepara ou emite títulos.
export const saveBankingRuntimeConfiguration = async (
  admin: any,
  body: { enabled?: unknown; activeEnvironment?: unknown },
  updatedBy: string,
) => {
  const environment = body.activeEnvironment;
  if (environment !== "sandbox" && environment !== "production") {
    throw new Error("Selecione explicitamente sandbox ou producao para a integracao bancaria.");
  }
  if (typeof body.enabled !== "boolean") {
    throw new Error("Informe se a integracao bancaria deve ficar ativa ou inativa.");
  }
  // Desligar permanece possível mesmo com rota, credencial ou emissor indisponíveis.
  if (body.enabled) await assertEnabledEnvironmentReady(admin, environment);
  return saveGatewayRuntimeConfig(admin, {
    enabled: body.enabled,
    activeEnvironment: environment,
    updatedBy,
  });
};
