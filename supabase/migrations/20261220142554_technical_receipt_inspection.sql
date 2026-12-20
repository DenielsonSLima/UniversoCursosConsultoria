BEGIN;
-- A bank status alone never authorizes settlement of an imported or ambiguous title.
CREATE FUNCTION internal_receivable_payments.own_cycle_title(
  r public.contas_receber, t public.payment_gateway_transactions
) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(
   r.gateway_provider='banese_card' AND r.gateway_payment_method='BOLETO'
   AND r.gateway_submission_channel='API' AND r.gateway_submission_status='API_REGISTERED'
   AND r.gateway_cnab_file_id IS NULL AND r.gateway_creation_token IS NULL
   AND r.tipo_lancamento IN ('MATRICULA','REMATRICULA','PARCELA')
   AND r.renegotiation_agreement_id IS NULL AND r.ead_checkout_attempt_id IS NULL
   AND t.receivable_id=r.id AND t.provider_code=r.gateway_provider
   AND t.environment=r.gateway_environment AND t.payment_method='BOLETO'
   AND t.remote_payment_id=r.gateway_payment_id AND t.bank_slip_our_number=r.gateway_boleto_nosso_numero
   AND t.amount=r.valor AND NOT (t.raw_payload ? 'importSource')
   AND coalesce(to_jsonb(t)->>'is_legacy_import','false')='false'
   AND NOT EXISTS(SELECT 1 FROM internal_proesc.obligation_links WHERE receivable_id=r.id)
   AND EXISTS(SELECT 1 FROM internal_academic.technical_manual_cycle_runs run
     WHERE run.state='LOCAL_CREATED' AND run.matricula_id=r.matricula_id AND run.turma_id=r.turma_id
       AND r.id=ANY(run.receivable_ids)
       AND run.request_id::text=r.regra_financeira_tecnica_snapshot#>>'{cicloManual,requestId}'
       AND run.request_id::text=t.raw_payload#>>'{manualCycleIssuance,cycleRequestId}'
       AND run.cycle_number::text=t.raw_payload#>>'{manualCycleIssuance,cycleNumber}'),false);
$$;
REVOKE ALL ON FUNCTION internal_receivable_payments.own_cycle_title(public.contas_receber,public.payment_gateway_transactions)
 FROM PUBLIC,anon,authenticated,service_role;

-- Both entry points must validate the same bank identity. Only the server-side
-- manual handler can exempt the exact leased attempt it is currently processing.
CREATE FUNCTION internal_receivable_payments.inspect_source(p_id uuid,p_input jsonb,p_manual_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.contas_receber%ROWTYPE; t public.payment_gateway_transactions%ROWTYPE; doc text; has_events boolean; technical boolean;
BEGIN
 SELECT * INTO r FROM public.contas_receber WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR r.status NOT IN ('PENDENTE','VENCIDO') OR r.polo_id IS NULL OR r.valor<=0
   OR r.valor*100<>trunc(r.valor*100) OR r.manual_settlement_id IS NOT NULL
   OR r.gateway_creation_token IS NOT NULL OR r.gateway_cnab_file_id IS NOT NULL
   OR EXISTS(SELECT 1 FROM internal_academic.technical_printed_deadlines d
      WHERE d.receivable_id=p_id AND d.state<>'CONFIRMED')
   OR coalesce(r.origem_pagamento,'')~*'PROESC|SISTEMA_ANTERIOR'
   OR r.gateway_settlement_evidence IS NOT NULL OR r.gateway_settlement_recorded_at IS NOT NULL
   OR r.gateway_settlement_source IS NOT NULL OR r.gateway_settlement_channel IS NOT NULL
   OR upper(coalesce(r.asaas_status,'')) IN ('PAID','PAGO','RECEIVED','CONFIRMED','RECEIVED_IN_CASH')
   OR r.manual_settlement_reversed_at IS NOT NULL
   OR coalesce(r.manual_settlement_received_cents,0)<>0 OR coalesce(r.manual_settlement_principal_cents,0)<>0
   OR coalesce(r.manual_settlement_interest_cents,0)<>0 OR coalesce(r.manual_settlement_penalty_cents,0)<>0
   OR coalesce(r.manual_settlement_addition_cents,0)<>0 OR coalesce(r.manual_settlement_discount_cents,0)<>0
   OR nullif(r.gateway_transaction_receipt_url,'') IS NOT NULL
   OR EXISTS(SELECT 1 FROM internal_proesc.obligation_links WHERE receivable_id=p_id)
   OR EXISTS(SELECT 1 FROM public.emprestimos_financeiros WHERE conta_receber_id=p_id)
   OR EXISTS(SELECT 1 FROM public.convenios_financeiros_creditos WHERE conta_receber_id=p_id)
   OR EXISTS(SELECT 1 FROM public.receivable_renegotiation_source_items WHERE receivable_id=p_id AND released_at IS NULL)
   OR EXISTS(SELECT 1 FROM public.banese_cancellation_outbox WHERE receivable_id=p_id)
   OR EXISTS(SELECT 1 FROM internal_other_credit_cancellation.items WHERE receivable_id=p_id)
   OR EXISTS(SELECT 1 FROM public.receivable_manual_settlements WHERE receivable_id=p_id
      AND (p_manual_id IS NULL OR id IS DISTINCT FROM p_manual_id)
      AND state IN ('STARTED','REMOTE_CANCELED_LOCAL_PENDING','REVIEW_REQUIRED','COMPLETED')) THEN
   RAISE EXCEPTION 'PAYMENT_TITLE_REQUIRES_REVIEW';
 END IF;
 SELECT EXISTS(SELECT 1 FROM public.financial_payment_events WHERE source_kind='RECEIVABLE' AND source_id=p_id)
 INTO has_events;
 IF NOT has_events AND (coalesce(r.valor_pago,0)<>0 OR r.data_pagamento IS NOT NULL) THEN
   RAISE EXCEPTION 'PAYMENT_EXISTING_EVIDENCE';
 END IF;
 IF r.tipo_lancamento='DEPENDENCIA' AND
   (current_date>r.data_vencimento+60 OR (p_input->>'paymentDate')::date>r.data_vencimento+60) THEN
   RAISE EXCEPTION 'PAYMENT_DEPENDENCY_DEADLINE';
 END IF;
 PERFORM 1 FROM public.payment_gateway_transactions WHERE receivable_id=p_id ORDER BY id FOR UPDATE;
 IF coalesce(r.gateway_provider,'') IN ('','local') AND r.origem_pagamento IN ('LOCAL','PRESENCIAL')
   AND coalesce(r.gateway_status,'') IN ('','PENDING','OVERDUE')
   AND r.gateway_payment_id IS NULL AND r.asaas_payment_id IS NULL
   AND r.gateway_payment_link_id IS NULL AND r.asaas_payment_link_id IS NULL
   AND r.gateway_boleto_nosso_numero IS NULL AND r.nosso_numero_asaas IS NULL
   AND r.gateway_submission_channel IS NULL AND r.gateway_submission_status IS NULL
   AND r.gateway_invoice_url IS NULL AND r.gateway_bank_slip_url IS NULL
   AND r.gateway_pix_payload IS NULL AND r.asaas_invoice_url IS NULL
   AND r.asaas_bank_slip_url IS NULL AND r.gateway_boleto_issued_at IS NULL
   AND NOT EXISTS(SELECT 1 FROM public.payment_gateway_transactions WHERE receivable_id=p_id) THEN
   RETURN jsonb_build_object('mode','LOCAL','receivable',to_jsonb(r));
 END IF;
 IF r.gateway_provider IS DISTINCT FROM 'banese_card' OR r.gateway_payment_method IS DISTINCT FROM 'BOLETO'
   OR r.gateway_environment NOT IN ('production','sandbox') OR r.gateway_submission_channel IS DISTINCT FROM 'API'
   OR r.gateway_submission_status IS DISTINCT FROM 'API_REGISTERED' OR r.gateway_boleto_issued_at IS NULL
   OR r.gateway_financial_terms_confirmed_at IS NULL OR jsonb_typeof(r.gateway_financial_terms) IS DISTINCT FROM 'object'
   OR coalesce(r.gateway_status,'') NOT IN ('PENDING','OVERDUE','CANCELED','EXPIRED')
   OR r.gateway_payment_id IS DISTINCT FROM r.gateway_boleto_nosso_numero
   OR (SELECT count(*) FROM public.payment_gateway_transactions WHERE receivable_id=p_id)<>1 THEN
   RAISE EXCEPTION 'PAYMENT_REMOTE_TITLE_UNSUPPORTED';
 END IF;
 SELECT * INTO t FROM public.payment_gateway_transactions WHERE receivable_id=p_id;
 technical := internal_receivable_payments.own_cycle_title(r,t);
 IF (r.gateway_status='EXPIRED' OR t.remote_status='EXPIRED') AND
   (NOT technical OR t.remote_status IS DISTINCT FROM r.gateway_status) THEN
   RAISE EXCEPTION 'PAYMENT_EXPIRED_TITLE_REQUIRES_REVIEW';
 END IF;
 IF technical AND (r.gateway_status='CANCELED' OR t.remote_status='CANCELED')
    AND t.remote_status IS DISTINCT FROM r.gateway_status THEN
   RAISE EXCEPTION 'PAYMENT_TERMINAL_STATUS_MISMATCH';
 END IF;
 IF t.raw_payload->>'importSource'='BANESE_API_LEGACY_DISCOVERY'
   OR t.provider_code IS DISTINCT FROM r.gateway_provider OR t.environment IS DISTINCT FROM r.gateway_environment
   OR t.payment_method IS DISTINCT FROM 'BOLETO' OR t.amount IS DISTINCT FROM r.valor
   OR t.origin_polo_id IS DISTINCT FROM r.polo_id OR r.gateway_issuer_polo_id IS NULL
   OR t.issuer_polo_id IS DISTINCT FROM r.gateway_issuer_polo_id
   OR t.remote_payment_id IS DISTINCT FROM r.gateway_payment_id
   OR t.bank_slip_our_number IS DISTINCT FROM r.gateway_boleto_nosso_numero
   OR t.bank_slip_digitable_line IS DISTINCT FROM r.gateway_boleto_linha_digitavel
   OR t.bank_slip_barcode IS DISTINCT FROM r.gateway_boleto_codigo_barras
   OR nullif(t.transaction_receipt_url,'') IS NOT NULL
   OR coalesce(t.remote_status,'') NOT IN ('PENDING','OVERDUE','CANCELED','EXPIRED') THEN
   RAISE EXCEPTION 'PAYMENT_TRANSACTION_CHANGED';
 END IF;
 PERFORM 1 FROM public.banese_reconciliation_queue WHERE receivable_id=p_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM public.banese_reconciliation_queue WHERE receivable_id=p_id
   AND (state='LEASED' OR lease_run_id IS NOT NULL OR lease_until>clock_timestamp())) THEN
   RAISE EXCEPTION 'PAYMENT_RECONCILIATION_BUSY';
 END IF;
 SELECT regexp_replace(cpf_cnpj,'[^0-9]','','g') INTO doc FROM public.parceiros WHERE id=r.cliente_id;
 IF r.data_vencimento IS NULL OR coalesce(r.gateway_boleto_convenio,'') !~ '^[0-9]{1,20}$'
   OR coalesce(r.gateway_boleto_nosso_numero,'') !~ '^[0-9]{9}$'
   OR coalesce(r.gateway_boleto_agencia,'') !~ '^[0-9]{3}$' OR r.gateway_boleto_agencia='000'
   OR coalesce(doc,'') !~ '^([0-9]{11}|[0-9]{14})$'
   OR coalesce(r.gateway_boleto_linha_digitavel,'') !~ '^[0-9]{47}$'
   OR coalesce(r.gateway_boleto_codigo_barras,'') !~ '^[0-9]{44}$' THEN
   RAISE EXCEPTION 'PAYMENT_REMOTE_IDENTITY_INCOMPLETE';
 END IF;
 RETURN jsonb_build_object('mode','BANK','receivable',to_jsonb(r),'payerDocument',doc,'transactionId',t.id,
   'technicalTitle',technical);
END $$;
REVOKE ALL ON FUNCTION internal_receivable_payments.inspect_source(uuid,jsonb,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION internal_receivable_payments.inspect(p_id uuid,p_input jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT internal_receivable_payments.inspect_source(p_id,p_input,NULL);
$$;
REVOKE ALL ON FUNCTION internal_receivable_payments.inspect(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Terminal local state and prior intent only permit GET. Guard both service
-- commands independently so a stale caller cannot create another intent.
DO $patch$
DECLARE src text; patched text;
BEGIN
 src:=pg_get_functiondef('public.claim_receivable_payment_service(uuid)'::regprocedure);
 patched:=replace(src,$old$WHEN a.intent_at IS NOT NULL THEN 'CONFIRM_ONLY'$old$,
   $new$WHEN a.intent_at IS NOT NULL OR inspected#>>'{receivable,gateway_status}' IN ('EXPIRED','CANCELED')
      THEN 'CONFIRM_ONLY'$new$);
 IF src=patched THEN RAISE EXCEPTION 'PAYMENT_CLAIM_SOURCE_DRIFT'; END IF;
 EXECUTE patched;
 src:=pg_get_functiondef('public.start_receivable_payment_service(uuid,uuid)'::regprocedure);
 patched:=replace(src,$old$IF inspected->>'mode'<>'BANK' OR$old$,
   $new$IF inspected#>>'{receivable,gateway_status}' IN ('EXPIRED','CANCELED') OR inspected->>'mode'<>'BANK' OR$new$);
 IF src=patched THEN RAISE EXCEPTION 'PAYMENT_START_SOURCE_DRIFT'; END IF;
 EXECUTE patched;
 src:=pg_get_functiondef('internal_financial_payments.preview_for_actor(uuid,text,uuid,jsonb)'::regprocedure);
 patched:=replace(src,$old$coalesce(r->>'gateway_status','') NOT IN ('CANCELED','CANCELLED')$old$,
   $new$coalesce(r->>'gateway_status','') NOT IN ('CANCELED','CANCELLED')
     AND NOT (r->>'gateway_provider'='banese_card' AND coalesce(r->>'gateway_status','')='EXPIRED')$new$);
 IF src=patched THEN RAISE EXCEPTION 'PAYMENT_PREVIEW_SOURCE_DRIFT'; END IF;
 EXECUTE patched;
END $patch$;
COMMIT;
