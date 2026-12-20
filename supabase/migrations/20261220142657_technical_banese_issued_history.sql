begin;
set local lock_timeout='5s';

-- Proof of issuance is separate from payability, academic eligibility and
-- permission to change bank terms. Do not widen the "complete" mutation guard.
create function internal_academic.technical_closed_title_issued(r public.contas_receber)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare t public.payment_gateway_transactions%rowtype;
begin
  if not coalesce(
    r.gateway_provider='banese_card' and r.gateway_environment='production'
    and r.gateway_payment_method='BOLETO' and r.gateway_submission_channel='API'
    and r.gateway_submission_status='API_REGISTERED' and r.gateway_boleto_issued_at is not null
    and r.gateway_status in ('EXPIRED','CANCELED') and r.gateway_creation_token is null
    and r.gateway_payment_id=r.gateway_boleto_nosso_numero and r.gateway_payment_id~'^[0-9]{9}$'
    and r.gateway_boleto_codigo_barras~'^0479[0-9]{40}$'
    and substring(r.gateway_boleto_codigo_barras from 31 for 9)=r.gateway_payment_id
    and r.gateway_boleto_linha_digitavel~'^0479[0-9]{43}$'
    and r.gateway_financial_terms_confirmed_at is not null
    and r.gateway_financial_terms=internal_academic.technical_manual_banese_expected_terms(r)
    and r.tipo_lancamento in ('MATRICULA','REMATRICULA','PARCELA')
    and r.status in ('PENDENTE','VENCIDO','PAGO','CANCELADO')
    and r.origem_pagamento is distinct from 'SISTEMA_ANTERIOR'
    and r.manual_settlement_reversed_at is null, false)
    or exists(select 1 from internal_proesc.obligation_links where receivable_id=r.id)
  then return false; end if;
  select * into strict t from public.payment_gateway_transactions where receivable_id=r.id;
  if not coalesce(t.provider_code=r.gateway_provider and t.environment=r.gateway_environment
    and t.payment_method='BOLETO' and t.remote_status=r.gateway_status
    and t.amount=r.valor and t.origin_polo_id=r.polo_id and t.issuer_polo_id=r.gateway_issuer_polo_id
    and t.remote_payment_id=r.gateway_payment_id and t.bank_slip_our_number=r.gateway_payment_id
    and t.bank_slip_digitable_line=r.gateway_boleto_linha_digitavel
    and t.bank_slip_barcode=r.gateway_boleto_codigo_barras
    and t.pix_payload=r.gateway_pix_payload and t.pix_encoded_image=r.gateway_pix_encoded_image
    and not (t.raw_payload?'importSource')
    and exists(select 1 from internal_academic.technical_manual_cycle_runs u
      join internal_academic.technical_manual_receivable_issuance_authorizations a
        on a.matricula_id=u.matricula_id and a.cycle_number=u.cycle_number and a.turma_id=u.turma_id
      where u.state='LOCAL_CREATED' and u.matricula_id=r.matricula_id and u.turma_id=r.turma_id
        and r.id=any(u.receivable_ids) and a.receivable_id=r.id and a.first_claimed_at is not null
        and u.request_id::text=r.regra_financeira_tecnica_snapshot#>>'{cicloManual,requestId}'
        and u.request_id::text=t.raw_payload#>>'{manualCycleIssuance,cycleRequestId}'
        and u.cycle_number::text=t.raw_payload#>>'{manualCycleIssuance,cycleNumber}'
        and a.request_id::text=t.raw_payload#>>'{manualCycleIssuance,authorizationRequestId}'),false)
  then return false; end if;
  if r.status='CANCELADO' then
    return exists(select 1 from public.receivable_renegotiation_activation_sources s
      where s.receivable_id=r.id and s.transaction_id=t.id and s.cancellation_evidence_fingerprint is not null
        and ((s.state='CANCELED_CONFIRMED' and s.canceled_at is not null and r.gateway_status='CANCELED')
          or (s.state='EXPIRED_CONFIRMED' and r.gateway_status='EXPIRED')));
  end if;
  if r.status='PAGO' or coalesce(r.valor_pago,0)>0 then
    return r.valor_pago>0 and (exists(select 1 from public.receivable_manual_settlements s
      where s.id=r.manual_settlement_id and s.receivable_id=r.id and s.state='COMPLETED'
        and s.reversed_at is null and s.received_cents=r.valor_pago*100 and r.data_pagamento=s.payment_date)
     or exists(select 1 from public.financial_payment_events e
      where e.source_kind='RECEIVABLE' and e.source_id=r.id and e.reversed_at is null
      having sum(e.payment_cents)=r.valor_pago*100));
  end if;
  return coalesce(r.gateway_status='EXPIRED' and r.data_pagamento is null
    and t.raw_payload#>>'{reconciliation,CodigoSituacaoBoleto}'='4'
    and t.raw_payload->'payments'='[]'::jsonb,false);
exception when no_data_found or too_many_rows or data_exception or check_violation then return false;
end $$;
revoke all on function internal_academic.technical_closed_title_issued(public.contas_receber)
  from public,anon,authenticated,service_role;

-- A completed previous cycle is consultable, never a reason to resume a POST.
create function internal_academic.technical_run_has_missing_issuance(p_id uuid,p_cycle integer)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from internal_academic.technical_manual_cycle_runs u
      cross join lateral unnest(u.receivable_ids) source(id)
      left join public.contas_receber c on c.id=source.id
    where u.matricula_id=p_id and u.cycle_number=p_cycle and u.state='LOCAL_CREATED'
      and (c.id is null or not coalesce(
        internal_academic.manual_cycle_local_receivable_complete(c)
        or internal_academic.technical_manual_banese_receivable_complete(c)
        or internal_academic.technical_manual_banese_receivable_paid_issued(c)
        or internal_academic.technical_closed_title_issued(c),false))
  )
$$;
revoke all on function internal_academic.technical_run_has_missing_issuance(uuid,integer)
  from public,anon,authenticated,service_role;

-- Install only in projections. Preserve prior local-fee and provenance changes.
do $patch$
declare sig regprocedure; body text; original text; term text; rec record;
begin
  for rec in select * from (values
    ('internal_academic.manual_cycle_issuance_snapshot(uuid,integer)','v_receivable'),
    ('internal_academic.receivable_cycle_presentation(public.contas_receber)','p_receivable'),
    ('internal_academic.technical_manual_cycle_manager_state(uuid,integer)','c')
  ) as targets(signature,varname) loop
    sig:=rec.signature::regprocedure;
    original:=pg_get_functiondef(sig);
    term:=format('internal_academic.technical_manual_banese_receivable_paid_issued(%s)',rec.varname);
    body:=replace(original,term,format('(%s or internal_academic.technical_closed_title_issued(%s))',term,rec.varname));
    if original=body then raise exception 'Projection drift %',sig; end if;
    if rec.varname='v_receivable' then
      original:=body;
      body:=replace(original,$old$'emissaoHistoricaComprovada', v_paid_issued,$old$,
        $new$'emissaoHistoricaComprovada', v_paid_issued,
      'renegotiatedSourceProven', v_receivable.status='CANCELADO'
        and internal_academic.technical_closed_title_issued(v_receivable),$new$);
      if original=body then raise exception 'Renegotiation history drift'; end if;
    end if;
    execute body;
  end loop;
  sig:='internal_academic.manual_cycle_manager_options(uuid,jsonb)'::regprocedure;
  original:=pg_get_functiondef(sig);
  body:=replace(original, $old$v_mode:='RETOMAR';$old$,
    $new$if internal_academic.technical_run_has_missing_issuance(p_matricula_id,v_cycle) then
          v_mode:='RETOMAR';
        end if;$new$);
  if original=body then raise exception 'Manager option drift'; end if;
  execute body;
end $patch$;
commit;
