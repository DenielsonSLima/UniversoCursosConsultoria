-- A checkout classified as ambiguous by the old catch may have failed before
-- Banese assigned any identity. Only this audited, one-time claim may rearm it.
create table internal_contas.ead_banese_local_failure_claims (
  receivable_id uuid primary key references public.contas_receber(id),
  attempt_id uuid not null unique references public.ead_checkout_attempts(id),
  claimed_at timestamptz not null,
  claim_transaction bigint not null,
  new_token_digest bytea not null,
  prior_updated_at timestamptz not null,
  prior_error_code text not null check (prior_error_code = 'PRE_POST_ADDRESS_VALIDATION')
);
alter table internal_contas.ead_banese_local_failure_claims enable row level security;
revoke all on internal_contas.ead_banese_local_failure_claims from public, anon, authenticated, service_role;

create function internal_contas.ead_banese_local_failure_transition(
  old_row public.contas_receber, new_row public.contas_receber
) returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(auth.role() = 'service_role', false)
    and old_row.gateway_submission_channel = 'API'
    and old_row.gateway_submission_status = 'API_AMBIGUOUS'
    and new_row.gateway_submission_channel is null
    and new_row.gateway_submission_status is null
    and new_row.gateway_last_error is null
    and new_row.gateway_creation_token is distinct from old_row.gateway_creation_token
    and (to_jsonb(old_row) - array['updated_at','gateway_submission_channel','gateway_submission_status','gateway_last_error','gateway_creation_token'])
        = (to_jsonb(new_row) - array['updated_at','gateway_submission_channel','gateway_submission_status','gateway_last_error','gateway_creation_token'])
    and exists (
      select 1 from internal_contas.ead_banese_local_failure_claims k
      where k.receivable_id = old_row.id and k.attempt_id = old_row.ead_checkout_attempt_id
        and k.prior_updated_at = old_row.updated_at
        and k.claim_transaction = pg_catalog.txid_current()
        and k.new_token_digest = extensions.digest(new_row.gateway_creation_token::text, 'sha256')
    );
$$;
revoke all on function internal_contas.ead_banese_local_failure_transition(public.contas_receber,public.contas_receber) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.enforce_receivable_gateway_submission_fence()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_reset_fields text[] := array[
    'gateway_payment_id', 'gateway_customer_id', 'gateway_payment_link_id',
    'gateway_installment_id', 'gateway_status', 'gateway_invoice_url',
    'gateway_bank_slip_url', 'gateway_pix_payload',
    'gateway_pix_encoded_image', 'gateway_transaction_receipt_url',
    'gateway_fee_value', 'gateway_net_value', 'gateway_synced_at',
    'gateway_last_error', 'gateway_boleto_linha_digitavel',
    'gateway_boleto_codigo_barras', 'gateway_boleto_nosso_numero',
    'gateway_boleto_issued_at', 'gateway_financial_terms_confirmed_at',
    'gateway_creation_token', 'gateway_submission_channel',
    'gateway_submission_status', 'gateway_cnab_file_id'
  ];
begin
  if internal_contas.ead_banese_local_failure_transition(old,new) then return new; end if;
  if internal_academic.service_fee_replacement_reset_valid(old,new) then return new; end if;
  if internal_academic.rejected_fee_reset_transition_valid(old,new) then return new; end if;
  if internal_financial_correction.reset_transition_valid(old,new) then return new; end if;
  if internal_academic.technical_manual_due_date_correction_bypass_valid(old.id)
    and old.gateway_submission_channel = 'API'
    and old.gateway_submission_status = 'API_REGISTERED'
    and old.data_vencimento = date '2027-10-15'
    and new.data_vencimento = date '2026-10-15'
    and new.gateway_submission_channel is null
    and new.gateway_submission_status is null
    and new.gateway_cnab_file_id is null
    and new.gateway_creation_token is null
    and new.gateway_status is null
    and new.gateway_payment_id is null
    and new.gateway_customer_id is null
    and new.gateway_payment_link_id is null
    and new.gateway_installment_id is null
    and new.gateway_invoice_url is null
    and new.gateway_bank_slip_url is null
    and new.gateway_transaction_receipt_url is null
    and new.gateway_fee_value is null
    and new.gateway_net_value is null
    and new.gateway_synced_at is null
    and new.gateway_last_error is null
    and new.gateway_boleto_nosso_numero is null
    and new.gateway_boleto_issued_at is null
    and new.gateway_boleto_linha_digitavel is null
    and new.gateway_boleto_codigo_barras is null
    and new.gateway_pix_payload is null
    and new.gateway_pix_encoded_image is null
    and new.gateway_financial_terms_confirmed_at is null
    and new.gateway_financial_terms =
      internal_academic.technical_manual_banese_expected_terms(new)
    and new.updated_at > old.updated_at
    and to_jsonb(new) - (
      v_reset_fields || array[
        'updated_at', 'data_vencimento', 'gateway_financial_terms'
      ]) is not distinct from to_jsonb(old) - (
      v_reset_fields || array[
        'updated_at', 'data_vencimento', 'gateway_financial_terms'
      ])
  then
    return new;
  end if;
  if internal_academic.technical_manual_banese_reissue_bypass_valid(old.id)
    and old.gateway_submission_channel = 'API'
    and old.gateway_submission_status = 'API_REVIEW'
    and new.gateway_submission_channel is null
    and new.gateway_submission_status is null
    and new.gateway_cnab_file_id is null
    and new.gateway_creation_token is null
    and new.gateway_status is null
    and new.gateway_payment_id is null
    and new.gateway_customer_id is null
    and new.gateway_payment_link_id is null
    and new.gateway_installment_id is null
    and new.gateway_invoice_url is null
    and new.gateway_bank_slip_url is null
    and new.gateway_transaction_receipt_url is null
    and new.gateway_fee_value is null
    and new.gateway_net_value is null
    and new.gateway_synced_at is null
    and new.gateway_last_error is null
    and new.gateway_boleto_nosso_numero is null
    and new.gateway_boleto_issued_at is null
    and new.gateway_boleto_linha_digitavel is null
    and new.gateway_boleto_codigo_barras is null
    and new.gateway_pix_payload is null
    and new.gateway_pix_encoded_image is null
    and new.gateway_financial_terms_confirmed_at is null
    and new.gateway_financial_terms is not distinct from old.gateway_financial_terms
    and new.updated_at > old.updated_at
    and to_jsonb(new) - (v_reset_fields || array['updated_at'])
      is not distinct from
      to_jsonb(old) - (v_reset_fields || array['updated_at'])
  then
    return new;
  end if;
  if public.banese_ead_replacement_bypass_valid(old.id)
    and new.gateway_payment_id is null
    and new.gateway_payment_link_id is null
    and new.gateway_submission_channel is null
    and new.gateway_submission_status is null
    and new.gateway_cnab_file_id is null
    and new.gateway_financial_terms is null
    and new.gateway_financial_terms_confirmed_at is null
    and new.gateway_boleto_issued_at is null
    and new.gateway_boleto_linha_digitavel is null
    and new.gateway_boleto_codigo_barras is null
    and new.gateway_invoice_url is null and new.gateway_bank_slip_url is null
  then
    return new;
  end if;
  if old.gateway_submission_channel is null
    and new.gateway_submission_channel is null
    and old.gateway_submission_status is null
    and new.gateway_submission_status is null
    and new.gateway_cnab_file_id is null
    and new.gateway_provider = 'banese_card'
    and (new.gateway_boleto_issued_at is not null
      or new.gateway_payment_id is not null
      or new.gateway_payment_link_id is not null
      or new.gateway_boleto_linha_digitavel is not null
      or new.gateway_boleto_codigo_barras is not null
      or new.gateway_invoice_url is not null
      or new.gateway_bank_slip_url is not null)
  then
    new.gateway_submission_channel := 'API';
    new.gateway_submission_status := 'API_REGISTERED';
  end if;
  if internal_contas.mercado_pago_direct_release_transition(old,new) then return new; end if;
  if old.gateway_submission_channel is not null
    and new.gateway_submission_channel is distinct from
      old.gateway_submission_channel
  then
    raise exception
      'O canal de registro externo do titulo nao pode ser trocado depois do claim.'
      using errcode = '23514';
  end if;
  if old.gateway_cnab_file_id is not null
    and new.gateway_cnab_file_id is distinct from old.gateway_cnab_file_id
  then
    raise exception 'A remessa CNAB vinculada ao titulo e imutavel.'
      using errcode = '23514';
  end if;
  if old.gateway_submission_channel = 'CNAB' and (
    new.gateway_financial_terms is distinct from old.gateway_financial_terms
    or new.gateway_financial_terms_confirmed_at is distinct from
      old.gateway_financial_terms_confirmed_at)
  then
    raise exception 'O snapshot financeiro da remessa CNAB e imutavel.'
      using errcode = '23514';
  end if;
  if old.gateway_submission_status is not null
    and new.gateway_submission_status is distinct from
      old.gateway_submission_status
    and not coalesce(case old.gateway_submission_status
      when 'API_AMBIGUOUS' then new.gateway_submission_status in
        ('API_REGISTERED', 'API_REVIEW')
      when 'API_REGISTERED' then false
      when 'API_REVIEW' then
        (
          coalesce(auth.role(), '') = 'service_role'
          or session_user in ('postgres', 'supabase_admin', 'service_role')
        )
        and new.gateway_submission_status = 'API_AMBIGUOUS'
        and current_setting(
          'app.technical_manual_cycle_review_reopen_receivable_id', true
        ) = old.id::text
        and old.gateway_submission_channel = 'API'
        and new.gateway_submission_channel = 'API'
        and new.gateway_creation_token is not distinct from
          old.gateway_creation_token
        and new.gateway_boleto_nosso_numero is not distinct from
          old.gateway_boleto_nosso_numero
      when 'CNAB_GENERATED' then new.gateway_submission_status in
        ('CNAB_SENT', 'CNAB_REGISTERED', 'CNAB_REJECTED')
      when 'CNAB_SENT' then new.gateway_submission_status in
        ('CNAB_REGISTERED', 'CNAB_REJECTED')
      when 'CNAB_REGISTERED' then new.gateway_submission_status =
        'CNAB_REJECTED'
      when 'CNAB_REJECTED' then new.gateway_submission_status =
        'CNAB_REGISTERED'
      else false end, false)
  then
    raise exception
      'Transicao invalida no fencing de registro externo do titulo.'
      using errcode = '23514';
  end if;
  return new;
end;
$function$;

create function public.ead_claim_banese_pre_post_address_failure(
  p_receivable_id uuid, p_attempt_id uuid, p_aluno_id uuid, p_updated_at timestamptz,
  p_environment text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  a public.ead_checkout_attempts%rowtype;
  c public.contas_receber%rowtype;
  p public.parceiros%rowtype;
  i public.inscricoes_online%rowtype;
  m uuid;
  token uuid;
  claimed_at timestamptz := pg_catalog.clock_timestamp();
begin
  perform internal_contas.ead_assert_service_role();
  select x.matricula_id into m from public.ead_checkout_attempts x
    where x.id=p_attempt_id and x.aluno_id=p_aluno_id and x.receivable_id=p_receivable_id;
  if m is null then return null; end if;

  perform 1 from public.matriculas where id=m for update;
  select * into a from public.ead_checkout_attempts where id=p_attempt_id for update;
  select * into c from public.contas_receber where id=p_receivable_id for update;
  select * into p from public.parceiros where id=p_aluno_id for share;
  select * into i from public.inscricoes_online where id=a.inscription_id for share;

  if a.receivable_id is distinct from p_receivable_id or a.aluno_id is distinct from p_aluno_id
    or a.matricula_id is distinct from m or a.state is distinct from 'RESERVED'
    or a.is_current is distinct from true or a.transaction_id is not null or a.paid_at is not null
    or c.ead_checkout_attempt_id is distinct from p_attempt_id or c.matricula_id is distinct from m
    or c.cliente_id is distinct from p_aluno_id or c.updated_at is distinct from p_updated_at
    or c.status is distinct from 'PENDENTE' or c.origem_pagamento is distinct from 'GATEWAY_EAD'
    or c.gateway_provider is distinct from 'banese_card' or c.gateway_payment_method is distinct from 'BOLETO'
    or c.gateway_environment is distinct from p_environment or p_environment not in ('sandbox','production')
    or c.gateway_status is distinct from 'CREATING' or c.gateway_creation_token is null
    or c.gateway_submission_channel is distinct from 'API' or c.gateway_submission_status is distinct from 'API_AMBIGUOUS'
    or c.gateway_last_error is distinct from 'Boleto Banese requer endereco, CEP, bairro, cidade e UF completos do pagador.'
    or c.data_vencimento < internal_contas.ead_expiration_today()
    or c.gateway_boleto_nosso_numero is not null or c.gateway_boleto_convenio is not null
    or c.gateway_boleto_agencia is not null or c.gateway_boleto_issued_at is not null
    or c.gateway_boleto_codigo_barras is not null or c.gateway_boleto_linha_digitavel is not null
    or c.gateway_cnab_file_id is not null or c.gateway_financial_terms_confirmed_at is not null
    or c.gateway_payment_id is not null or c.gateway_payment_link_id is not null
    or c.gateway_invoice_url is not null or c.gateway_bank_slip_url is not null
    or c.gateway_pix_payload is not null or c.gateway_pix_encoded_image is not null
    or c.asaas_payment_id is not null or c.asaas_payment_link_id is not null
    or c.gateway_settlement_recorded_at is not null or c.manual_settlement_id is not null
    or c.data_pagamento is not null or coalesce(c.valor_pago,0) <> 0
    or i.receivable_id is distinct from c.id or i.ead_checkout_attempt_id is distinct from a.id
    or i.gateway_payment_id is not null or i.gateway_payment_link_id is not null
    or i.asaas_payment_id is not null or i.asaas_payment_link_id is not null
    or not internal_contas.ead_checkout_can_expire(c.id)
    or upper(p.status) is distinct from 'ATIVO' or upper(p.tipo) is distinct from 'ALUNO'
    or coalesce(btrim(p.nome),'') = '' or length(regexp_replace(coalesce(p.cpf_cnpj,''),'[^0-9]','','g')) not in (11,14)
    or coalesce(btrim(p.endereco),'') = '' or length(regexp_replace(coalesce(p.cep,''),'[^0-9]','','g')) <> 8
    or coalesce(btrim(p.bairro),'') = '' or coalesce(btrim(p.cidade),'') = '' or coalesce(btrim(p.uf),'') !~ '^[A-Za-z]{2}$'
    or exists (select 1 from public.payment_gateway_transactions tx where tx.receivable_id=c.id or tx.inscricao_online_id=i.id)
    or exists (select 1 from public.banese_boleto_collision_audit b where b.receivable_id=c.id)
    or exists (select 1 from public.banese_boleto_recovery_targets b where b.receivable_id=c.id)
    or exists (select 1 from public.banese_cancellation_outbox b where b.receivable_id=c.id)
    or exists (select 1 from public.banese_ead_checkout_expiration_jobs b where b.receivable_id=c.id)
    or exists (select 1 from public.ead_payment_reviews v where v.attempt_id=a.id and v.reason <> 'CHECKOUT_CREATION_UNCERTAIN')
  then return null;
  end if;

  token := pg_catalog.gen_random_uuid();
  insert into internal_contas.ead_banese_local_failure_claims (
    receivable_id, attempt_id, claimed_at, claim_transaction, new_token_digest, prior_updated_at, prior_error_code
  ) values (
    c.id, a.id, claimed_at, pg_catalog.txid_current(), extensions.digest(token::text,'sha256'), c.updated_at, 'PRE_POST_ADDRESS_VALIDATION'
  ) on conflict do nothing;
  if not found then return null; end if;

  update public.contas_receber
  set gateway_creation_token=token, gateway_last_error=null, gateway_submission_channel=null,
      gateway_submission_status=null, updated_at=claimed_at
  where id=c.id and updated_at=p_updated_at
  returning * into strict c;

  return jsonb_build_object('action','CREATE','attemptId',a.id,'matriculaId',a.matricula_id,
    'receivableId',c.id,'inscricaoId',a.inscription_id,'creationToken',token,'receivable',to_jsonb(c));
end;
$$;
revoke all on function public.ead_claim_banese_pre_post_address_failure(uuid,uuid,uuid,timestamptz,text)
  from public, anon, authenticated;
grant execute on function public.ead_claim_banese_pre_post_address_failure(uuid,uuid,uuid,timestamptz,text)
  to service_role;

-- A successful normal bind is the only event that closes the old local review.
-- A timeout/negative response keeps the old review open for reconciliation.
create function internal_contas.ead_close_recovered_local_address_review()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.state='OPEN' and new.transaction_id is not null
    and (old.state is distinct from new.state or old.transaction_id is distinct from new.transaction_id)
    and exists (
      select 1 from internal_contas.ead_banese_local_failure_claims k
      join public.contas_receber c on c.id=k.receivable_id
      join public.payment_gateway_transactions t on t.id=new.transaction_id and t.receivable_id=c.id
      where k.attempt_id=new.id and k.receivable_id=new.receivable_id
        and c.gateway_submission_status='API_REGISTERED'
        and c.gateway_boleto_issued_at is not null and c.gateway_creation_token is null
        and c.gateway_payment_id=t.remote_payment_id and t.provider_code='banese_card'
        and t.payment_method='BOLETO' and t.environment=c.gateway_environment
    )
  then
    update public.ead_payment_reviews
    set state='RESOLVED', resolution_action='PRE_POST_ADDRESS_VALIDATION_RECOVERED',
      resolved_at=pg_catalog.clock_timestamp(),updated_at=pg_catalog.clock_timestamp()
    where attempt_id=new.id and receivable_id=new.receivable_id
      and reason='CHECKOUT_CREATION_UNCERTAIN' and state='OPEN' and other_attempt_id is null;
  end if;
  return new;
end;
$$;
revoke all on function internal_contas.ead_close_recovered_local_address_review() from public, anon, authenticated, service_role;
create trigger ead_close_recovered_local_address_review
after update of state, transaction_id on public.ead_checkout_attempts
for each row execute function internal_contas.ead_close_recovered_local_address_review();
