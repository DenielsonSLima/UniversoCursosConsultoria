begin;

-- Only the canonical Order settled from the provider's authenticated GET can
-- serve as EAD payment proof. The transaction keeps the base amount; the
-- purchaser's installment cost is evidence and never increases the receipt.
create function internal_academic.ead_has_own_mercado_pago_order(
 p_receivable_id uuid, p_inscription_id uuid
) returns boolean language sql stable security definer set search_path='' as $$
 select exists(
  select 1 from public.contas_receber c
  join public.matriculas m on m.id=c.matricula_id and m.aluno_id=c.cliente_id
  join public.turmas t on t.id=m.turma_id and t.polo_id=c.polo_id
   and coalesce(c.turma_id,m.turma_id)=t.id
  join public.cursos course on course.id=t.curso_id and course.modalidade='EAD'
  join public.inscricoes_online i on i.id=p_inscription_id and i.receivable_id=c.id
   and i.matricula_id=m.id and i.aluno_id=m.aluno_id and i.turma_id=t.id
   and i.curso_id=course.id and i.valor=c.valor
  join public.payment_gateway_transactions tx on tx.receivable_id=c.id
   and tx.inscricao_online_id=i.id and tx.provider_code='mercado_pago'
   and tx.environment='production' and tx.payment_method='CREDIT_CARD'
   and tx.remote_payment_id=c.gateway_payment_id and tx.amount=c.valor
   and tx.installments=c.gateway_installments
   and tx.origin_polo_id=c.polo_id and tx.issuer_polo_id=c.gateway_issuer_polo_id
  join public.mercado_pago_card_attempts card on card.receivable_id=c.id
   and card.environment=tx.environment and card.order_id=tx.remote_payment_id
   and card.state='REGISTERED' and card.amount=c.valor and card.installments=tx.installments
   and card.aluno_id=m.aluno_id and card.turma_id=t.id and card.curso_id=course.id
   and card.issuer_id=tx.issuer_polo_id
  where c.id=p_receivable_id and c.tipo_lancamento='MATRICULA'
   and c.status='PAGO' and c.valor>0 and c.valor_pago=c.valor
   and c.data_pagamento is not null
   and c.data_pagamento<=(statement_timestamp() at time zone 'America/Maceio')::date
   and c.origem_pagamento='MERCADO_PAGO' and c.forma_pagamento='CARTAO'
   and c.gateway_provider='mercado_pago' and c.gateway_environment='production'
   and c.gateway_payment_method='CREDIT_CARD' and c.gateway_status='PAID'
   and c.gateway_settlement_source='API' and c.gateway_settlement_recorded_at is not null
   and c.gateway_payment_id ~ '^ORD[A-Z0-9]{8,64}$'
   and i.gateway_provider=c.gateway_provider and i.gateway_environment=c.gateway_environment
   and i.gateway_payment_id=c.gateway_payment_id
   and c.gateway_settlement_evidence->>'source'='orders_get'
   and c.gateway_settlement_evidence->>'orderId'=c.gateway_payment_id
   and c.gateway_settlement_evidence->>'paymentId' ~ '^PAY[A-Z0-9]{8,64}$'
   and c.gateway_settlement_evidence->>'paymentId'=tx.raw_payload->>'paymentId'
   and c.gateway_settlement_evidence->>'baseCents'=(c.valor*100)::bigint::text
   and c.gateway_settlement_evidence->>'installments'=c.gateway_installments::text
   and c.gateway_settlement_evidence->>'status'='accredited'
   and tx.raw_payload->>'resourceType'='order'
   and tx.raw_payload->>'orderId'=c.gateway_payment_id
   and tx.raw_payload->>'externalReference'=c.id::text
   and not exists(select 1 from public.payment_gateway_transactions other where other.receivable_id=c.id
    and other.id<>tx.id and not exists(select 1 from public.mercado_pago_card_attempts released
     where released.receivable_id=c.id and released.state='RELEASED' and other.provider_code='mercado_pago'
      and other.environment=released.environment and other.remote_payment_id=released.order_id))
   and (
    (c.ead_checkout_attempt_id is null and i.ead_checkout_attempt_id is null)
    or exists(select 1 from public.ead_checkout_attempts a
      where a.id=c.ead_checkout_attempt_id and i.ead_checkout_attempt_id=a.id
       and a.receivable_id=c.id and a.inscription_id=i.id and a.transaction_id=tx.id
       and a.matricula_id=m.id and a.aluno_id=m.aluno_id and a.turma_id=t.id and a.curso_id=course.id)
   )
 );
$$;
revoke all on function internal_academic.ead_has_own_mercado_pago_order(uuid,uuid)
 from public,anon,authenticated,service_role;

create or replace function internal_academic.ead_has_confirmed_payment(p_matricula_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(
  select 1 from public.matriculas m
  join public.turmas turma on turma.id=m.turma_id
  join public.cursos curso on curso.id=turma.curso_id and curso.modalidade='EAD'
  join public.contas_receber c on c.matricula_id=m.id
    and c.cliente_id=m.aluno_id and coalesce(c.turma_id,m.turma_id)=m.turma_id and c.polo_id=turma.polo_id
  where m.id=p_matricula_id and c.tipo_lancamento='MATRICULA'
   and c.status='PAGO' and c.valor>0 and c.valor_pago>0 and c.data_pagamento is not null
   and c.data_pagamento<=(statement_timestamp() at time zone 'America/Maceio')::date
   and (c.ead_checkout_attempt_id is null or exists(
    select 1 from public.ead_checkout_attempts a join public.inscricoes_online i on i.id=a.inscription_id
    where a.id=c.ead_checkout_attempt_id and a.receivable_id=c.id and a.matricula_id=m.id
     and a.aluno_id=m.aluno_id and a.turma_id=m.turma_id and a.curso_id=curso.id
     and i.ead_checkout_attempt_id=a.id and i.receivable_id=c.id and i.matricula_id=m.id
     and i.aluno_id=m.aluno_id and i.turma_id=m.turma_id and i.curso_id=curso.id))
   and (
    internal_academic.ead_has_own_trust_manual_payment(c.id)
    or exists(
     select 1 from public.inscricoes_online i join public.payment_gateway_transactions tx
       on tx.receivable_id=c.id and tx.inscricao_online_id=i.id
     where i.receivable_id=c.id and i.matricula_id=m.id and i.aluno_id=m.aluno_id
      and i.turma_id=m.turma_id and i.curso_id=curso.id and i.status='PAGO' and i.valor=c.valor
      and tx.amount=c.valor and tx.provider_code=coalesce(c.gateway_provider,'asaas')
      and tx.environment=coalesce(c.gateway_environment,i.gateway_environment)
      and tx.remote_payment_id=coalesce(c.gateway_payment_id,c.asaas_payment_id)
      and tx.remote_payment_id=coalesce(i.gateway_payment_id,i.asaas_payment_id)
      and (c.ead_checkout_attempt_id is null or exists(select 1 from public.ead_checkout_attempts a
        where a.id=c.ead_checkout_attempt_id and a.transaction_id=tx.id and a.inscription_id=i.id
          and a.state in ('PAID','PAID_REVIEW')))
      and (tx.provider_code='mercado_pago' or
       (select count(*) from public.payment_gateway_transactions same where same.receivable_id=c.id)=1)
      and (
       (tx.provider_code='banese_card' and tx.payment_method='BOLETO'
        and tx.remote_payment_id=c.gateway_boleto_nosso_numero and tx.bank_slip_our_number=c.gateway_boleto_nosso_numero
        and c.gateway_status='PAID' and c.origem_pagamento='BANESE' and c.gateway_settlement_source='API'
        and c.gateway_settlement_evidence->>'paymentCount' ~ '^[1-9][0-9]{0,5}$'
        and upper(tx.remote_status) in ('PAID','RECEIVED','CONFIRMED'))
       or (tx.provider_code='asaas' and upper(coalesce(c.gateway_status,c.asaas_status)) in ('PAID','RECEIVED','CONFIRMED')
        and upper(tx.remote_status) in ('PAID','RECEIVED','CONFIRMED'))
       or (tx.provider_code='mercado_pago' and internal_academic.ead_has_own_mercado_pago_order(c.id,i.id))
      )
    )
   )
 );
$$;
revoke all on function internal_academic.ead_has_confirmed_payment(uuid)
 from public,anon,authenticated,service_role;

create or replace function public.ead_activate_matricula_on_paid_inscricao()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_a public.ead_checkout_attempts%rowtype; v_c public.contas_receber%rowtype;
begin
 if new.ead_checkout_attempt_id is null then return new; end if;
 select * into strict v_a from public.ead_checkout_attempts where id=new.ead_checkout_attempt_id for update;
 if new.status<>'PAGO' then return new; end if;
 select * into strict v_c from public.contas_receber where id=v_a.receivable_id;
 if (v_c.status is distinct from 'PAGO' or v_c.data_pagamento is null or coalesce(v_c.valor_pago,0)<=0
   or v_c.gateway_status is distinct from 'PAID' or v_c.origem_pagamento is distinct from 'BANESE')
   and not internal_academic.ead_has_own_trust_manual_payment(v_c.id)
   and not internal_academic.ead_has_own_mercado_pago_order(v_c.id,new.id) then
  raise exception 'Inscrição EAD exige seu próprio pagamento canônico.' using errcode='PT409';
 end if;
 update public.ead_checkout_attempts set state=case when state='PAID_REVIEW' then state else 'PAID' end,
  paid_at=coalesce(paid_at,new.pago_em,now()),updated_at=now() where id=v_a.id;
 if v_a.state<>'PAID_REVIEW' and not exists(select 1 from public.ead_checkout_attempts other
   where other.matricula_id=v_a.matricula_id and other.id<>v_a.id and other.state in ('PAID','PAID_REVIEW')) then
  update public.matriculas set status='ATIVO' where id=v_a.matricula_id
   and status in ('PENDENTE','AGUARDANDO_PAGAMENTO','AGUARDANDO_CONFIRMACAO','VENCIDO');
 end if;
 return new;
end;
$$;
revoke all on function public.ead_activate_matricula_on_paid_inscricao()
 from public,anon,authenticated,service_role;

-- The legacy EAD trigger picks a charge by enrollment, so run only the
-- exact-ID projection inside reconciliation for Orders without an attempt.
drop trigger trg_ead_activate_matricula_on_paid_inscricao on public.inscricoes_online;
create trigger trg_ead_activate_matricula_on_paid_inscricao
after insert or update of status on public.inscricoes_online for each row
when (new.ead_checkout_attempt_id is null and not (
 coalesce(new.gateway_provider,'')='mercado_pago' and coalesce(new.gateway_payment_id,'') ~ '^ORD[A-Z0-9]{8,64}$'
))
execute function public.ead_activate_matricula_on_paid_inscricao_legacy_20261004();

-- Both an older Orders update and the newer settlement serialize on the
-- matrícula before either reads or writes the released order's history.
create function internal_contas.mercado_pago_prior_released_order_review(
 p_receivable_id uuid, p_environment text
) returns boolean language sql stable security definer set search_path='' as $$
 select exists(
  select 1 from public.contas_receber current_title
  join public.contas_receber prior_title on prior_title.id=current_title.id or (
   current_title.ead_checkout_attempt_id is not null and prior_title.ead_checkout_attempt_id is not null
   and prior_title.matricula_id=current_title.matricula_id
   and prior_title.tipo_lancamento='MATRICULA' and current_title.tipo_lancamento='MATRICULA'
  )
  join public.mercado_pago_card_attempts prior on prior.receivable_id=prior_title.id
   and prior.environment=p_environment and prior.state='RELEASED'
  join public.payment_gateway_transactions tx on tx.receivable_id=prior.receivable_id
   and tx.provider_code='mercado_pago' and tx.environment=prior.environment
   and tx.remote_payment_id=prior.order_id and tx.last_error is not null
  where current_title.id=p_receivable_id
 );
$$;
revoke all on function internal_contas.mercado_pago_prior_released_order_review(uuid,text)
 from public,anon,authenticated,service_role;

create function public.mercado_pago_reconcile_order(
 p_receivable_id uuid, p_order_id text, p_environment text, p_snapshot jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_c public.contas_receber%rowtype;
 v_t public.payment_gateway_transactions%rowtype;
 v_a public.ead_checkout_attempts%rowtype;
 v_i public.inscricoes_online%rowtype;
 v_m public.matriculas%rowtype;
 v_card public.mercado_pago_card_attempts%rowtype;
 v_credential_id uuid;
 v_credential jsonb;
 v_modality text;
 v_course_id uuid;
 v_remote_at timestamptz;
 v_settled_at timestamptz;
 v_review text;
 v_approved boolean;
 v_terminal boolean;
 v_stale boolean;
 v_projection text;
begin
 perform internal_contas.ead_assert_service_role();
 if p_environment is null or p_environment not in ('sandbox','production')
   or p_order_id is null or p_order_id !~ '^ORD[A-Z0-9]{8,64}$'
   or jsonb_typeof(p_snapshot) is distinct from 'object'
   or (p_snapshot - array['resourceType','orderId','externalReference','merchantId','applicationId',
     'paymentId','paymentMethodId','status','statusDetail','paymentStatus','paymentStatusDetail','baseCents','paidCents',
     'totalPaidCents','terminalNoCharge','installments','remoteUpdatedAt','settledAt','reviewReason']) <> '{}'::jsonb
   or p_snapshot->>'resourceType' is distinct from 'order'
   or p_snapshot->>'orderId' is distinct from p_order_id
   or p_snapshot->>'externalReference' is distinct from p_receivable_id::text
   or coalesce(p_snapshot->>'paymentId','') !~ '^PAY[A-Z0-9]{8,64}$'
   or coalesce(p_snapshot->>'paymentMethodId','') !~ '^[a-z0-9_]{1,32}$'
   or coalesce(p_snapshot->>'merchantId','') !~ '^[0-9]{1,30}$'
   or (p_snapshot->>'applicationId' is not null and p_snapshot->>'applicationId' !~ '^[0-9]{1,30}$')
   or coalesce(p_snapshot->>'status','') !~ '^[a-z_]{1,80}$'
   or coalesce(p_snapshot->>'statusDetail','') !~ '^[a-z_]{1,80}$'
   or coalesce(p_snapshot->>'paymentStatus','') !~ '^[a-z_]{1,80}$'
   or coalesce(p_snapshot->>'paymentStatusDetail','') !~ '^[a-z_]{1,80}$'
   or coalesce(p_snapshot->>'baseCents','') !~ '^[1-9][0-9]{0,13}$'
   or (p_snapshot->>'paidCents' is not null and p_snapshot->>'paidCents' !~ '^[0-9]{1,14}$')
   or (p_snapshot->>'totalPaidCents' is not null and p_snapshot->>'totalPaidCents' !~ '^[0-9]{1,14}$')
   or (p_snapshot ? 'terminalNoCharge' and jsonb_typeof(p_snapshot->'terminalNoCharge') is distinct from 'boolean')
   or coalesce(p_snapshot->>'installments','') !~ '^([1-9]|1[012])$'
   or (p_snapshot->>'reviewReason' is not null and p_snapshot->>'reviewReason' not in (
     'order_charged_back','order_refunded','order_partially_refunded','order_paid_amount_inconsistent'
   )) then
  raise exception 'MP_ORDER_INVALID_SNAPSHOT' using errcode='PT409';
 end if;

 v_remote_at:=(p_snapshot->>'remoteUpdatedAt')::timestamptz;
 v_settled_at:=(p_snapshot->>'settledAt')::timestamptz;
 v_review:=p_snapshot->>'reviewReason';
 v_terminal:=coalesce(p_snapshot->'terminalNoCharge'='true'::jsonb,false);
 if v_remote_at is null or not isfinite(v_remote_at) or v_remote_at>clock_timestamp()+interval '5 minutes'
   or (v_settled_at is not null and (not isfinite(v_settled_at) or v_settled_at>v_remote_at)) then
  raise exception 'MP_ORDER_INVALID_TIMESTAMP' using errcode='PT409';
 end if;
 v_approved:=(p_snapshot->>'status'='processed' and p_snapshot->>'statusDetail'='accredited'
   and p_snapshot->>'paymentStatus'='processed' and p_snapshot->>'paymentStatusDetail'='accredited'
   and v_review is null);
 if v_approved and (v_settled_at is null or p_snapshot->>'paidCents' is null
   or (p_snapshot->>'paidCents')::bigint<(p_snapshot->>'baseCents')::bigint) then
  raise exception 'MP_ORDER_PAYMENT_AMOUNT_UNVERIFIED' using errcode='PT409';
 end if;
 if v_terminal and (v_review is not null or v_settled_at is not null
   or p_snapshot->'paidCents' is distinct from '0'::jsonb
   or p_snapshot->'totalPaidCents' is distinct from '0'::jsonb
   or p_snapshot->>'status' not in ('failed','canceled','expired')
   or p_snapshot->>'paymentStatus' not in ('failed','canceled','expired')
   or p_snapshot->>'statusDetail' ~ '^(waiting_|pending_|in_process$|in_review$)'
   or p_snapshot->>'paymentStatusDetail' ~ '^(waiting_|pending_|in_process$|in_review$)') then
  raise exception 'MP_ORDER_TERMINAL_NO_CHARGE_UNVERIFIED' using errcode='PT409';
 end if;

 select id,metadata into v_credential_id,v_credential from public.payment_gateway_credentials
  where provider_code='mercado_pago' and environment=p_environment;
 if coalesce(v_credential->>'merchantId',v_credential->>'merchant_id')
     is distinct from p_snapshot->>'merchantId'
   or (coalesce(v_credential->>'applicationId',v_credential->>'application_id') is not null and
    coalesce(v_credential->>'applicationId',v_credential->>'application_id') is distinct from p_snapshot->>'applicationId') then
  raise exception 'MP_ORDER_CREDENTIAL_MISMATCH' using errcode='PT409';
 end if;

 select * into strict v_c from public.contas_receber where id=p_receivable_id;
 if v_c.matricula_id is not null then
  select * into strict v_m from public.matriculas where id=v_c.matricula_id for update;
  select course.id, course.modalidade into strict v_course_id,v_modality from public.turmas t
   join public.cursos course on course.id=t.curso_id where t.id=v_m.turma_id;
 end if;
 if v_c.ead_checkout_attempt_id is not null then
  select * into strict v_a from public.ead_checkout_attempts where id=v_c.ead_checkout_attempt_id for update;
 end if;
 select * into strict v_c from public.contas_receber where id=p_receivable_id for update;
 select * into strict v_card from public.mercado_pago_card_attempts
  where receivable_id=p_receivable_id and environment=p_environment and order_id=p_order_id
   and state in ('REGISTERED','RELEASED') for update;
 select * into strict v_t from public.payment_gateway_transactions
  where provider_code='mercado_pago' and environment=p_environment
   and remote_payment_id=p_order_id and receivable_id=p_receivable_id for update;
 if v_card.credential_id is distinct from v_credential_id
   or v_t.origin_polo_id is null or v_t.issuer_polo_id is distinct from v_card.issuer_id
   or v_card.amount is distinct from v_t.amount or v_card.installments is distinct from v_t.installments
   or v_card.payment_method_id is distinct from p_snapshot->>'paymentMethodId'
   or v_card.merchant_id is distinct from p_snapshot->>'merchantId'
   or (v_card.application_id is not null and v_card.application_id is distinct from p_snapshot->>'applicationId')
   or v_t.payment_method is distinct from 'CREDIT_CARD'
   or v_t.amount*100 is distinct from (p_snapshot->>'baseCents')::bigint
   or v_t.installments is distinct from (p_snapshot->>'installments')::integer
   or v_t.raw_payload->>'resourceType' is distinct from 'order'
   or v_t.raw_payload->>'orderId' is distinct from p_order_id
   or v_t.raw_payload->>'externalReference' is distinct from v_c.id::text
   or v_t.raw_payload->>'merchantId' is distinct from p_snapshot->>'merchantId'
   or (v_t.raw_payload->>'applicationId' is not null
    and v_t.raw_payload->>'applicationId' is distinct from p_snapshot->>'applicationId')
   or (v_t.raw_payload->>'paymentId' is not null
    and v_t.raw_payload->>'paymentId' is distinct from p_snapshot->>'paymentId') then
  raise exception 'MP_ORDER_LOCAL_BINDING_MISMATCH' using errcode='PT409';
 end if;

 v_stale:=coalesce(v_remote_at<(v_t.raw_payload->>'remoteUpdatedAt')::timestamptz,false);
 if v_card.state='RELEASED' then
  if v_card.released_at is null then
   raise exception 'MP_ORDER_RELEASE_EVIDENCE_MISSING' using errcode='PT409';
  end if;
  if v_approved then v_review:='order_credited_after_release'; end if;
  if v_review is null then
   return jsonb_build_object('projection','released','localStatus',null,'terminalNoCharge',false);
  end if;
  -- A cobrança ativa pode já ter sido reemitida ou até liquidada. A
  -- informação faz parte apenas do histórico da ordem que foi liberada.
  update public.payment_gateway_transactions set
   raw_payload=(case when v_stale then raw_payload else p_snapshot end) ||
    jsonb_build_object('reviewReason',v_review,'terminalNoCharge',false),
   last_error='REVISAO_MERCADO_PAGO | '||v_review,synced_at=clock_timestamp(),updated_at=clock_timestamp()
   where id=v_t.id;
  return jsonb_build_object('projection','released_review','localStatus',null,
   'reviewRequired',true,'reviewReason',v_review,'terminalNoCharge',false);
 end if;

 if v_c.matricula_id is distinct from v_m.id or v_c.ead_checkout_attempt_id is distinct from v_a.id
   or coalesce(v_c.turma_id,v_m.turma_id) is distinct from v_card.turma_id
   or v_card.aluno_id is distinct from v_c.cliente_id or v_card.aluno_id is distinct from v_m.aluno_id
   or v_card.turma_id is distinct from v_m.turma_id or v_card.curso_id is distinct from v_course_id then
  raise exception 'MP_ORDER_ACTIVE_BINDING_MISMATCH' using errcode='PT409';
 end if;

 if v_stale and v_review is null then
  return jsonb_build_object('projection','stale','localStatus',v_c.status);
 end if;
 if v_card.banese_payment_id is not null then
  if v_modality is distinct from 'TECNICO' or v_a.id is not null or v_t.inscricao_online_id is not null
   or not exists(select 1 from public.payment_gateway_transactions bank
    where bank.id=v_card.banese_transaction_id and bank.receivable_id=v_c.id
     and bank.provider_code='banese_card' and bank.environment=p_environment and bank.payment_method='BOLETO'
     and bank.remote_payment_id=v_card.banese_payment_id and bank.bank_slip_our_number=v_card.banese_payment_id
     and bank.origin_polo_id=v_t.origin_polo_id and bank.amount=v_card.amount) then
   raise exception 'MP_ORDER_BANESE_BINDING_MISMATCH' using errcode='PT409';
  end if;
  if v_approved and p_environment='production' then
   if v_c.status='PAGO' and v_c.origem_pagamento='MERCADO_PAGO' and v_c.gateway_status='CANCELED'
    and v_c.gateway_provider='banese_card' and v_c.gateway_payment_id=v_card.banese_payment_id
    and v_c.gateway_settlement_evidence->>'source'='orders_get'
    and v_c.gateway_settlement_evidence->>'orderId'=p_order_id
    and v_c.gateway_settlement_evidence->>'paymentId'=p_snapshot->>'paymentId' then
    return jsonb_build_object('projection','duplicate','localStatus','PAGO');
   elsif v_c.status='PAGO' or v_c.data_pagamento is not null or coalesce(v_c.valor_pago,0)<>0
    or v_c.gateway_settlement_recorded_at is not null or v_c.gateway_settlement_evidence is not null
    or upper(coalesce(v_c.gateway_status,'')) in ('PAID','RECEIVED','CONFIRMED')
    or exists(select 1 from public.payment_gateway_transactions bank where bank.id=v_card.banese_transaction_id
      and upper(bank.remote_status) in ('PAID','RECEIVED','CONFIRMED'))
    or exists(select 1 from public.financial_payment_events f where f.source_kind='RECEIVABLE' and f.source_id=v_c.id) then
    v_review:='order_conflicts_with_existing_settlement';
   elsif v_c.status not in ('PENDENTE','VENCIDO') or v_c.manual_settlement_id is not null
    or v_t.origin_polo_id is distinct from v_c.polo_id or v_card.amount is distinct from v_c.valor
    or v_c.gateway_creation_token is not null or coalesce(v_c.gateway_status,'') not in ('PENDING','OVERDUE','CANCELED')
    or v_c.gateway_provider is distinct from 'banese_card' or v_c.gateway_payment_method is distinct from 'BOLETO'
    or v_c.gateway_payment_id is distinct from v_card.banese_payment_id
    or v_c.gateway_boleto_nosso_numero is distinct from v_card.banese_payment_id
    or v_c.gateway_environment is distinct from p_environment
    or v_c.gateway_submission_channel is distinct from 'API' or v_c.gateway_submission_status is distinct from 'API_REGISTERED' then
    v_review:='order_banese_receivable_changed';
   elsif internal_contas.mercado_pago_prior_released_order_review(v_c.id,p_environment) then
    v_review:='order_prior_released_attempt_conflict';
   end if;
  elsif v_review is null and v_c.status='PAGO' then
   return jsonb_build_object('projection','preserve_paid','localStatus','PAGO');
  elsif v_review is null and v_t.raw_payload->>'settlementState'='awaiting_banese_cancellation' then
   v_review:='order_banese_pending_credit_changed';
  end if;
  if v_review is not null then
   update public.payment_gateway_transactions set
    remote_status=case when v_stale then remote_status else p_snapshot->>'status' end,
    raw_payload=((case when v_stale then raw_payload else p_snapshot end)-'settlementState') ||
     jsonb_build_object('reviewReason',v_review,'terminalNoCharge',false),
    last_error='REVISAO_MERCADO_PAGO | '||v_review,synced_at=clock_timestamp(),updated_at=clock_timestamp()
    where id=v_t.id;
   return jsonb_build_object('projection','review','localStatus',v_c.status,'reviewRequired',true,'reviewReason',v_review);
  end if;
  if v_t.last_error is not null then
   return jsonb_build_object('projection','preserve_review','localStatus',v_c.status,
    'reviewRequired',true,'reviewReason','order_has_open_review');
  end if;
  v_projection:=case when not v_approved then 'observed' when p_environment='sandbox' then 'sandbox_observed'
   else 'awaiting_banese_cancellation' end;
  update public.payment_gateway_transactions set
   remote_status=p_snapshot->>'status',
   raw_payload=p_snapshot || case when v_projection='awaiting_banese_cancellation'
    then jsonb_build_object('settlementState',v_projection) else '{}'::jsonb end,
   synced_at=clock_timestamp(),updated_at=clock_timestamp() where id=v_t.id;
  return jsonb_build_object('projection',v_projection,'localStatus',v_c.status,'terminalNoCharge',v_terminal);
 end if;

 if v_c.gateway_provider is distinct from 'mercado_pago' or v_c.gateway_environment is distinct from p_environment
   or v_c.gateway_payment_method is distinct from 'CREDIT_CARD' or v_c.gateway_payment_id is distinct from p_order_id
   or v_c.gateway_submission_channel is distinct from 'API' or v_c.gateway_submission_status is distinct from 'API_REGISTERED'
   or v_t.origin_polo_id is distinct from v_c.polo_id or v_card.amount is distinct from v_c.valor
   or v_c.gateway_creation_token is not null or v_card.issuer_id is distinct from v_c.gateway_issuer_polo_id
   or v_card.installments is distinct from v_c.gateway_installments then
  raise exception 'MP_ORDER_ACTIVE_BINDING_MISMATCH' using errcode='PT409';
 end if;
 if v_t.inscricao_online_id is not null then
  select * into strict v_i from public.inscricoes_online where id=v_t.inscricao_online_id for update;
 end if;
 if v_i.id is not null and (
   v_i.receivable_id is distinct from v_c.id or v_i.matricula_id is distinct from v_c.matricula_id
   or v_i.aluno_id is distinct from v_c.cliente_id or v_i.turma_id is distinct from v_m.turma_id
   or v_i.curso_id is distinct from v_course_id or v_i.valor is distinct from v_c.valor
   or v_i.gateway_provider is distinct from v_c.gateway_provider
   or v_i.gateway_environment is distinct from p_environment or v_i.gateway_payment_id is distinct from p_order_id
   or v_i.ead_checkout_attempt_id is distinct from v_a.id
 ) then
  raise exception 'MP_ORDER_INSCRIPTION_MISMATCH' using errcode='PT409';
 end if;
 if v_a.id is not null and (
   v_modality is distinct from 'EAD' or v_a.transaction_id is distinct from v_t.id
   or v_a.receivable_id is distinct from v_c.id or v_a.inscription_id is distinct from v_i.id
   or v_a.matricula_id is distinct from v_c.matricula_id or v_a.aluno_id is distinct from v_c.cliente_id
   or v_a.turma_id is distinct from v_m.turma_id or v_a.curso_id is distinct from v_course_id
 ) then
  raise exception 'MP_ORDER_ATTEMPT_MISMATCH' using errcode='PT409';
 end if;

 if v_approved and p_environment='production' and v_c.status='PAGO' then
  if v_c.gateway_settlement_evidence->>'source'='orders_get'
    and v_c.gateway_settlement_evidence->>'orderId'=p_order_id
    and v_c.gateway_settlement_evidence->>'paymentId'=p_snapshot->>'paymentId' then
   return jsonb_build_object('projection','duplicate','localStatus','PAGO');
  end if;
  v_review:='order_conflicts_with_existing_settlement';
 elsif v_approved and p_environment='production'
   and internal_contas.mercado_pago_prior_released_order_review(v_c.id,p_environment) then
  v_review:='order_prior_released_attempt_conflict';
 elsif v_approved and p_environment='production' and (
   v_c.status not in ('PENDENTE','VENCIDO','AGUARDANDO_PAGAMENTO','AGUARDANDO_CONFIRMACAO')
   or v_c.data_pagamento is not null or coalesce(v_c.valor_pago,0)<>0 or v_c.manual_settlement_id is not null
   or exists(select 1 from public.financial_payment_events f where f.source_kind='RECEIVABLE' and f.source_id=v_c.id)
   or (v_a.id is not null and (v_a.state<>'OPEN' or not v_a.is_current))
   or (v_a.id is not null and exists(select 1 from public.ead_checkout_attempts other
     where other.matricula_id=v_a.matricula_id and other.id<>v_a.id and other.state in ('PAID','PAID_REVIEW')))
   or (v_modality='EAD' and v_c.tipo_lancamento='MATRICULA' and v_i.id is null)
 ) then
  v_review:='order_receivable_not_payable';
 end if;

 if v_review is not null then
  update public.payment_gateway_transactions set
   raw_payload=(case when v_stale then raw_payload else p_snapshot end) ||
    jsonb_build_object('reviewReason',v_review,'terminalNoCharge',false),
   last_error='REVISAO_MERCADO_PAGO | '||v_review,synced_at=clock_timestamp(),updated_at=clock_timestamp()
   where id=v_t.id;
  update public.contas_receber set gateway_last_error='REVISAO_MERCADO_PAGO | '||v_review,
   gateway_synced_at=clock_timestamp(),updated_at=clock_timestamp() where id=v_c.id;
  return jsonb_build_object('projection','review','localStatus',v_c.status,
   'reviewRequired',true,'reviewReason',v_review);
 end if;
 if v_c.status='PAGO' then
  return jsonb_build_object('projection','preserve_paid','localStatus','PAGO');
 end if;
 if v_t.last_error like 'REVISAO_MERCADO_PAGO | %' then
  return jsonb_build_object('projection','preserve_review','localStatus',v_c.status,
   'reviewRequired',true,'reviewReason','order_has_open_review');
 end if;

 update public.payment_gateway_transactions set
  remote_status=p_snapshot->>'status',raw_payload=p_snapshot, synced_at=clock_timestamp(),
  updated_at=clock_timestamp() where id=v_t.id;
 if not v_approved or p_environment='sandbox' then
  update public.contas_receber set gateway_status=upper(p_snapshot->>'status'),
   gateway_synced_at=clock_timestamp(),updated_at=clock_timestamp() where id=v_c.id;
  v_projection:=case when v_approved then 'sandbox_observed' else 'observed' end;
  return jsonb_build_object('projection',v_projection,'localStatus',v_c.status,'terminalNoCharge',v_terminal);
 end if;

 update public.contas_receber set status='PAGO',valor_pago=v_c.valor,
  data_pagamento=(v_settled_at at time zone 'America/Maceio')::date,
  forma_pagamento='CARTAO',origem_pagamento='MERCADO_PAGO',gateway_status='PAID',
  gateway_settlement_source='API',gateway_settlement_recorded_at=clock_timestamp(),
  gateway_settlement_evidence=jsonb_build_object('source','orders_get','orderId',p_order_id,
   'paymentId',p_snapshot->>'paymentId','status','accredited','baseCents',p_snapshot->'baseCents',
   'paidCents',p_snapshot->'paidCents','installments',p_snapshot->'installments','settledAt',v_settled_at),
  gateway_synced_at=clock_timestamp(),updated_at=clock_timestamp() where id=v_c.id;
 if v_i.id is not null and v_c.tipo_lancamento='MATRICULA' and v_modality in ('EAD','LIVRE','ESPECIALIZACAO') then
  update public.inscricoes_online set status='PAGO',forma_pagamento='CARTAO',
   pago_em=coalesce(pago_em,v_settled_at),confirmado_em=coalesce(confirmado_em,v_settled_at),
   updated_at=clock_timestamp() where id=v_i.id and status<>'PAGO';
  if v_modality='EAD' and v_a.id is null and internal_academic.ead_has_own_mercado_pago_order(v_c.id,v_i.id) then
   update public.matriculas set status='ATIVO' where id=v_m.id
    and status in ('PENDENTE','AGUARDANDO_PAGAMENTO','AGUARDANDO_CONFIRMACAO','VENCIDO');
  end if;
 end if;
 return jsonb_build_object('projection','settled','localStatus','PAGO');
end;
$$;
revoke all on function public.mercado_pago_reconcile_order(uuid,text,text,jsonb)
 from public,anon,authenticated;
grant execute on function public.mercado_pago_reconcile_order(uuid,text,text,jsonb) to service_role;

commit;
