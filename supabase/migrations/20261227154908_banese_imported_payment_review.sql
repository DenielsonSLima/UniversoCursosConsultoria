begin;
set local lock_timeout = '5s';

-- Preserve the existing receipt, transaction and lease checks for both kinds of review.
-- An effective payment with conflicting document references is never automatically posted.
CREATE OR REPLACE FUNCTION public.record_banese_payment_observation(p_run_id uuid, p_receivable_id uuid, p_duration_ms integer, p_kind text, p_title jsonb, p_payment_date date DEFAULT NULL::date, p_amount numeric DEFAULT NULL::numeric, p_minimum numeric DEFAULT NULL::numeric, p_expected numeric DEFAULT NULL::numeric, p_maximum numeric DEFAULT NULL::numeric)
 RETURNS void
 LANGUAGE plpgsql SECURITY INVOKER
 SET search_path TO ''
 SET lock_timeout TO '2s'
 SET statement_timeout TO '7s'
AS $function$
declare
  v_row public.contas_receber%rowtype;
  v_queue public.banese_reconciliation_queue%rowtype;
  v_attempt public.banese_reconciliation_attempts%rowtype;
  v_tx public.payment_gateway_transactions%rowtype;
  v_identity boolean := p_kind = 'BANK_PAYMENT_IDENTITY_REVIEW';
  v_review boolean := p_kind in ('BANK_PAYMENT_VARIANCE','BANK_PAYMENT_IDENTITY_REVIEW');
  v_marker constant text := 'Pagamento confirmado pelo Banese, em revisão financeira.';
  v_evidence jsonb;
  v_fingerprint text;
begin
  if p_kind is null or p_kind not in ('BANK_PAYMENT_VARIANCE','BANK_PAYMENT_IDENTITY_REVIEW','VERIFIED_PENDING')
    or p_title->>'environment' is distinct from 'production' then
    raise exception 'Invalid Banese observation';
  end if;
  if v_review then
    if p_payment_date is null or p_payment_date > (now() at time zone 'America/Maceio')::date
      or num_nonnulls(p_amount,p_minimum,p_expected,p_maximum) <> 4
      or exists(select from unnest(array[p_amount,p_minimum,p_expected,p_maximum]) n
                where n <= 0 or n >= 1000000000000000 or n <> round(n,2))
      or p_expected not between p_minimum and p_maximum
      or (not v_identity and p_amount between p_minimum and p_maximum) then
      raise exception 'Invalid Banese payment variance';
    end if;
    v_evidence := jsonb_build_object('source','PagamentosEfetivados','paymentDate',p_payment_date,
      'amount',p_amount,'minimum',p_minimum,'expected',p_expected,'maximum',p_maximum);
  elsif num_nonnulls(p_payment_date,p_amount,p_minimum,p_expected,p_maximum) > 0 then
    raise exception 'Unexpected payment values for pending title';
  end if;
  if v_identity then
    if p_title->>'identityConflict' is distinct from 'PAYMENT_ENVELOPE_DOCUMENT_NUMBER'
       or p_title ? 'variancePolicyReason' then
      raise exception 'Invalid Banese document review';
    end if;
    v_evidence := v_evidence || jsonb_build_object('identityConflict',p_title->>'identityConflict');
  elsif p_title ? 'identityConflict' then
    raise exception 'Unexpected Banese identity conflict';
  end if;
  if p_title ? 'variancePolicyReason' then
    if not v_review or jsonb_typeof(p_title->'variancePolicyReason') is distinct from 'string'
      or p_title->>'variancePolicyReason' not in (
        'OUTSIDE_OWN_TECHNICAL_INSTALLMENT','CONFLICTING_LOCAL_FINANCIAL_STATE','FULL_SETTLEMENT_NOT_PROVEN',
        'ISSUANCE_IDENTITY_UNVERIFIED','BANK_PAIR_DIVERGENCE','EFFECTIVE_AMOUNT_UNVERIFIED',
        'BELOW_NET_CONTRACTUAL_PRINCIPAL','ABOVE_THIRTY_CENTS','BANK_CONTRACT_UNVERIFIED')
      or (p_title->>'variancePolicyReason' = 'ABOVE_THIRTY_CENTS' and abs(p_amount-p_expected) <= 0.30) then
      raise exception 'Invalid Banese variance policy reason' using errcode='22023';
    end if;
    v_evidence := v_evidence || jsonb_build_object('variancePolicyReason',p_title->>'variancePolicyReason');
  end if;
  v_fingerprint := encode(sha256(convert_to(jsonb_build_array(p_kind,p_title,v_evidence)::text,'UTF8')),'hex');
  -- Preserve the receivable -> queue lock order of financial update triggers.
  select * into strict v_row from public.contas_receber where id = p_receivable_id for update;
  select * into strict v_queue from public.banese_reconciliation_queue where receivable_id = p_receivable_id for update;
  select * into v_attempt from public.banese_reconciliation_attempts
    where run_id = p_run_id and receivable_id = p_receivable_id;
  if found then
    if v_attempt.bank_observation_fingerprint = v_fingerprint then return; end if;
    raise exception 'Conflicting Banese observation replay';
  end if;
  if v_queue.environment <> 'production' or v_queue.state <> 'LEASED'
    or v_queue.lease_run_id is distinct from p_run_id or v_queue.lease_until is null or v_queue.lease_until <= now()
    or v_row.gateway_environment is distinct from 'production' or v_row.gateway_provider is distinct from 'banese_card'
    or v_row.gateway_payment_method is distinct from 'BOLETO' or v_row.gateway_submission_channel is distinct from 'API'
    or v_row.gateway_submission_status not in ('API_REGISTERED','API_AMBIGUOUS') or v_row.gateway_submission_status is null
    or v_row.gateway_boleto_nosso_numero is null or v_row.gateway_boleto_nosso_numero is distinct from p_title->>'ourNumber'
    or v_row.updated_at is distinct from (p_title->>'receivableUpdatedAt')::timestamptz
    or v_row.status not in ('PENDENTE','VENCIDO','AGUARDANDO_CONFIRMACAO')
    or v_row.valor_pago is not null or v_row.data_pagamento is not null
    or v_row.manual_settlement_id is not null or v_row.gateway_cnab_file_id is not null then
    raise exception 'Stale Banese receipt or lease';
  end if;
  select * into strict v_tx from public.payment_gateway_transactions where receivable_id = p_receivable_id
    and provider_code = 'banese_card' and environment = 'production' and payment_method = 'BOLETO' for share;
  if v_tx.id is distinct from (p_title->>'transactionId')::uuid or v_tx.updated_at is null or
    v_tx.updated_at is distinct from (p_title->>'transactionUpdatedAt')::timestamptz then
    raise exception 'Concurrent Banese transaction';
  end if;
  if v_identity and (
    v_queue.modality is distinct from 'TECNICO' or v_row.categoria is distinct from 'MENSALIDADE'
    or v_row.tipo_lancamento is distinct from 'PARCELA'
    or v_row.gateway_submission_status is distinct from 'API_REGISTERED'
    or v_row.gateway_status is distinct from 'PENDING' or v_tx.remote_status is distinct from 'PENDING'
    or v_row.gateway_settlement_recorded_at is not null or v_row.gateway_settlement_evidence is not null
    or v_row.manual_settlement_reversed_at is not null or v_row.renegotiation_agreement_id is not null
    or coalesce(v_tx.raw_payload->>'importSource','') not in ('BANESE_API_LEGACY_DISCOVERY','BANESE_PORTAL_LEGACY_PDF')
    or v_tx.bank_slip_our_number is distinct from v_row.gateway_boleto_nosso_numero
    or v_tx.remote_payment_id is distinct from v_row.gateway_boleto_nosso_numero
    or v_row.gateway_boleto_codigo_barras is null or v_row.gateway_boleto_linha_digitavel is null
    or v_tx.bank_slip_barcode is distinct from v_row.gateway_boleto_codigo_barras
    or v_tx.bank_slip_digitable_line is distinct from v_row.gateway_boleto_linha_digitavel
  ) then
    raise exception 'Unverified imported Banese title';
  end if;
  if v_review then
    if coalesce(v_row.gateway_last_error,'') not in ('', 'Consulta Banese requer revisão financeira.',
        'Não foi possível confirmar o título no Banese.', v_marker) then
      raise exception 'Concurrent Banese financial operation';
    end if;
    update public.contas_receber set gateway_last_error = v_marker, gateway_synced_at = now(), updated_at = now()
      where id = p_receivable_id;
    perform public.record_banese_reconciliation_attempt(p_run_id,p_receivable_id,'ERROR','PAID',p_kind,null,p_duration_ms);
    update public.banese_reconciliation_queue set state = 'QUARANTINED',next_check_at = null,last_pending_verified_at = null
      where receivable_id = p_receivable_id;
  else
    if v_row.gateway_last_error = v_marker or v_row.gateway_status is distinct from 'PENDING' then
      raise exception 'Conflicting Banese title state';
    end if;
    perform public.record_banese_reconciliation_attempt(p_run_id,p_receivable_id,'PENDING','PENDING',null,null,p_duration_ms);
    update public.banese_reconciliation_queue set last_pending_verified_at = last_checked_at where receivable_id = p_receivable_id;
  end if;
  update public.banese_reconciliation_attempts set payment_review_evidence = v_evidence,
    bank_observation_fingerprint = v_fingerprint where run_id = p_run_id and receivable_id = p_receivable_id;
end;
$function$;

revoke all on function public.record_banese_payment_observation(uuid,uuid,integer,text,jsonb,date,numeric,numeric,numeric,numeric)
  from public, anon, authenticated;
grant execute on function public.record_banese_payment_observation(uuid,uuid,integer,text,jsonb,date,numeric,numeric,numeric,numeric)
  to service_role;

create trigger protect_banese_document_review before update of state on public.banese_reconciliation_queue
  for each row when (old.state = 'QUARANTINED' and old.last_error_class = 'BANK_PAYMENT_IDENTITY_REVIEW'
    and new.state in ('READY','LEASED'))
  execute function internal_finance.preserve_banese_payment_variance_queue();

-- Fail closed for older deployments of the interactive API as well as the worker.
-- The snapshot is prepared by the service only. Validate against the locked transaction.
do $upgrade$
declare
  fn regprocedure := 'public.persist_banese_reconciliation_snapshot(uuid,text,text,timestamp with time zone,text,text,numeric,date,text,text,jsonb,boolean,boolean,boolean,boolean,numeric,date,text,text,text,text,text,jsonb,jsonb,jsonb)'::regprocedure;
  body text := pg_catalog.pg_get_functiondef(fn);
  anchor constant text := '  if v_transaction_count = 0 then';
  guard constant text := $guard$
  if p_environment = 'production' and p_should_settle and v_transaction_count = 1
    and v_transaction.raw_payload->>'importSource' in ('BANESE_API_LEGACY_DISCOVERY','BANESE_PORTAL_LEGACY_PDF') then
    if p_transaction_snapshot->>'importedPaymentIdentity' = 'DOCUMENT_REVIEWED' then
      if v_transaction.raw_payload->>'importSource' <> 'BANESE_API_LEGACY_DISCOVERY'
        or p_transaction_snapshot#>>'{paymentVarianceReview,identityConflict}' is distinct from 'PAYMENT_ENVELOPE_DOCUMENT_NUMBER'
        or v_receivable.gateway_last_error is distinct from 'Pagamento confirmado pelo Banese, em revisão financeira.'
        or not exists (
          select 1 from public.banese_reconciliation_queue q
          join public.banese_reconciliation_attempts a
            on a.receivable_id = q.receivable_id and a.created_at = q.last_checked_at
          where q.receivable_id = p_receivable_id and q.environment = 'production' and q.modality = 'TECNICO'
            and q.state = 'QUARANTINED' and q.last_error_class = 'BANK_PAYMENT_IDENTITY_REVIEW'
            and a.environment = q.environment and a.result = 'ERROR' and a.remote_status = 'PAID'
            and a.error_class = q.last_error_class
            and a.payment_review_evidence @> jsonb_build_object('source','PagamentosEfetivados',
              'identityConflict','PAYMENT_ENVELOPE_DOCUMENT_NUMBER','amount',p_payment_total,'paymentDate',p_payment_date)
        ) then
        raise exception 'Banese document review does not match the recorded payment';
      end if;
    elsif p_transaction_snapshot->>'importedPaymentIdentity' is distinct from 'MATCHED'
      or (v_receivable.gateway_last_error = 'Pagamento confirmado pelo Banese, em revisão financeira.'
        and not (p_transaction_snapshot ? 'paymentVarianceReview')) then
      raise exception 'Imported Banese settlement requires verified payment identity';
    end if;
  end if;
$guard$;
begin
  if length(body) - length(replace(body,anchor,'')) <> length(anchor) then
    raise exception 'Banese persistence contract changed';
  end if;
  execute replace(body,anchor,guard || anchor);
end;
$upgrade$;
commit;
