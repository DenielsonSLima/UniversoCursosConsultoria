import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(process.env.PGLITE_MODULE_PATH
  ? pathToFileURL(resolve(process.env.PGLITE_MODULE_PATH)).href : '@electric-sql/pglite');
const db = new PGlite();
const migration = file => readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8');
const runId = '00000000-0000-4000-8000-000000000001';
const evidence = {
  source: 'PagamentosEfetivados', amount: 105.18, paymentDate: '2025-12-01',
  identityConflict: 'PAYMENT_ENVELOPE_DOCUMENT_NUMBER',
};
const review = {
  result: 'ERROR', error: 'BANK_PAYMENT_IDENTITY_REVIEW', status: 'PAID', fingerprint: 'recorded', evidence,
};
const network = { result: 'ERROR', error: 'NETWORK' };
const finish = async (attempts, claimed = attempts.length) => {
  await db.exec('begin');
  try {
    await db.query(`insert into banese_reconciliation_runs(id,environment,mode,profile_id,status,claimed,config_version)
      values ($1,'TEST','AUTOMATIC',6,'RUNNING',$2,1)`, [runId, claimed]);
    for (const item of attempts) {
      await db.query(`insert into banese_reconciliation_attempts
        (run_id,result,error_class,remote_status,payment_review_evidence,bank_observation_fingerprint)
        values ($1,$2,$3,$4,$5,$6)`, [runId,item.result,item.error ?? null,item.status ?? null,
        item.evidence ? JSON.stringify(item.evidence) : null,item.fingerprint ?? null]);
    }
    const { rows: [row] } = await db.query('select finish_banese_reconciliation_run($1,1,false,100) summary', [runId]);
    const { rows: [config] } = await db.query(`select state,effective_profile_id as profile,
      cooldown_until - now() >= interval '1 hour' as full_hour from banese_reconciliation_config`);
    const { rows: [run] } = await db.query('select status,failed,paid from banese_reconciliation_runs');
    for (const key of Object.keys(run)) assert.equal(run[key], row.summary[key]);
    return { ...row.summary, ...config };
  } finally {
    await db.exec('rollback');
  }
};

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create table banese_reconciliation_runs(id uuid primary key, environment text, mode text,
      profile_id smallint, status text, claimed int, config_version bigint, checked int, pending int,
      paid int, failed int, throttled boolean, oauth_requests int, oauth_reused bool, decision text,
      duration_ms int, finished_at timestamptz);
    create table banese_reconciliation_profiles(id smallint, fallback_profile_id smallint, titles_per_minute int);
    create table banese_reconciliation_config(environment text, mode text, state text, effective_profile_id smallint,
      selected_profile_id smallint, last_stable_profile_id smallint, version bigint, suspended_reason text,
      cooldown_until timestamptz, stable_since timestamptz, test_expires_at timestamptz, updated_at timestamptz);
    create table banese_reconciliation_attempts(run_id uuid, result text, error_class text, remote_status text,
      payment_review_evidence jsonb, bank_observation_fingerprint text, created_at timestamptz default now());
    create table banese_reconciliation_queue(state text, lease_run_id uuid, lease_until timestamptz,
      next_check_at timestamptz, updated_at timestamptz);
    create table banese_reconciliation_transitions(environment text, transition_type text, from_profile_id smallint,
      to_profile_id smallint, from_mode text, to_mode text, reason text, run_id uuid);
    insert into banese_reconciliation_profiles values (6,5,10);
    insert into banese_reconciliation_config(environment,mode,state,effective_profile_id,version,stable_since)
      values ('TEST','AUTOMATIC','STABLE',6,1,now());
  `);
  await db.exec(migration('20260727062857_rollback_banese_profile_on_auth_failure.sql'));
  assert.equal((await finish([review])).state, 'COOLDOWN');
  await db.exec(migration('20261227155812_banese_recorded_review_accounting.sql'));
  const ok = await finish([review, { result: 'PENDING' }]);
  assert.deepEqual([ok.status,ok.reviews,ok.paid,ok.pending,ok.failed,ok.checked,ok.state,ok.profile],
    ['SUCCESS',1,0,1,0,2,'STABLE',6]);
  assert.match(ok.decision, /revisão financeira: 1/);
  const variance = await finish([{ ...review, error: 'BANK_PAYMENT_VARIANCE' }, { result: 'PAID' }]);
  assert.deepEqual([variance.reviews,variance.paid,variance.failed], [1,1,0]);
  for (const invalid of [
    network, { ...review, status: 'PENDING' }, { ...review, fingerprint: null },
    { ...review, evidence: null }, { ...review, evidence: { ...evidence, amount: null } },
    { ...review, evidence: { ...evidence, identityConflict: 'OTHER' } }, { ...review, error: 'REVIEW_REQUIRED' },
  ]) {
    const mixed = await finish([review, invalid]);
    assert.deepEqual([mixed.status,mixed.failed,mixed.reviews,mixed.state,mixed.profile],
      ['PARTIAL',1,1,'COOLDOWN',5]);
  }
  assert.equal((await finish([review],2)).failed, 1);
  assert.equal((await finish([],1)).status, 'FAILED');
  assert.equal((await finish([review,{ ...network, error: 'AUTH' }])).state, 'SUSPENDED');
  const limited = await finish([review,{ result: 'THROTTLED' }]);
  assert.deepEqual([limited.status,limited.state,limited.full_hour], ['THROTTLED','COOLDOWN',true]);
  const { rows: roles } = await db.query(`select rolname from pg_roles where rolname in ('service_role','authenticated','anon')
    and has_function_privilege(rolname,'finish_banese_reconciliation_run(uuid,integer,boolean,integer)','execute')`);
  assert.deepEqual(roles, [{ rolname: 'service_role' }]);
  console.log('OK: revisão gravada não pausa a fila. Falha real, autorização, limite e lote incompleto preservados.');
} finally {
  await db.close();
}
