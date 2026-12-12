begin;

-- PostgREST computed field for RLS-scoped receivable reads on the student home.
create function public.student_banese_payment_under_review(r public.contas_receber)
returns boolean language sql stable security invoker set search_path = '' as $$
  select coalesce(
    r.gateway_provider = 'banese_card' and r.gateway_environment = 'production'
    and r.gateway_payment_method = 'BOLETO' and r.data_pagamento is null
    and r.status in ('PENDENTE','VENCIDO','AGUARDANDO_CONFIRMACAO')
    and r.gateway_last_error = 'Pagamento confirmado pelo Banese, em revisão financeira.',
    false)
$$;
revoke all on function public.student_banese_payment_under_review(public.contas_receber)
  from public, anon;
grant execute on function public.student_banese_payment_under_review(public.contas_receber)
  to authenticated, service_role;

-- Keep authorization, filters and unrelated projections of the installed readers.
-- A bank-confirmed payment under review is visible but neither payable nor receiptable.
do $migration$
declare
  v_reader regprocedure := 'public.get_aluno_financeiro_portal_secure(uuid)'::regprocedure;
  v_list regprocedure := 'public.portal_aluno_financeiro_listar(uuid,text,date,date,text,text,integer,integer,uuid)'::regprocedure;
  v_definition text;
  v_old text;
  v_new text;
begin
  v_definition := pg_catalog.pg_get_functiondef(v_reader);
  v_old := '      element.row_data,' || chr(10) || '      element.position,';
  v_new := $fragment$      element.row_data || jsonb_build_object(
        'banesePaymentUnderReview', public.student_banese_payment_under_review(recebivel)
      ) as row_data,
      element.position,$fragment$;
  if length(v_definition) - length(replace(v_definition, v_old, '')) <> length(v_old) then
    raise exception 'Contrato do leitor financeiro do aluno mudou';
  end if;
  execute replace(v_definition, v_old, v_new);

  v_definition := pg_catalog.pg_get_functiondef(v_list);
  for v_old, v_new in select * from (values
    ('WHEN raw_status = ''PAGO'' THEN ''PAGO''',
     'WHEN raw_status = ''PAGO'' THEN ''PAGO'' WHEN row_data->>''banesePaymentUnderReview'' = ''true'' THEN ''EM_REVISAO'''),
    ('raw_status = ''VENCIDO''' || chr(10) || '          OR (raw_status = ''PENDENTE'' AND due_date < v_today)',
     '(raw_status = ''VENCIDO'' OR (raw_status = ''PENDENTE'' AND due_date < v_today)) AND row_data->>''banesePaymentUnderReview'' IS DISTINCT FROM ''true'''),
    ('WHEN ''ABERTO'' THEN ''Em aberto''',
     'WHEN ''EM_REVISAO'' THEN ''Pagamento confirmado pelo Banese, em revisão financeira'' WHEN ''ABERTO'' THEN ''Em aberto'''),
    ('WHEN is_overdue THEN ''Saldo em atraso''',
     'WHEN status_code = ''EM_REVISAO'' THEN ''Saldo a pagar'' WHEN is_overdue THEN ''Saldo em atraso'''),
    ('FILTER (WHERE status_code = ''ABERTO'')::bigint AS aberto',
     'FILTER (WHERE status_code IN (''ABERTO'', ''EM_REVISAO''))::bigint AS aberto'),
    ('OR status_code = v_status',
     'OR status_code = v_status OR (v_status = ''ABERTO'' AND status_code = ''EM_REVISAO'')')
  ) as edits(old_text,new_text) loop
    if length(v_definition) - length(replace(v_definition, v_old, '')) <> length(v_old) then
      raise exception 'Contrato da listagem financeira do aluno mudou';
    end if;
    v_definition := replace(v_definition, v_old, v_new);
  end loop;
  execute v_definition;
end;
$migration$;
notify pgrst, 'reload schema';
commit;
