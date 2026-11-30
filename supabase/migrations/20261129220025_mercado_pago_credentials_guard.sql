begin;

create table public.mercado_pago_credential_changes (
  id bigint generated always as identity primary key,
  credential_id uuid not null references public.payment_gateway_credentials(id),
  environment text not null check (environment in ('sandbox','production')),
  actor_id uuid not null,
  changed_fields text[] not null check (cardinality(changed_fields)>0),
  previous_version timestamptz,
  new_version timestamptz not null,
  created_at timestamptz not null default clock_timestamp()
);
alter table public.mercado_pago_credential_changes enable row level security;
revoke all on public.mercado_pago_credential_changes from public,anon,authenticated,service_role;
grant select on public.mercado_pago_credential_changes to service_role;

create function public.mercado_pago_save_credentials(
  p_environment text,p_expected_id uuid,p_expected_updated_at timestamptz,p_actor_id uuid,p_patch jsonb
)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare
  v_current public.payment_gateway_credentials%rowtype;
  v_saved public.payment_gateway_credentials%rowtype;
  v_prefix text;
  v_access text;
  v_public text;
  v_webhook text;
  v_old_access text;
  v_old_public text;
  v_old_webhook text;
  v_old_merchant text;
  v_old_app text;
  v_merchant text;
  v_app text;
  v_webhook_url text;
  v_label text;
  v_notes text;
  v_has_history boolean;
  v_identity_change boolean;
  v_access_change boolean;
  v_webhook_change boolean;
  v_fields text[];
  v_configured boolean;
  v_test_status text := p_patch->>'testStatus';
  v_version timestamptz;
begin
  perform internal_contas.ead_assert_service_role();
  if p_environment is null or p_environment not in ('sandbox','production')
    or jsonb_typeof(p_patch) is distinct from 'object'
    or (p_patch - array['accessToken','publicKey','webhookSecret','merchantId','applicationId','label','webhookUrl','notes','testStatus']) <> '{}'::jsonb
    or coalesce(v_test_status,'') not in ('OK','PENDING')
    or not exists(select 1 from public.usuarios_sistema u where u.id=p_actor_id and lower(u.status::text)='ativo') then
    raise exception 'Configuração de credenciais do Mercado Pago inválida.' using errcode='PT409';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('mercado_pago_credentials:'||p_environment,0));
  -- Checkout acquires a SHARE lock on this row before claiming an outbound POST.
  select * into v_current from public.payment_gateway_credentials
    where provider_code='mercado_pago' and environment=p_environment for update;
  if v_current.id is distinct from p_expected_id or v_current.updated_at is distinct from p_expected_updated_at then
    raise exception 'A credencial mudou durante a conferência. Reabra a configuração.' using errcode='PT409';
  end if;

  v_prefix:='payment_gateway_mercado_pago_'||p_environment||'_';
  v_old_access:=public.payment_gateway_get_secret(v_prefix||'access_token');
  v_old_public:=public.payment_gateway_get_secret(v_prefix||'public_key');
  v_old_webhook:=public.payment_gateway_get_secret(v_prefix||'webhook_secret');
  v_access:=coalesce(nullif(btrim(p_patch->>'accessToken'),''),v_old_access);
  v_public:=coalesce(nullif(btrim(p_patch->>'publicKey'),''),v_old_public);
  v_webhook:=coalesce(nullif(btrim(p_patch->>'webhookSecret'),''),v_old_webhook);
  v_old_merchant:=coalesce(v_current.metadata->>'merchantId',v_current.metadata->>'merchant_id');
  v_old_app:=coalesce(v_current.metadata->>'applicationId',v_current.metadata->>'application_id');
  v_merchant:=coalesce(nullif(btrim(p_patch->>'merchantId'),''),v_old_merchant);
  v_app:=coalesce(nullif(btrim(p_patch->>'applicationId'),''),v_old_app);
  v_webhook_url:=coalesce(nullif(btrim(p_patch->>'webhookUrl'),''),v_current.webhook_url);
  v_label:=coalesce(nullif(btrim(p_patch->>'label'),''),v_current.label);
  v_notes:=coalesce(p_patch->>'notes',v_current.metadata->>'notes');
  v_configured:=v_access is not null and v_public is not null and v_webhook is not null
    and v_merchant is not null and v_test_status='OK';
  if (v_merchant is not null and v_merchant !~ '^[0-9]{1,40}$')
    or (v_app is not null and v_app !~ '^[0-9]{1,40}$')
    or (v_test_status='OK' and not v_configured)
    or (v_public is not null and (v_public !~ '^(APP_USR|TEST)-[A-Fa-f0-9]{8}(-[A-Fa-f0-9]{4}){3}-[A-Fa-f0-9]{12}$'
      or (p_environment='production' and v_public !~ '^APP_USR-')
      or v_public=any(array[v_access,v_webhook,v_old_access,v_old_webhook]))) then
    raise exception 'As chaves e a conta do Mercado Pago não correspondem ao ambiente selecionado.' using errcode='PT409';
  end if;

  v_identity_change:=v_merchant is distinct from v_old_merchant or v_app is distinct from v_old_app or v_public is distinct from v_old_public;
  v_access_change:=v_access is distinct from v_old_access;
  v_webhook_change:=v_webhook is distinct from v_old_webhook;
  if v_identity_change or v_access_change or v_webhook_change or v_webhook_url is distinct from v_current.webhook_url then
    if exists(select 1 from public.payment_gateway_routes r where r.provider_code='mercado_pago'
      and r.environment=p_environment and r.payment_method='CREDIT_CARD' and r.enabled) then
      raise exception 'Desative as rotas de cartão Mercado Pago deste ambiente antes de trocar as credenciais.' using errcode='PT409';
    end if;
    v_has_history:=exists(select 1 from public.mercado_pago_card_attempts a where a.credential_id=v_current.id)
      or exists(select 1 from public.payment_gateway_transactions tx where tx.provider_code='mercado_pago'
        and tx.environment=p_environment and (tx.remote_payment_id is not null or tx.remote_payment_link_id is not null))
      or exists(select 1 from public.contas_receber r where r.gateway_provider='mercado_pago'
        and r.gateway_environment=p_environment and (r.gateway_payment_id is not null or r.gateway_payment_link_id is not null
          or r.gateway_submission_status in ('API_AMBIGUOUS','API_REVIEW','API_REGISTERED')));
    if v_has_history and v_identity_change then
      raise exception 'A conta, aplicação e Public Key estão vinculadas ao histórico de cobranças deste ambiente.' using errcode='PT409';
    end if;
    if v_has_history and v_access_change then
      raise exception 'O Access Token está vinculado ao histórico. A troca exige comprovar a mesma aplicação em uma operação assistida.' using errcode='PT409';
    end if;
    if v_has_history and (v_webhook_change or v_webhook_url is distinct from v_current.webhook_url) and (
      exists(select 1 from public.mercado_pago_card_attempts a left join public.contas_receber r on r.id=a.receivable_id
        where a.credential_id=v_current.id and a.state<>'RELEASED'
          and not coalesce(a.state='REGISTERED' and a.order_id is not null and r.gateway_environment=p_environment
            and case when a.banese_payment_id is null
              then r.gateway_provider='mercado_pago' and r.gateway_payment_method='CREDIT_CARD' and r.gateway_payment_id=a.order_id
              else r.gateway_provider='banese_card' and r.gateway_payment_method='BOLETO'
                and r.gateway_payment_id=a.banese_payment_id and r.gateway_boleto_nosso_numero=a.banese_payment_id end
            and case when p_environment='sandbox' then exists(select 1 from public.payment_gateway_transactions tx
              where tx.provider_code='mercado_pago' and tx.environment=p_environment and tx.receivable_id=a.receivable_id
                and tx.remote_payment_id=a.order_id and tx.last_error is null and tx.raw_payload->>'orderId'=a.order_id
                and tx.raw_payload->>'status'='processed' and tx.raw_payload->>'statusDetail'='accredited'
                and tx.raw_payload->>'paymentStatus'='processed' and tx.raw_payload->>'paymentStatusDetail'='accredited'
                and tx.raw_payload->>'settledAt' is not null and tx.raw_payload->>'remoteUpdatedAt' is not null
                and tx.raw_payload->>'reviewReason' is null)
            else r.status='PAGO' and case when a.banese_payment_id is null then r.gateway_status='PAID'
              else r.gateway_status='CANCELED' and r.origem_pagamento='MERCADO_PAGO' and r.gateway_settlement_source='API'
                and r.valor_pago=a.amount and a.banese_cancellation_confirmed_at is not null
                and r.gateway_settlement_evidence->>'source'='orders_get'
                and r.gateway_settlement_evidence->>'orderId'=a.order_id
                and r.gateway_settlement_evidence->>'status'='accredited'
                and r.gateway_settlement_evidence#>>'{baneseCancellation,source}'='banese_get_effective_payments'
                and r.gateway_settlement_evidence#>'{baneseCancellation,situationCode}'='5'::jsonb
                and r.gateway_settlement_evidence#>>'{baneseCancellation,remotePaymentId}'=a.banese_payment_id
                and r.gateway_settlement_evidence#>>'{baneseCancellation,confirmedAt}' is not null end end,false))
      or exists(select 1 from public.contas_receber r where r.gateway_provider='mercado_pago'
        and r.gateway_environment=p_environment and r.status is distinct from 'PAGO'
        and not exists(select 1 from public.mercado_pago_card_attempts a where a.credential_id=v_current.id
          and a.receivable_id=r.id and a.order_id=r.gateway_payment_id))
      or exists(select 1 from public.payment_gateway_transactions tx left join public.contas_receber r on r.id=tx.receivable_id
        where tx.provider_code='mercado_pago' and tx.environment=p_environment
          and (tx.remote_payment_id is not null or tx.remote_payment_link_id is not null) and r.status is distinct from 'PAGO'
          and not exists(select 1 from public.mercado_pago_card_attempts a where a.credential_id=v_current.id
            and a.receivable_id=r.id and a.order_id=tx.remote_payment_id))
    ) then
      raise exception 'Há cobranças Mercado Pago pendentes. Aguarde a conciliação antes de trocar o webhook.' using errcode='PT409';
    end if;
  end if;

  if v_access_change then perform public.payment_gateway_set_secret(v_prefix||'access_token',v_access); end if;
  if v_public is distinct from v_old_public then perform public.payment_gateway_set_secret(v_prefix||'public_key',v_public); end if;
  if v_webhook_change then perform public.payment_gateway_set_secret(v_prefix||'webhook_secret',v_webhook); end if;

  v_fields:=array_remove(array[
    case when v_current.id is null then 'credential' end,
    case when v_access_change then 'access_token' end,
    case when v_public is distinct from v_old_public then 'public_key' end,
    case when v_webhook_change then 'webhook_secret' end,
    case when v_merchant is distinct from v_old_merchant then 'merchant_id' end,
    case when v_app is distinct from v_old_app then 'application_id' end,
    case when v_webhook_url is distinct from v_current.webhook_url then 'webhook_url' end,
    case when v_label is distinct from v_current.label then 'label' end,
    case when v_notes is distinct from (v_current.metadata->>'notes') then 'notes' end,
    case when v_configured is distinct from v_current.configured or v_test_status is distinct from v_current.last_test_status
      or (v_access is not null) is distinct from v_current.access_token_configured
      or (v_public is not null) is distinct from v_current.public_key_configured
      or (v_webhook is not null) is distinct from v_current.webhook_secret_configured then 'readiness' end
  ],null);
  v_version:=case when cardinality(v_fields)>0
    then greatest(clock_timestamp(),v_current.updated_at+interval '1 microsecond') else v_current.updated_at end;
  insert into public.payment_gateway_credentials(provider_code,environment,label,configured,access_token_configured,
    public_key_configured,webhook_secret_configured,webhook_url,metadata,last_test_at,last_test_status,last_test_message,updated_at)
  values('mercado_pago',p_environment,v_label,v_configured,v_access is not null,v_public is not null,v_webhook is not null,v_webhook_url,
    coalesce(v_current.metadata,'{}')||jsonb_strip_nulls(jsonb_build_object('merchantId',v_merchant,'applicationId',v_app,'notes',v_notes)),
    clock_timestamp(),v_test_status,case when v_configured then 'Conexão validada com o Mercado Pago.' else 'Credenciais salvas parcialmente.' end,v_version)
  on conflict(provider_code,environment) do update set label=excluded.label,configured=excluded.configured,
    access_token_configured=excluded.access_token_configured,public_key_configured=excluded.public_key_configured,
    webhook_secret_configured=excluded.webhook_secret_configured,webhook_url=excluded.webhook_url,metadata=excluded.metadata,
    last_test_at=excluded.last_test_at,last_test_status=excluded.last_test_status,last_test_message=excluded.last_test_message,
    updated_at=excluded.updated_at returning * into v_saved;
  if cardinality(v_fields)>0 then
    insert into public.mercado_pago_credential_changes(credential_id,environment,actor_id,changed_fields,previous_version,new_version)
      values(v_saved.id,p_environment,p_actor_id,v_fields,v_current.updated_at,v_version);
  end if;
  return to_jsonb(v_saved);
end;
$function$;

create function public.mercado_pago_save_card_route(
  p_environment text,p_modalidade text,p_credential_id uuid,p_expected_updated_at timestamptz,p_enabled boolean,p_notes text
)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare
  v_route public.payment_gateway_routes%rowtype;
  v_credential public.payment_gateway_credentials%rowtype;
begin
  perform internal_contas.ead_assert_service_role();
  if p_environment is null or p_environment not in ('sandbox','production') or p_modalidade is null
    or p_modalidade not in ('EAD','TECNICO','LIVRE','ESPECIALIZACAO') or p_enabled is null then
    raise exception 'Rota de cartão Mercado Pago inválida.' using errcode='PT409';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('mercado_pago_credentials:'||p_environment,0));
  if p_credential_id is not null then
    select * into v_credential from public.payment_gateway_credentials where id=p_credential_id
      and provider_code='mercado_pago' and environment=p_environment for share;
    if not found then raise exception 'Credencial Mercado Pago do ambiente indisponível.' using errcode='PT409'; end if;
  end if;
  if p_enabled and (v_credential.id is null or v_credential.updated_at is distinct from p_expected_updated_at
    or not v_credential.configured or v_credential.last_test_status is distinct from 'OK'
    or not v_credential.access_token_configured or not v_credential.public_key_configured
    or not v_credential.webhook_secret_configured) then
    raise exception 'A credencial mudou durante a ativação. Reabra a configuração.' using errcode='PT409';
  end if;
  insert into public.payment_gateway_routes(modalidade,payment_method,environment,provider_code,credential_id,enabled,notes)
    values(p_modalidade,'CREDIT_CARD',p_environment,'mercado_pago',p_credential_id,p_enabled,p_notes)
  on conflict(modalidade,payment_method,environment) do update set provider_code=excluded.provider_code,
    credential_id=excluded.credential_id,enabled=excluded.enabled,notes=excluded.notes,updated_at=clock_timestamp()
  returning * into v_route;
  return to_jsonb(v_route);
end;
$function$;

revoke all on function public.mercado_pago_save_credentials(text,uuid,timestamptz,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.mercado_pago_save_card_route(text,text,uuid,timestamptz,boolean,text) from public,anon,authenticated;
grant execute on function public.mercado_pago_save_credentials(text,uuid,timestamptz,uuid,jsonb) to service_role;
grant execute on function public.mercado_pago_save_card_route(text,text,uuid,timestamptz,boolean,text) to service_role;

commit;
