import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const modulePath = process.env.PGLITE_MODULE_PATH;
const { PGlite } = await import(modulePath ? pathToFileURL(resolve(modulePath)).href : '@electric-sql/pglite');
const db = new PGlite();
const sql = name => readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8');
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0');
const run = id(999);
const updated = '2026-01-01T12:00:00Z';
const marker = 'Pagamento confirmado pelo Banese, em revisão financeira.';
const read = async (query, args = []) => (await db.query(query,args)).rows;
const seed = async n => {
  await db.query(`insert into contas_receber (id,updated_at) values ($1,$2)`,[id(n),updated]);
  await db.query(`insert into banese_reconciliation_queue(receivable_id,lease_run_id) values ($1,$2)`,[id(n),run]);
  await db.query(`insert into payment_gateway_transactions(id,receivable_id,updated_at) values ($1,$2,$3)`,[id(n+99),id(n),updated]);
};
const record = (n, kind = 'BANK_PAYMENT_VARIANCE', extra = {}, amount = 286.15) => db.query(
  'select record_banese_payment_observation($1,$2,20,$3,$4,$5,$6,$7,$8,$9)', [
    run,id(n),kind,{environment:'production',ourNumber:'000000011',receivableUpdatedAt:updated,
      transactionId:id(n+99),transactionUpdatedAt:updated,...extra},
    ...(kind === 'VERIFIED_PENDING' ? Array(5).fill(null) : ['2026-01-01',amount,285.95,285.97,285.97]),
  ]);
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema internal_finance;
    create table contas_receber(id uuid primary key,updated_at timestamptz,
      status text default 'PENDENTE',gateway_provider text default 'banese_card',gateway_payment_method text default 'BOLETO',
      gateway_environment text default 'production',gateway_boleto_nosso_numero text default '000000011',gateway_last_error text,
      gateway_synced_at timestamptz,gateway_status text default 'PENDING',gateway_submission_channel text default 'API',
      gateway_submission_status text default 'API_REGISTERED',manual_settlement_id uuid,gateway_cnab_file_id uuid,
      valor_pago numeric,data_pagamento date,data_vencimento date default current_date);
    create table payment_gateway_transactions(id uuid primary key, receivable_id uuid, updated_at timestamptz,
      provider_code text default 'banese_card', environment text default 'production',payment_method text default 'BOLETO');
    create table banese_reconciliation_queue(receivable_id uuid primary key,environment text default 'production',
      modality text default 'TECNICO',state text default 'LEASED',attempts int default 0,consecutive_failures int default 0,
      lease_run_id uuid,lease_until timestamptz default now()+interval '2 minutes',next_check_at timestamptz,
      issued_at timestamptz default now(),last_checked_at timestamptz,last_error_class text,last_result text,updated_at timestamptz);
    create table banese_reconciliation_attempts(run_id uuid, receivable_id uuid, environment text,modality text,
      result text,remote_status text,error_class text,http_status int,duration_ms int,created_at timestamptz default now(),
      unique(run_id,receivable_id));`);
  const baseline = sql('20260727061428_harden_banese_autopilot_p10_and_worker_fencing.sql');
  const start = baseline.indexOf('create or replace function public.record_banese_reconciliation_attempt(');
  const end = baseline.indexOf('create or replace function public.finish_banese_reconciliation_run(',start);
  assert.ok(start >= 0 && end > start);
  await db.exec(baseline.slice(start,end));
  await db.exec(sql('20261212180716_banese_payment_observations.sql'));
  await seed(1);
  await record(1);
  const upgrade = sql('20261213102138_banese_technical_settlement_variance.sql');
  const reasonBlock = upgrade.match(/do \$observation_reason\$[\s\S]*?\$observation_reason\$;/g);
  assert.equal(reasonBlock?.length,1);
  await db.exec(reasonBlock[0]);
  // This attempt was committed before deployment. An identical delivery still replays.
  await record(1);
  await assert.rejects(() => record(1,'BANK_PAYMENT_VARIANCE',{variancePolicyReason:'FULL_SETTLEMENT_NOT_PROVEN'}),/Conflicting/);
  await assert.rejects(() => record(1, 'BANK_PAYMENT_VARIANCE',{},300), /Conflicting/);
  const [q] = await read('select * from banese_reconciliation_queue where receivable_id=$1',[id(1)]);
  assert.deepEqual([q.state,q.last_error_class,q.attempts,q.consecutive_failures,q.next_check_at],
    ['QUARANTINED','BANK_PAYMENT_VARIANCE',1,1,null]);
  const [c] = await read('select * from contas_receber where id=$1',[id(1)]);
  assert.deepEqual([c.status,c.valor_pago,c.data_pagamento,c.gateway_last_error],['PENDENTE',null,null,marker]);
  const [a] = await read('select * from banese_reconciliation_attempts where receivable_id=$1',[id(1)]);
  assert.equal(a.remote_status,'PAID');
  assert.deepEqual(a.payment_review_evidence,{source:'PagamentosEfetivados',paymentDate:'2026-01-01',amount:286.15,
    expected:285.97,minimum:285.95,maximum:285.97});
  await db.query("update banese_reconciliation_queue set state='READY',last_error_class=null where receivable_id=$1",[id(1)]);
  assert.equal((await read('select state from banese_reconciliation_queue where receivable_id=$1',[id(1)]))[0].state,'QUARANTINED');
  await assert.rejects(() => db.query("update contas_receber set gateway_last_error=null where id=$1",[id(1)]),/requires financial review/);
  await db.query("update contas_receber set status='PAGO', gateway_last_error=null where id=$1",[id(1)]);
  await db.query("update banese_reconciliation_queue set state='DONE' where receivable_id=$1",[id(1)]);
  assert.equal((await read('select state from banese_reconciliation_queue where receivable_id=$1',[id(1)]))[0].state,'DONE');
  await seed(2);
  await record(2,'VERIFIED_PENDING');
  await record(2,'VERIFIED_PENDING');
  assert.equal((await read('select last_pending_verified_at=last_checked_at valid from banese_reconciliation_queue where receivable_id=$1',[id(2)]))[0].valid,true);
  await db.query("update banese_reconciliation_queue set state='LEASED',lease_run_id=$2 where receivable_id=$1",[id(2),id(998)]);
  await db.query("update banese_reconciliation_queue set state='READY',lease_run_id=null where receivable_id=$1",[id(2)]);
  assert.equal((await read('select last_pending_verified_at from banese_reconciliation_queue where receivable_id=$1',[id(2)]))[0].last_pending_verified_at,null);
  // An old delivery can acknowledge its original success, but cannot reseal this new lease.
  await record(2,'VERIFIED_PENDING');
  assert.equal((await read('select last_pending_verified_at from banese_reconciliation_queue where receivable_id=$1',[id(2)]))[0].last_pending_verified_at,null);
  await seed(3);
  await assert.rejects(() => record(3,'BANK_PAYMENT_VARIANCE',{ourNumber:'000000012'}),/Stale/);
  await assert.rejects(() => record(3,'BANK_PAYMENT_VARIANCE',{receivableUpdatedAt:'2025-01-01T12:00:00Z'}),/Stale/);
  await assert.rejects(() => record(3,'BANK_PAYMENT_VARIANCE',{transactionUpdatedAt:'2025-01-01T12:00:00Z'}),/Concurrent/);
  await assert.rejects(() => record(3,'VERIFIED_PENDING',{transactionUpdatedAt:'2025-01-01T12:00:00Z'}),/Concurrent/);
  await assert.rejects(() => record(3,'BANK_PAYMENT_VARIANCE',{},285.97),/Invalid/);
  await db.query("update contas_receber set gateway_last_error='other workflow' where id=$1",[id(3)]);
  await assert.rejects(() => record(3),/Concurrent/);
  assert.equal((await read('select count(*)::int n from banese_reconciliation_attempts where receivable_id=$1',[id(3)]))[0].n,0);
  const reason = {variancePolicyReason:'ABOVE_THIRTY_CENTS'};
  await seed(4);
  await assert.rejects(() => record(4,'BANK_PAYMENT_VARIANCE',reason,286.27),/Invalid Banese variance policy reason/);
  await record(4,'BANK_PAYMENT_VARIANCE',reason,286.28);
  await record(4,'BANK_PAYMENT_VARIANCE',reason,286.28);
  for (const other of [{}, {variancePolicyReason:'BANK_CONTRACT_UNVERIFIED'}]) {
    await assert.rejects(() => record(4,'BANK_PAYMENT_VARIANCE',other,286.28),/Conflicting/);
  }
  assert.deepEqual(await read('select payment_review_evidence from banese_reconciliation_attempts where receivable_id=$1',[id(4)]),
    [{payment_review_evidence:{source:'PagamentosEfetivados',paymentDate:'2026-01-01',amount:286.28,
      expected:285.97,minimum:285.95,maximum:285.97,...reason}}]);
  await seed(5);
  for (const invalid of [null,17,{},['ABOVE_THIRTY_CENTS'],'unknown remote detail','OFFICIAL_SINGLE_FULL_PAYMENT']) {
    await assert.rejects(() => record(5,'BANK_PAYMENT_VARIANCE',{variancePolicyReason:invalid}),/Invalid Banese variance policy reason/);
  }
  await assert.rejects(() => record(5,'VERIFIED_PENDING',{variancePolicyReason:'FULL_SETTLEMENT_NOT_PROVEN'}),/Invalid Banese variance policy reason/);
  assert.equal((await read('select count(*)::int n from banese_reconciliation_attempts where receivable_id=$1',[id(5)]))[0].n,0);
  assert.deepEqual(await read('select state,attempts from banese_reconciliation_queue where receivable_id=$1',[id(5)]),[{state:'LEASED',attempts:0}]);
  assert.deepEqual(await read('select gateway_last_error from contas_receber where id=$1',[id(5)]),[{gateway_last_error:null}]);
  await record(5,'BANK_PAYMENT_VARIANCE',{variancePolicyReason:'FULL_SETTLEMENT_NOT_PROVEN'});
  assert.equal((await read("select payment_review_evidence->>'variancePolicyReason' as reason from banese_reconciliation_attempts where receivable_id=$1",[id(5)]))[0].reason,'FULL_SETTLEMENT_NOT_PROVEN');
  const signature = 'public.record_banese_payment_observation(uuid,uuid,integer,text,jsonb,date,numeric,numeric,numeric,numeric)';
  assert.deepEqual(await read("select has_function_privilege('authenticated',$1,'execute') ui,has_function_privilege('service_role',$1,'execute') worker",[signature]),
    [{ui:false,worker:true}]);
  console.log('Validated official evidence, lease, quarantine, freshness, duplicate attempts, concurrency and limited access.');
} finally { await db.close(); }
