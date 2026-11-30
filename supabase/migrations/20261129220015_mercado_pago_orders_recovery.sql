begin;

-- Share the remote lookup budget between the owner status endpoint and the worker.
create function public.mercado_pago_claim_order_reconciliation(
  p_request_id uuid, p_user_id uuid, p_limit integer default 4
)
returns table(request_id uuid)
language plpgsql security definer set search_path='' as $function$
begin
  perform internal_contas.ead_assert_service_role();
  if (p_request_id is null)<>(p_user_id is null) or p_limit is null or p_limit not between 1 and 8 then
    raise exception 'Consulta de conciliação inválida.' using errcode='PT409';
  end if;
  return query
    with due as (
      select a.request_id from public.mercado_pago_card_attempts a
      join public.contas_receber r on r.id=a.receivable_id and r.cliente_id=a.aluno_id
      join public.parceiros p on p.id=a.aluno_id
      where a.state in ('SUBMITTING','REVIEW','REGISTERED')
        and a.next_reconcile_at<=clock_timestamp()
        and (p_request_id is null or (a.request_id=p_request_id and p.auth_user_id=p_user_id))
        and ((a.state in ('SUBMITTING','REVIEW') and a.order_id is null
          and a.created_at>clock_timestamp()-interval '2 days')
          or (a.state='REGISTERED' and a.order_id is not null
            and (r.status<>'PAGO' or (a.banese_payment_id is not null and a.banese_cancellation_confirmed_at is null
              and not exists(select 1 from public.payment_gateway_transactions conflict
                where conflict.receivable_id=r.id and conflict.provider_code='mercado_pago' and conflict.environment=a.environment
                  and conflict.remote_payment_id=a.order_id and conflict.last_error is not null)))
            and (a.environment<>'sandbox' or not exists (
              select 1 from public.payment_gateway_transactions tx
              where tx.receivable_id=r.id and tx.provider_code='mercado_pago' and tx.environment='sandbox'
                and tx.remote_payment_id=a.order_id and tx.raw_payload->>'statusDetail'='accredited'
                and tx.raw_payload ? 'remoteUpdatedAt' and tx.last_error is null))))
      order by a.next_reconcile_at,a.request_id
      for update of a skip locked limit case when p_request_id is null then p_limit else 1 end
    )
    update public.mercado_pago_card_attempts a set next_reconcile_at=clock_timestamp()+
      case when a.created_at>clock_timestamp()-interval '5 minutes' then interval '30 seconds'
           when a.created_at>clock_timestamp()-interval '1 hour' then interval '3 minutes'
           else interval '30 minutes' end
    from due where a.request_id=due.request_id returning a.request_id;
end;
$function$;

-- The external identity may only be reset by this service operation with a
-- durable zero-payment proof. Banese/CNAB titles never use this transition.
create function internal_contas.mercado_pago_direct_release_transition(old_r public.contas_receber,new_r public.contas_receber)
returns boolean language sql stable security definer set search_path='' as $function$
  select coalesce(old_r.gateway_provider='mercado_pago' and old_r.gateway_payment_method='CREDIT_CARD'
    and old_r.gateway_submission_channel='API' and old_r.gateway_submission_status='API_REGISTERED'
    and old_r.ead_checkout_attempt_id is null and old_r.gateway_cnab_file_id is null
    and new_r.gateway_provider is null and new_r.gateway_environment is null and new_r.gateway_payment_id is null
    and new_r.gateway_payment_method is null and new_r.gateway_issuer_polo_id is null and new_r.gateway_installments is null
    and new_r.gateway_status is null and new_r.gateway_submission_channel is null
    and new_r.gateway_submission_status is null and new_r.gateway_synced_at is null
    and to_jsonb(new_r)-array['updated_at','gateway_provider','gateway_environment','gateway_payment_id','gateway_payment_method',
      'gateway_issuer_polo_id','gateway_installments','gateway_status','gateway_submission_channel','gateway_submission_status','gateway_synced_at']
      =to_jsonb(old_r)-array['updated_at','gateway_provider','gateway_environment','gateway_payment_id','gateway_payment_method',
      'gateway_issuer_polo_id','gateway_installments','gateway_status','gateway_submission_channel','gateway_submission_status','gateway_synced_at']
    and exists(select 1 from public.mercado_pago_card_attempts a join public.payment_gateway_transactions tx
      on tx.receivable_id=a.receivable_id and tx.environment=a.environment and tx.remote_payment_id=a.order_id
      and tx.provider_code='mercado_pago' and tx.last_error is null
      where a.state='RELEASED' and a.banese_payment_id is null and a.receivable_id=old_r.id
        and a.environment=old_r.gateway_environment and a.order_id=old_r.gateway_payment_id
        and a.request_id::text=current_setting('app.mercado_pago_direct_release_request',true)
        and tx.raw_payload->'terminalNoCharge'='true'::jsonb
        and tx.raw_payload->'paidCents'='0'::jsonb and tx.raw_payload->'totalPaidCents'='0'::jsonb),false);
$function$;
revoke all on function internal_contas.mercado_pago_direct_release_transition(public.contas_receber,public.contas_receber)
  from public,anon,authenticated,service_role;

do $patch$
declare
  v_body text:=pg_get_functiondef('public.enforce_receivable_gateway_submission_fence()'::regprocedure);
  v_marker text:='  if old.gateway_submission_channel is not null';
begin
  if length(v_body)-length(replace(v_body,v_marker,''))<>length(v_marker) then
    raise exception 'Contrato de identidade financeira mudou antes da liberação Mercado Pago.';
  end if;
  execute replace(v_body,v_marker,'  if internal_contas.mercado_pago_direct_release_transition(old,new) then return new; end if;'
    || chr(10) || v_marker);
end;
$patch$;

create function public.mercado_pago_release_terminal_order(p_request_id uuid, p_order_id text)
returns boolean language plpgsql security definer set search_path='' as $function$
declare
  v_card public.mercado_pago_card_attempts%rowtype;
  v_c public.contas_receber%rowtype;
  v_a public.ead_checkout_attempts%rowtype;
  v_t public.payment_gateway_transactions%rowtype;
  v_i public.inscricoes_online%rowtype;
  v_snapshot jsonb;
begin
  perform internal_contas.ead_assert_service_role();
  select * into v_card from public.mercado_pago_card_attempts where request_id=p_request_id and order_id=p_order_id;
  if not found then return false; end if;
  if v_card.state='RELEASED' then return true; end if;
  select * into strict v_c from public.contas_receber where id=v_card.receivable_id;
  perform 1 from public.matriculas where id=v_c.matricula_id for update;
  if v_c.ead_checkout_attempt_id is not null then
    select * into strict v_a from public.ead_checkout_attempts where id=v_c.ead_checkout_attempt_id for update;
  end if;
  select * into strict v_c from public.contas_receber where id=v_card.receivable_id for update;
  select * into strict v_card from public.mercado_pago_card_attempts where request_id=p_request_id for update;
  if v_card.state='RELEASED' then return true; end if;
  if v_card.state<>'REGISTERED' or v_card.order_id is distinct from p_order_id
    or v_c.cliente_id is distinct from v_card.aluno_id or v_c.valor is distinct from v_card.amount
    or v_c.ead_checkout_attempt_id is distinct from v_a.id
    or v_c.gateway_environment is distinct from v_card.environment
    or (v_card.banese_payment_id is null and (v_c.gateway_provider is distinct from 'mercado_pago'
      or v_c.gateway_payment_method is distinct from 'CREDIT_CARD' or v_c.gateway_payment_id is distinct from p_order_id))
    or (v_card.banese_payment_id is not null and (v_c.gateway_provider is distinct from 'banese_card'
      or v_c.gateway_payment_method is distinct from 'BOLETO' or v_c.gateway_payment_id is distinct from v_card.banese_payment_id))
    or v_c.gateway_issuer_polo_id is distinct from v_card.issuer_id
    or v_c.gateway_submission_channel is distinct from 'API' or v_c.gateway_submission_status is distinct from 'API_REGISTERED'
    or v_c.gateway_creation_token is not null or v_c.gateway_last_error is not null
    or v_c.status not in ('PENDENTE','VENCIDO','AGUARDANDO_PAGAMENTO','AGUARDANDO_CONFIRMACAO')
    or v_c.data_pagamento is not null or coalesce(v_c.valor_pago,0)<>0 or v_c.manual_settlement_id is not null
    or exists(select 1 from public.financial_payment_events f where f.source_kind='RECEIVABLE' and f.source_id=v_c.id)
  then return false; end if;

  select * into strict v_t from public.payment_gateway_transactions
    where provider_code='mercado_pago' and environment=v_card.environment
      and receivable_id=v_c.id and remote_payment_id=p_order_id for update;
  v_snapshot:=v_t.raw_payload;
  if v_t.last_error is not null or v_t.origin_polo_id is distinct from v_c.polo_id
    or v_t.issuer_polo_id is distinct from v_card.issuer_id or v_t.payment_method is distinct from 'CREDIT_CARD'
    or v_t.amount is distinct from v_card.amount or v_t.installments is distinct from v_card.installments
    or v_snapshot->>'resourceType' is distinct from 'order' or v_snapshot->>'orderId' is distinct from p_order_id
    or v_snapshot->>'externalReference' is distinct from v_c.id::text
    or v_snapshot->>'merchantId' is distinct from v_card.merchant_id
    or coalesce(v_snapshot->>'paymentId','') !~ '^PAY[A-Z0-9]{8,64}$'
    or v_snapshot->'terminalNoCharge' is distinct from 'true'::jsonb
    or v_snapshot->'paidCents' is distinct from '0'::jsonb or v_snapshot->'totalPaidCents' is distinct from '0'::jsonb
    or coalesce(v_snapshot->>'status','') not in ('failed','canceled','expired')
    or coalesce(v_snapshot->>'paymentStatus','') not in ('failed','canceled','expired')
    or v_snapshot->>'reviewReason' is not null or not (v_snapshot ? 'remoteUpdatedAt')
  then return false; end if;

  -- Recusando cartão, o BolePix técnico permanece com seu vínculo registrado.
  if v_card.banese_payment_id is not null then
    update public.mercado_pago_card_attempts set state='RELEASED',released_at=clock_timestamp(),
      provider_status=v_snapshot->>'status',updated_at=clock_timestamp() where request_id=p_request_id;
    return true;
  end if;

  if v_t.inscricao_online_id is not null then
    select * into strict v_i from public.inscricoes_online where id=v_t.inscricao_online_id for update;
    if v_i.receivable_id is distinct from v_c.id or v_i.matricula_id is distinct from v_c.matricula_id
      or v_i.aluno_id is distinct from v_card.aluno_id or v_i.ead_checkout_attempt_id is distinct from v_a.id
      or v_i.gateway_payment_id is distinct from p_order_id or v_i.gateway_environment is distinct from v_card.environment
      or v_i.gateway_provider is distinct from 'mercado_pago' or v_i.status is distinct from 'AGUARDANDO_PAGAMENTO'
      or v_i.pago_em is not null or v_i.confirmado_em is not null then return false; end if;
  end if;
  if v_a.id is not null then
    if v_i.id is null or v_a.state<>'OPEN' or not v_a.is_current or v_a.transaction_id is distinct from v_t.id
      or v_a.receivable_id is distinct from v_c.id or v_a.inscription_id is distinct from v_i.id then return false; end if;
    -- A new EAD purchase gets a new title. Keep the canceled title and its enrollment history.
    update public.contas_receber set status='CANCELADO',gateway_status='CANCELED',updated_at=clock_timestamp() where id=v_c.id;
    update public.inscricoes_online set status='CANCELADO',updated_at=clock_timestamp() where id=v_i.id;
    update public.ead_checkout_attempts set state='EXPIRED',canceled_at=clock_timestamp(),updated_at=clock_timestamp() where id=v_a.id;
  else
    -- For an existing obligation retain its principal and the immutable payment history.
    update public.mercado_pago_card_attempts set state='RELEASED',released_at=clock_timestamp(),
      provider_status=v_snapshot->>'status',updated_at=clock_timestamp() where request_id=p_request_id;
    perform set_config('app.mercado_pago_direct_release_request',p_request_id::text,true);
    update public.contas_receber set gateway_provider=null,gateway_environment=null,gateway_payment_id=null,
      gateway_payment_method=null,gateway_issuer_polo_id=null,gateway_installments=null,gateway_status=null,
      gateway_submission_channel=null,gateway_submission_status=null,gateway_synced_at=null,
      updated_at=clock_timestamp() where id=v_c.id;
    perform set_config('app.mercado_pago_direct_release_request','',true);
    if v_i.id is not null then
      update public.inscricoes_online set gateway_provider=null,gateway_environment=null,gateway_payment_id=null,
        gateway_issuer_polo_id=null,updated_at=clock_timestamp() where id=v_i.id;
    end if;
    return true;
  end if;
  update public.mercado_pago_card_attempts set state='RELEASED',released_at=clock_timestamp(),
    provider_status=v_snapshot->>'status',updated_at=clock_timestamp() where request_id=p_request_id;
  return true;
end;
$function$;

revoke all on function public.mercado_pago_claim_order_reconciliation(uuid,uuid,integer) from public,anon,authenticated;
revoke all on function public.mercado_pago_release_terminal_order(uuid,text) from public,anon,authenticated;
grant execute on function public.mercado_pago_claim_order_reconciliation(uuid,uuid,integer) to service_role;
grant execute on function public.mercado_pago_release_terminal_order(uuid,text) to service_role;

commit;
