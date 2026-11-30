import { getCredential } from '../api/credentials.ts';
import {
  decodeMercadoPagoCardOrder, type MercadoPagoCardOrderIdentity, verifyMercadoPagoCardAccount,
} from '../mercado-pago/orders/client.ts';
import type { CheckoutRuntime } from './types.ts';

const ordersUrl = 'https://api.mercadopago.com/v1/orders';
const orderIdPattern = /^ORD[A-Z0-9]{8,64}$/;

export async function findMercadoPagoCardOrder(identity: MercadoPagoCardOrderIdentity, createdAt: string,
  accessToken: string, request: typeof fetch = fetch, now = Date.now(), releasedOrders: ReadonlySet<string> = new Set()) {
  const created = Date.parse(createdAt);
  if (!Number.isFinite(created) || created > now) return null;
  const search = new URLSearchParams({
    external_reference: identity.receivableId, type: 'online', page_size: '20',
    begin_date: new Date(created - 120_000).toISOString(),
    end_date: new Date(Math.min(now, created + 86_400_000)).toISOString(),
  });
  const headers = { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' };
  const receive = (url: string) => request(url, { headers, redirect: 'error', signal: AbortSignal.timeout(7000) });
  const lookup = await receive(`${ordersUrl}?${search}`);
  if (!lookup.ok) return null;
  const { data, paging } = await lookup.json();
  if (!Array.isArray(data) || Number(paging?.total ?? data.length) !== data.length) return null;
  const candidates = data.filter(item => !releasedOrders.has(item?.id));
  if (candidates.length !== 1) return null;
  const match = candidates[0];
  if (match?.external_reference !== identity.receivableId || typeof match.id !== 'string' || !orderIdPattern.test(match.id)) return null;
  const result = await receive(`${ordersUrl}/${match.id}`);
  if (!result.ok) return null;
  const order = decodeMercadoPagoCardOrder(await result.json(), identity);
  return order.orderId === match.id ? order : null;
}

export async function recoverMercadoPagoCardAttempt(runtime: Pick<CheckoutRuntime, 'admin'>, attempt: any, userId: string) {
  if (attempt.order_id || !['SUBMITTING', 'REVIEW'].includes(attempt.state)) return false;
  if (attempt.state === 'SUBMITTING' && Date.now() - Date.parse(attempt.created_at) < 25_000) return false;
  try {
    const environment = attempt.environment;
    if (environment !== 'production' && environment !== 'sandbox') return false;
    const credential = await getCredential(runtime.admin, 'mercado_pago', environment);
    if (credential?.id !== attempt.credential_id) return false;
    const account = await verifyMercadoPagoCardAccount({ admin: runtime.admin, environment, credential });
    if (account.merchantId !== attempt.merchant_id || (attempt.application_id && account.applicationId !== attempt.application_id)) return false;
    const { data: history, error: historyError } = await runtime.admin.from('mercado_pago_card_attempts')
      .select('order_id').eq('receivable_id', attempt.receivable_id).eq('environment', environment).eq('state', 'RELEASED').limit(20);
    if (historyError) return false;
    const order = await findMercadoPagoCardOrder({
      receivableId: attempt.receivable_id, environment, amount: Number(attempt.amount),
      merchantId: attempt.merchant_id, applicationId: attempt.application_id,
      card: { paymentMethodId: attempt.payment_method_id, installments: attempt.installments },
    }, attempt.created_at, account.accessToken, fetch, Date.now(), new Set((history || []).map((row: { order_id: string }) => row.order_id)));
    if (!order) return false;
    const { data, error } = await runtime.admin.rpc('mercado_pago_bind_card_order', {
      p_request_id: attempt.request_id, p_user_id: userId, p_order: order,
    });
    return !error && data?.orderId === order.orderId && data?.receivableId === attempt.receivable_id;
  } catch {
    return false;
  }
}
