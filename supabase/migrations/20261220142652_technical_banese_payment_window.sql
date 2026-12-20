begin;
set local lock_timeout='5s';

-- A collectible debt can outlive its payment instrument. Never set a debt status
-- and never use a printed instruction to infer the bank's actual deadline.
create function internal_academic.technical_banese_window(r public.contas_receber)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  payload jsonb;
  synced timestamptz;
  deadline date;
  raw_limit text;
  journal internal_academic.technical_printed_deadlines%rowtype;
  reason text;
  cycle text;
  today date:=(now() at time zone 'America/Maceio')::date;
begin
  if r.gateway_provider is distinct from 'banese_card' or r.gateway_payment_method is distinct from 'BOLETO'
    or r.matricula_id is null or r.tipo_lancamento is null
    or r.tipo_lancamento not in ('PARCELA','MATRICULA','REMATRICULA','RENEGOCIACAO')
    or not exists(select 1 from public.turmas t join public.cursos c on c.id=t.curso_id
      where t.id=r.turma_id and c.modalidade='TECNICO')
  then return '{}'::jsonb; end if;
  cycle:=r.regra_financeira_tecnica_snapshot#>>'{cicloManual,cicloNumero}';
  if r.status in ('PENDENTE','VENCIDO','AGUARDANDO_CONFIRMACAO') and exists(
    select 1 from public.receivable_renegotiation_activation_sources s
    join public.receivable_renegotiation_activation_operations op on op.id=s.operation_id
    where s.receivable_id=r.id and op.state in ('CANCELING_SOURCES','REVIEW_REQUIRED')
  ) then return jsonb_build_object('reason','AGREEMENT_INACTIVE','cycle',cycle); end if;
  if r.tipo_lancamento='RENEGOCIACAO' then
    cycle:='acordo-'||r.renegotiation_agreement_id::text;
    if not exists(select 1 from public.receivable_renegotiation_agreements a
      where a.id=r.renegotiation_agreement_id and a.lifecycle_status='ACTIVE'
        and a.matricula_id=r.matricula_id and a.polo_id=r.polo_id and a.aluno_id=r.cliente_id)
    then return jsonb_build_object('reason','AGREEMENT_INACTIVE','cycle',cycle); end if;
  end if;
  if r.status not in ('PENDENTE','VENCIDO','AGUARDANDO_CONFIRMACAO') or r.data_pagamento is not null then
    reason:='CLOSED';
  elsif upper(coalesce(r.gateway_status,'')) in ('EXPIRED','4') then reason:='EXPIRED';
  elsif upper(coalesce(r.gateway_status,'')) in ('CANCELED','CANCELLED','5') then reason:='CANCELED';
  elsif r.gateway_submission_status='API_REVIEW' or
    (r.gateway_submission_status='API_REGISTERED' or r.tipo_lancamento='RENEGOCIACAO')
    and coalesce(upper(r.gateway_status),'') not in ('2','PENDING','REGISTERED','OPEN','OVERDUE')
  then reason:='REVIEW'; end if;
  if reason is null and (r.gateway_submission_status='API_REGISTERED' or r.tipo_lancamento='RENEGOCIACAO') then
    select t.raw_payload,t.synced_at into strict payload,synced
    from public.payment_gateway_transactions t
    where t.receivable_id=r.id and t.provider_code=r.gateway_provider and t.environment=r.gateway_environment
      and t.bank_slip_our_number=r.gateway_boleto_nosso_numero;
    raw_limit:=coalesce(payload#>>'{reconciliation,DataLimitePagamento}',payload#>>'{reconciliation,dataLimitePagamento}',
      payload#>>'{response,DataLimitePagamento}',payload#>>'{response,dataLimitePagamento}');
    if raw_limit is not null then
      if raw_limit !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}($|T)' then raise exception 'BAD_DEADLINE' using errcode='22007'; end if;
      deadline:=left(raw_limit,10)::date;
    end if;
    select * into journal from internal_academic.technical_printed_deadlines where receivable_id=r.id;
    if found then
      if journal.state<>'CONFIRMED' then reason:='REVIEW';
      elsif synced>journal.confirmed_at and deadline is distinct from journal.desired_limit then reason:='REVIEW';
      else deadline:=journal.desired_limit; end if;
    end if;
    if deadline is not null and deadline<r.data_vencimento then reason:='REVIEW';
    elsif deadline<today then reason:='LIMIT_PASSED';
    elsif deadline is null and payload#>>'{request,QuantidadeDiasBaixaDevolucao}' in ('30','60')
      and today>r.data_vencimento+(payload#>>'{request,QuantidadeDiasBaixaDevolucao}')::integer
    then reason:='REVIEW'; end if;
  end if;
  return jsonb_strip_nulls(jsonb_build_object('reason',reason,'lastPaymentDate',deadline,'cycle',cycle));
exception when no_data_found or too_many_rows or invalid_datetime_format or datetime_field_overflow then
  return '{"reason":"REVIEW"}'::jsonb;
end $$;

create function public.technical_banese_document_windows(p_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare windows jsonb;
begin
  perform internal_academic.technical_deadline_worker();
  if cardinality(p_ids) not between 1 and 300 then raise exception 'INVALID_DOCUMENT_SELECTION'; end if;
  select jsonb_object_agg(r.id::text,internal_academic.technical_banese_window(r))
    into windows from public.contas_receber r where r.id=any(p_ids);
  return coalesce(windows,'{}'::jsonb);
end $$;
revoke all on function internal_academic.technical_banese_window(public.contas_receber),
  public.technical_banese_document_windows(uuid[]) from public,anon,authenticated;
grant execute on function public.technical_banese_document_windows(uuid[]) to service_role;

-- Keep all origin, permission and settlement decisions made by the canonical function.
alter function internal_academic.receivable_operation_capabilities(public.contas_receber)
  rename to receivable_capabilities_before_banese_deadline;
create function internal_academic.receivable_operation_capabilities(p_receivable public.contas_receber)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare caps jsonb; win jsonb;
begin
  caps:=internal_academic.receivable_capabilities_before_banese_deadline(p_receivable);
  if caps->>'sourceSystem' is distinct from 'BANESE' then return caps; end if;
  win:=internal_academic.technical_banese_window(p_receivable);
  if p_receivable.status='PENDENTE' and p_receivable.data_vencimento<(now() at time zone 'America/Maceio')::date
    and p_receivable.matricula_id is not null and p_receivable.tipo_lancamento in ('MATRICULA','PARCELA','REMATRICULA','RENEGOCIACAO')
    and exists(select 1 from public.turmas t join public.cursos c on c.id=t.curso_id
      where t.id=p_receivable.turma_id and c.modalidade='TECNICO')
  then caps:=caps||'{"pastDue":true}'::jsonb; end if;
  if win ? 'reason' then
    caps:=caps||jsonb_build_object('canOpenExisting',false,'canEmit',false,
      'bankDocumentRestriction',win->>'reason');
    if win->>'reason' in ('EXPIRED','CANCELED') then caps:=caps||'{"canCancel":false}'::jsonb; end if;
    if exists(select 1 from internal_academic.technical_printed_deadlines d
        where d.receivable_id=p_receivable.id and d.state<>'CONFIRMED') then
      caps:=caps||'{"canSettle":false,"canCancel":false,"readOnlyReason":"Prazo do boleto em conferência."}'::jsonb;
    end if;
    if win->>'reason'='AGREEMENT_INACTIVE' then
      caps:=caps||'{"canSettle":false,"canCancel":false,"readOnlyReason":"Acordo em ativação."}'::jsonb;
    end if;
  end if;
  return caps;
end $$;
revoke all on function internal_academic.receivable_operation_capabilities(public.contas_receber),
  internal_academic.receivable_capabilities_before_banese_deadline(public.contas_receber) from public,anon,authenticated;
commit;
