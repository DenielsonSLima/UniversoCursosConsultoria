begin;

create function public.mercado_pago_bind_card_order(p_request_id uuid,p_user_id uuid,p_order jsonb)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare
  v_attempt public.mercado_pago_card_attempts%rowtype;
  v_title public.contas_receber%rowtype;
  v_inscription_id uuid;
  v_transaction_id uuid;
  v_order_id text := p_order->>'orderId';
  v_status text := p_order->>'status';
  v_late_conflict boolean := false;
  v_origin_polo_id uuid;
begin
  perform internal_contas.ead_assert_service_role();
  if jsonb_typeof(p_order) is distinct from 'object'
    or (p_order - array['resourceType','orderId','paymentId','merchantId','applicationId','externalReference',
      'status','statusDetail','paymentStatus','paymentStatusDetail']) <> '{}'::jsonb
    or p_order->>'resourceType' is distinct from 'order'
    or not coalesce(v_order_id ~ '^ORD[A-Z0-9]{8,64}$',false)
    or not coalesce(p_order->>'paymentId' ~ '^[A-Za-z0-9_-]{1,80}$',false)
    or not coalesce(v_status ~ '^[A-Za-z0-9_-]{1,80}$',false)
    or exists(select 1 from jsonb_each_text(p_order) evidence
      where evidence.key in ('applicationId','statusDetail','paymentStatus','paymentStatusDetail')
        and evidence.value !~ '^[A-Za-z0-9_-]{1,80}$') then
    raise exception 'Evidência inválida de ordem Mercado Pago.' using errcode='PT409';
  end if;

  select a.* into strict v_attempt from public.mercado_pago_card_attempts a
    join public.parceiros p on p.id=a.aluno_id
    where a.request_id=p_request_id and p.auth_user_id=p_user_id;
  select * into strict v_title from public.contas_receber where id=v_attempt.receivable_id;
  perform 1 from public.matriculas where id=v_title.matricula_id for update;
  if v_title.ead_checkout_attempt_id is not null then
    perform 1 from public.ead_checkout_attempts where id=v_title.ead_checkout_attempt_id for update;
  end if;
  select * into strict v_title from public.contas_receber where id=v_attempt.receivable_id for update;
  select * into strict v_attempt from public.mercado_pago_card_attempts where request_id=p_request_id for update;
  if p_order->>'externalReference' is distinct from v_title.id::text
    or p_order->>'merchantId' is distinct from v_attempt.merchant_id
    or (v_attempt.application_id is not null and p_order->>'applicationId' is distinct from v_attempt.application_id)
    or v_title.cliente_id is distinct from v_attempt.aluno_id
    or (v_attempt.banese_payment_id is null and (v_title.gateway_provider is distinct from 'mercado_pago'
      or v_title.gateway_environment is distinct from v_attempt.environment
      or v_title.gateway_issuer_polo_id is distinct from v_attempt.issuer_id
      or v_title.gateway_payment_method is distinct from 'CREDIT_CARD'
      or v_title.gateway_installments is distinct from v_attempt.installments
      or v_title.valor is distinct from v_attempt.amount)) then
    raise exception 'Vínculo divergente da ordem Mercado Pago.' using errcode='PT409';
  end if;
  if v_attempt.state='REGISTERED' and v_attempt.order_id=v_order_id and
    (v_attempt.banese_payment_id is not null or v_title.gateway_payment_id=v_order_id) then
    return jsonb_build_object('orderId',v_order_id,'receivableId',v_title.id);
  end if;
  if v_attempt.state not in ('SUBMITTING','REVIEW') or v_attempt.order_id is not null
    or (v_attempt.banese_payment_id is null and (v_title.gateway_payment_id is not null or v_title.gateway_status is distinct from 'CREATING'
    or v_title.gateway_creation_token is null or v_title.gateway_submission_channel is distinct from 'API'
    or v_title.gateway_submission_status is distinct from 'API_AMBIGUOUS'
    or v_title.status not in ('PENDENTE','VENCIDO') or v_title.data_pagamento is not null
    or coalesce(v_title.valor_pago,0)<>0 or v_title.manual_settlement_id is not null
    or internal_contas.mercado_pago_card_has_unreleased_transaction(v_title.id,false))) then
    raise exception 'A reserva financeira de cartão mudou após o envio.' using errcode='PT409';
  end if;

  select exists(select 1 from public.mercado_pago_card_attempts older
    join public.payment_gateway_transactions tx on tx.provider_code='mercado_pago' and tx.environment=older.environment
      and tx.remote_payment_id=older.order_id and tx.receivable_id=older.receivable_id and tx.last_error is not null
    join public.contas_receber previous on previous.id=older.receivable_id
    where older.state='RELEASED' and (older.receivable_id=v_title.id
      or (v_title.ead_checkout_attempt_id is not null and previous.matricula_id=v_title.matricula_id
        and previous.ead_checkout_attempt_id is not null))) into v_late_conflict;

  if exists(select 1 from public.cursos where id=v_attempt.curso_id and modalidade='EAD') then
    select i.id into strict v_inscription_id from public.inscricoes_online i
      where i.receivable_id=v_title.id and i.ead_checkout_attempt_id is not distinct from v_title.ead_checkout_attempt_id
        and i.aluno_id=v_attempt.aluno_id and i.turma_id=v_attempt.turma_id and i.curso_id=v_attempt.curso_id
        and i.matricula_id=v_title.matricula_id and i.valor=v_title.valor
        and i.status='AGUARDANDO_PAGAMENTO' and i.gateway_payment_id is null and i.pago_em is null
        and i.confirmado_em is null and i.gateway_provider is not distinct from
          case when v_title.ead_checkout_attempt_id is not null then 'mercado_pago' else null end for update;
  end if;
  v_origin_polo_id:=v_title.polo_id;
  if v_attempt.banese_transaction_id is not null then
    select origin_polo_id into strict v_origin_polo_id from public.payment_gateway_transactions
      where id=v_attempt.banese_transaction_id and receivable_id=v_title.id and provider_code='banese_card';
  end if;
  insert into public.payment_gateway_transactions(receivable_id,inscricao_online_id,provider_code,environment,
    payment_method,remote_payment_id,remote_status,amount,installments,origin_polo_id,issuer_polo_id,raw_payload,synced_at,last_error)
  values(v_title.id,v_inscription_id,'mercado_pago',v_attempt.environment,'CREDIT_CARD',v_order_id,v_status,
    v_attempt.amount,v_attempt.installments,v_origin_polo_id,v_attempt.issuer_id,p_order,now(),
    case when v_late_conflict then 'REVISAO_MERCADO_PAGO | order_prior_attempt_conflict' end) returning id into v_transaction_id;

  if v_attempt.banese_payment_id is null then
    update public.contas_receber set gateway_payment_id=v_order_id,gateway_status='PENDING',
    gateway_creation_token=null,gateway_submission_status='API_REGISTERED',gateway_synced_at=now(),
    gateway_last_error=null,updated_at=now() where id=v_title.id;
  end if;
  if v_inscription_id is not null then
    update public.inscricoes_online set gateway_payment_id=v_order_id,gateway_provider='mercado_pago',
      gateway_environment=v_attempt.environment,updated_at=now() where id=v_inscription_id;
    if v_title.ead_checkout_attempt_id is not null then
      perform public.ead_bind_checkout_attempt(v_title.ead_checkout_attempt_id,v_title.id,v_transaction_id,v_inscription_id);
    end if;
  end if;
  update public.mercado_pago_card_attempts set state='REGISTERED',order_id=v_order_id,provider_status=v_status,
    updated_at=now() where request_id=p_request_id;
  return jsonb_build_object('orderId',v_order_id,'receivableId',v_title.id);
end;
$function$;
revoke all on function public.mercado_pago_bind_card_order(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.mercado_pago_bind_card_order(uuid,uuid,jsonb) to service_role;

create function public.mercado_pago_mark_card_checkout_review(p_request_id uuid,p_user_id uuid)
returns void language plpgsql security definer set search_path='' as $function$
begin
  perform internal_contas.ead_assert_service_role();
  update public.mercado_pago_card_attempts a set state='REVIEW',updated_at=now()
    from public.parceiros p where a.request_id=p_request_id and a.aluno_id=p.id and p.auth_user_id=p_user_id
      and a.state='SUBMITTING';
end;
$function$;
revoke all on function public.mercado_pago_mark_card_checkout_review(uuid,uuid) from public,anon,authenticated;
grant execute on function public.mercado_pago_mark_card_checkout_review(uuid,uuid) to service_role;

commit;
