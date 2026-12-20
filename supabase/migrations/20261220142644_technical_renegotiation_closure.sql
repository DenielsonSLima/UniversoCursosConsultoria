begin;

-- Preserve as demais políticas da definição instalada. Qualquer mudança de
-- assinatura ou de guarda deve interromper a migration antes de alterar a RPC.
create or replace function pg_temp.patch_renegotiation(
  fn regprocedure, anchor text, replacement text
) returns void language plpgsql set search_path = '' as $patch$
declare
  def text := pg_get_functiondef(fn);
begin
  if position(anchor in def) = 0 or split_part(def, anchor, 3) <> '' then
    raise exception 'Guarda de renegociação ausente ou ambígua em %', fn;
  end if;
  execute replace(def, anchor, replacement);
end;
$patch$;

alter table public.receivable_renegotiation_activation_sources
  drop constraint receivable_renegotiation_activation_sources_state_check,
  add constraint receivable_renegotiation_activation_sources_state_check check (
    state in ('PENDING','CANCEL_INTENT','CANCELED_CONFIRMED','EXPIRED_CONFIRMED','REVIEW_REQUIRED')
  ),
  add constraint renegotiation_expired_evidence_check check (
    state <> 'EXPIRED_CONFIRMED' or (
      kind = 'BANESE' and cancellation_evidence is not null
      and cancellation_evidence ->> 'situationCode' is not distinct from '4'
      and cancellation_evidence ->> 'paymentCount' is not distinct from '0'
      and cancellation_evidence ->> 'paymentsVerified' is not distinct from 'true'
      and cancellation_evidence ->> 'identityVerified' is not distinct from 'true'
    )
  );

do $guard$
declare
  fn regprocedure;
begin
  foreach fn in array array[
    'public.mark_receivable_renegotiation_cancel_intent_secure(uuid,uuid,uuid,uuid)'::regprocedure,
    'public.confirm_receivable_renegotiation_source_cancel_secure(uuid,uuid,uuid,uuid,jsonb)'::regprocedure
  ] loop
    perform pg_temp.patch_renegotiation(fn,
      'or v_receivable.manual_settlement_id is not null',
      $new$or v_receivable.manual_settlement_id is not null
    or internal_finance.renegotiation_source_has_conflict(v_receivable)$new$);
  end loop;
end;
$guard$;

select pg_temp.patch_renegotiation(
  'public.mark_receivable_renegotiation_cancel_intent_secure(uuid,uuid,uuid,uuid)',
  $old$if v_source.kind <> 'BANESE' then$old$,
  $new$if v_source.bank_snapshot->>'bankStatus' = 'EXPIRED' then
    raise exception 'RENEGOTIATION_EXPIRED_GET_ONLY' using errcode='PT409';
  end if;
  if v_source.kind <> 'BANESE' then$new$);

-- O encerramento bancário não é uma baixa da dívida. Registre só a evidência
-- e guarde o saldo original até a troca atômica pelo plano do acordo.
do $change$
declare
  fn regprocedure := 'public.confirm_receivable_renegotiation_source_cancel_secure(uuid,uuid,uuid,uuid,jsonb)';
  def text;
  a int;
  b int;
begin
  perform pg_temp.patch_renegotiation(fn,
    $old$if v_source.state = 'CANCELED_CONFIRMED' then$old$,
    $new$if v_source.state in ('CANCELED_CONFIRMED','EXPIRED_CONFIRMED') then$new$);
  perform pg_temp.patch_renegotiation(fn,
    $old$v_source.state <> 'CANCEL_INTENT'
      or p_evidence ->> 'situationCode' is distinct from '5'$old$,
    $new$not (
        (v_source.state = 'CANCEL_INTENT' and p_evidence->>'situationCode' is not distinct from '5'
          and v_source.bank_snapshot->>'bankStatus' is distinct from 'EXPIRED')
        or (v_source.state in ('PENDING','CANCEL_INTENT') and p_evidence->>'situationCode' is not distinct from '4')
      )$new$);
  def := pg_get_functiondef(fn);
  a := position('  perform set_config(' in def);
  b := position('  return internal_finance.receivable_renegotiation_activation_context('
      in substring(def from a));
  if a < 1 or b < 1 or position('set remote_status = ''CANCELED''' in substring(def from a for b)) = 0 then
    raise exception 'Bloco de encerramento da origem divergente';
  end if;
  execute substring(def from 1 for a-1) || $new$
  if v_source.kind = 'BANESE' then
    select t.* into strict v_transaction from public.payment_gateway_transactions t
    where t.id = v_source.transaction_id and t.receivable_id = v_source.receivable_id
    for update nowait;
    if v_transaction.remote_status is null
      or v_transaction.remote_status not in ('PENDING','REGISTERED','EXPIRED')
      or (v_transaction.remote_status = 'EXPIRED' and p_evidence->>'situationCode' is distinct from '4')
      or v_transaction.last_error is not null
      or v_source.bank_snapshot_fingerprint is distinct from
        internal_finance.receivable_renegotiation_hash(v_source.bank_snapshot) then
      raise exception 'RENEGOTIATION_BANK_TRANSACTION_CHANGED' using errcode='40001';
    end if;
  elsif v_receivable.gateway_provider is not null or v_receivable.gateway_payment_id is not null
    or exists (select 1 from public.payment_gateway_transactions t where t.receivable_id=v_receivable.id) then
    raise exception 'RENEGOTIATION_LOCAL_SOURCE_HAS_BANK_LINK' using errcode='40001';
  end if;
  update public.receivable_renegotiation_activation_sources
    set state=case when p_evidence->>'situationCode'='4' then 'EXPIRED_CONFIRMED' else 'CANCELED_CONFIRMED' end,
      cancellation_evidence=p_evidence, cancellation_evidence_fingerprint=v_evidence_hash,
      canceled_at=case when p_evidence->>'situationCode'='4' then null else v_now end,
      updated_at=v_now where id=v_source.id;
$new$ || substring(def from a+b-1);
end;
$change$;

-- As alterações de estado ficam restritas à janela entre a confirmação e
-- a criação das substitutas, com a mesma operação e o mesmo lease.
select pg_temp.patch_renegotiation(
  'internal_finance.receivable_renegotiation_source_bypass_valid(uuid)',
  $old$source.state in ('PENDING', 'CANCEL_INTENT')$old$,
  $new$source.state in ('CANCELED_CONFIRMED','EXPIRED_CONFIRMED')
      and source.cancellation_evidence_fingerprint =
        internal_finance.receivable_renegotiation_hash(source.cancellation_evidence)
      and exists (select 1 from public.receivable_renegotiation_activation_operations op
        where op.id = source.operation_id and op.state = 'CANCELING_SOURCES')$new$);

select pg_temp.patch_renegotiation(
  'internal_finance.guard_receivable_renegotiation_source()',
  $old$new.gateway_status is distinct from 'CANCELED'$old$,
  $new$new.gateway_status is distinct from (case when v_source.state='EXPIRED_CONFIRMED'
    then 'EXPIRED' else 'CANCELED' end)$new$);
select pg_temp.patch_renegotiation(
  'internal_finance.guard_receivable_renegotiation_source_transaction()',
  $old$new.remote_status is distinct from 'CANCELED'$old$,
  $new$new.remote_status is distinct from (case when v_source.state='EXPIRED_CONFIRMED'
    then 'EXPIRED' else 'CANCELED' end)$new$);


create or replace function internal_finance.transfer_renegotiated_debt(
  p_operation_id uuid, p_lease_token uuid
) returns void language plpgsql security definer set search_path='' as $body$
declare
  src public.receivable_renegotiation_activation_sources%rowtype;
  rec public.contas_receber%rowtype;
  bank_state text;
  changed_at timestamptz;
begin
  perform internal_finance.assert_receivable_renegotiation_worker();
  if not internal_finance.receivable_renegotiation_worker_lease_valid(p_operation_id,p_lease_token) then
    raise exception 'RENEGOTIATION_TRANSFER_LEASE' using errcode='PT409';
  end if;
  perform set_config('app.receivable_renegotiation_operation_id',p_operation_id::text,true);
  perform set_config('app.receivable_renegotiation_lease_token',p_lease_token::text,true);
  for src in select * from public.receivable_renegotiation_activation_sources
      where operation_id=p_operation_id order by receivable_id for update
  loop
    select * into strict rec from public.contas_receber where id=src.receivable_id for update nowait;
    if src.state not in ('CANCELED_CONFIRMED','EXPIRED_CONFIRMED')
      or rec.status is null or rec.status not in ('PENDENTE','VENCIDO')
      or rec.data_pagamento is not null or coalesce(rec.valor_pago,0)<>0
      or rec.manual_settlement_id is not null or rec.gateway_settlement_recorded_at is not null
      or internal_finance.renegotiation_source_has_conflict(rec)
      or src.cancellation_evidence_fingerprint is null
      or src.cancellation_evidence_fingerprint is distinct from
        internal_finance.receivable_renegotiation_hash(src.cancellation_evidence)
      or (src.cancellation_evidence->>'confirmedAt')::timestamptz < clock_timestamp()-interval '1 day'
      or internal_finance.receivable_renegotiation_current_source_fingerprint(rec,src.source_snapshot)
        is distinct from src.source_fingerprint then
      raise exception 'RENEGOTIATION_SOURCE_CHANGED' using errcode='40001';
    end if;
    changed_at:=clock_timestamp();
    if src.kind='BANESE' then
      bank_state:=case when src.state='EXPIRED_CONFIRMED' then 'EXPIRED' else 'CANCELED' end;
      update public.payment_gateway_transactions
      set remote_status=bank_state,last_error=null,synced_at=changed_at,updated_at=changed_at
      where id=src.transaction_id and receivable_id=src.receivable_id
        and (remote_status in ('PENDING','REGISTERED') or (remote_status='EXPIRED' and bank_state='EXPIRED'))
        and last_error is null and remote_payment_id=src.bank_snapshot->>'nossoNumero'
        and bank_slip_our_number=src.bank_snapshot->>'nossoNumero'
        and bank_slip_digitable_line=src.bank_snapshot->>'digitableLine'
        and bank_slip_barcode=src.bank_snapshot->>'barcode';
      if not found then raise exception 'RENEGOTIATION_BANK_TRANSACTION_CHANGED' using errcode='40001'; end if;
      update public.contas_receber set status='CANCELADO',gateway_status=bank_state,
        gateway_synced_at=changed_at,gateway_last_error=null,updated_at=changed_at where id=src.receivable_id;
    else
      update public.contas_receber set status='CANCELADO',updated_at=changed_at where id=src.receivable_id;
    end if;
    if not found then raise exception 'RENEGOTIATION_SOURCE_CHANGED' using errcode='40001'; end if;
  end loop;
end;
$body$;
revoke all on function internal_finance.transfer_renegotiated_debt(uuid,uuid)
  from public,anon,authenticated,service_role;

do $change$
declare
  fn regprocedure;
begin
  foreach fn in array array[
    'public.prepare_receivable_renegotiation_replacements_secure(uuid,uuid)'::regprocedure,
    'public.finish_receivable_renegotiation_activation_secure(uuid,uuid)'::regprocedure,
    'public.get_receivable_renegotiation_activation_secure(uuid)'::regprocedure
  ] loop
    perform pg_temp.patch_renegotiation(fn,
      $old$source.state = 'CANCELED_CONFIRMED'$old$,
      $new$source.state in ('CANCELED_CONFIRMED','EXPIRED_CONFIRMED')$new$);
  end loop;
end;
$change$;

select pg_temp.patch_renegotiation(
  'public.prepare_receivable_renegotiation_replacements_secure(uuid,uuid)',
  $old$  update public.receivable_renegotiation_activation_operations
  set state = 'ISSUING_REPLACEMENTS'$old$,
  $new$  perform internal_finance.transfer_renegotiated_debt(p_operation_id,p_lease_token);
  update public.receivable_renegotiation_activation_operations
  set state = 'ISSUING_REPLACEMENTS'$new$);

select pg_temp.patch_renegotiation(
  'public.finish_receivable_renegotiation_activation_secure(uuid,uuid)',
  $old$receivable.gateway_status is distinct from 'CANCELED'
            or transaction.remote_status is distinct from 'CANCELED'$old$,
  $new$receivable.gateway_status is distinct from (case when source.state='EXPIRED_CONFIRMED'
              then 'EXPIRED' else 'CANCELED' end)
            or transaction.remote_status is distinct from receivable.gateway_status$new$);

select pg_temp.patch_renegotiation(
  'internal_finance.receivable_renegotiation_activation_capabilities(uuid)',
  $old$'proposalOnly', false,$old$,
  $new$'technicalActivationV1', true, 'proposalOnly', false,$new$);

drop function pg_temp.patch_renegotiation(regprocedure,text,text);
commit;
