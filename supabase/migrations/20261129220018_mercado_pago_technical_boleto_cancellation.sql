begin;

create function internal_contas.mercado_pago_banese_alternative_fence()
returns trigger language plpgsql security definer set search_path='' as $function$
begin
  perform 1 from public.contas_receber where id=new.receivable_id for update;
  if exists(select 1 from public.mercado_pago_card_attempts a where a.receivable_id=new.receivable_id
    and a.banese_payment_id is not null and a.state in ('SUBMITTING','REVIEW','REGISTERED')
    and a.banese_cancellation_confirmed_at is null) then
    raise exception 'O BolePix aguarda confirmação da tentativa de cartão.' using errcode='PT409';
  end if;
  return new;
end;
$function$;
revoke all on function internal_contas.mercado_pago_banese_alternative_fence() from public,anon,authenticated,service_role;
create trigger mp_technical_card_manual_payment_fence before insert on internal_receivable_payments.attempts
  for each row execute function internal_contas.mercado_pago_banese_alternative_fence();
create trigger mp_technical_card_banese_outbox_fence before insert on public.banese_cancellation_outbox
  for each row execute function internal_contas.mercado_pago_banese_alternative_fence();
create trigger mp_technical_card_renegotiation_fence before insert on public.receivable_renegotiation_source_items
  for each row execute function internal_contas.mercado_pago_banese_alternative_fence();

create function internal_contas.mercado_pago_lock_banese_card_cancellation(p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare
  a public.mercado_pago_card_attempts%rowtype;
  r public.contas_receber%rowtype;
  b public.payment_gateway_transactions%rowtype;
  tx public.payment_gateway_transactions%rowtype;
  v_payer text;
begin
  perform internal_contas.ead_assert_service_role();
  select * into a from public.mercado_pago_card_attempts where request_id=p_request_id;
  if not found or a.environment<>'production' or a.banese_payment_id is null then return null; end if;
  select * into strict r from public.contas_receber where id=a.receivable_id;
  perform 1 from public.matriculas where id=r.matricula_id for update;
  select * into strict r from public.contas_receber where id=a.receivable_id for update;
  select * into strict a from public.mercado_pago_card_attempts where request_id=p_request_id for update;
  if a.state<>'REGISTERED' or a.order_id is null or a.banese_cancellation_confirmed_at is not null
    or r.gateway_provider is distinct from 'banese_card' or r.gateway_environment is distinct from a.environment
    or r.gateway_payment_method is distinct from 'BOLETO' or r.gateway_payment_id is distinct from a.banese_payment_id
    or r.gateway_boleto_nosso_numero is distinct from a.banese_payment_id
    or r.gateway_submission_channel is distinct from 'API' or r.gateway_submission_status is distinct from 'API_REGISTERED'
    or r.gateway_status not in ('PENDING','OVERDUE','CANCELED') or r.gateway_creation_token is not null
    or r.cliente_id is distinct from a.aluno_id or r.gateway_issuer_polo_id is distinct from a.issuer_id
    or r.valor is distinct from a.amount or r.status not in ('PENDENTE','VENCIDO')
    or r.data_pagamento is not null or coalesce(r.valor_pago,0)<>0 or r.manual_settlement_id is not null
    or r.gateway_settlement_evidence is not null or r.gateway_settlement_source is not null
    or not exists(select 1 from public.matriculas m join public.turmas t on t.id=m.turma_id
      join public.cursos c on c.id=t.curso_id and c.modalidade='TECNICO' where m.id=r.matricula_id
        and m.aluno_id=a.aluno_id and t.id=a.turma_id and t.polo_id=r.polo_id and c.id=a.curso_id)
    or exists(select 1 from public.banese_cancellation_outbox o where o.receivable_id=r.id)
    or exists(select 1 from internal_receivable_payments.attempts p where p.receivable_id=r.id and p.state<>'COMPLETE')
    or exists(select 1 from public.financial_payment_events e where e.source_kind='RECEIVABLE' and e.source_id=r.id)
    or internal_contas.mercado_pago_prior_released_order_review(r.id,a.environment)
  then return null; end if;
  select * into strict b from public.payment_gateway_transactions where id=a.banese_transaction_id for update;
  select * into strict tx from public.payment_gateway_transactions where receivable_id=r.id
    and provider_code='mercado_pago' and environment=a.environment and remote_payment_id=a.order_id for update;
  if b.receivable_id is distinct from r.id or b.provider_code is distinct from 'banese_card'
    or b.environment is distinct from a.environment or b.payment_method is distinct from 'BOLETO'
    or b.remote_payment_id is distinct from a.banese_payment_id or b.bank_slip_our_number is distinct from a.banese_payment_id
    or b.amount is distinct from r.valor or b.origin_polo_id is distinct from r.polo_id or b.issuer_polo_id is distinct from a.issuer_id
    or b.bank_slip_digitable_line is distinct from r.gateway_boleto_linha_digitavel
    or b.bank_slip_barcode is distinct from r.gateway_boleto_codigo_barras
    or b.remote_status not in ('PENDING','OVERDUE','CANCELED')
    or tx.payment_method is distinct from 'CREDIT_CARD' or tx.amount is distinct from a.amount
    or tx.origin_polo_id is distinct from r.polo_id or tx.issuer_polo_id is distinct from a.issuer_id
    or tx.installments is distinct from a.installments or tx.last_error is not null
    or tx.raw_payload->>'settlementState' is distinct from 'awaiting_banese_cancellation'
    or tx.raw_payload->>'orderId' is distinct from a.order_id
    or tx.raw_payload->>'status' is distinct from 'processed' or tx.raw_payload->>'statusDetail' is distinct from 'accredited'
    or tx.raw_payload->>'paymentStatus' is distinct from 'processed' or tx.raw_payload->>'paymentStatusDetail' is distinct from 'accredited'
    or coalesce(tx.raw_payload->>'paymentId','') !~ '^PAY[A-Z0-9]{8,64}$'
    or tx.raw_payload->>'reviewReason' is not null or tx.raw_payload->>'settledAt' is null
  then return null; end if;
  select regexp_replace(p.cpf_cnpj,'[^0-9]','','g') into v_payer from public.parceiros p where p.id=r.cliente_id;
  if coalesce(v_payer,'') !~ '^([0-9]{11}|[0-9]{14})$' then return null; end if;
  return jsonb_build_object('receivable',to_jsonb(r),'payerDocument',v_payer,'mpTransactionId',tx.id,'snapshot',tx.raw_payload,
    'mode',case when a.banese_cancellation_intent_at is null then 'CANCEL_ALLOWED' else 'CONFIRM_ONLY' end,
    'leaseToken',a.banese_cancellation_lease,'leaseUntil',a.banese_cancellation_lease_until);
end;
$function$;

create function public.mercado_pago_claim_banese_card_cancellation(p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare v_claim jsonb; v_lease uuid:=gen_random_uuid();
begin
  v_claim:=internal_contas.mercado_pago_lock_banese_card_cancellation(p_request_id);
  if v_claim is null or (v_claim->>'leaseUntil')::timestamptz>clock_timestamp() then return null; end if;
  update public.mercado_pago_card_attempts set banese_cancellation_lease=v_lease,
    banese_cancellation_lease_until=clock_timestamp()+interval '45 seconds' where request_id=p_request_id;
  return (v_claim - array['mpTransactionId','snapshot','leaseUntil'])||jsonb_build_object('leaseToken',v_lease);
end;
$function$;

create function public.mercado_pago_start_banese_card_cancellation(p_request_id uuid,p_lease uuid)
returns boolean language plpgsql security definer set search_path='' as $function$
declare v_claim jsonb;
begin
  v_claim:=internal_contas.mercado_pago_lock_banese_card_cancellation(p_request_id);
  if p_lease is null or v_claim is null or v_claim->>'leaseToken' is distinct from p_lease::text
    or (v_claim->>'leaseUntil')::timestamptz<=clock_timestamp()
    or v_claim->>'mode' is distinct from 'CANCEL_ALLOWED' then return false; end if;
  update public.mercado_pago_card_attempts set banese_cancellation_intent_at=clock_timestamp() where request_id=p_request_id;
  return true;
end;
$function$;

create function public.mercado_pago_finish_banese_card_cancellation(p_request_id uuid,p_lease uuid,p_evidence jsonb)
returns boolean language plpgsql security definer set search_path='' as $function$
declare
  v_claim jsonb; v_r jsonb; v_mp jsonb;
  v_a public.mercado_pago_card_attempts%rowtype;
  v_confirmed timestamptz;
begin
  v_claim:=internal_contas.mercado_pago_lock_banese_card_cancellation(p_request_id);
  if p_lease is null or v_claim is null or v_claim->>'leaseToken' is distinct from p_lease::text
    or (v_claim->>'leaseUntil')::timestamptz<=clock_timestamp()
    or jsonb_typeof(p_evidence) is distinct from 'object'
    or p_evidence->>'source' is distinct from 'banese_get_effective_payments'
    or p_evidence->'situationCode' is distinct from '5'::jsonb
    or p_evidence->'paymentsCount' is distinct from '0'::jsonb then return false; end if;
  select * into strict v_a from public.mercado_pago_card_attempts where request_id=p_request_id;
  if p_evidence->>'remotePaymentId' is distinct from v_a.banese_payment_id then return false; end if;
  v_confirmed:=(p_evidence->>'confirmedAt')::timestamptz;
  if v_confirmed is null or not isfinite(v_confirmed) or abs(extract(epoch from (clock_timestamp()-v_confirmed)))>120 then return false; end if;
  v_r:=v_claim->'receivable'; v_mp:=v_claim->'snapshot';

  update public.payment_gateway_transactions set remote_status='CANCELED',synced_at=clock_timestamp(),
    updated_at=clock_timestamp() where id=v_a.banese_transaction_id;
  update public.contas_receber set status='PAGO',valor_pago=v_a.amount,
    data_pagamento=((v_mp->>'settledAt')::timestamptz at time zone 'America/Maceio')::date,
    forma_pagamento='CARTAO',origem_pagamento='MERCADO_PAGO',gateway_status='CANCELED',
    gateway_settlement_source='API',gateway_settlement_recorded_at=clock_timestamp(),
    gateway_settlement_evidence=jsonb_build_object('source','orders_get','orderId',v_a.order_id,
      'paymentId',v_mp->>'paymentId','status','accredited','baseCents',v_mp->'baseCents','paidCents',v_mp->'paidCents',
      'installments',v_a.installments,'settledAt',v_mp->>'settledAt','baneseCancellation',
      jsonb_build_object('source','banese_get_effective_payments','situationCode',5,
        'remotePaymentId',v_a.banese_payment_id,'confirmedAt',v_confirmed)),
    gateway_synced_at=clock_timestamp(),updated_at=clock_timestamp() where id=(v_r->>'id')::uuid;
  update public.payment_gateway_transactions set raw_payload=v_mp||jsonb_build_object('settlementState','settled_after_banese_cancellation'),
    synced_at=clock_timestamp(),updated_at=clock_timestamp() where id=(v_claim->>'mpTransactionId')::uuid;
  update public.mercado_pago_card_attempts set banese_cancellation_confirmed_at=v_confirmed,
    banese_cancellation_lease=null,banese_cancellation_lease_until=null,updated_at=clock_timestamp() where request_id=p_request_id;
  return true;
end;
$function$;

revoke all on function internal_contas.mercado_pago_lock_banese_card_cancellation(uuid) from public,anon,authenticated,service_role;
revoke all on function public.mercado_pago_claim_banese_card_cancellation(uuid),
  public.mercado_pago_start_banese_card_cancellation(uuid,uuid),
  public.mercado_pago_finish_banese_card_cancellation(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.mercado_pago_claim_banese_card_cancellation(uuid),
  public.mercado_pago_start_banese_card_cancellation(uuid,uuid),
  public.mercado_pago_finish_banese_card_cancellation(uuid,uuid,jsonb) to service_role;

commit;
