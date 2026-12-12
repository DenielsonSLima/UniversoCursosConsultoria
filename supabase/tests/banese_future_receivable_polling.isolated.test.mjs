import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const modulePath = process.env.PGLITE_MODULE_PATH;
const { PGlite } = await import(modulePath ? pathToFileURL(resolve(modulePath)).href : '@electric-sql/pglite');
const db = new PGlite();
const source = name => readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const today = "(now() at time zone 'America/Maceio')::date";
const run = id(9000);
const signature = 'public.record_banese_reconciliation_attempt(uuid,uuid,text,text,text,integer,integer)';
const read = async n => (await db.query(`select *, extract(epoch from
    (next_check_at - last_checked_at))::int as delay,
    extract(epoch from (next_check_at - now()))::int as remaining
  from public.banese_reconciliation_queue where receivable_id = $1`, [id(n)])).rows[0];

async function seed(n, days, { modality = 'TECNICO', state = 'READY', result = 'PENDING', failures = 0 } = {}) {
  await db.query(`insert into public.contas_receber values
    ($1, ${today} + $2::int, 'banese_card','BOLETO','production','PENDENTE')`, [id(n), days]);
  await db.query(`insert into public.banese_reconciliation_queue
    (receivable_id,modality,state,last_result,consecutive_failures,lease_run_id,lease_until)
    values ($1,$2,$3,$4,$5,case when $3='LEASED' then $6::uuid end,
    case when $3='LEASED' then now()+interval '90 seconds' end)`,
  [id(n), modality, state, result, failures, run]);
}

const attempt = (n, result, cause = null, lease = run) => db.query(`select
  public.record_banese_reconciliation_attempt($1,$2,$3,$4,$5,null,10)`,
[lease, id(n), result, result === 'ERROR' ? null : result, cause]);

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema internal_finance;
    create table public.contas_receber (
      id uuid primary key, data_vencimento date, gateway_provider text, gateway_payment_method text,
      gateway_environment text, status text
    );
    create table public.banese_reconciliation_queue (
      receivable_id uuid primary key, environment text default 'production', modality text,
      state text, next_check_at timestamptz default now()+interval '90 days',
      lease_run_id uuid, lease_until timestamptz, attempts int default 4, consecutive_failures int,
      issued_at timestamptz default now(), last_checked_at timestamptz default now()-interval '10 days',
      last_result text, last_error_class text, updated_at timestamptz default now()
    );
    create table public.banese_reconciliation_attempts (
      run_id uuid, receivable_id uuid, environment text, modality text, result text,
      remote_status text, error_class text, http_status int, duration_ms int,
      unique(run_id,receivable_id)
    );
  `);
  const baseline = source('20260727061428_harden_banese_autopilot_p10_and_worker_fencing.sql');
  const recordStart = baseline.indexOf('create or replace function public.record_banese_reconciliation_attempt(');
  const recordEnd = baseline.indexOf('create or replace function public.finish_banese_reconciliation_run(', recordStart);
  assert.ok(recordStart >= 0 && recordEnd > recordStart);
  await db.exec(baseline.slice(recordStart, recordEnd));
  // Dependências da migration de timeouts, irrelevantes ao comportamento da fila deste ensaio.
  await db.exec(`
    create function public.prepare_banese_reconciliation_batch_v3() returns void language sql as 'select';
    create function public.finish_banese_reconciliation_run(uuid,integer,boolean,integer)
      returns void security definer language sql as 'select';
    create function public.persist_banese_reconciliation_snapshot(
      uuid,text,text,timestamptz,text,text,numeric,date,text,text,jsonb,boolean,boolean,boolean,
      boolean,numeric,date,text,text,text,text,text,jsonb,jsonb,jsonb
    ) returns void security definer language sql as 'select';
    revoke all on function ${signature} from public, anon, authenticated;
    grant execute on function ${signature} to service_role;
  `);
  await db.exec(source('20260830104000_harden_banese_timeout_drain.sql'));

  await seed(1, 90, { state: 'LEASED' });
  await attempt(1, 'PENDING');
  assert.ok((await read(1)).delay > 24 * 3600, 'reproduz agendamento antigo');
  await seed(2, 4);
  for (const [n, options] of [
    [3, { state: 'LEASED' }], [4, { state: 'QUARANTINED', result: 'ERROR', failures: 8 }],
    [5, { modality: 'EAD' }], [6, { result: 'THROTTLED', failures: 1 }],
    [7, { state: 'DONE', result: 'PAID' }], [8, {}],
    [9, { result: 'ERROR', failures: 1 }],
  ]) await seed(n, 40, options);
  await db.query("update public.banese_reconciliation_queue set next_check_at = now()-interval '1 minute' where receivable_id=$1", [id(8)]);
  const protectedIds = [3, 4, 5, 6, 7, 8, 9];
  const protectedBefore = await Promise.all(protectedIds.map(read));
  const migration = source('20261212180730_banese_future_receivable_polling.sql');
  await db.exec(migration);
  assert.ok((await read(1)).remaining <= 86400 && (await read(1)).remaining >= 0);
  assert.ok((await read(2)).remaining <= 3600 && (await read(2)).remaining >= 0);
  for (const [idx, n] of protectedIds.entries()) {
    const { remaining: beforeRemaining, ...before } = protectedBefore[idx];
    const { remaining: afterRemaining, ...after } = await read(n);
    assert.deepEqual(after, before, `título preservado ${n}`);
  }
  const rpc = (await db.query(`select proconfig,has_function_privilege('service_role',oid,'execute') as worker,
    has_function_privilege('authenticated',oid,'execute') as client from pg_proc where oid=$1::regprocedure`, [signature])).rows[0];
  assert.ok(rpc.proconfig.includes('statement_timeout=7s') && rpc.proconfig.includes('lock_timeout=2s'));
  assert.equal(rpc.worker, true);
  assert.equal(rpc.client, false);
  await assert.rejects(attempt(3, 'PENDING', null, id(8999)), /Lease Banese inválido/);
  assert.equal((await read(3)).lease_run_id, run);
  await attempt(3, 'PENDING'); // Reserva anterior conclui legitimamente na nova cadência.
  const long = await read(3);
  assert.ok(long.delay >= 18 * 3600 && long.delay <= 24 * 3600);
  assert.equal(long.attempts, protectedBefore[0].attempts + 1);
  assert.equal(long.state, 'READY');
  for (const [n, days, modality, min, max] of [
    [20, 4, 'TECNICO', 1800, 3600], [21, 12, 'LIVRE', 64800, 86400],
    [22, 2, 'TECNICO', 300, 300], [23, 0, 'TECNICO', 300, 300],
    [24, -2, 'TECNICO', 300, 300], [25, -3, 'TECNICO', 21600, 21600],
    [26, 12, 'EAD', 60, 60],
  ]) {
    await seed(n, days, { modality, state: 'LEASED' });
    await attempt(n, 'PENDING');
    const { delay } = await read(n);
    assert.ok(delay >= min && delay <= max, `dia ${days} modalidade ${modality} espera ${delay}`);
  }
  for (const [n, result, cause, expectedState, expectedSeconds] of [
    [27, 'PAID', null, 'DONE', null], [28, 'THROTTLED', null, 'READY', 3600],
    [29, 'ERROR', 'REVIEW_REQUIRED', 'QUARANTINED', 19200],
    [30, 'ERROR', 'NETWORK', 'READY', 19200],
  ]) {
    await seed(n, 10, { state: 'LEASED', failures: 7 });
    await attempt(n, result, cause);
    const row = await read(n);
    assert.equal(row.state, expectedState);
    assert.equal(row.delay, expectedSeconds);
  }
  const coverage = (await db.query(`
    with samples as (
      select md5(i::text)::uuid rid, timestamptz '2026-12-12 23:59:00-03' as anchor
      from generate_series(1, 700) as i
    ), slots as (
      select rid, anchor,
        internal_finance.banese_future_check_at(rid,'2026-12-20',anchor,false) d8,
        internal_finance.banese_future_check_at(rid,'2026-12-15',anchor,false) d3,
        internal_finance.banese_future_check_at(rid,'2027-05-12',anchor,true) initial
      from samples
    ) select bool_and(d8 > anchor and d8 <= '2026-12-13 01:00:00-03') boundary_d7,
      bool_and(d3 > anchor and d3 <= '2026-12-13 00:05:00-03') boundary_d2,
      count(distinct floor(extract(epoch from initial-anchor)/3600)) hours,
      count(distinct initial) slots from slots
  `)).rows[0];
  assert.ok(coverage.boundary_d2 && coverage.boundary_d7);
  assert.ok(Number(coverage.hours) >= 24 && Number(coverage.slots) > 400);
  console.log('Banese: reprodução, migração do estoque, lease, auditoria, cadências, viradas, dispersão, falhas e permissões aprovados.');
} finally {
  await db.close();
}
