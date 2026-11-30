export type MercadoPagoOrdersEnvironment = 'sandbox' | 'production';

const readEnvironment = (name: string) => {
  try {
    return Deno.env.get(name);
  } catch {
    return undefined;
  }
};

const instanceOrigin = (value: string | undefined) => {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password &&
      url.pathname === '/' && !url.search && !url.hash ? url.origin : null;
  } catch {
    return null;
  }
};

export function mercadoPagoOrdersCheckoutEnabled(environment?: MercadoPagoOrdersEnvironment): boolean {
  const isolated = readEnvironment('MERCADO_PAGO_ORDERS_SANDBOX_ISOLATED_INSTANCE') === 'true';
  if (environment === 'production' || !isolated) {
    return environment !== 'sandbox' && !isolated && readEnvironment('MERCADO_PAGO_ORDERS_PRODUCTION_ENABLED') === 'true';
  }
  const declaredInstance = instanceOrigin(readEnvironment('MERCADO_PAGO_ORDERS_SANDBOX_SUPABASE_URL'));
  return readEnvironment('MERCADO_PAGO_ORDERS_SANDBOX_ENABLED') === 'true' &&
    declaredInstance !== null && declaredInstance === instanceOrigin(readEnvironment('SUPABASE_URL'));
}
