begin;
set local lock_timeout = '5s';

-- A data bancária continua sendo um fato do banco. O teto do portal só
-- restringe a exposição do documento, sem mudar dívida, título ou conciliação.
do $migration$
declare
  fn regprocedure := 'internal_academic.technical_banese_window(public.contas_receber)';
  body text := pg_get_functiondef(fn);
  before_text text;
  after_text text;
begin
  for before_text, after_text in select * from (values
    ($old$if deadline is not null and deadline<r.data_vencimento then reason:='REVIEW';$old$,
     $new$if reason='REVIEW' or (deadline is not null and deadline<r.data_vencimento) then reason:='REVIEW';$new$),
    ($old$elsif deadline is null and payload#>>'{request,QuantidadeDiasBaixaDevolucao}' in ('30','60')$old$,
     $new$elsif deadline is null and today<=r.data_vencimento+60
      and payload#>>'{request,QuantidadeDiasBaixaDevolucao}' in ('30','60')$new$),
    ($old$return jsonb_strip_nulls(jsonb_build_object('reason',reason,'lastPaymentDate',deadline,'cycle',cycle));$old$,
     $new$if (reason is null or reason in ('LIMIT_PASSED','EXPIRED'))
      and today>r.data_vencimento+60 then
      reason:='TECHNICAL_60_DAYS_PASSED';
    end if;
    return jsonb_strip_nulls(jsonb_build_object(
      'reason',reason,'cycle',cycle,
      'lastPaymentDate',case when deadline is not null then least(deadline,r.data_vencimento+60) end,
      'bankLastPaymentDate',case when deadline>r.data_vencimento+60 then deadline end
    ));$new$)
  ) as changes(old_text,new_text) loop
    if length(body)-length(replace(body,before_text,''))<>length(before_text) then
      raise exception 'Janela técnica divergente. Confira a função instalada.';
    end if;
    body:=replace(body,before_text,after_text);
  end loop;
  execute body;
end;
$migration$;

-- A elegibilidade da negociação usa esta base. Ela não pode chamar o leitor
-- que acrescenta canRenegotiate, pois isso levaria a uma consulta recursiva.
create function internal_academic.receivable_window_capabilities(p_receivable public.contas_receber)
returns jsonb language plpgsql stable security invoker set search_path='' as $body$
declare
  caps jsonb;
  win jsonb;
  reason text;
  technical boolean;
  terminal boolean;
  needs_review boolean := false;
begin
  caps:=internal_academic.receivable_capabilities_before_banese_deadline(p_receivable);
  if caps->>'sourceSystem' is distinct from 'BANESE' then return caps; end if;
  win:=internal_academic.technical_banese_window(p_receivable)
       || internal_contas.ead_banese_window(p_receivable);
  reason:=win->>'reason';
  technical:=win->>'policy' is distinct from 'EAD'
    and p_receivable.matricula_id is not null
    and p_receivable.tipo_lancamento in ('MATRICULA','PARCELA','REMATRICULA','RENEGOCIACAO')
    and exists(select 1 from public.turmas t join public.cursos c on c.id=t.curso_id
      where t.id=p_receivable.turma_id and c.modalidade='TECNICO');
  if technical and p_receivable.status='PENDENTE'
    and p_receivable.data_vencimento<(now() at time zone 'America/Maceio')::date
  then caps:=caps||'{"pastDue":true}'::jsonb; end if;
  terminal:=upper(coalesce(p_receivable.gateway_status,'')) in ('EXPIRED','4','CANCELED','CANCELLED','5');

  if reason is not null then
    caps:=caps||jsonb_build_object('canOpenExisting',false,'canEmit',false,
      'bankDocumentRestriction',reason);
    if terminal then caps:=caps||'{"canCancel":false}'::jsonb; end if;
    if technical and exists(select 1 from internal_academic.technical_printed_deadlines d
        where d.receivable_id=p_receivable.id and d.state<>'CONFIRMED') then
      caps:=caps||'{"canSettle":false,"canCancel":false,"readOnlyReason":"Prazo do boleto em conferência."}'::jsonb;
    end if;
    if reason='AGREEMENT_INACTIVE' then
      caps:=caps||'{"canSettle":false,"canCancel":false,"readOnlyReason":"Acordo em ativação."}'::jsonb;
    end if;
  end if;

  if technical and reason in ('TECHNICAL_60_DAYS_PASSED','LIMIT_PASSED','EXPIRED','CANCELED','REVIEW')
    and p_receivable.gateway_payment_method='BOLETO'
    and p_receivable.status in ('PENDENTE','VENCIDO','AGUARDANDO_CONFIRMACAO') then
    -- Um título importado pode ter identidade suficiente para consultar o PDF
    -- e conciliar. O recebimento e a ativação de acordo exigem outra prova.
    needs_review:=caps->>'provenanceKind'='BANESE_LEGACY_IMPORTED'
      or reason='REVIEW'
      or (reason in ('TECHNICAL_60_DAYS_PASSED','LIMIT_PASSED','EXPIRED')
        and (coalesce(caps->>'provenanceKind','') not in ('NATIVE_ISSUED','MANUAL_PAYMENT_LEDGER')
          or public.student_banese_payment_under_review(p_receivable)
          or not exists (
            select 1 from public.payment_gateway_transactions tx
            where tx.receivable_id=p_receivable.id
              and internal_receivable_payments.own_cycle_title(p_receivable,tx)
              and tx.remote_status=p_receivable.gateway_status
              and tx.remote_status in ('EXPIRED','PENDING','OVERDUE')
          )));
    if needs_review then
      caps:=caps||jsonb_build_object('canSettle',false,'bankDocumentReviewOnly',true,
        'readOnlyReason',coalesce(caps->>'readOnlyReason','O Financeiro precisa conferir a origem e a situação do boleto.'));
    end if;
  end if;
  return caps;
end;
$body$;
revoke all on function internal_academic.receivable_window_capabilities(public.contas_receber)
  from public,anon,authenticated,service_role;

-- Mantenha a seleção, a prévia e a ativação alinhadas. Uma mensalidade
-- importada podia chegar à prévia, embora a ativação exija NATIVE_ISSUED.
do $migration$
declare
  fn regprocedure := 'internal_finance.receivable_renegotiation_eligibility(public.contas_receber,date)';
  body text := pg_get_functiondef(fn);
  before_text text;
  after_text text;
begin
  for before_text, after_text in select * from (values
    ('internal_academic.receivable_operation_capabilities(p_receivable)',
     'internal_academic.receivable_window_capabilities(p_receivable)'),
    ($old$'supportedSource', v_source in ('LOCAL', 'BANESE'),$old$,
     $new$'supportedSource', v_source in ('LOCAL', 'BANESE') and (
        v_source<>'BANESE' or v_modality not in ('TECNICO','TÉCNICO') or (
          v_capabilities->>'provenanceKind'='NATIVE_ISSUED'
          and v_capabilities->>'bankDocumentReviewOnly' is distinct from 'true'
          and p_receivable.gateway_submission_channel='API'
          and p_receivable.gateway_submission_status='API_REGISTERED'
          and p_receivable.gateway_status in ('PENDING','REGISTERED','EXPIRED')
        )),$new$)
  ) as changes(old_text,new_text) loop
    if length(body)-length(replace(body,before_text,''))<>length(before_text) then
      raise exception 'Elegibilidade de renegociação divergente. Confira a função instalada.';
    end if;
    body:=replace(body,before_text,after_text);
  end loop;
  execute body;
end;
$migration$;

create or replace function internal_academic.receivable_operation_capabilities(p_receivable public.contas_receber)
returns jsonb language plpgsql stable security invoker set search_path='' as $body$
declare
  caps jsonb:=internal_academic.receivable_window_capabilities(p_receivable);
  eligible boolean:=false;
begin
  if caps->>'bankDocumentRestriction' in ('TECHNICAL_60_DAYS_PASSED','LIMIT_PASSED','EXPIRED')
      and caps->>'provenanceKind'='NATIVE_ISSUED' and caps->>'canSettle'='true'
      and exists (select 1 from public.turmas t join public.cursos c on c.id=t.curso_id
        where t.id=p_receivable.turma_id and c.modalidade='TECNICO') then
    eligible:=internal_finance.receivable_renegotiation_activation_ready()
      and internal_finance.receivable_renegotiation_eligibility(p_receivable,null)->>'eligible'='true';
  end if;
  if caps ? 'bankDocumentRestriction' or caps ? 'bankDocumentReviewOnly' then
    return caps||jsonb_build_object('canRenegotiate',coalesce(eligible,false));
  end if;
  return caps;
end;
$body$;
revoke all on function internal_academic.receivable_operation_capabilities(public.contas_receber)
  from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
