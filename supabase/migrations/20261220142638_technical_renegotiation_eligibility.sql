begin;

-- Preserve as demais políticas da definição instalada. Qualquer mudança de
-- assinatura ou de guarda deve interromper a migration antes de alterar a RPC.
create or replace function pg_temp.patch_renegotiation(
  fn regprocedure, anchor text, replacement text
) returns void language plpgsql set search_path = '' as $patch$
declare
  def text := pg_get_functiondef(fn);
begin
  if position(anchor in def) = 0 or split_part(def, anchor, 3) <> '' then
    raise exception 'Guarda de renegociação ausente ou ambígua em %', fn;
  end if;
  execute replace(def, anchor, replacement);
end;
$patch$;

-- A baixa e a prorrogação reservam a mesma conta FOR UPDATE e já recusam
-- propostas abertas. Faça a verificação inversa ao reservar e a cada etapa
-- irreversível. O ledger protege inclusive pagamentos já estornados.
create function internal_finance.renegotiation_source_has_conflict(r public.contas_receber)
returns boolean language plpgsql stable security invoker set search_path='' as $body$
begin
  return public.student_banese_payment_under_review(r)
    or exists (select 1 from internal_receivable_payments.attempts a
      where a.receivable_id=r.id and a.state not in ('COMPLETE','FAILED_SAFE'))
    or exists (select 1 from public.financial_payment_events e
      where e.source_kind='RECEIVABLE' and e.source_id=r.id)
    or exists (select 1 from public.receivable_manual_settlements s
      where s.receivable_id=r.id and s.state in (
        'STARTED','REMOTE_CANCELED_LOCAL_PENDING','REVIEW_REQUIRED','FAILED_SAFE','COMPLETED'))
    or exists (select 1 from public.banese_cancellation_outbox j
      where j.receivable_id=r.id and j.state<>'DONE')
    or exists (select 1 from internal_academic.technical_printed_deadlines d
      where d.receivable_id=r.id and d.state<>'CONFIRMED');
end;
$body$;
revoke all on function internal_finance.renegotiation_source_has_conflict(public.contas_receber)
  from public,anon,authenticated,service_role;

select pg_temp.patch_renegotiation(
  'internal_finance.receivable_renegotiation_eligibility(public.contas_receber,date)',
  $old$v_operation := p_receivable.gateway_submission_status in ($old$,
  $new$v_operation := internal_finance.renegotiation_source_has_conflict(p_receivable)
    or p_receivable.gateway_submission_status in ($new$);

select pg_temp.patch_renegotiation(
  'public.list_receivable_renegotiation_candidate_groups_v2_secure(uuid,text,integer,integer,date,text,uuid)',
  $old$and upper(coalesce(receivable.tipo_lancamento, '')) = 'PARCELA'$old$,
  $new$and (upper(coalesce(receivable.tipo_lancamento, '')) = 'PARCELA'
        or (upper(course.modalidade) in ('TECNICO','TÉCNICO')
          and receivable.tipo_lancamento in ('MATRICULA','REMATRICULA')
          and receivable.regra_financeira_tecnica_snapshot->>'tipoLancamento' = receivable.tipo_lancamento
          and exists (select 1 from internal_academic.technical_manual_cycle_runs run
            where run.matricula_id = receivable.matricula_id and run.state = 'LOCAL_CREATED'
              and receivable.id = any(run.receivable_ids))))$new$);

select pg_temp.patch_renegotiation(
  'internal_finance.receivable_renegotiation_eligibility(public.contas_receber,date)',
  $old$v_supported_charge := upper(coalesce(p_receivable.tipo_lancamento, '')) = 'PARCELA'$old$,
  $new$v_supported_charge := (upper(coalesce(p_receivable.tipo_lancamento, '')) = 'PARCELA'
    or (v_modality in ('TECNICO','TÉCNICO')
      and p_receivable.tipo_lancamento in ('MATRICULA','REMATRICULA')
      and p_receivable.parcela_numero = 0
      and (v_source = 'LOCAL' or (v_source = 'BANESE' and v_capabilities->>'provenanceKind' = 'NATIVE_ISSUED'))
      and exists (select 1 from internal_academic.technical_manual_cycle_runs run
        where run.matricula_id = p_receivable.matricula_id and run.turma_id = p_receivable.turma_id
          and run.state = 'LOCAL_CREATED' and p_receivable.id = any(run.receivable_ids)
          and run.cycle_number = case p_receivable.tipo_lancamento when 'MATRICULA' then 1 else 2 end
          and run.request_id::text = p_receivable.regra_financeira_tecnica_snapshot#>>'{cicloManual,requestId}')))$new$);

select pg_temp.patch_renegotiation(
  'internal_finance.receivable_renegotiation_eligibility(public.contas_receber,date)',
  $old$coalesce(v_snapshot ->> 'tipoLancamento', '') <> 'MENSALIDADE'$old$,
  $new$coalesce(v_snapshot ->> 'tipoLancamento', '') <> (case p_receivable.tipo_lancamento
          when 'MATRICULA' then 'MATRICULA' when 'REMATRICULA' then 'REMATRICULA' else 'MENSALIDADE' end)$new$);

select pg_temp.patch_renegotiation(
  'internal_finance.classify_receivable_renegotiation_eligibility(jsonb)',
  'Somente mensalidades do escopo inicial podem ser renegociadas.',
  'Somente mensalidades e taxas de matrícula ou rematrícula técnicas nativas são aceitas.');

-- Apenas a renegociação pode consumir esta alternativa à autorização de PUT.
select pg_temp.patch_renegotiation(
  'internal_finance.receivable_renegotiation_eligibility(public.contas_receber,date)',
  $old$'bankCancelable', coalesce((v_capabilities ->> 'canCancel')::boolean, false)$old$,
  $new$'bankCancelable', coalesce((v_capabilities ->> 'canCancel')::boolean, false)
      or (v_modality in ('TECNICO','TÉCNICO') and v_source='BANESE'
        and v_capabilities->>'provenanceKind'='NATIVE_ISSUED'
        and v_capabilities->>'canSettle'='true' and p_receivable.gateway_status='EXPIRED')$new$);

select pg_temp.patch_renegotiation(
  'public.start_receivable_renegotiation_activation_secure(uuid,uuid,bigint,text,boolean,boolean)',
  $old$if not coalesce((v_capabilities ->> 'canCancel')::boolean, false)$old$,
  $new$if not (coalesce((v_capabilities ->> 'canCancel')::boolean, false)
          or (v_receivable.gateway_status is not distinct from 'EXPIRED'
            and v_capabilities->>'canSettle' is not distinct from 'true'))$new$);

-- Nenhuma proposta de outra modalidade pode ser ativada por esse fluxo.
select pg_temp.patch_renegotiation(
  'internal_finance.receivable_renegotiation_activation_capabilities(uuid)',
  'internal_finance.receivable_renegotiation_activation_ready() as ready',
  $new$internal_finance.receivable_renegotiation_activation_ready() and exists (
        select 1 from public.turmas t join public.cursos c on c.id=t.curso_id
        where t.id=agreement.turma_id and upper(c.modalidade) in ('TECNICO','TÉCNICO')
      ) as ready$new$);

select pg_temp.patch_renegotiation(
  'public.start_receivable_renegotiation_activation_secure(uuid,uuid,bigint,text,boolean,boolean)',
  'select regexp_replace(coalesce(partner.cpf_cnpj,',
  $new$if v_runtime->>'courseType' is distinct from 'TECNICO' then
    raise exception 'RENEGOTIATION_UNSUPPORTED_COURSE_TYPE' using errcode = '23514';
  end if;
  select regexp_replace(coalesce(partner.cpf_cnpj,$new$);

do $change$
declare
  fn regprocedure := 'public.start_receivable_renegotiation_activation_secure(uuid,uuid,bigint,text,boolean,boolean)';
begin
  perform pg_temp.patch_renegotiation(fn,
    'or v_receivable.manual_settlement_id is not null',
    $new$or v_receivable.manual_settlement_id is not null
      or internal_finance.renegotiation_source_has_conflict(v_receivable)$new$);
  perform pg_temp.patch_renegotiation(fn,
    $old$upper(coalesce(v_receivable.gateway_status, ''))
          not in ('PENDING', 'REGISTERED')$old$,
    $new$upper(coalesce(v_receivable.gateway_status, ''))
          not in ('PENDING', 'REGISTERED', 'EXPIRED')$new$);
  perform pg_temp.patch_renegotiation(fn,
    $old$upper(coalesce(v_transaction.remote_status, ''))
          not in ('PENDING', 'REGISTERED')$old$,
    $new$upper(coalesce(v_transaction.remote_status, ''))
          not in ('PENDING', 'REGISTERED', 'EXPIRED')
        or (v_transaction.remote_status = 'EXPIRED') is distinct from (v_receivable.gateway_status = 'EXPIRED')
        or v_transaction.last_error is not null$new$);
  perform pg_temp.patch_renegotiation(fn,
    $old$'financialTerms', v_receivable.gateway_financial_terms$old$,
    $new$'financialTerms', v_receivable.gateway_financial_terms,
        'bankStatus', v_receivable.gateway_status$new$);
end;
$change$;

drop function pg_temp.patch_renegotiation(regprocedure,text,text);
commit;
