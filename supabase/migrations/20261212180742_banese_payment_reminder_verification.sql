begin;

-- For a registered API boleto the last recorded attempt is not necessarily a
-- completed check of pagamentos/efetivados. Only the new worker issues the seal.
create or replace function private.banese_payment_reminder_block_reason(r public.contas_receber)
returns text
language plpgsql stable
set search_path = ''
as $$
declare
  q public.banese_reconciliation_queue%rowtype;
begin
  if r.gateway_provider is distinct from 'banese_card'
     or r.gateway_environment is distinct from 'production'
     or r.gateway_payment_method is distinct from 'BOLETO'
     or r.gateway_submission_channel is distinct from 'API' then
    return null;
  end if;

  select queue.* into q from public.banese_reconciliation_queue queue
  where queue.receivable_id = r.id and queue.environment = r.gateway_environment;
  if q.last_error_class = 'BANK_PAYMENT_VARIANCE'
     or r.gateway_last_error = 'Pagamento confirmado pelo Banese, em revisão financeira.' then
    return 'BANESE_REMINDER_UNDER_REVIEW';
  end if;
  if coalesce(q.modality, public.banese_reconciliation_resolve_modality(
      r.id, r.turma_id, r.matricula_id)) = 'EAD' then
    return null;
  end if;
  if q.state = 'QUARANTINED' then
    return 'BANESE_REMINDER_UNDER_REVIEW';
  end if;
  if q.state = 'DONE' or r.gateway_status in
      ('PAID','RECEIVED','CONFIRMED','CANCELED','CANCELED_BY_BANK','EXPIRED',
       'REFUNDED','REJECTED','REJECTED_TIMEOUT','PROTESTED') then
    return 'BANESE_REMINDER_TERMINAL_TITLE';
  end if;
  if r.gateway_submission_status is distinct from 'API_REGISTERED'
     or r.gateway_status is distinct from 'PENDING'
     or q.state is distinct from 'READY'
     or q.last_result is distinct from 'PENDING'
     or q.last_pending_verified_at is null
     or q.last_pending_verified_at is distinct from q.last_checked_at
     or q.last_pending_verified_at < now() - interval '1 hour'
     or q.last_pending_verified_at > now() then
    return 'BANESE_REMINDER_AWAITING_CHECK';
  end if;
  return null;
end;
$$;
revoke all on function private.banese_payment_reminder_block_reason(public.contas_receber)
  from public, anon, authenticated, service_role;

-- One template and idempotency key for the normal 08:00 run and same-day retry.
create function private.enqueue_financial_due_reminders(p_banese_retry boolean)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_local timestamp := timezone('America/Maceio', now());
  v_count integer;
begin
  if not exists (
       select from public.push_notification_policies
       where id and enabled and (categories ->> 'financial')::boolean
     ) then
    return 0;
  end if;

  insert into public.push_notification_jobs (
    source_type, source_id, category, aluno_id, title, body, deep_link, data, idempotency_key
  )
  select 'financial', r.id, 'financial', r.cliente_id, m.title, m.body,
    '/aluno/?module=financeiro', jsonb_build_object(
      'receivable_id',r.id, 'days_before_due',m.days_before_due,
      'event','payment_due','collapse_key','financial:' || r.id::text
    ), k.idempotency_key
  from public.contas_receber r
  cross join (values
    (3, 'Lembrete de vencimento', 'Você tem uma cobrança com vencimento em 3 dias. Consulte o Financeiro no app.'),
    (0, 'Vencimento hoje', 'Você tem uma cobrança com vencimento hoje. Consulte o Financeiro no app.')
  ) m(days_before_due,title,body)
  cross join lateral (select format('financial:due:%s:%s:%s',
    r.id,r.data_vencimento,m.days_before_due) as idempotency_key) k
  where r.cliente_id is not null
    and r.data_vencimento = v_local::date + m.days_before_due
    and public.financial_receivable_is_notifiable(r.status,r.data_pagamento)
    and (not p_banese_retry or (
      r.gateway_provider = 'banese_card' and r.gateway_environment = 'production'
      and r.gateway_payment_method = 'BOLETO' and r.gateway_submission_channel = 'API'
      and exists (select from public.banese_reconciliation_queue q where q.receivable_id = r.id
        and q.environment = 'production' and q.modality <> 'EAD' and q.state = 'READY'
        and q.last_pending_verified_at >= now() - interval '1 hour')
    ))
    and not exists (select from public.push_notification_jobs existing
      where existing.idempotency_key = k.idempotency_key)
  on conflict (idempotency_key) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function private.enqueue_financial_due_reminders(boolean)
  from public, anon, authenticated, service_role;

-- Preserve the installed OIDs, execution privileges and non-financial paths.
-- Abort atomically if a prerequisite has changed in a parallel release.
do $patch$
declare
  v_fn text;
  v_before text;
  v_after text;
  v_start integer;
  v_finish integer;
begin
  v_fn := pg_get_functiondef(
    'public.financial_receivable_notification_block_reason(uuid,text,date,integer)'::regprocedure);
  v_before := E'  return null;\nend;';
  if strpos(v_fn,v_before) = 0 then raise exception 'financial eligibility source drift'; end if;
  execute replace(v_fn, v_before,
    E'  return private.banese_payment_reminder_block_reason(v_receivable);\nend;');

  -- Filter individual rows before group counts, amount and dedupe keys are built.
  -- The WhatsApp claim repeats this query under its existing receivable locks.
  v_fn := pg_get_functiondef(
    'public.whatsapp_financial_automation_candidates(date,uuid,integer)'::regprocedure);
  v_before := '    where (p_aluno_id is null or p.id = p_aluno_id)';
  if strpos(v_fn,v_before) = 0 then raise exception 'WhatsApp candidate source drift'; end if;
  execute replace(v_fn,v_before,v_before ||
    E'\n      and (cr.data_pagamento is not null or private.banese_payment_reminder_block_reason(cr) is null)');

  v_fn := pg_get_functiondef('public.enqueue_scheduled_push_notifications()'::regprocedure);
  if (select md5(prosrc) from pg_proc
      where oid = 'public.enqueue_scheduled_push_notifications()'::regprocedure)
      <> '7a102ccf9794f0e4467f061aebc21cd0' then
    raise exception 'financial reminder scheduler source drift';
  end if;
  v_start := strpos(v_fn,'  if coalesce((v_policy.categories ->> ''financial'')');
  v_finish := strpos(v_fn,'  if coalesce((v_policy.categories ->> ''academic'')');
  if v_start = 0 or v_finish <= v_start
     or strpos(substr(v_fn,v_start,v_finish-v_start),'get diagnostics v_financial = row_count;') = 0 then
    raise exception 'financial reminder scheduler source drift';
  end if;
  execute substr(v_fn,1,v_start-1)
    || E'  v_financial := private.enqueue_financial_due_reminders(false);\n\n'
    || substr(v_fn,v_finish);

  -- A locked title or a transient bank failure must not consume a push attempt.
  v_fn := pg_get_functiondef('public.guard_financial_push_job_claim()'::regprocedure);
  v_before := '  if v_reason is not null then';
  v_after := $defer$
  if v_reason = 'BANESE_REMINDER_AWAITING_CHECK' then
    new.status := old.status;
    new.attempts := old.attempts;
    new.available_at := now() + interval '5 minutes';
    new.locked_at := null;
    new.locked_by := null;
    new.last_error := v_reason;
    return new;
  end if;
$defer$;
  if strpos(v_fn,v_before) = 0 then raise exception 'financial push claim source drift'; end if;
  execute replace(v_fn,v_before,v_after || v_before);

  v_fn := pg_get_functiondef('public.cancel_invalid_financial_push_jobs()'::regprocedure);
  v_before := 'and public.financial_push_job_block_reason(job.id) is not null;';
  if strpos(v_fn,v_before) = 0 then raise exception 'financial job cancellation source drift'; end if;
  execute replace(v_fn,v_before,
    'and public.financial_push_job_block_reason(job.id) <> ''BANESE_REMINDER_AWAITING_CHECK'';');

  v_fn := pg_get_functiondef('public.revalidate_push_notification_delivery_before_send(uuid,text)'::regprocedure);
  v_before := '  update public.push_notification_jobs';
  if strpos(v_fn,v_before) = 0 then raise exception 'financial pre-send source drift'; end if;
  execute replace(v_fn,v_before,
    E'  if v_reason = ''BANESE_REMINDER_AWAITING_CHECK'' then\n'
    || E'    return jsonb_build_object(''eligible'',false,''reason'',v_reason);\n  end if;\n\n' || v_before);
end;
$patch$;

-- Keep the push provider history and read timestamps intact. The portal inbox is
-- independently persisted even for a job that had no eligible external device.
create function private.archive_inactive_banese_reminders()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_receivable_id uuid;
begin
  if tg_table_name = 'contas_receber' then
    v_receivable_id := new.id;
  else
    v_receivable_id := new.receivable_id;
  end if;
  update public.aluno_notificacoes i set archived_at = now()
  from public.push_notification_jobs j
  where j.source_id = v_receivable_id and j.source_type = 'financial'
    and j.data ->> 'event' = 'payment_due' and i.source_job_id = j.id
    and i.archived_at is null;
  return new;
end;
$$;
revoke all on function private.archive_inactive_banese_reminders()
  from public, anon, authenticated, service_role;

create trigger banese_queue_archive_inactive_payment_reminders
after update on public.banese_reconciliation_queue
for each row when (
  new.environment = 'production'
  and (new.modality <> 'EAD' or new.last_error_class = 'BANK_PAYMENT_VARIANCE')
  and new.state in ('QUARANTINED','DONE')
  and (new.state is distinct from old.state or new.last_result is distinct from old.last_result
       or new.last_error_class is distinct from old.last_error_class)
) execute function private.archive_inactive_banese_reminders();

create trigger banese_receivable_archive_confirmed_payment_reminders
after update of gateway_last_error on public.contas_receber
for each row when (
  new.gateway_provider = 'banese_card' and new.gateway_environment = 'production'
  and new.gateway_payment_method = 'BOLETO' and new.gateway_submission_channel = 'API'
  and new.gateway_last_error = 'Pagamento confirmado pelo Banese, em revisão financeira.'
  and new.gateway_last_error is distinct from old.gateway_last_error
) execute function private.archive_inactive_banese_reminders();

-- Existing quarantines can stay fenced indefinitely, without another UPDATE.
update public.aluno_notificacoes i set archived_at = now()
from public.push_notification_jobs j
join public.banese_reconciliation_queue q on q.receivable_id = j.source_id
where q.environment = 'production' and q.state = 'QUARANTINED'
  and (q.modality <> 'EAD' or q.last_error_class = 'BANK_PAYMENT_VARIANCE')
  and j.source_type = 'financial' and j.data ->> 'event' = 'payment_due'
  and i.source_job_id = j.id and i.archived_at is null;

select cron.schedule('retry-verified-banese-payment-reminders','*/10 * * * *',
  $cron$select private.enqueue_financial_due_reminders(true)
        where timezone('America/Maceio',now())::time >= time '08:00'$cron$);
commit;
