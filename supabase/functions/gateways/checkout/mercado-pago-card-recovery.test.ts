import assert from 'node:assert/strict';
import { findMercadoPagoCardOrder } from './mercado-pago-card-recovery.ts';
import type { MercadoPagoCardOrderIdentity } from '../mercado-pago/orders/client.ts';

const identity: MercadoPagoCardOrderIdentity = {
  receivableId: '11111111-1111-4111-8111-111111111111', environment: 'sandbox', amount: 99.90,
  merchantId: '345', applicationId: '456', card: { paymentMethodId: 'master', installments: 4 },
};
const created = '2026-11-29T20:20:30.000Z';
const now = Date.parse('2026-11-29T20:21:30.000Z');
const id = 'ORDTST0123456789';
const match = { id, external_reference: identity.receivableId };
const order = {
  ...match, status: 'processed', status_detail: 'accredited', user_id: 345, live_mode: false,
  country_code: 'BRA', currency: 'BRL', total_amount: '99.90', integration_data: { application_id: 456 },
  transactions: { payments: [{ id: 'PAY12345', amount: '99.90', status: 'processed',
    payment_method: { type: 'credit_card', id: 'master', installments: 4 } }] },
};

Deno.test('recupera uma ordem única com GET e valida o comprovante da mesma tentativa', async () => {
  let requests = 0;
  const result = await findMercadoPagoCardOrder(identity, created, 'fixture-token', async (target, init) => {
    requests++;
    const url = new URL(String(target));
    assert.equal(url.hostname, 'api.mercadopago.com');
    assert.equal(init?.method ?? 'GET', 'GET');
    if (requests === 1) {
      assert.equal(url.pathname, '/v1/orders');
      assert.equal(url.searchParams.get('external_reference'), identity.receivableId);
      assert.equal(url.searchParams.get('end_date'), new Date(now).toISOString());
      return Response.json({ data: [match], paging: { total: 1 } });
    }
    assert.equal(url.pathname, `/v1/orders/${id}`);
    return Response.json(order);
  }, now);
  assert.equal(requests, 2);
  assert.equal(result?.orderId, id);
  assert.equal(result?.status, 'processed');
});

Deno.test('não adota uma ordem quando a busca devolve mais de um resultado ou detalhes divergentes', async () => {
  const ambiguous = await findMercadoPagoCardOrder(identity, created, 'fixture-token', async () =>
    Response.json({ data: [match], paging: { total: 2 } }), now);
  assert.equal(ambiguous, null);
  let requests = 0;
  await assert.rejects(() => findMercadoPagoCardOrder(identity, created, 'fixture-token', async () =>
    Response.json(++requests === 1 ? { data: [match] } : { ...order, live_mode: true }), now), /identidade/i);
});

Deno.test('a busca ignora apenas ordens terminais já liberadas no histórico do mesmo título', async () => {
  const released = { ...match, id: 'ORDTST0987654321' };
  const result = await findMercadoPagoCardOrder(identity, created, 'fixture-token', async (target) =>
    String(target).includes('?')
      ? Response.json({ data: [released, match], paging: { total: 2 } })
      : Response.json(order), now, new Set([released.id]));
  assert.equal(result?.orderId, id);
});
