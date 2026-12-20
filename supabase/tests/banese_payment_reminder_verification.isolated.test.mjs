import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(process.env.PGLITE_MODULE_PATH
  ? pathToFileURL(resolve(process.env.PGLITE_MODULE_PATH)).href : '@electric-sql/pglite');
const db = new PGlite();
const migration = name => readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8');
const install = async (name, routines) => {
  const source = migration(name);
  for (const routine of routines) {
    const start = source.toLowerCase().indexOf('create or replace function public.' + routine + '(');
    assert.notEqual(start, -1, routine);
    const end = source.indexOf('$$;', start);
    await db.exec(source.slice(start, end + 3));
  }
};
const aid = '10000000-0000-4000-8000-000000000001';
const rid = '20000000-0000-4000-8000-000000000001';
const cid = '30000000-0000-4000-8000-000000000001';
const jid = '40000000-0000-4000-8000-000000000001';
const scalar = async (sql, args = []) => (await db.query(sql, args)).rows[0].v;
const status = () => scalar('select private.banese_payment_reminder_block_reason(r) v from contas_receber r where id=$1', [rid]);
const due = () => scalar(`select public.financial_receivable_notification_block_reason(
  $1,'payment_due',timezone('America/Maceio',now())::date,3) v`, [rid]);
const seed = () => db.exec(`insert into contas_receber(id,cliente_id, gateway_provider, gateway_environment,
  gateway_payment_method, gateway_submission_channel,gateway_submission_status,gateway_status,
  status,data_vencimento,turma_id,valor,parcela_numero)
  values ('${rid}','${aid}','banese_card','production','BOLETO','API','API_REGISTERED',
    'PENDING','PENDENTE',timezone('America/Maceio',now())::date+3,'${cid}',279.90,1)`);
const day = () => scalar("select (enqueue_scheduled_push_notifications()->>'financial')::int v");
const retry = () => scalar('select private.enqueue_financial_due_reminders(true) v');
const whats = () => scalar(`select count(*)::int v from public.whatsapp_financial_automation_candidates(
  timezone('America/Maceio',now())::date,null,500) where automation_key='due' and receivable_id=$1`,[rid]);
const whatsClaim = () => scalar(`select count(*)::int v from claim_whatsapp_financial_automation_delivery(
  'due',$1,timezone('America/Maceio',now())::date,'due:'||$2::text,false,null)`,[aid,rid]);
try {
  await db.exec(`
    create schema private; create schema cron;
    create role anon; create role authenticated; create role service_role;
    create function cron.schedule(text,text,text) returns int language sql as $$select 1$$;
    create table contas_receber(id uuid primary key, cliente_id uuid, matricula_id uuid,turma_id uuid,
      descricao text,valor numeric,data_vencimento date,data_pagamento date,valor_pago numeric,status text,
      parcela_numero int,gateway_provider text,gateway_environment text,gateway_payment_method text,
      gateway_submission_channel text,gateway_submission_status text,gateway_status text,gateway_last_error text,gateway_invoice_url text,
      gateway_bank_slip_url text,asaas_invoice_url text,asaas_bank_slip_url text);
    create table banese_reconciliation_queue(receivable_id uuid primary key, environment text,modality text,
      state text,last_result text,last_error_class text,last_checked_at timestamptz,last_pending_verified_at timestamptz);
    create function banese_reconciliation_resolve_modality(uuid,uuid,uuid) returns text language sql as $$select 'TECNICO'::text$$;
    create table push_notification_policies(id boolean primary key,enabled bool,categories jsonb);
    insert into push_notification_policies values(true,true,'{"financial":true}');
    create table push_notification_jobs(id uuid primary key default gen_random_uuid(), source_type text,source_id uuid,
      category text,aluno_id uuid,title text,body text,deep_link text,data jsonb,idempotency_key text unique,
      status text default 'pending',created_at timestamptz default now(),locked_at timestamptz,locked_by text,
      available_at timestamptz,processed_at timestamptz,attempts int default 0,last_error text);
    create table aluno_notificacoes(source_job_id uuid,archived_at timestamptz,read_at timestamptz);
    create function create_inbox() returns trigger language plpgsql as $$begin
      insert into public.aluno_notificacoes(source_job_id) values(new.id); return new; end$$;
    create trigger inbox after insert on push_notification_jobs for each row execute function create_inbox();
    create table push_notification_deliveries(id uuid,job_id uuid,status text);
    create table whatsapp_automation_deliveries(id uuid primary key default gen_random_uuid(),
      automation_key text,aluno_id uuid,receivable_id uuid,receivable_ids uuid[],reference_date date,
      dedupe_key text constraint whatsapp_automation_deliveries_dedupe_key_unique unique,
      target_phone text,content text,status text);
    create table parceiros(id uuid,nome text,telefone text,cpf_cnpj text,tipo text);
    insert into parceiros values('${aid}','Pessoa fictícia','551111111111','00000000000','Aluno');
    create table matriculas(id uuid,turma_id uuid); create table turmas(id uuid,nome text,curso_id uuid);
    insert into turmas values('${cid}','Turma','${cid}');
    create table cursos(id uuid,nome text,modalidade text); insert into cursos values('${cid}','Curso','TECNICO');
    create function whatsapp_canonical_phone(text) returns text language sql immutable as $$select $1$$;
    create function whatsapp_digits(text) returns text language sql immutable as $$select $1$$;
    create function whatsapp_apply_template(text,jsonb) returns text language sql immutable as $$select $1$$;
    create table mensageria_config(tipo text,wa_enabled bool,wa_status text,
      wa_send_due_notice bool,wa_due_notice_days int,wa_due_notice_template text,wa_due_notice_modalities text[],
      wa_send_payment_receipt bool,wa_payment_receipt_template text,wa_payment_receipt_modalities text[],
      wa_send_overdue_notice bool,wa_overdue_notice_days int,wa_default_overdue_template text,wa_overdue_notice_modalities text[],
      wa_send_multiple_overdue_notice bool,wa_multiple_overdue_min_installments int,wa_multiple_overdue_template text,
      wa_multiple_overdue_modalities text[]);
    insert into mensageria_config(tipo,wa_enabled,wa_status,wa_send_due_notice,wa_due_notice_days,
      wa_due_notice_template,wa_due_notice_modalities) values('whatsapp',true,'configurado',true,3,'due','{TECNICO}');
  `);
  await install('20260826213000_harden_push_financial_notification_eligibility.sql',[
    'financial_receivable_is_notifiable','financial_receivable_is_paid_confirmed',
    'financial_receivable_notification_block_reason','financial_push_job_block_reason','guard_financial_push_job_insert',
  ]);
  await install('20260826213050_harden_push_financial_notification_runtime.sql',[
    'guard_financial_push_job_claim','cancel_invalid_financial_push_jobs','revalidate_push_notification_delivery_before_send',
  ]);
  await install('20260804184017_harden_rich_push_queue_lifecycle.sql',['enqueue_scheduled_push_notifications']);
  await install('20260826213100_harden_whatsapp_financial_notification_claim.sql',
    ['whatsapp_financial_automation_candidates','claim_whatsapp_financial_automation_delivery']);
  await db.exec(`create trigger guard_insert before insert on push_notification_jobs
    for each row execute function guard_financial_push_job_insert();
    create trigger guard_claim before update of status on push_notification_jobs
    for each row when(new.status='processing' and old.status is distinct from new.status)
    execute function guard_financial_push_job_claim();`);
  await seed();
  assert.equal(await whats(),1);
  await db.exec(migration('20261212180742_banese_payment_reminder_verification.sql'));
  // As janelas reais são exercitadas nas suítes de cobrança. Aqui isolamos
  // a composição do texto, os filtros e a reserva sob trava do WhatsApp.
  await db.exec(`
    create schema internal_academic;
    create schema internal_contas;
    create function internal_academic.technical_banese_window(r public.contas_receber)
      returns jsonb language sql stable as $$
        select case when r.descricao='tech' then '{"reason":"TECHNICAL_60_DAYS_PASSED"}'
          else '{}' end::jsonb;
      $$;
    create function internal_contas.ead_banese_window(r public.contas_receber)
      returns jsonb language sql stable as $$
        select case when r.descricao='ead' then '{"policy":"EAD","reason":"LIMIT_PASSED"}'
          else '{}' end::jsonb;
      $$;
    create or replace function whatsapp_apply_template(text,jsonb)
      returns text language sql immutable as $$select $1||' '||($2->>'link_pagamento')$$;`);
  await db.exec(migration('20261220154330_whatsapp_banese_payment_windows.sql'));
  const awaiting='BANESE_REMINDER_AWAITING_CHECK', review='BANESE_REMINDER_UNDER_REVIEW';
  assert.equal(await due(),awaiting,'Missing production queue cannot authorize a reminder');
  assert.equal(await day(),0);
  assert.equal(await whats(),0);
  assert.equal(await whatsClaim(),0,'No delivery is claimed with missing bank evidence');
  await db.query(`insert into banese_reconciliation_queue values(
    $1,'production','TECNICO','READY','PENDING',null,now(),null)`,[rid]);
  assert.equal(await status(),awaiting,'Legacy PENDING alone is insufficient');
  for (const [change,expected] of [
    ["last_pending_verified_at=last_checked_at",null],["state='LEASED'",awaiting],
    ["state='QUARANTINED',last_error_class='BANK_PAYMENT_VARIANCE'",review],
    ["state='READY'",review],
    ["state='READY',last_error_class=null,last_result='ERROR'",awaiting],
    ["last_result='PENDING',last_checked_at=now()-interval '2 hours',last_pending_verified_at=now()-interval '2 hours'",awaiting],
    ["last_checked_at=now(),last_pending_verified_at=now()-interval '1 minute'",awaiting],
    ["last_checked_at=now(),last_pending_verified_at=now()",null],
  ]) {
    await db.exec('update banese_reconciliation_queue set '+change);
    assert.equal(await status(),expected,change);
  }
  assert.equal(await whats(),1);
  await db.exec('begin');
  await db.exec(`update contas_receber set gateway_invoice_url='https://example.invalid/boleto',
    gateway_bank_slip_url='https://example.invalid/pdf',asaas_invoice_url='https://example.invalid/legado'`);
  const candidate = () => scalar(`select message_content v from whatsapp_financial_automation_candidates(
    timezone('America/Maceio',now())::date,null,500) where receivable_id=$1`,[rid]);
  assert.match(await candidate(), /example\.invalid\/boleto/);
  await db.exec("update contas_receber set descricao='ead'");
  assert.equal(await whats(),0);
  assert.equal(await whatsClaim(),0);
  await db.exec("update contas_receber set descricao='tech'");
  const message = await candidate();
  assert.match(message,/Financeiro/);
  assert.doesNotMatch(message,/example\.invalid/);
  assert.equal(await whatsClaim(),1);
  assert.equal(await scalar('select content v from whatsapp_automation_deliveries'),message);
  await db.exec('rollback');
  assert.equal(await whatsClaim(),1);
  assert.equal(await whatsClaim(),0,'WhatsApp dedupe survives bank refresh');
  assert.equal(await retry(),1,'Deferred original reminder appears after positive verification');
  assert.equal(await day(),0,'Idempotent regular run');
  assert.equal(await retry(),0,'No duplicate at retry');
  await db.exec("update banese_reconciliation_queue set state='LEASED'");
  await db.exec("update push_notification_jobs set status='processing', attempts=attempts+1");
  assert.equal(await scalar('select status v from push_notification_jobs'),'pending');
  assert.equal(await scalar('select attempts v from push_notification_jobs'),0);
  await db.exec("update banese_reconciliation_queue set state='READY'");
  await db.exec("update push_notification_jobs set status='processing', locked_by='worker'");
  await db.query("insert into push_notification_deliveries select $1,id,'processing' from push_notification_jobs",[jid]);
  await db.exec("update banese_reconciliation_queue set state='LEASED'");
  assert.deepEqual(await scalar("select revalidate_push_notification_delivery_before_send($1,'worker') v",[jid]),
    { eligible:false,reason:awaiting });
  assert.equal(await scalar('select status v from push_notification_jobs'),'processing');
  await db.exec("update banese_reconciliation_queue set state='QUARANTINED',last_error_class='BANK_PAYMENT_VARIANCE'");
  assert.equal(await whats(),0);
  assert.equal(await scalar('select archived_at is not null and read_at is null v from aluno_notificacoes'),true);
  assert.deepEqual(await scalar("select revalidate_push_notification_delivery_before_send($1,'worker') v",[jid]),
    { eligible:false,reason:review });
  assert.equal(await scalar('select status v from push_notification_jobs'),'cancelled');
  await db.exec("begin");
  await db.exec(`update contas_receber set data_vencimento=timezone('America/Maceio',now())::date-2;
    insert into contas_receber(id,cliente_id,turma_id,gateway_provider,status,data_vencimento,valor)
    select gen_random_uuid(),cliente_id,turma_id,'outro','PENDENTE',data_vencimento,10 from contas_receber;
    update mensageria_config set wa_send_multiple_overdue_notice=true,wa_multiple_overdue_min_installments=2,
      wa_multiple_overdue_modalities='{TECNICO}';`);
  const multiple = () => scalar(`select count(*)::int v from whatsapp_financial_automation_candidates()
    where automation_key='multiple'`);
  assert.equal(await multiple(),0,'A title under review does not count towards multiple late installments');
  await db.exec(`insert into contas_receber(id,cliente_id,turma_id,gateway_provider,status,data_vencimento,valor)
    select gen_random_uuid(),cliente_id,turma_id,'outro','PENDENTE',data_vencimento,10 from contas_receber limit 1;`);
  assert.equal(await multiple(),1,'Two independently eligible titles can still be grouped');
  assert.equal(await scalar(`select not $1=any(receivable_ids) and cardinality(receivable_ids)=2 v
    from whatsapp_financial_automation_candidates() where automation_key='multiple'`,[rid]),true);
  await db.exec("rollback");
  for (const [field,original,other] of [
    ['gateway_provider','banese_card','outro'],['gateway_environment','production','sandbox'],
    ['gateway_payment_method','BOLETO','CARTAO'],['gateway_submission_channel','API','CNAB'],
  ]) {
    await db.query('update contas_receber set '+field+'=$1',[other]);
    assert.equal(await due(),null,field);
    await db.query('update contas_receber set '+field+'=$1',[original]);
  }
  await db.exec("update banese_reconciliation_queue set modality='EAD'");
  assert.equal(await due(),review,'Confirmed EAD payment blocks a reminder');
  await db.exec("update banese_reconciliation_queue set last_error_class='REVIEW_REQUIRED'");
  assert.equal(await due(),null,'EAD without confirmed payment keeps its current policy');
  await db.exec("update aluno_notificacoes set archived_at=null");
  await db.exec("update contas_receber set gateway_last_error='Pagamento confirmado pelo Banese, em revisão financeira.'");
  assert.equal(await due(),review,'Durable marker also suppresses the EAD reminder');
  assert.equal(await scalar('select archived_at is not null v from aluno_notificacoes'),true);
  await db.exec("update aluno_notificacoes set archived_at=null");
  await db.exec("update banese_reconciliation_queue set last_error_class='BANK_PAYMENT_VARIANCE'");
  assert.equal(await scalar('select archived_at is not null v from aluno_notificacoes'),true);
  await db.exec("update contas_receber set data_pagamento=timezone('America/Maceio',now())::date,status='PAGO'");
  assert.equal(await scalar(`select financial_receivable_notification_block_reason($1,
    'payment_confirmed',timezone('America/Maceio',now())::date,0) v`,[rid]),null);
  console.log('Banese reminder gates, WhatsApp, portal, claim, pre-send and idempotency passed.');
} finally { await db.close(); }
