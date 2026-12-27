begin;
set local lock_timeout = '5s';

-- A contagem e a página usam os mesmos critérios e o mesmo escopo.
-- A autorização precede inclusive a leitura do total do alerta.
create function public.get_banese_financial_reviews(
  p_polo_id uuid default null,
  p_page integer default 1,
  p_page_size integer default 20,
  p_company_id uuid default null
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_allowed uuid[];
  v_polos uuid[];
  v_size integer := least(100, greatest(0, coalesce(p_page_size, 20)));
  v_page integer := case when v_size = 0 then 1 else greatest(1, coalesce(p_page, 1)) end;
  v_result jsonb;
begin
  if auth.uid() is null
    or public.gestor_has_module('financeiro') is not true
    or public.gestor_has_financeiro_tab('receber') is not true
    or public.gestor_has_financeiro_tab('conciliacao-bancaria') is not true then
    raise exception 'Acesso negado à conciliação financeira.' using errcode = '42501';
  end if;
  v_allowed := public.gestor_allowed_polo_ids();
  select array_agg(p.id) into v_polos
  from public.polos p
  where p.id = any(v_allowed)
    and (p_polo_id is null or p.id = p_polo_id)
    and (p_company_id is null or p.company_id = p_company_id);
  if coalesce(cardinality(v_polos), 0) = 0 then
    raise exception 'Polo ou empresa fora do escopo autorizado.' using errcode = '42501';
  end if;

  -- Há uma única fila e no máximo uma tentativa manual ativa por recebível.
  -- Uma revisão manual de baixa já concluída não deixa o alerta pendente.
  with candidates as materialized (
    select c.id, q.last_error_class, q.last_checked_at, q.last_result,
      coalesce(q.last_checked_at, q.updated_at) as bank_detected_at,
      s.receivable_id is not null as manual,
      coalesce(s.review_required_at, s.updated_at) as manual_detected_at,
      s.received_cents, s.payment_date as manual_date
    from public.contas_receber c
    left join public.banese_reconciliation_queue q
      on q.receivable_id = c.id and q.environment = 'production'
      and q.state = 'QUARANTINED' and (q.lease_until is null or q.lease_until <= now())
    left join public.receivable_manual_settlements s
      on s.receivable_id = c.id and s.polo_id = c.polo_id
      and s.provider_code = 'banese_card' and s.environment = 'production'
      and s.state in ('REVIEW_REQUIRED', 'REMOTE_CANCELED_LOCAL_PENDING')
      and s.completed_at is null and s.reversed_at is null
      and (s.lease_expires_at is null or s.lease_expires_at <= now())
    where (q.receivable_id is not null or s.receivable_id is not null)
      and c.polo_id = any(v_polos)
      and c.gateway_provider = 'banese_card' and c.gateway_environment = 'production'
      and c.gateway_payment_method = 'BOLETO'
      and c.status in ('PENDENTE', 'VENCIDO', 'AGUARDANDO_CONFIRMACAO', 'AGUARDANDO_PAGAMENTO')
      and c.data_pagamento is null and coalesce(c.valor_pago, 0) = 0
      and (c.manual_settlement_id is null or c.manual_settlement_reversed_at is not null)
      and not exists (select 1 from public.emprestimos_financeiros e where e.conta_receber_id = c.id)
  ), page_seed as materialized (
    select x.*,
      row_number() over (order by
        case when x.last_error_class in ('BANK_PAYMENT_IDENTITY_REVIEW', 'BANK_PAYMENT_VARIANCE')
          then 0 when x.manual then 1 else 2 end,
        greatest(x.bank_detected_at, x.manual_detected_at) desc nulls last, x.id
      ) as position
    from candidates x
    order by position
    limit v_size offset ((v_page::bigint - 1) * v_size)
  ), checked as (
    -- A prova pertence exclusivamente à observação corrente. Nunca reutilizar
    -- a última prova não vazia de outro instante ou de outro tipo de erro.
    select x.*, a.evidence,
      case when a.evidence->>'source' = 'PagamentosEfetivados'
        and jsonb_typeof(a.evidence->'amount') = 'number'
        and a.evidence->>'amount' ~ '^[0-9]{1,15}([.][0-9]{1,2})?$'
        and a.evidence->>'paymentDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        and pg_catalog.pg_input_is_valid(a.evidence->>'paymentDate', 'date')
        and ((x.last_error_class = 'BANK_PAYMENT_IDENTITY_REVIEW'
              and a.evidence->>'identityConflict' = 'PAYMENT_ENVELOPE_DOCUMENT_NUMBER')
          or (x.last_error_class = 'BANK_PAYMENT_VARIANCE' and not (a.evidence ? 'identityConflict')))
      then (a.evidence->>'amount')::numeric > 0
        and (a.evidence->>'paymentDate')::date <= (now() at time zone 'America/Maceio')::date
      else false end as observed
    from page_seed x
    left join lateral (
      select case when a.result = 'ERROR' and a.remote_status = 'PAID'
        and a.error_class = x.last_error_class then a.payment_review_evidence end as evidence
      from public.banese_reconciliation_attempts a
      where x.last_result = 'ERROR'
        and x.last_error_class in ('BANK_PAYMENT_IDENTITY_REVIEW', 'BANK_PAYMENT_VARIANCE')
        and a.environment = 'production' and a.receivable_id = x.id
        and a.created_at = x.last_checked_at
      order by a.id desc limit 1
    ) a on true
  ), items as (
    select x.position, jsonb_build_object(
      'receivable_id', c.id,
      'student_name', coalesce(student.nome, payer.nome),
      'class_name', coalesce(t.nome, t.codigo),
      'installment', c.parcela_numero, 'due_date', c.data_vencimento, 'nominal_amount', c.valor,
      'reason', case when x.observed then x.last_error_class
        when x.manual then 'MANUAL_REVIEW_REQUIRED' else 'BANK_REVIEW_REQUIRED' end,
      'observed_amount', case when x.observed then (x.evidence->>'amount')::numeric
        when x.manual then x.received_cents::numeric / 100 end,
      'payment_date', case when x.observed then (x.evidence->>'paymentDate')::date
        when x.manual then x.manual_date end,
      'detected_at', case when x.observed or not x.manual then x.bank_detected_at
        else x.manual_detected_at end
    ) as item
    from checked x
    join public.contas_receber c on c.id = x.id
    left join public.matriculas m on m.id = c.matricula_id
    left join public.turmas t on t.id = coalesce(c.turma_id, m.turma_id) and t.polo_id = c.polo_id
    -- Se a matrícula apontar para outra turma ou polo, usar somente o titular
    -- do próprio recebível. Outras categorias podem não ter matrícula.
    left join public.parceiros student on student.id = m.aluno_id and m.turma_id = t.id
    left join public.parceiros payer on payer.id = c.cliente_id
  )
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(item order by position) from items), '[]'::jsonb),
    'total_count', count(*), 'page', v_page, 'page_size', v_size,
    'total_pages', case when v_size = 0 then 0 else ceil(count(*)::numeric / v_size)::integer end
  ) into v_result from candidates;
  return v_result;
end;
$$;

revoke all on function public.get_banese_financial_reviews(uuid, integer, integer, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.get_banese_financial_reviews(uuid, integer, integer, uuid)
  to authenticated;
notify pgrst, 'reload schema';
commit;
