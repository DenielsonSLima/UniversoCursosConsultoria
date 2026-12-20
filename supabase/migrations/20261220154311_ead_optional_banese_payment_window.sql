begin;
set local lock_timeout='5s';

-- The due date is already frozen on the receivable. The seventh local
-- calendar day is payable in full, including weekends and year boundaries.
create function internal_contas.ead_optional_last_day(p_due date)
returns date language sql immutable strict set search_path='' as $$
  select p_due + 7;
$$;

-- Shared by the checkout, student projection, back office and document routes.
-- This is a presentation/continuation limit, never a settlement or cancellation.
create function internal_contas.ead_banese_window(r public.contas_receber)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  cutoff date := internal_contas.ead_optional_last_day(r.data_vencimento);
  today date := internal_contas.ead_expiration_today();
  tx public.payment_gateway_transactions%rowtype;
  value text;
  bank_limit date;
  requested text;
  reason text;
begin
  if r.id is null or r.gateway_provider is distinct from 'banese_card'
    or r.gateway_payment_method is distinct from 'BOLETO'
    or r.tipo_lancamento is distinct from 'MATRICULA' or r.matricula_id is null
    or not exists(select 1 from public.turmas t join public.cursos c on c.id=t.curso_id
      where t.id=r.turma_id and c.modalidade='EAD')
    or not (internal_contas.ead_checkout_is_optional(r.id) or exists(
      select 1 from public.ead_checkout_attempts a where a.id=r.ead_checkout_attempt_id
        and a.receivable_id=r.id and a.nature='COMPRA_OPCIONAL'))
  then return '{}'::jsonb; end if;

  -- An enrollment that has already been used is outside the optional
  -- checkout policy. Preserve the existing payment path for that obligation.
  if r.status in ('PENDENTE','VENCIDO') and (
    exists(select 1 from public.matriculas m where m.id=r.matricula_id
      and m.status in ('ATIVO','TRANCADO','CONCLUIDO'))
    or exists(select 1 from public.matricula_movimentacoes h where h.matricula_id=r.matricula_id
      and (h.status_novo in ('ATIVO','TRANCADO','CONCLUIDO') or h.status_anterior in ('ATIVO','TRANCADO','CONCLUIDO')))
    or exists(select 1 from public.ead_aluno_progresso p join public.turmas t on t.curso_id=p.curso_id
      where t.id=r.turma_id and p.aluno_id=r.cliente_id
        and (p.started_at is not null or coalesce(p.progress,'{}'::jsonb)<>'{}'::jsonb))
    ) and not exists(select 1 from public.ead_checkout_attempts a
      where a.id=r.ead_checkout_attempt_id and a.state='PAYMENT_RECOVERY_FENCED')
  then return '{}'::jsonb; end if;

  if r.gateway_status in ('EXPIRED','4') then reason:='EXPIRED';
  elsif r.gateway_status in ('CANCELED','CANCELLED','5') then reason:='CANCELED';
  elsif coalesce(r.status,'') not in ('PENDENTE','VENCIDO') or r.data_pagamento is not null
    or coalesce(r.valor_pago,0)<>0 or r.manual_settlement_id is not null
  then reason:='CLOSED';
  elsif cutoff is null or r.gateway_creation_token is not null
    or coalesce(r.gateway_status,'') not in ('PENDING','REGISTERED','OVERDUE')
    or r.gateway_submission_status is distinct from 'API_REGISTERED'
    or r.gateway_submission_channel is distinct from 'API' or r.gateway_cnab_file_id is not null
    or coalesce(r.gateway_payment_id,'') !~ '^[0-9]{9}$' or r.gateway_payment_id is distinct from r.gateway_boleto_nosso_numero
    or coalesce(r.gateway_boleto_linha_digitavel,'') !~ '^0479[0-9]{43}$'
    or coalesce(r.gateway_boleto_codigo_barras,'') !~ '^0479[0-9]{40}$'
    or not internal_contas.ead_checkout_can_expire(r.id)
    or exists(select 1 from public.ead_payment_reviews pr
      where (pr.attempt_id=r.ead_checkout_attempt_id or pr.other_attempt_id=r.ead_checkout_attempt_id)
        and pr.state='OPEN')
  then reason:='REVIEW';
  else
    select * into strict tx from public.payment_gateway_transactions t where t.receivable_id=r.id;
    if tx.provider_code is distinct from r.gateway_provider or tx.environment is distinct from r.gateway_environment
      or tx.payment_method is distinct from 'BOLETO' or tx.amount is distinct from r.valor
      or tx.remote_payment_id is distinct from r.gateway_payment_id
      or tx.bank_slip_our_number is distinct from r.gateway_boleto_nosso_numero
      or tx.bank_slip_digitable_line is distinct from r.gateway_boleto_linha_digitavel
      or tx.bank_slip_barcode is distinct from r.gateway_boleto_codigo_barras
      or not exists(select 1 from public.inscricoes_online i where i.receivable_id=r.id
        and i.id=tx.inscricao_online_id and i.gateway_payment_id=r.gateway_payment_id
        and i.gateway_provider=r.gateway_provider and i.gateway_environment=r.gateway_environment)
      or (r.ead_checkout_attempt_id is not null and not exists(
        select 1 from public.ead_checkout_attempts a where a.id=r.ead_checkout_attempt_id
          and a.state='OPEN' and a.is_current and a.receivable_id=r.id
          and a.transaction_id=tx.id and a.inscription_id=tx.inscricao_online_id))
    then reason:='REVIEW';
    elsif tx.remote_status in ('EXPIRED','4') then reason:='EXPIRED';
    elsif tx.remote_status in ('CANCELED','CANCELLED','5') then reason:='CANCELED';
    elsif coalesce(tx.remote_status,'') not in ('PENDING','REGISTERED','OVERDUE') then reason:='REVIEW';
    else
      -- A shorter issued limit remains binding. The commercial rule cannot
      -- extend an older bank title or override conflicting bank evidence.
      foreach value in array array[
        tx.raw_payload#>>'{reconciliation,DataLimitePagamento}',
        tx.raw_payload#>>'{reconciliation,dataLimitePagamento}',
        tx.raw_payload#>>'{response,DataLimitePagamento}',
        tx.raw_payload#>>'{response,dataLimitePagamento}'
      ] loop
        if value is null then continue; end if;
        if value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}(T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})?)?$'
        then reason:='REVIEW'; exit; end if;
        perform value::timestamptz;
        if left(value,10)::date<r.data_vencimento then reason:='REVIEW'; exit; end if;
        bank_limit:=least(bank_limit,left(value,10)::date);
      end loop;
      foreach value in array array[
        tx.raw_payload#>>'{request,QuantidadeDiasBaixaDevolucao}',
        tx.raw_payload#>>'{response,QuantidadeDiasBaixaDevolucao}',
        tx.raw_payload#>>'{response,quantidadeDiasBaixaDevolucao}',
        tx.raw_payload#>>'{reconciliation,QuantidadeDiasBaixaDevolucao}',
        tx.raw_payload#>>'{reconciliation,quantidadeDiasBaixaDevolucao}'
      ] loop
        if value is null then continue; end if;
        if value !~ '^[1-9][0-9]{0,2}$' then reason:='REVIEW'; exit; end if;
        requested:=value;
        cutoff:=least(cutoff,r.data_vencimento+value::integer);
      end loop;
      cutoff:=least(cutoff,bank_limit);
      if reason is null and today>cutoff then reason:='LIMIT_PASSED';
      elsif (today>r.data_vencimento and bank_limit is null and requested is null)
        or exists(select 1 from public.banese_ead_checkout_expiration_jobs j where j.receivable_id=r.id
          and j.state in ('PROCESSING','RETRY','REVIEW_REQUIRED'))
      then reason:='REVIEW'; end if;
    end if;
  end if;
  return jsonb_strip_nulls(jsonb_build_object('policy','EAD','reason',reason,'lastPaymentDate',cutoff));
exception when no_data_found or too_many_rows or invalid_datetime_format or datetime_field_overflow
    or invalid_time_zone_displacement_value then
  return '{"policy":"EAD","reason":"REVIEW"}'::jsonb;
end $$;

-- All other payment providers keep their own pre-existing due date policy.
create function internal_contas.ead_checkout_in_payment_window(r public.contas_receber)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare win jsonb;
begin
  win:=internal_contas.ead_banese_window(r);
  if win->>'policy'='EAD' then return not (win ? 'reason'); end if;
  return coalesce(r.data_vencimento>=internal_contas.ead_expiration_today(),false);
end $$;

-- A calendar boundary never releases a new purchase. Preserve card handling,
-- and require terminal evidence on this exact Banese attempt without a review.
create function internal_contas.ead_banese_rebuy_ready(p_attempt uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.ead_checkout_attempts a join public.contas_receber c
      on c.id=a.receivable_id and c.ead_checkout_attempt_id=a.id
    where a.id=p_attempt and a.state='EXPIRED' and a.is_current
      and (c.gateway_provider is distinct from 'banese_card' or (
        c.status='CANCELADO' and c.data_pagamento is null and coalesce(c.valor_pago,0)=0
        and c.manual_settlement_id is null and c.gateway_status in ('CANCELED','EXPIRED')
        and exists(select 1 from public.banese_ead_checkout_expiration_jobs j
          join public.payment_gateway_transactions t on t.id=j.transaction_id and t.receivable_id=c.id
          where j.attempt_id=a.id and j.receivable_id=c.id and j.canceled_at is not null
            and j.remote_status=c.gateway_status and t.remote_status=c.gateway_status
            and j.state<>'REVIEW_REQUIRED' and j.transaction_id=a.transaction_id)
        and not exists(select 1 from public.ead_payment_reviews pr
          where (pr.attempt_id=a.id or pr.other_attempt_id=a.id) and pr.state='OPEN')
      ))
  );
$$;

revoke all on function internal_contas.ead_optional_last_day(date),
  internal_contas.ead_banese_window(public.contas_receber),
  internal_contas.ead_banese_rebuy_ready(uuid),
  internal_contas.ead_checkout_in_payment_window(public.contas_receber)
  from public,anon,authenticated,service_role;

-- Keep original owners, ACLs, card support, coupon and enrollment guards.
do $windows$
declare
  patch record;
  body text;
begin
  for patch in select * from (values
    ('public.ead_get_student_checkout_states(uuid)'::regprocedure,
      $old$c.status='PENDENTE' and c.data_vencimento>=internal_contas.ead_expiration_today()$old$,
      $new$(c.status='PENDENTE' or (c.status='VENCIDO' and c.gateway_provider='banese_card'
        and c.gateway_payment_method='BOLETO' and c.data_vencimento<internal_contas.ead_expiration_today()))
      and internal_contas.ead_checkout_in_payment_window(c)$new$),
    ('public.ead_get_student_checkout_states(uuid)'::regprocedure,
      $old$'canRebuy',a.state='EXPIRED' and not exists$old$,
      $new$'canRebuy',a.state='EXPIRED' and internal_contas.ead_banese_rebuy_ready(a.id) and not exists$new$),
    ('public.ead_prepare_checkout_attempt(uuid,uuid,uuid,text,text,text,numeric,date,text,numeric,numeric,boolean)'::regprocedure,
      $old$v_c.data_vencimento<internal_contas.ead_expiration_today()$old$,
      $new$not internal_contas.ead_checkout_in_payment_window(v_c)$new$),
    ('public.ead_prepare_checkout_attempt(uuid,uuid,uuid,text,text,text,numeric,date,text,numeric,numeric,boolean)'::regprocedure,
      $old$      if v_a.id is not null and not exists(select 1 from public.banese_ead_checkout_expiration_jobs$old$,
      $new$      if v_a.id is not null and not internal_contas.ead_banese_rebuy_ready(v_a.id) then
        return jsonb_build_object('action','REVIEW','matriculaId',v_m.id);
      end if;
      if v_a.id is not null and not exists(select 1 from public.banese_ead_checkout_expiration_jobs$new$),
    ('internal_contas.ead_checkout_receivable_presentation(public.contas_receber)'::regprocedure,
      $old$p_receivable.data_vencimento < internal_contas.ead_expiration_today()$old$,
      $new$NOT internal_contas.ead_checkout_in_payment_window(p_receivable)$new$)
  ) p(target,anchor,replacement) loop
    body:=pg_get_functiondef(patch.target);
    if length(body)-length(replace(body,patch.anchor,''))<>length(patch.anchor) then
      raise exception 'EAD payment window: unexpected definition of %',patch.target;
    end if;
    execute replace(body,patch.anchor,patch.replacement);
  end loop;
end $windows$;
commit;
