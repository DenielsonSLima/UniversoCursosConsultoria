begin;

-- Reserve EAD through the existing matrícula/recebível/inscrição lifecycle.
-- Keep the old function signatures and the Banese conditions in force.
do $function$
declare
  v_definition text := pg_get_functiondef('public.ead_prepare_checkout_attempt(uuid,uuid,uuid,text,text,text,numeric,date,text,numeric,numeric,boolean)'::regprocedure);
  v_previous text := $anchor$or p_provider is distinct from 'banese_card' or p_environment is null or p_environment not in ('sandbox','production')
    or p_payment_method is distinct from 'BOLETO' or p_amount is null or p_amount<=0$anchor$;
  v_card_check text := $replacement$or p_environment is null or p_environment not in ('sandbox','production')
    or not ((p_provider is not distinct from 'banese_card' and p_payment_method is not distinct from 'BOLETO')
      or (p_provider is not distinct from 'mercado_pago' and p_payment_method is not distinct from 'CREDIT_CARD'
        and not coalesce(p_manager_enrollment,false)
        and exists(select 1 from public.payment_gateway_runtime_config runtime
          join public.payment_gateway_routes route on route.environment=runtime.active_environment
          where runtime.id and runtime.enabled and route.enabled and route.environment=p_environment
            and route.modalidade='EAD' and route.provider_code='mercado_pago' and route.payment_method='CREDIT_CARD')))
    or p_amount is null or p_amount<=0$replacement$;
  v_cancel_check text := $anchor$where receivable_id=v_a.receivable_id and canceled_at is not null
          and remote_status in ('CANCELED','EXPIRED')) then$anchor$;
  v_card_cancel_check text := $replacement$where receivable_id=v_a.receivable_id and canceled_at is not null
          and remote_status in ('CANCELED','EXPIRED'))
        and not exists(select 1 from public.mercado_pago_card_attempts card
          join public.payment_gateway_transactions tx on tx.receivable_id=card.receivable_id
            and tx.provider_code='mercado_pago' and tx.environment=card.environment
            and tx.remote_payment_id=card.order_id and tx.last_error is null
          where card.receivable_id=v_a.receivable_id and card.state='RELEASED'
            and card.environment=p_environment) then$replacement$;
begin
  if length(v_definition)-length(replace(v_definition,v_previous,'')) <> length(v_previous)
    or length(v_definition)-length(replace(v_definition,v_cancel_check,'')) <> length(v_cancel_check) then
    raise exception 'Contrato da reserva financeira EAD divergente.';
  end if;
  execute replace(replace(v_definition,v_previous,v_card_check),v_cancel_check,v_card_cancel_check);
end;
$function$;

create table public.mercado_pago_card_attempts (
  request_id uuid primary key,
  receivable_id uuid not null references public.contas_receber(id),
  aluno_id uuid not null references public.parceiros(id),
  turma_id uuid not null references public.turmas(id),
  curso_id uuid not null references public.cursos(id),
  environment text not null check (environment in ('sandbox','production')),
  credential_id uuid not null references public.payment_gateway_credentials(id),
  issuer_id uuid not null references public.polos(id),
  amount numeric(14,2) not null check (amount > 0),
  installments smallint not null check (installments between 1 and 12),
  payment_method_id text not null check (payment_method_id ~ '^[a-z0-9_]{1,32}$'),
  token_fingerprint text not null check (token_fingerprint ~ '^[0-9a-f]{64}$'),
  merchant_id text not null,
  application_id text,
  order_id text,
  banese_payment_id text check (banese_payment_id ~ '^[0-9]{9}$'),
  banese_transaction_id uuid references public.payment_gateway_transactions(id),
  banese_cancellation_intent_at timestamptz,
  banese_cancellation_lease uuid,
  banese_cancellation_lease_until timestamptz,
  banese_cancellation_confirmed_at timestamptz,
  provider_status text,
  state text not null check (state in ('SUBMITTING','REGISTERED','REVIEW','RELEASED')),
  released_at timestamptz,
  next_reconcile_at timestamptz not null default (now()+interval '25 seconds'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (environment,order_id),
  check ((state='RELEASED') = (released_at is not null)),
  check ((banese_payment_id is null) = (banese_transaction_id is null))
);
create unique index mercado_pago_card_attempts_open_receivable on public.mercado_pago_card_attempts(receivable_id)
  where state<>'RELEASED';
create index mercado_pago_card_attempts_student_course on public.mercado_pago_card_attempts(aluno_id,curso_id,created_at desc);
create index mercado_pago_card_attempts_student_receivable on public.mercado_pago_card_attempts(aluno_id,receivable_id,created_at desc);
create index mercado_pago_card_attempts_reconcile_due on public.mercado_pago_card_attempts(next_reconcile_at)
  where state in ('SUBMITTING','REVIEW','REGISTERED');
alter table public.mercado_pago_card_attempts enable row level security;
revoke all on public.mercado_pago_card_attempts from public,anon,authenticated,service_role;
grant select on public.mercado_pago_card_attempts to service_role;

create function internal_contas.mercado_pago_card_has_unreleased_transaction(p_receivable_id uuid,p_include_review boolean default true)
returns boolean language sql stable security definer set search_path='' as $function$
  select exists (select 1 from public.payment_gateway_transactions tx where tx.receivable_id=p_receivable_id
    and not (tx.provider_code='mercado_pago' and tx.payment_method='CREDIT_CARD' and (not p_include_review or tx.last_error is null)
      and exists(select 1 from public.mercado_pago_card_attempts card where card.receivable_id=tx.receivable_id
        and card.environment=tx.environment and card.order_id=tx.remote_payment_id and card.state='RELEASED')));
$function$;
revoke all on function internal_contas.mercado_pago_card_has_unreleased_transaction(uuid,boolean) from public,anon,authenticated,service_role;

create function internal_contas.mercado_pago_card_local_receivable(p_receivable public.contas_receber)
returns boolean language sql stable security definer set search_path='' as $function$
  select coalesce(p_receivable.status in ('PENDENTE','VENCIDO') and p_receivable.valor>0
    and p_receivable.data_pagamento is null and coalesce(p_receivable.valor_pago,0)=0
    and p_receivable.manual_settlement_id is null and p_receivable.gateway_creation_token is null
    and p_receivable.gateway_provider is null and p_receivable.gateway_status is null
    and p_receivable.gateway_submission_channel is null and p_receivable.gateway_submission_status is null
    and p_receivable.gateway_payment_id is null and p_receivable.gateway_payment_link_id is null
    and p_receivable.gateway_invoice_url is null and p_receivable.gateway_boleto_nosso_numero is null
    and p_receivable.gateway_boleto_issued_at is null and p_receivable.gateway_bank_slip_url is null
    and p_receivable.gateway_boleto_codigo_barras is null and p_receivable.gateway_boleto_linha_digitavel is null
    and p_receivable.gateway_pix_payload is null and p_receivable.gateway_pix_encoded_image is null
    and p_receivable.gateway_financial_terms_confirmed_at is null and p_receivable.gateway_transaction_receipt_url is null
    and p_receivable.asaas_payment_id is null and p_receivable.asaas_payment_link_id is null
    and p_receivable.asaas_status is null and p_receivable.asaas_invoice_url is null
    and coalesce(p_receivable.origem_pagamento::text,'') not in ('PROESC','SISTEMA_ANTERIOR','BANESE','ASAAS','MERCADO_PAGO')
    and p_receivable.regra_financeira_tecnica_snapshot->>'destinoCobranca' is distinct from 'LOCAL'
    and p_receivable.regra_financeira_tecnica_snapshot->'cicloManual' is null
    and not exists (select 1 from internal_proesc.obligation_links p where p.receivable_id=p_receivable.id)
    and not exists (select 1 from internal_academic.technical_manual_cycle_runs r where p_receivable.id=any(r.receivable_ids))
    and not exists (select 1 from public.financial_payment_events f where f.source_kind='RECEIVABLE' and f.source_id=p_receivable.id)
    and not internal_contas.mercado_pago_card_has_unreleased_transaction(p_receivable.id),false);
$function$;
revoke all on function internal_contas.mercado_pago_card_local_receivable(public.contas_receber) from public,anon,authenticated,service_role;

create function internal_contas.mercado_pago_technical_banese_receivable(r public.contas_receber)
returns uuid language sql stable security definer set search_path='' as $function$
  select tx.id from public.payment_gateway_transactions tx
  where r.status in ('PENDENTE','VENCIDO') and r.valor>0 and r.data_vencimento is not null
    and r.data_pagamento is null and coalesce(r.valor_pago,0)=0 and r.manual_settlement_id is null
    and r.gateway_creation_token is null and r.gateway_cnab_file_id is null and r.ead_checkout_attempt_id is null
    and r.gateway_provider='banese_card' and r.gateway_environment in ('production','sandbox')
    and r.gateway_payment_method='BOLETO' and r.gateway_submission_channel='API' and r.gateway_submission_status='API_REGISTERED'
    and r.gateway_status in ('PENDING','OVERDUE') and r.gateway_payment_id=r.gateway_boleto_nosso_numero
    and r.gateway_boleto_nosso_numero ~ '^[0-9]{9}$' and r.gateway_boleto_convenio ~ '^[0-9]{1,20}$'
    and r.gateway_boleto_agencia ~ '^[0-9]{3}$' and r.gateway_boleto_agencia<>'000'
    and r.gateway_boleto_linha_digitavel ~ '^[0-9]{47}$' and r.gateway_boleto_codigo_barras ~ '^[0-9]{44}$'
    and r.gateway_boleto_issued_at is not null and r.gateway_financial_terms_confirmed_at is not null
    and jsonb_typeof(r.gateway_financial_terms)='object'
    and r.tipo_lancamento in ('MATRICULA','REMATRICULA','PARCELA')
    and r.regra_financeira_tecnica_snapshot->>'destinoCobranca' is distinct from 'LOCAL'
    and coalesce(r.origem_pagamento::text,'') not in ('PROESC','SISTEMA_ANTERIOR','ASAAS','MERCADO_PAGO')
    and r.gateway_settlement_evidence is null and r.gateway_settlement_source is null
    and not exists(select 1 from internal_proesc.obligation_links l where l.receivable_id=r.id)
    and not exists(select 1 from public.banese_cancellation_outbox o where o.receivable_id=r.id)
    and not exists(select 1 from internal_receivable_payments.attempts a where a.receivable_id=r.id and a.state<>'COMPLETE')
    and not exists(select 1 from public.financial_payment_events e where e.source_kind='RECEIVABLE' and e.source_id=r.id)
    and not exists(select 1 from public.receivable_renegotiation_source_items i where i.receivable_id=r.id and i.released_at is null)
    and tx.receivable_id=r.id and tx.provider_code='banese_card' and tx.environment=r.gateway_environment
    and tx.payment_method='BOLETO' and tx.remote_payment_id=r.gateway_payment_id and tx.amount=r.valor
    and tx.origin_polo_id=r.polo_id and tx.issuer_polo_id=r.gateway_issuer_polo_id
    and tx.remote_status in ('PENDING','OVERDUE') and tx.bank_slip_our_number=r.gateway_boleto_nosso_numero
    and tx.bank_slip_digitable_line=r.gateway_boleto_linha_digitavel and tx.bank_slip_barcode=r.gateway_boleto_codigo_barras
    and tx.raw_payload->>'importSource' is distinct from 'BANESE_API_LEGACY_DISCOVERY'
    and not exists(select 1 from public.payment_gateway_transactions other where other.receivable_id=r.id and other.id<>tx.id
      and not (other.provider_code='mercado_pago' and other.last_error is null and exists(
        select 1 from public.mercado_pago_card_attempts card where card.receivable_id=r.id and card.state='RELEASED'
          and card.environment=other.environment and card.order_id=other.remote_payment_id)));
$function$;
revoke all on function internal_contas.mercado_pago_technical_banese_receivable(public.contas_receber) from public,anon,authenticated,service_role;

create function public.mercado_pago_card_receivable_eligible(p_receivable_id uuid,p_user_id uuid)
returns boolean language plpgsql stable security definer set search_path='' as $function$
begin
  perform internal_contas.ead_assert_service_role();
  return exists (
    select 1 from public.contas_receber r
    join public.parceiros p on p.id=r.cliente_id
    join public.matriculas m on m.id=r.matricula_id and m.aluno_id=p.id
    join public.turmas t on t.id=m.turma_id and r.polo_id=t.polo_id
    join public.cursos c on c.id=t.curso_id
    where r.id=p_receivable_id and p.auth_user_id=p_user_id and upper(p.tipo)='ALUNO' and upper(p.status)='ATIVO'
      and (r.turma_id is null or r.turma_id=t.id)
      and ((c.modalidade='TECNICO' and internal_contas.mercado_pago_technical_banese_receivable(r) is not null
          and (r.data_vencimento<internal_contas.ead_expiration_today() or r.regra_financeira_tecnica_snapshot->>'aplicarDesconto'='false' or
            r.regra_financeira_tecnica_snapshot->>'descontoPontualidade' ~ '^0+([.]0+)?$')
          and (r.data_vencimento>=internal_contas.ead_expiration_today() or r.regra_financeira_tecnica_snapshot->>'aplicarMultaJuros'='false' or
            (r.regra_financeira_tecnica_snapshot->>'jurosAtrasoPercentual' ~ '^0+([.]0+)?$' and
              r.regra_financeira_tecnica_snapshot->>'multaAtrasoValor' ~ '^0+([.]0+)?$' and
              coalesce(r.regra_financeira_tecnica_snapshot->>'multaAtrasoPercentual','0') ~ '^0+([.]0+)?$')))
        or (internal_contas.mercado_pago_card_local_receivable(r) and ((c.modalidade='EAD' and r.tipo_lancamento='MATRICULA' and r.turma_id=t.id
        and r.ead_checkout_attempt_id is null and r.regra_financeira_tecnica_snapshot is null
        and r.regra_financeira_plano_unico_snapshot is null
        and exists(select 1 from public.inscricoes_online i where i.receivable_id=r.id
          and i.matricula_id=m.id and i.aluno_id=p.id and i.turma_id=t.id and i.curso_id=c.id and i.valor=r.valor
          and i.status='AGUARDANDO_PAGAMENTO' and i.ead_checkout_attempt_id is null
          and i.gateway_provider is null and i.gateway_payment_id is null
          and i.pago_em is null and i.confirmado_em is null))
        or (c.modalidade in ('LIVRE','ESPECIALIZACAO') and r.tipo_lancamento='PARCELA'
          and r.regra_financeira_plano_unico_snapshot->>'origem'='PLANO_UNICO'
          and r.regra_financeira_plano_unico_snapshot->>'descontoPontualidade' ~ '^0+([.]0+)?$'
          and r.regra_financeira_plano_unico_snapshot->>'jurosAtrasoPercentual' ~ '^0+([.]0+)?$'
          and r.regra_financeira_plano_unico_snapshot->>'multaAtraso' ~ '^0+([.]0+)?$'))))
  );
end;
$function$;
revoke all on function public.mercado_pago_card_receivable_eligible(uuid,uuid) from public,anon,authenticated;
grant execute on function public.mercado_pago_card_receivable_eligible(uuid,uuid) to service_role;

create function public.mercado_pago_claim_card_checkout(
  p_request_id uuid,p_user_id uuid,p_receivable_id uuid,p_environment text,p_credential_id uuid,p_issuer_id uuid,
  p_amount numeric,p_installments integer,p_payment_method_id text,p_token_fingerprint text,p_merchant_id text,
  p_application_id text,p_new_ead_purchase boolean,p_credential_updated_at timestamptz
)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare
  v_title public.contas_receber%rowtype;
  v_attempt public.mercado_pago_card_attempts%rowtype;
  v_turma public.turmas%rowtype;
  v_course public.cursos%rowtype;
  v_turma_policy public.turmas_checkout_cartao_config%rowtype;
  v_credit jsonb;
  v_limit integer := 1;
  v_raw_limit text;
  v_banese_transaction_id uuid;
begin
  perform internal_contas.ead_assert_service_role();
  if p_request_id is null or p_user_id is null or p_receivable_id is null or p_credential_id is null or p_issuer_id is null
    or p_environment is null or p_environment not in ('sandbox','production') or p_amount is null or p_amount<=0
    or p_amount<>round(p_amount,2) or p_installments is null or p_installments not between 1 and 12
    or not coalesce(p_payment_method_id ~ '^[a-z0-9_]{1,32}$',false)
    or not coalesce(p_token_fingerprint ~ '^[0-9a-f]{64}$',false)
    or not coalesce(p_merchant_id ~ '^[A-Za-z0-9_-]{1,80}$',false)
    or (p_application_id is not null and p_application_id !~ '^[A-Za-z0-9_-]{1,80}$')
    or p_new_ead_purchase is null or p_credential_updated_at is null then raise exception 'Tentativa de cartão inválida.'; end if;

  select r.* into strict v_title from public.contas_receber r
    join public.parceiros a on a.id=r.cliente_id
    where r.id=p_receivable_id and a.auth_user_id=p_user_id and upper(a.tipo)='ALUNO' and upper(a.status)='ATIVO';
  select t.* into strict v_turma from public.matriculas m join public.turmas t on t.id=m.turma_id
    where m.id=v_title.matricula_id and m.aluno_id=v_title.cliente_id for update of m;
  select * into strict v_title from public.contas_receber where id=p_receivable_id for update;
  if (v_title.turma_id is not null and v_turma.id<>v_title.turma_id) or v_title.polo_id is distinct from v_turma.polo_id
    or not exists(select 1 from public.matriculas m join public.parceiros a on a.id=m.aluno_id
      where m.id=v_title.matricula_id and m.turma_id=v_turma.id and m.aluno_id=v_title.cliente_id and a.auth_user_id=p_user_id)
    or (v_title.gateway_issuer_polo_id is not null and v_title.gateway_issuer_polo_id<>p_issuer_id)
    then raise exception 'Vínculo financeiro de cartão divergente.' using errcode='PT409'; end if;
  select * into strict v_course from public.cursos where id=v_turma.curso_id for share;

  select * into v_attempt from public.mercado_pago_card_attempts where request_id=p_request_id;
  if found then
    if v_attempt.receivable_id<>v_title.id or v_attempt.aluno_id<>v_title.cliente_id or v_attempt.environment<>p_environment
      or v_attempt.credential_id<>p_credential_id or v_attempt.issuer_id<>p_issuer_id or v_attempt.amount<>p_amount
      or v_attempt.installments<>p_installments or v_attempt.payment_method_id<>p_payment_method_id
      or v_attempt.token_fingerprint<>p_token_fingerprint or v_attempt.merchant_id<>p_merchant_id
      or v_attempt.application_id is distinct from p_application_id then
      raise exception 'Identificador de cartão já vinculado a outra tentativa.' using errcode='PT409';
    end if;
    return jsonb_build_object('submit',false,'requestId',v_attempt.request_id,'receivableId',v_title.id);
  end if;
  select * into v_attempt from public.mercado_pago_card_attempts where receivable_id=v_title.id and state<>'RELEASED';
  if found then
    return jsonb_build_object('submit',false,'requestId',v_attempt.request_id,'receivableId',v_title.id);
  end if;

  if v_title.valor<>p_amount or (p_new_ead_purchase and v_course.valor<>p_amount) then
    raise exception 'O valor da cobrança mudou antes do envio do cartão.' using errcode='PT409';
  end if;
  perform 1 from (
    select 1 from public.payment_gateway_runtime_config runtime
    join public.payment_gateway_routes route on route.environment=runtime.active_environment
    join public.payment_gateway_credentials credential on credential.id=route.credential_id
    join public.payment_gateway_providers provider on provider.code=route.provider_code and provider.active and provider.supports_credit_card
    where runtime.id and runtime.enabled and runtime.active_environment=p_environment and route.enabled
      and route.modalidade=v_course.modalidade::text and route.provider_code='mercado_pago' and route.payment_method='CREDIT_CARD'
      and credential.id=p_credential_id and credential.environment=p_environment and credential.provider_code='mercado_pago'
      and credential.updated_at=p_credential_updated_at
      and credential.configured and credential.last_test_status='OK' and credential.access_token_configured
      and credential.public_key_configured and credential.webhook_secret_configured
      and coalesce(credential.metadata->>'merchantId',credential.metadata->>'merchant_id')=p_merchant_id
      and (p_application_id is not distinct from coalesce(credential.metadata->>'applicationId',credential.metadata->>'application_id'))
      for share of runtime,route,credential,provider
  ) active_route;
  if not found then
    raise exception 'A configuração bancária mudou antes do envio do cartão.' using errcode='PT409';
  end if;
  perform 1 from public.payment_gateway_issuer_config cfg join public.polos polo on polo.id=cfg.issuer_polo_id
    where cfg.id=1 and cfg.active and cfg.applies_to_all_polos and polo.id=p_issuer_id and polo.is_matriz and lower(polo.status)='ativo'
    for share of cfg,polo;
  if not found then
    raise exception 'A configuração bancária mudou antes do envio do cartão.' using errcode='PT409';
  end if;

  if v_course.modalidade='EAD' then
    v_credit := v_course.financeiro_config->'cartao';
    if v_course.financeiro_config#>>'{metodosRecebimento,cartao}' is distinct from 'true'
      or v_credit->>'aceitar' is distinct from 'true' then raise exception 'Cartão desativado no curso EAD.'; end if;
    v_raw_limit := v_credit->>'maxParcelas';
    if v_credit->>'repassarCustoParcelamento'='true' and v_raw_limit ~ '^[0-9]{1,2}$' then
      v_limit:=greatest(1,least(12,v_raw_limit::integer));
    end if;
  elsif v_course.modalidade in ('TECNICO','LIVRE','ESPECIALIZACAO') then
    select * into v_turma_policy from public.turmas_checkout_cartao_config where turma_id=v_turma.id for share;
    if v_turma_policy.habilitado is distinct from true then raise exception 'Cartão desativado na turma.'; end if;
    if v_turma_policy.repassar_juros then
      v_limit:=case when v_course.modalidade='TECNICO' and v_title.tipo_lancamento in ('MATRICULA','REMATRICULA')
        then v_turma_policy.max_parcelas_matricula else v_turma_policy.max_parcelas_mensalidade end;
    end if;
  else raise exception 'Modalidade indisponível para cartão.';
  end if;
  if p_installments>v_limit then raise exception 'As condições de parcelamento mudaram.'; end if;

  if p_new_ead_purchase then
    if v_course.modalidade<>'EAD' or v_title.gateway_provider is distinct from 'mercado_pago'
      or v_title.gateway_environment is distinct from p_environment or v_title.gateway_payment_method is distinct from 'CREDIT_CARD'
      or v_title.gateway_submission_status is not null
      or not exists(select 1 from public.ead_checkout_requests r where r.request_id=p_request_id
        and r.aluno_id=v_title.cliente_id and r.turma_id=v_turma.id and r.attempt_id=v_title.ead_checkout_attempt_id) then
      raise exception 'Reserva EAD incompatível com cartão.' using errcode='PT409';
    end if;
    perform public.ead_validate_checkout_attempt_for_issuance(v_title.ead_checkout_attempt_id,v_title.id,v_title.gateway_creation_token);
  else
    if v_course.modalidade='EAD' then
      perform 1 from public.inscricoes_online where receivable_id=v_title.id for update;
    end if;
    if not public.mercado_pago_card_receivable_eligible(v_title.id,p_user_id) then
      raise exception 'Recebível indisponível para nova ordem de cartão.' using errcode='PT409';
    end if;
  end if;
  if v_course.modalidade='TECNICO' then
    v_banese_transaction_id:=internal_contas.mercado_pago_technical_banese_receivable(v_title);
    if v_banese_transaction_id is null or v_title.gateway_environment is distinct from p_environment then
      raise exception 'O cartão técnico exige um BolePix registrado no mesmo ambiente.' using errcode='PT409';
    end if;
  end if;

  insert into public.mercado_pago_card_attempts(request_id,receivable_id,aluno_id,turma_id,curso_id,environment,credential_id,
    issuer_id,amount,installments,payment_method_id,token_fingerprint,merchant_id,application_id,state,banese_payment_id,banese_transaction_id)
  values(p_request_id,v_title.id,v_title.cliente_id,v_turma.id,v_course.id,p_environment,p_credential_id,p_issuer_id,
    p_amount,p_installments,p_payment_method_id,p_token_fingerprint,p_merchant_id,p_application_id,'SUBMITTING',
    case when v_banese_transaction_id is not null then v_title.gateway_payment_id end,v_banese_transaction_id);
  if v_banese_transaction_id is null then
    update public.contas_receber set gateway_provider='mercado_pago',gateway_environment=p_environment,
      gateway_issuer_polo_id=p_issuer_id,gateway_payment_method='CREDIT_CARD',gateway_installments=p_installments,
      gateway_status='CREATING',gateway_creation_token=coalesce(v_title.gateway_creation_token,p_request_id),
      gateway_submission_channel='API',gateway_submission_status='API_AMBIGUOUS',updated_at=now()
      where id=v_title.id;
  end if;
  return jsonb_build_object('submit',true,'requestId',p_request_id,'receivableId',v_title.id);
end;
$function$;
revoke all on function public.mercado_pago_claim_card_checkout(uuid,uuid,uuid,text,uuid,uuid,numeric,integer,text,text,text,text,boolean,timestamptz)
  from public,anon,authenticated;
revoke all on function public.mercado_pago_claim_card_checkout(uuid,uuid,uuid,text,uuid,uuid,numeric,integer,text,text,text,text,boolean,timestamptz)
  from service_role;

-- The EAD academic reservation and the outbound fence succeed in one transaction.
create function public.mercado_pago_reserve_card_checkout(
  p_request_id uuid,p_user_id uuid,p_receivable_id uuid,p_course_id uuid,p_turma_id uuid,p_description text,p_due_date date,
  p_environment text,p_credential_id uuid,p_issuer_id uuid,p_amount numeric,p_installments integer,
  p_payment_method_id text,p_token_fingerprint text,p_merchant_id text,p_application_id text,p_credential_updated_at timestamptz
)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare
  v_receivable_id uuid := p_receivable_id;
  v_aluno_id uuid;
  v_prepared jsonb;
begin
  perform internal_contas.ead_assert_service_role();
  select id into strict v_aluno_id from public.parceiros
    where auth_user_id=p_user_id and upper(tipo)='ALUNO' and upper(status)='ATIVO';
  if p_receivable_id is null then
    perform 1 from public.turmas t join public.cursos c on c.id=t.curso_id
      where t.id=p_turma_id and c.id=p_course_id and c.modalidade='EAD' and t.status='EM_ANDAMENTO'
        and (t.data_inicio_inscricao is null or t.data_inicio_inscricao<=internal_contas.ead_expiration_today())
        and (t.data_fim_inscricao is null or t.data_fim_inscricao>=internal_contas.ead_expiration_today())
        and c.valor=p_amount for no key update of t;
    if not found then
      raise exception 'Curso e turma EAD indisponíveis para cartão.' using errcode='PT409';
    end if;
    if exists(select 1 from public.turmas t where t.id=p_turma_id and coalesce(t.bloquear_matriculas_apos_completar_vagas,true)
      and t.vagas_totais>0 and (select count(*) from public.matriculas m where m.turma_id=t.id
        and upper(m.status) in ('ATIVO','CONCLUIDO','PENDENTE','AGUARDANDO_PAGAMENTO','AGUARDANDO_CONFIRMACAO'))>=t.vagas_totais
      and not exists(select 1 from public.matriculas m where m.turma_id=t.id and m.aluno_id=v_aluno_id
        and upper(m.status) in ('ATIVO','CONCLUIDO','PENDENTE','AGUARDANDO_PAGAMENTO','AGUARDANDO_CONFIRMACAO'))) then
      raise exception 'Turma EAD sem vagas disponíveis.' using errcode='PT409';
    end if;
    v_prepared:=public.ead_prepare_checkout_attempt(v_aluno_id,p_turma_id,p_request_id,'mercado_pago',
      p_environment,'CREDIT_CARD',p_amount,p_due_date,p_description,null,null,false);
    v_receivable_id:=(v_prepared->>'receivableId')::uuid;
  end if;
  if not exists(select 1 from public.contas_receber r join public.matriculas m on m.id=r.matricula_id
    join public.turmas t on t.id=m.turma_id where r.id=v_receivable_id and r.cliente_id=v_aluno_id
      and m.aluno_id=v_aluno_id and t.id=p_turma_id and t.curso_id=p_course_id) then
    raise exception 'Vínculo financeiro de cartão indisponível.' using errcode='PT409';
  end if;
  return public.mercado_pago_claim_card_checkout(p_request_id,p_user_id,v_receivable_id,p_environment,p_credential_id,
    p_issuer_id,p_amount,p_installments,p_payment_method_id,p_token_fingerprint,p_merchant_id,p_application_id,p_receivable_id is null,p_credential_updated_at);
end;
$function$;
revoke all on function public.mercado_pago_reserve_card_checkout(uuid,uuid,uuid,uuid,uuid,text,date,text,uuid,uuid,numeric,integer,text,text,text,text,timestamptz)
  from public,anon,authenticated;
grant execute on function public.mercado_pago_reserve_card_checkout(uuid,uuid,uuid,uuid,uuid,text,date,text,uuid,uuid,numeric,integer,text,text,text,text,timestamptz)
  to service_role;

commit;
