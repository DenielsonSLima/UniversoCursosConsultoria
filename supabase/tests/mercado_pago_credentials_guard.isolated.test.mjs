import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const source = (name) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8');
const packageUrl = process.env.PGLITE_MODULE_PATH
  ? pathToFileURL(resolve(process.env.PGLITE_MODULE_PATH)).href : '@electric-sql/pglite';
const { PGlite } = await import(packageUrl);
const db = new PGlite();
const actor = '00000000-0000-4000-8000-000000000001';
const title = '00000000-0000-4000-8000-000000000002';
const publicKey = 'APP_USR-00000000-0000-4000-8000-000000000003';
const otherPublicKey = 'APP_USR-00000000-0000-4000-8000-000000000004';
const fixtures = { accessToken: 'synthetic-access-original', publicKey, webhookSecret: 'synthetic-webhook-original' };
const scalar = async (sql, params = []) => (await db.query(sql, params)).rows[0].value;
const secret = (kind) => scalar(`select public.payment_gateway_get_secret($1) value`, [`payment_gateway_mercado_pago_sandbox_${kind}`]);
const credential = (c, patch, environment = 'sandbox') => scalar(
  'select public.mercado_pago_save_credentials($1,$2,$3,$4,$5) value',
  [environment, c?.id ?? null, c?.updated_at ?? null, actor, { testStatus: 'OK', ...patch }],
);
const route = (c, enabled) => scalar('select public.mercado_pago_save_card_route($1,$2,$3,$4,$5,$6) value',
  ['sandbox', 'EAD', c.id, c.updated_at, enabled, null],
);

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema internal_contas;
    create table public.usuarios_sistema(id uuid primary key,status text);
    create table public.contas_receber(id uuid primary key, status text, gateway_status text,
      gateway_provider text,gateway_environment text,gateway_payment_id text,gateway_payment_link_id text,gateway_submission_status text,
      gateway_payment_method text,gateway_boleto_nosso_numero text,origem_pagamento text,valor_pago numeric,
      gateway_settlement_source text,gateway_settlement_evidence jsonb);
    create table public.payment_gateway_transactions(provider_code text,environment text,receivable_id uuid,
      remote_payment_id text,remote_payment_link_id text,last_error text,raw_payload jsonb);
    create table public.mercado_pago_card_attempts(credential_id uuid,receivable_id uuid,state text,order_id text,
      banese_payment_id text,banese_cancellation_confirmed_at timestamptz,amount numeric default 99.90);
    create table public.synthetic_secret_slots(name text primary key, value text);
    create function internal_contas.ead_assert_service_role() returns void language plpgsql as $$
    begin if current_setting('app.fixture_role',true) is distinct from 'service_role' then
      raise exception 'Integração não autorizada.' using errcode='42501'; end if; end $$;
    create function public.payment_gateway_get_secret(text) returns text language sql as $$
      select value from public.synthetic_secret_slots where name=$1 $$;
    create function public.payment_gateway_set_secret(text,text) returns void language plpgsql as $$
    begin
      if $2='synthetic-failed-write' then raise exception 'Falha sintética no Vault.'; end if;
      insert into public.synthetic_secret_slots(name,value) values($1,$2)
        on conflict(name) do update set value=excluded.value;
    end $$;
    insert into public.usuarios_sistema(id,status) values('${actor}','Ativo');
  `);
  const base = source('20260704180000_payment_gateway_modularization.sql');
  await db.exec(base.slice(base.indexOf('CREATE TABLE IF NOT EXISTS public.payment_gateway_providers'),
    base.indexOf('CREATE TABLE IF NOT EXISTS public.payment_gateway_customers')));
  await db.exec("insert into public.payment_gateway_providers(code,name) values('mercado_pago','Mercado Pago')");
  await db.exec(source('20261129220025_mercado_pago_credentials_guard.sql'));

  await assert.rejects(() => credential(null, { ...fixtures, merchantId: '1001' }), /não autorizada/);
  await db.exec("set app.fixture_role='service_role'");
  const initial = await credential(null, { ...fixtures, merchantId: '1001', applicationId: '1002' });
  assert.equal(initial.configured, true);
  assert.equal(initial.metadata.applicationId, '1002');
  assert.equal(await secret('access_token'), fixtures.accessToken);
  assert.equal(await scalar('select count(*)::int value from public.mercado_pago_credential_changes'), 1);
  const rechecked = await credential(initial, { merchantId: '1001' });
  assert.equal(rechecked.updated_at, initial.updated_at);
  assert.equal(await scalar('select count(*)::int value from public.mercado_pago_credential_changes'), 1);

  assert.equal((await route(initial, true)).enabled, true);
  await assert.rejects(() => credential(initial, { accessToken: 'synthetic-access-rotated' }), /Desative as rotas/);
  assert.equal(await secret('access_token'), fixtures.accessToken);
  await route(initial, false);
  await assert.rejects(() => credential(initial, { accessToken: 'synthetic-pre-rollback', webhookSecret: 'synthetic-failed-write' }), /Vault/);
  assert.equal(await secret('access_token'), fixtures.accessToken, 'Uma falha ao gravar o segundo segredo desfaz o primeiro');
  const rotated = await credential(initial, { accessToken: 'synthetic-access-rotated' });
  assert.notEqual(rotated.updated_at, initial.updated_at);
  await assert.rejects(() => route(initial, true), /mudou durante a ativação/);
  await assert.rejects(() => credential(initial, { webhookSecret: 'synthetic-stale-secret' }), /mudou durante a conferência/);
  assert.equal(await secret('access_token'), 'synthetic-access-rotated');

  await db.query(`insert into public.contas_receber(id,status,gateway_provider,gateway_environment,gateway_submission_status)
    values($1,'PENDENTE','mercado_pago','sandbox','API_AMBIGUOUS')`, [title]);
  await db.query("insert into public.mercado_pago_card_attempts(credential_id,receivable_id,state) values($1,$2,'SUBMITTING')", [rotated.id, title]);
  await assert.rejects(() => credential(rotated, { webhookSecret: 'synthetic-webhook-rotated' }), /pendentes/);
  assert.equal(await secret('webhook_secret'), fixtures.webhookSecret);

  await db.query(`update public.contas_receber set gateway_status='PROCESSED',gateway_payment_id='ORDsynthetic',
    gateway_payment_method='CREDIT_CARD' where id=$1`,[title]);
  await db.query(`update public.mercado_pago_card_attempts set state='REGISTERED',order_id='ORDsynthetic' where receivable_id=$1`,[title]);
  await assert.rejects(() => credential(rotated, { webhookSecret: 'synthetic-webhook-rotated' }), /pendentes/);
  await db.query(`insert into public.payment_gateway_transactions(provider_code,environment,receivable_id,remote_payment_id,raw_payload)
    values('mercado_pago','sandbox',$1,'ORDsynthetic',$2)`, [title, { orderId: 'ORDsynthetic', status: 'processed', statusDetail: 'accredited',
    paymentStatus: 'processed', paymentStatusDetail: 'accredited', settledAt: '2030-01-01T00:00:00Z', remoteUpdatedAt: '2030-01-01T00:00:00Z' }]);
  for (const patch of [{ merchantId: '2001' }, { applicationId: '2002' }, { publicKey: otherPublicKey }]) {
    await assert.rejects(() => credential(rotated, patch), /vinculadas ao histórico/);
  }
  await assert.rejects(() => credential(rotated, { accessToken: 'synthetic-another-app' }), /mesma aplicação/);
  const webhookRotated = await credential(rotated, { webhookSecret: 'synthetic-webhook-rotated' });
  assert.notEqual(webhookRotated.updated_at, rotated.updated_at);
  assert.equal(await secret('webhook_secret'), 'synthetic-webhook-rotated');
  assert.equal((await route(webhookRotated, true)).enabled, true);
  const audit = await scalar('select jsonb_agg(to_jsonb(a) order by id) value from public.mercado_pago_credential_changes a');
  assert.equal(audit.length, 3);
  assert.equal(audit[2].actor_id, actor);
  assert.deepEqual(audit[2].changed_fields, ['webhook_secret']);
  assert.doesNotMatch(JSON.stringify(audit), /synthetic|APP_USR/);

  await route(webhookRotated, false);
  const sandboxTechnical = '00000000-0000-4000-8000-000000000005';
  const productionTechnical = '00000000-0000-4000-8000-000000000006';
  const baneseNumber = '000000456';
  const observed = '2026-11-29T20:20:00Z';
  const seedTechnicalTitle = (id, environment, cardCredential, orderId) => db.query(`
    with title as (
      insert into public.contas_receber(id,status,gateway_status,gateway_provider,gateway_environment,
        gateway_payment_method,gateway_payment_id,gateway_boleto_nosso_numero)
      values($1,'PENDENTE','PENDING','banese_card',$2,'BOLETO',$3,$3) returning id
    ) insert into public.mercado_pago_card_attempts(credential_id,receivable_id,state,order_id,banese_payment_id)
    select $4,id,'REGISTERED',$5,$3 from title`, [id, environment, baneseNumber, cardCredential.id, orderId]);

  const sandboxOrder = 'ORDTST00000001';
  await seedTechnicalTitle(sandboxTechnical, 'sandbox', webhookRotated, sandboxOrder);
  await assert.rejects(() => credential(webhookRotated, { webhookSecret: 'synthetic-sandbox-technical-webhook' }), /pendentes/);
  const sandboxSnapshot = { orderId: sandboxOrder, status: 'processed', statusDetail: 'accredited', paymentStatus: 'processed',
    paymentStatusDetail: 'accredited', settledAt: observed, remoteUpdatedAt: observed };
  await db.query(`insert into public.payment_gateway_transactions(provider_code,environment,receivable_id,remote_payment_id,raw_payload)
    values('mercado_pago','sandbox',$1,$2,$3)`, [sandboxTechnical, sandboxOrder, { ...sandboxSnapshot, orderId: 'ORDTST00000002' }]);
  await assert.rejects(() => credential(webhookRotated, { webhookSecret: 'synthetic-sandbox-technical-webhook' }), /pendentes/);
  await db.query(`update public.payment_gateway_transactions set raw_payload=$1 where receivable_id=$2`, [sandboxSnapshot, sandboxTechnical]);
  await credential(webhookRotated, { webhookSecret: 'synthetic-sandbox-technical-webhook' });
  assert.equal(await scalar(`select status value from public.contas_receber where id=$1`, [sandboxTechnical]), 'PENDENTE');

  const productionCredential = await credential(null, { ...fixtures, merchantId: '1001' }, 'production');
  const productionOrder = 'ORD00000000001';
  await seedTechnicalTitle(productionTechnical, 'production', productionCredential, productionOrder);
  const confirmProduction = (proof) => db.query(`update public.contas_receber set status='PAGO',gateway_status='CANCELED',
    origem_pagamento='MERCADO_PAGO',gateway_settlement_source='API',valor_pago=99.90,gateway_settlement_evidence=$1 where id=$2`,
    [proof, productionTechnical]);
  const evidence = { source: 'orders_get', orderId: productionOrder, status: 'accredited',
    baneseCancellation: { source: 'banese_get_effective_payments', situationCode: 5, remotePaymentId: baneseNumber, confirmedAt: observed } };
  await confirmProduction(evidence);
  await assert.rejects(() => credential(productionCredential, { webhookSecret: 'synthetic-production-technical-webhook' }, 'production'), /pendentes/);
  await db.query(`update public.mercado_pago_card_attempts set banese_cancellation_confirmed_at=$1 where receivable_id=$2`, [observed, productionTechnical]);
  await confirmProduction({ ...evidence, baneseCancellation: { ...evidence.baneseCancellation, remotePaymentId: '000000457' } });
  await assert.rejects(() => credential(productionCredential, { webhookSecret: 'synthetic-production-technical-webhook' }, 'production'), /pendentes/);
  await confirmProduction(evidence);
  await credential(productionCredential, { webhookSecret: 'synthetic-production-technical-webhook' }, 'production');

  console.info('Credenciais verificadas no PostgreSQL isolado: rota inativa, histórico, pendência, CAS, rollback e auditoria.');
} catch (error) {
  console.error(error.message, error.where || error.detail || '');
  process.exitCode = 1;
} finally {
  await db.close();
}
