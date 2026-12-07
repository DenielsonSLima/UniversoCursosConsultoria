import assert from 'node:assert/strict';
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
const {PGlite}=await import(process.env.PGLITE_MODULE_PATH ? pathToFileURL(process.env.PGLITE_MODULE_PATH).href : '@electric-sql/pglite');
const migration1=new URL('../supabase/migrations/20261207172531_proesc_v2_indexed_cancellation_guard.sql',import.meta.url);
const migration2=new URL('../supabase/migrations/20261207172542_proesc_v2_full_apply_retry_backoff.sql',import.meta.url);
const db=new PGlite();
const A='00000000-0000-0000-0000-000000000001', B='00000000-0000-0000-0000-000000000002';
const exec=s=>db.exec(s);
const call=async()=> (await db.query("select public.proesc_v2_worker_service('enqueue','{}') as v")).rows[0].v;
await exec(`
create schema internal_proesc; create schema net; create schema vault;
create table internal_proesc.financial_snapshots(link_id uuid, evidence_kind text,source_status text,accounting_lines jsonb);
create index proesc_snapshots_early_rule_history_idx on internal_proesc.financial_snapshots(link_id)
  where evidence_kind='PORTAL_CONFIRMED' or source_status='CANCELED' or accounting_lines<>'[]'::jsonb;
create function internal_proesc.v2_apply_invoice(p_actor_id uuid,p_observation_id uuid) returns text language plpgsql security definer set search_path='' as $fn$
declare v_link record;
begin
  select p_observation_id id into v_link;
  IF EXISTS(SELECT 1 FROM internal_proesc.financial_snapshots historical
    WHERE historical.link_id=v_link.id AND (historical.source_status='CANCELED'
      OR EXISTS(SELECT 1 FROM jsonb_array_elements(historical.accounting_lines) line
        WHERE line->>'cancelled'='true' OR line->>'renegotiation'='true'))) THEN
    return 'REVIEW';
  END IF;
  return 'PASS';
end;$fn$;
create table internal_proesc.v2_runs(id uuid primary key,status text,mode text,finished_at timestamptz,created_at timestamptz);
create table internal_proesc.v2_tasks(run_id uuid,status text,error_code text,lease_until timestamptz);
create table internal_proesc.connection_v2(id boolean,updated_by uuid);
create table internal_proesc.v2_runtime(singleton boolean,enabled boolean);
create table vault.decrypted_secrets(name text,decrypted_secret text);
create function internal_proesc.authorize_financial_operator(uuid) returns void language sql as 'select;';
create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds integer) returns bigint language sql as 'select 7::bigint;';
insert into internal_proesc.connection_v2 values(true,'${A}');
insert into internal_proesc.v2_runtime values(true,true);
insert into vault.decrypted_secrets values('proesc_sync_worker_secret','synthetic-not-used-for-network');
create function public.proesc_v2_worker_service(p_action text,p_payload jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $fn$
DECLARE v_actor uuid; v_secret text; v_expected bytea; v_received bytea;
  v_difference integer:=0; i integer; v_request bigint;
BEGIN
  IF coalesce(current_setting('request.jwt.claims',true),'{}')::jsonb->>'role'
    IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Acesso interno Proesc não autorizado.' USING ERRCODE='42501';
  END IF;
  SELECT updated_by INTO STRICT v_actor FROM internal_proesc.connection_v2 WHERE id;
  PERFORM internal_proesc.authorize_financial_operator(v_actor);
  IF p_action IS NULL OR p_action NOT IN ('authorize','enqueue')
    OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Operação interna V2 inválida.' USING ERRCODE='22023'; END IF;
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name='proesc_sync_worker_secret';
  IF v_secret IS NULL THEN RAISE EXCEPTION 'Worker V2 indisponível.' USING ERRCODE='42501'; END IF;
  IF p_action='authorize' THEN
    IF NOT coalesce(p_payload->>'key' ~ '^[0-9a-f]{64}$',false) THEN
      RAISE EXCEPTION 'Credencial interna inválida.' USING ERRCODE='42501'; END IF;
    v_expected:=extensions.digest(v_secret,'sha256');
    v_received:=extensions.digest(p_payload->>'key','sha256');
    FOR i IN 0..31 LOOP
      v_difference:=v_difference | (get_byte(v_expected,i) # get_byte(v_received,i));
    END LOOP;
    IF v_difference<>0 THEN RAISE EXCEPTION 'Credencial interna inválida.' USING ERRCODE='42501'; END IF;
    RETURN jsonb_build_object('actorId',v_actor);
  END IF;
  IF p_payload<>'{}'::jsonb THEN RAISE EXCEPTION 'Agendamento sem parâmetros externos.' USING ERRCODE='22023'; END IF;
  IF NOT (SELECT enabled FROM internal_proesc.v2_runtime WHERE singleton)
    OR EXISTS(SELECT 1 FROM internal_proesc.v2_tasks t JOIN internal_proesc.v2_runs r ON r.id=t.run_id
      WHERE r.status='RUNNING' AND t.lease_until>now()) THEN
    RETURN jsonb_build_object('scheduled',false);
  END IF;
  IF NOT EXISTS(SELECT 1 FROM internal_proesc.v2_runs WHERE status='RUNNING')
    AND EXISTS(SELECT 1 FROM internal_proesc.v2_runs WHERE created_at>now()-interval '15 minutes') THEN
    RETURN jsonb_build_object('scheduled',false);
  END IF;
  v_request:=net.http_post(url:='https://example.invalid/functions/v1/proesc-api',
    body:='{"action":"internal_v2_sync"}'::jsonb,
    headers:=jsonb_build_object('Content-Type','application/json','X-Proesc-Sync-Secret',v_secret),
    timeout_milliseconds:=120000);
  RETURN jsonb_build_object('scheduled',true,'requestId',v_request);
END;
$fn$;
revoke all on function public.proesc_v2_worker_service(text,jsonb) from public;
select set_config('request.jwt.claims','{"role":"service_role"}',false);
`);
const snapshotCases=[
["OPEN","API_V2_INVOICE_OPEN",[], "PASS"],
["CANCELED","API_V2_INVOICE_OPEN",[], "REVIEW"],
["OPEN","PORTAL_CONFIRMED",[], "PASS"],
["OPEN","API_V2_INVOICE_OPEN",[{cancelled:true}],"REVIEW"],
["OPEN","API_V2_INVOICE_OPEN",[{renegotiation:"true"}],"REVIEW"],
["OPEN","API_V2_INVOICE_OPEN",[{renegotiation:false},{cancelled:"false"}],"PASS"],
["OPEN","API_V2_INVOICE_OPEN",[null,[],"unexpected",{}],"PASS"]
];
const verify=async()=>{for(const [status,kind,lines,want] of snapshotCases){
  await exec("truncate internal_proesc.financial_snapshots;");
  await db.query("insert into internal_proesc.financial_snapshots values ($1,$2,$3,$4)",[A,kind,status,JSON.stringify(lines)]);
  assert.equal((await db.query("select internal_proesc.v2_apply_invoice($1,$1) result",[A])).rows[0].result,want);
  assert.equal((await db.query("select internal_proesc.v2_apply_invoice($1,$1) result",[B])).rows[0].result,"PASS");
}};
await verify();
const apply=m=>exec("BEGIN;\n"+fs.readFileSync(m,'utf8')+"\nCOMMIT;");
await apply(migration1);await apply(migration1);await verify();
await exec(`insert into internal_proesc.v2_runs values ('${A}','FAILED','FULL',now()-interval '1 minute',now()-interval '3 hours');
insert into internal_proesc.v2_tasks values ('${A}','FAILED','APPLY_REJECTED',null);`);
assert.equal((await call()).scheduled,true);
await apply(migration2);await apply(migration2);
assert.deepEqual(await call(),{scheduled:false,reason:"V2_FULL_APPLY_BACKOFF"});
const permission=(await db.query("select prosecdef,proacl::text,proconfig::text from pg_proc where oid='public.proesc_v2_worker_service(text,jsonb)'::regprocedure")).rows[0];
assert.equal(permission.prosecdef,true);assert.match(permission.proconfig,/search_path/);assert.doesNotMatch(permission.proacl,/(?:^|[,{])=/);
await exec(`insert into internal_proesc.v2_runs values ('${B}','RUNNING','FULL',null,now());`);
assert.equal((await call()).scheduled,true);
await exec(`delete from internal_proesc.v2_runs where id='${B}'; update internal_proesc.v2_runs set finished_at=now()-interval '31 minutes';`);
assert.equal((await call()).scheduled,true);
await exec(`update internal_proesc.v2_runs set finished_at=now()-interval '1 minute'; update internal_proesc.v2_tasks set error_code='TRANSPORT_ERROR';`);
assert.equal((await call()).scheduled,true);
await exec(`update internal_proesc.v2_tasks set error_code='APPLY_REJECTED';
insert into internal_proesc.v2_runs values ('${B}','COMPLETE','FULL',now()-interval '5 hours',now()-interval '6 hours');`);
assert.equal((await call()).scheduled,true,'a fresh full success still allows recent mode');
await exec("select set_config('request.jwt.claims','{}',false)");
await assert.rejects(call,/Acesso interno Proesc não autorizado/);
await db.close();
console.log('PASS: 14 before/after checks, cross-link isolation, idempotence, retry/active/healthy cases and worker authorization');
