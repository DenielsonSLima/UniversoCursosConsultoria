-- The catalog projects eligibility; the service claim checks it again under
-- the existing locks and validates the saved payer before issuing a new token.
create function internal_contas.ead_can_resume_local_address_failure(
  a public.ead_checkout_attempts,
  c public.contas_receber
) returns boolean language sql stable set search_path = '' as $$
  select coalesce(
    a.state = 'RESERVED' and a.is_current and a.transaction_id is null and a.paid_at is null
    and a.receivable_id = c.id and c.ead_checkout_attempt_id = a.id
    and a.matricula_id = c.matricula_id and a.aluno_id = c.cliente_id
    and a.turma_id = c.turma_id and c.status = 'PENDENTE' and c.origem_pagamento = 'GATEWAY_EAD'
    and c.gateway_provider = 'banese_card' and c.gateway_payment_method = 'BOLETO'
    and c.gateway_environment in ('production','sandbox') and c.gateway_status = 'CREATING'
    and c.gateway_creation_token is not null and c.gateway_submission_channel = 'API'
    and c.gateway_submission_status = 'API_AMBIGUOUS'
    and c.gateway_last_error = 'Boleto Banese requer endereco, CEP, bairro, cidade e UF completos do pagador.'
    and c.data_vencimento >= internal_contas.ead_expiration_today()
    and c.gateway_boleto_nosso_numero is null and c.gateway_boleto_convenio is null
    and c.gateway_boleto_agencia is null and c.gateway_boleto_issued_at is null
    and c.gateway_boleto_codigo_barras is null and c.gateway_boleto_linha_digitavel is null
    and c.gateway_cnab_file_id is null and c.gateway_financial_terms_confirmed_at is null
    and c.gateway_payment_id is null and c.gateway_payment_link_id is null
    and c.gateway_invoice_url is null and c.gateway_bank_slip_url is null
    and c.gateway_pix_payload is null and c.gateway_pix_encoded_image is null
    and c.asaas_payment_id is null and c.asaas_payment_link_id is null
    and c.gateway_settlement_recorded_at is null and c.manual_settlement_id is null
    and c.data_pagamento is null and coalesce(c.valor_pago,0) = 0
    and exists (select 1 from public.inscricoes_online i where i.id = a.inscription_id
      and i.receivable_id = c.id and i.ead_checkout_attempt_id = a.id
      and i.gateway_payment_id is null and i.gateway_payment_link_id is null
      and i.asaas_payment_id is null and i.asaas_payment_link_id is null)
    and internal_contas.ead_checkout_can_expire(c.id)
    and not exists (select 1 from internal_contas.ead_banese_local_failure_claims k
      where k.receivable_id = c.id or k.attempt_id = a.id)
    and not exists (select 1 from public.payment_gateway_transactions t
      where t.receivable_id = c.id or t.inscricao_online_id = a.inscription_id)
    and not exists (select 1 from public.banese_boleto_collision_audit b where b.receivable_id = c.id)
    and not exists (select 1 from public.banese_boleto_recovery_targets b where b.receivable_id = c.id)
    and not exists (select 1 from public.banese_cancellation_outbox b where b.receivable_id = c.id)
    and not exists (select 1 from public.banese_ead_checkout_expiration_jobs b where b.receivable_id = c.id)
    and not exists (select 1 from public.ead_payment_reviews r
      where (r.attempt_id = a.id or r.other_attempt_id = a.id or r.receivable_id = c.id)
        and (r.reason is distinct from 'CHECKOUT_CREATION_UNCERTAIN' or r.other_attempt_id is not null
          or r.attempt_id is distinct from a.id or r.receivable_id is distinct from c.id)),
    false
  )
$$;
revoke all on function internal_contas.ead_can_resume_local_address_failure(public.ead_checkout_attempts,public.contas_receber)
  from public, anon, authenticated, service_role;

create or replace function public.ead_claim_banese_pre_post_address_failure(
  p_receivable_id uuid, p_attempt_id uuid, p_aluno_id uuid, p_updated_at timestamptz,
  p_environment text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  a public.ead_checkout_attempts%rowtype;
  c public.contas_receber%rowtype;
  p public.parceiros%rowtype;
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
  perform 1 from public.inscricoes_online where id=a.inscription_id for share;

  if a.receivable_id is distinct from p_receivable_id or a.aluno_id is distinct from p_aluno_id
    or a.matricula_id is distinct from m or c.ead_checkout_attempt_id is distinct from p_attempt_id
    or c.updated_at is distinct from p_updated_at or c.gateway_environment is distinct from p_environment
    or not internal_contas.ead_can_resume_local_address_failure(a,c)
    or upper(p.status) is distinct from 'ATIVO' or upper(p.tipo) is distinct from 'ALUNO'
    or coalesce(btrim(p.nome),'') = '' or length(regexp_replace(coalesce(p.cpf_cnpj,''),'[^0-9]','','g')) not in (11,14)
    or coalesce(btrim(p.endereco),'') = '' or length(regexp_replace(coalesce(p.cep,''),'[^0-9]','','g')) <> 8
    or coalesce(btrim(p.bairro),'') = '' or coalesce(btrim(p.cidade),'') = '' or coalesce(btrim(p.uf),'') !~ '^[A-Za-z]{2}$'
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

create or replace function public.ead_get_student_checkout_states(p_aluno_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
  if coalesce((select auth.role()),'')<>'service_role' and public.current_aluno_id() is distinct from p_aluno_id then
    raise exception 'Compra de outro aluno não autorizada.' using errcode='42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('matriculaId',a.matricula_id,'cursoId',a.curso_id,
    'turmaId',a.turma_id,'poloId',c.polo_id,'attemptId',a.id,'receivableId',c.id,'inscricaoId',a.inscription_id,
    'attemptState',a.state,'isCurrent',a.is_current,'hasAccess',m.status in ('ATIVO','CONCLUIDO'),
    'canResumeAfterAddress',case when a.state='RESERVED' and c.gateway_submission_status='API_AMBIGUOUS'
      then internal_contas.ead_can_resume_local_address_failure(a,c) else false end,
    'canRebuy',a.state='EXPIRED' and not exists(select 1 from public.contas_receber paid
      where paid.matricula_id=a.matricula_id and paid.status='PAGO')
      and m.status in ('PENDENTE','AGUARDANDO_PAGAMENTO','AGUARDANDO_CONFIRMACAO'),
    'canPay',a.state='OPEN' and c.status='PENDENTE' and c.data_vencimento>=internal_contas.ead_expiration_today()
      and c.gateway_status in ('PENDING','REGISTERED','OVERDUE')
      and c.data_pagamento is null and coalesce(c.valor_pago,0)=0
      and not exists(select 1 from public.payment_gateway_transactions tx where tx.receivable_id=c.id
        and upper(coalesce(tx.remote_status,'')) in ('PAID','RECEIVED','CONFIRMED','APPROVED'))
      and not exists(select 1 from public.inscricoes_online i where i.id=a.inscription_id
        and (i.status='PAGO' or i.pago_em is not null or i.confirmado_em is not null))
      and c.gateway_creation_token is null and c.gateway_payment_id is not null
      and not exists(select 1 from public.banese_ead_checkout_expiration_jobs j where j.receivable_id=c.id
        and j.state in ('PROCESSING','RETRY','REVIEW_REQUIRED')),
    'reviewRequired',exists(select 1 from public.ead_payment_reviews r
      where (r.attempt_id=a.id or r.other_attempt_id=a.id) and r.state='OPEN')) order by a.created_at),'[]'::jsonb)
  into v_result from public.ead_checkout_attempts a join public.contas_receber c on c.id=a.receivable_id
    join public.matriculas m on m.id=a.matricula_id where a.aluno_id=p_aluno_id and a.is_current;
  return v_result;
end; $$;
revoke all on function public.ead_get_student_checkout_states(uuid) from public,anon;
grant execute on function public.ead_get_student_checkout_states(uuid) to authenticated,service_role;
