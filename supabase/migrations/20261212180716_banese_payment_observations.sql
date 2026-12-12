-- A prior PENDING does not prove that PagamentosEfetivados was consulted.
alter table public.banese_reconciliation_queue add column last_pending_verified_at timestamptz;
alter table public.banese_reconciliation_attempts add column payment_review_evidence jsonb,
  add column bank_observation_fingerprint text;

create function public.record_banese_payment_observation(
  p_run_id uuid, p_receivable_id uuid, p_duration_ms integer, p_kind text, p_title jsonb,
  p_payment_date date default null, p_amount numeric default null,
  p_minimum numeric default null, p_expected numeric default null, p_maximum numeric default null
) returns void language plpgsql security invoker set search_path = ''
set lock_timeout = '2s' set statement_timeout = '7s' as $$
declare
  v_row public.contas_receber%rowtype;
  v_queue public.banese_reconciliation_queue%rowtype;
  v_attempt public.banese_reconciliation_attempts%rowtype;
  v_tx public.payment_gateway_transactions%rowtype;
  v_review boolean := p_kind = 'BANK_PAYMENT_VARIANCE';
  v_marker constant text := 'Pagamento confirmado pelo Banese, em revisão financeira.';
  v_evidence jsonb;
  v_fingerprint text;
begin
  if p_kind is null or p_kind not in ('BANK_PAYMENT_VARIANCE','VERIFIED_PENDING')
    or p_title->>'environment' is distinct from 'production' then
    raise exception 'Invalid Banese observation';
  end if;
  if v_review then
    if p_payment_date is null or p_payment_date > (now() at time zone 'America/Maceio')::date
      or num_nonnulls(p_amount,p_minimum,p_expected,p_maximum) <> 4
      or exists(select from unnest(array[p_amount,p_minimum,p_expected,p_maximum]) n
                where n <= 0 or n >= 1000000000000000 or n <> round(n,2))
      or p_expected not between p_minimum and p_maximum
      or p_amount between p_minimum and p_maximum then
      raise exception 'Invalid Banese payment variance';
    end if;
    v_evidence := jsonb_build_object('source','PagamentosEfetivados','paymentDate',p_payment_date,
      'amount',p_amount,'minimum',p_minimum,'expected',p_expected,'maximum',p_maximum);
  elsif num_nonnulls(p_payment_date,p_amount,p_minimum,p_expected,p_maximum) > 0 then
    raise exception 'Unexpected payment values for pending title';
  end if;
  v_fingerprint := encode(sha256(convert_to(jsonb_build_array(p_kind,p_title,v_evidence)::text,'UTF8')),'hex');
  -- Preserve the receivable -> queue lock order of financial update triggers.
  select * into strict v_row from public.contas_receber where id = p_receivable_id for update;
  select * into strict v_queue from public.banese_reconciliation_queue where receivable_id = p_receivable_id for update;
  select * into v_attempt from public.banese_reconciliation_attempts
    where run_id = p_run_id and receivable_id = p_receivable_id;
  if found then
    if v_attempt.bank_observation_fingerprint = v_fingerprint then return; end if;
    raise exception 'Conflicting Banese observation replay';
  end if;
  if v_queue.environment <> 'production' or v_queue.state <> 'LEASED'
    or v_queue.lease_run_id is distinct from p_run_id or v_queue.lease_until is null or v_queue.lease_until <= now()
    or v_row.gateway_environment is distinct from 'production' or v_row.gateway_provider is distinct from 'banese_card'
    or v_row.gateway_payment_method is distinct from 'BOLETO' or v_row.gateway_submission_channel is distinct from 'API'
    or v_row.gateway_submission_status not in ('API_REGISTERED','API_AMBIGUOUS') or v_row.gateway_submission_status is null
    or v_row.gateway_boleto_nosso_numero is null or v_row.gateway_boleto_nosso_numero is distinct from p_title->>'ourNumber'
    or v_row.updated_at is distinct from (p_title->>'receivableUpdatedAt')::timestamptz
    or v_row.status not in ('PENDENTE','VENCIDO','AGUARDANDO_CONFIRMACAO')
    or v_row.valor_pago is not null or v_row.data_pagamento is not null
    or v_row.manual_settlement_id is not null or v_row.gateway_cnab_file_id is not null then
    raise exception 'Stale Banese receipt or lease';
  end if;
  select * into strict v_tx from public.payment_gateway_transactions where receivable_id = p_receivable_id
    and provider_code = 'banese_card' and environment = 'production' and payment_method = 'BOLETO' for share;
  if v_tx.id is distinct from (p_title->>'transactionId')::uuid or v_tx.updated_at is null or
    v_tx.updated_at is distinct from (p_title->>'transactionUpdatedAt')::timestamptz then
    raise exception 'Concurrent Banese transaction';
  end if;
  if v_review then
    if coalesce(v_row.gateway_last_error,'') not in ('', 'Consulta Banese requer revisão financeira.',
        'Não foi possível confirmar o título no Banese.', v_marker) then
      raise exception 'Concurrent Banese financial operation';
    end if;
    update public.contas_receber set gateway_last_error = v_marker, gateway_synced_at = now(), updated_at = now()
      where id = p_receivable_id;
    perform public.record_banese_reconciliation_attempt(p_run_id,p_receivable_id,'ERROR','PAID',p_kind,null,p_duration_ms);
    update public.banese_reconciliation_queue set state = 'QUARANTINED',next_check_at = null,last_pending_verified_at = null
      where receivable_id = p_receivable_id;
  else
    if v_row.gateway_last_error = v_marker or v_row.gateway_status is distinct from 'PENDING' then
      raise exception 'Conflicting Banese title state';
    end if;
    perform public.record_banese_reconciliation_attempt(p_run_id,p_receivable_id,'PENDING','PENDING',null,null,p_duration_ms);
    update public.banese_reconciliation_queue set last_pending_verified_at = last_checked_at where receivable_id = p_receivable_id;
  end if;
  update public.banese_reconciliation_attempts set payment_review_evidence = v_evidence,
    bank_observation_fingerprint = v_fingerprint where run_id = p_run_id and receivable_id = p_receivable_id;
end;
$$;
revoke all on function public.record_banese_payment_observation(uuid,uuid,integer,text,jsonb,date,numeric,numeric,numeric,numeric)
  from public, anon, authenticated;
grant execute on function public.record_banese_payment_observation(uuid,uuid,integer,text,jsonb,date,numeric,numeric,numeric,numeric)
  to service_role;

create function internal_finance.preserve_banese_payment_variance_queue() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if exists(select from public.contas_receber c where c.id = old.receivable_id
      and c.gateway_last_error = 'Pagamento confirmado pelo Banese, em revisão financeira.'
      and c.status in ('PENDENTE','VENCIDO','AGUARDANDO_CONFIRMACAO')) then
    new.state := 'QUARANTINED';
    new.lease_run_id := null;
    new.lease_until := null;
    new.next_check_at := null;
    new.last_result := old.last_result;
    new.last_error_class := old.last_error_class;
    new.last_pending_verified_at := null;
  end if;
  return new;
end;
$$;
revoke all on function internal_finance.preserve_banese_payment_variance_queue() from public, anon, authenticated;
create trigger protect_verified_banese_payment_review before update of state on public.banese_reconciliation_queue
  for each row when (old.state = 'QUARANTINED' and old.last_error_class = 'BANK_PAYMENT_VARIANCE'
    and new.state in ('READY','LEASED'))
  execute function internal_finance.preserve_banese_payment_variance_queue();

create function internal_finance.invalidate_banese_pending_proof_on_claim() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.last_pending_verified_at := null;
  return new;
end;
$$;
revoke all on function internal_finance.invalidate_banese_pending_proof_on_claim() from public, anon, authenticated;
create trigger invalidate_pending_proof_on_banese_claim before update of state, lease_run_id
  on public.banese_reconciliation_queue for each row
  when (new.state = 'LEASED' and (old.state <> 'LEASED' or new.lease_run_id is distinct from old.lease_run_id))
  execute function internal_finance.invalidate_banese_pending_proof_on_claim();

-- An unrelated sync cannot clear the student projection while the payment
-- still awaits a financial decision. Canonical settlement closes the row.
create function internal_finance.preserve_banese_open_payment_marker() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  raise exception 'Confirmed Banese payment requires financial review';
end;
$$;
revoke all on function internal_finance.preserve_banese_open_payment_marker() from public, anon, authenticated;
create trigger preserve_banese_open_payment_marker before update of gateway_last_error on public.contas_receber
  for each row when (old.gateway_last_error = 'Pagamento confirmado pelo Banese, em revisão financeira.'
    and new.gateway_last_error is distinct from old.gateway_last_error
    and new.status in ('PENDENTE','VENCIDO','AGUARDANDO_CONFIRMACAO'))
  execute function internal_finance.preserve_banese_open_payment_marker();
