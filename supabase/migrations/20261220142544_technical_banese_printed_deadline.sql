begin;
set local lock_timeout='5s';

-- One irreversible intent per original title. No raw bank or payer data in this journal.
create table internal_academic.technical_printed_deadlines (
  receivable_id uuid primary key references public.contas_receber(id),
  transaction_id uuid not null unique references public.payment_gateway_transactions(id),
  operation_id uuid not null unique,
  fingerprint text not null check(length(fingerprint)=64),
  previous_limit date not null,
  desired_limit date not null check(desired_limit=previous_limit+30),
  state text not null default 'INTENT' check(state in ('INTENT','AMBIGUOUS','REVIEW','CONFIRMED')),
  intent_at timestamptz not null default clock_timestamp(),
  checked_at timestamptz,
  confirmed_at timestamptz,
  check((state='CONFIRMED')=(confirmed_at is not null))
);
revoke all on internal_academic.technical_printed_deadlines from public,anon,authenticated,service_role;
alter table internal_academic.technical_printed_deadlines enable row level security;

create function internal_academic.technical_deadline_worker()
returns void language plpgsql security invoker set search_path='' as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'DEADLINE_WORKER_ONLY' using errcode='42501';
  end if;
end $$;

-- Always reload the native/issued pair under a row lock for the pre-PUT CAS.
-- A successful preview grants no rights to change a title with a different snapshot.
create function public.inspect_printed_technical_deadline(
  p_id uuid, p_verify boolean default false, p_operation uuid default null, p_expected text default null
) returns jsonb language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare
  r public.contas_receber%rowtype;
  t public.payment_gateway_transactions%rowtype;
  job internal_academic.technical_printed_deadlines%rowtype;
  payer text;
  metadata_values jsonb;
  account_number text;
  title jsonb;
  signature text;
  ledger_signature text;
  today date := (clock_timestamp() at time zone 'America/Maceio')::date;
begin
  perform internal_academic.technical_deadline_worker();
  if p_verify is null or (p_expected is null)<>(p_operation is null)
    or (p_verify and p_expected is not null) then raise exception 'DEADLINE_INVALID_INPUT'; end if;
  select * into strict r from public.contas_receber where id=p_id for update;
  select * into strict t from public.payment_gateway_transactions where receivable_id=p_id for update;
  select * into job from internal_academic.technical_printed_deadlines where receivable_id=p_id for update;
  if (p_verify and job.operation_id is null) or (not p_verify and job.operation_id is not null)
    or (p_verify and job.transaction_id<>t.id)
    or r.tipo_lancamento not in ('MATRICULA','REMATRICULA','PARCELA')
    or r.gateway_last_error is not null or t.last_error is not null
    or r.gateway_creation_token is not null or r.renegotiation_agreement_id is not null
    or r.regra_financeira_dependencia_snapshot is not null
    or internal_academic.technical_manual_banese_receivable_complete(r) is not true
    or t.raw_payload ? 'importSource'
    or t.raw_payload#>>'{request,QuantidadeDiasBaixaDevolucao}' is distinct from '30'
    or not exists (
      select 1 from internal_academic.technical_manual_cycle_runs u
      join internal_academic.technical_manual_receivable_issuance_authorizations a
        on a.receivable_id=r.id and a.matricula_id=u.matricula_id and a.cycle_number=u.cycle_number
      join public.matriculas m on m.id=u.matricula_id and m.aluno_id=r.cliente_id
      join public.turmas cl on cl.id=m.turma_id and cl.polo_id=r.polo_id
      join public.cursos c on c.id=cl.curso_id and c.modalidade='TECNICO'
      where u.matricula_id=r.matricula_id and u.turma_id=r.turma_id and u.turma_id=m.turma_id
        and u.state='LOCAL_CREATED' and r.id=any(u.receivable_ids)
        and u.request_id::text=t.raw_payload#>>'{manualCycleIssuance,cycleRequestId}'
        and u.cycle_number::text=t.raw_payload#>>'{manualCycleIssuance,cycleNumber}'
        and u.cycle_number::text=r.regra_financeira_tecnica_snapshot#>>'{cicloManual,cicloNumero}'
        and u.request_id::text=r.regra_financeira_tecnica_snapshot#>>'{cicloManual,requestId}'
        and a.turma_id=u.turma_id
        and a.first_claimed_at is not null and a.request_id::text=t.raw_payload#>>'{manualCycleIssuance,authorizationRequestId}'
    )
    or exists(select 1 from internal_proesc.obligation_links where receivable_id=p_id)
    or exists(select 1 from public.receivable_manual_settlements where receivable_id=p_id
        and state in ('STARTED','REVIEW_REQUIRED','REMOTE_CANCELED_LOCAL_PENDING','COMPLETED'))
    or exists(select 1 from internal_receivable_payments.attempts where receivable_id=p_id and state<>'COMPLETE')
    or exists(select 1 from public.financial_payment_events where source_kind='RECEIVABLE' and source_id=p_id)
    or exists(select 1 from public.receivable_renegotiation_source_items where receivable_id=p_id and released_at is null)
    or exists(select 1 from public.banese_cancellation_outbox where receivable_id=p_id)
    or exists(select 1 from internal_academic.technical_manual_banese_reissue_jobs where receivable_id=p_id)
    or not exists(select 1 from public.banese_reconciliation_queue q where q.receivable_id=p_id
        and q.modality='TECNICO' and q.state='READY' and q.lease_run_id is null)
    or t.raw_payload#>>'{reconciliation,CodigoSituacaoBoleto}' is distinct from '2'
    or t.raw_payload->'payments' is distinct from '[]'::jsonb
    or (not p_verify and (today>r.data_vencimento+30
      or left(t.raw_payload#>>'{reconciliation,DataLimitePagamento}',10) is distinct from (r.data_vencimento+30)::text))
  then raise exception 'DEADLINE_REVIEW_REQUIRED'; end if;

  select regexp_replace(cpf_cnpj,'[^0-9]','','g') into strict payer from public.parceiros where id=r.cliente_id;
  select metadata into strict metadata_values from public.payment_gateway_credentials
    where provider_code='banese_card' and environment='production';
  account_number:=regexp_replace(coalesce(nullif(metadata_values->>'baneseConta',''),
    metadata_values->>'baneseContaDisplay'),'[^0-9]','','g');
  if coalesce(payer,'')!~'^([0-9]{11}|[0-9]{14})$' or coalesce(account_number,'')!~'^[0-9]{9}$'
    or coalesce(r.gateway_boleto_agencia,'')!~'^[0-9]{3}$'
    or coalesce(r.gateway_boleto_convenio,'')!~'^[0-9]+$'
    or regexp_replace(metadata_values->>'baneseAgencia','[^0-9]','','g') is distinct from r.gateway_boleto_agencia
    or regexp_replace(coalesce(metadata_values->>'baneseBoletoConvenio',metadata_values->>'baneseConvenio'),
      '[^0-9]','','g') is distinct from r.gateway_boleto_convenio then raise exception 'DEADLINE_IDENTITY'; end if;
  title:=jsonb_build_object('receivableId',r.id,'amount',r.valor,'dueDate',r.data_vencimento,
    'payerDocument',payer,'convenio',r.gateway_boleto_convenio,'nossoNumero',r.gateway_payment_id,
    'agency',r.gateway_boleto_agencia,'account',account_number,'digitableLine',r.gateway_boleto_linha_digitavel,
    'barcode',r.gateway_boleto_codigo_barras,'pixPayload',r.gateway_pix_payload,'financialTerms',r.gateway_financial_terms);
  signature:=encode(extensions.digest(jsonb_build_array(title,t.id,r.polo_id,r.gateway_issuer_polo_id,
    r.cliente_id,r.matricula_id,r.turma_id,r.gateway_pix_encoded_image)::text,'sha256'),'hex');
  if p_verify and job.fingerprint is distinct from signature then raise exception 'DEADLINE_CHANGED'; end if;
  ledger_signature:=encode(extensions.digest(jsonb_build_array(signature,r.updated_at,t.updated_at)::text,'sha256'),'hex');
  if p_operation is not null then
    if p_expected is distinct from ledger_signature then raise exception 'DEADLINE_PREVIEW_CHANGED'; end if;
    insert into internal_academic.technical_printed_deadlines
      (receivable_id,transaction_id,operation_id,fingerprint,previous_limit,desired_limit)
    values (r.id,t.id,p_operation,signature,r.data_vencimento+30,r.data_vencimento+60);
    return '{"reserved":true}'::jsonb;
  end if;
  return jsonb_build_object('title',title,'fingerprint',ledger_signature,'operationId',job.operation_id,
    'state',job.state);
end $$;

create function public.finish_printed_technical_deadline(
  p_id uuid,p_operation uuid,p_state text,p_limit date
) returns void language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare j internal_academic.technical_printed_deadlines%rowtype;
begin
  perform internal_academic.technical_deadline_worker();
  if p_state is null or p_state not in ('CONFIRMED','REVIEW','AMBIGUOUS') then raise exception 'INVALID_STATE'; end if;
  -- Revalidate binding on confirmation. Failures after the intent never permit a second PUT.
  if p_state='CONFIRMED' then perform public.inspect_printed_technical_deadline(p_id,true); end if;
  select * into strict j from internal_academic.technical_printed_deadlines
    where receivable_id=p_id and operation_id=p_operation for update;
  if j.state='CONFIRMED' then return; end if;
  if p_state='CONFIRMED' and p_limit is distinct from j.desired_limit then raise exception 'DEADLINE_UNCONFIRMED'; end if;
  update internal_academic.technical_printed_deadlines set state=p_state, checked_at=clock_timestamp(),
    confirmed_at=case when p_state='CONFIRMED' then clock_timestamp() end where receivable_id=p_id;
end $$;

revoke all on function internal_academic.technical_deadline_worker(),
  public.inspect_printed_technical_deadline(uuid,boolean,uuid,text),
  public.finish_printed_technical_deadline(uuid,uuid,text,date) from public,anon,authenticated;
grant execute on function public.inspect_printed_technical_deadline(uuid,boolean,uuid,text),
  public.finish_printed_technical_deadline(uuid,uuid,text,date) to service_role;
commit;
