BEGIN;
ALTER TABLE public.receivable_manual_settlements
  ADD COLUMN banese_intent_at timestamptz,
  ADD COLUMN banese_terminal_evidence jsonb,
  ADD CONSTRAINT manual_technical_bank_proof_shape CHECK (
    banese_terminal_evidence IS NULL OR (
      provider_code IS NOT DISTINCT FROM 'banese_card' AND requires_remote_cancellation
      AND jsonb_typeof(banese_terminal_evidence)='object'
      AND coalesce(banese_terminal_evidence->>'remoteStatus','') IN ('EXPIRED','CANCELED')
      AND ((banese_terminal_evidence->>'remoteStatus'='EXPIRED')=(remote_canceled_at IS NULL))
    )
  );

-- Legacy workflow uses this existing intermediate state as a processing fence.
-- The evidence and event describe which bank outcome actually occurred.
ALTER TABLE public.receivable_manual_settlement_events
  DROP CONSTRAINT receivable_manual_settlement_events_type_check,
  ADD CONSTRAINT receivable_manual_settlement_events_type_check CHECK (event_type IN (
    'STARTED','REMOTE_CANCELED','REMOTE_CANCELLATION_FAILED','REMOTE_CANCELLATION_PREFLIGHT_FAILED',
    'LOCAL_SETTLEMENT_FAILED','LOCAL_SETTLEMENT_COMPLETED','LOCAL_SETTLEMENT_REPLAYED',
    'LOCAL_SETTLEMENT_REVERSED','REVIEW_CANCELED','REMOTE_EXPIRED_CONFIRMED'
  ));

CREATE FUNCTION internal_receivable_payments.manual_technical_source(
  a public.receivable_manual_settlements
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE inspected jsonb; r jsonb;
BEGIN
 inspected:=internal_receivable_payments.inspect_source(a.receivable_id,
   jsonb_build_object('paymentDate',a.payment_date),a.id);
 r:=inspected->'receivable';
 IF inspected->'technicalTitle' IS DISTINCT FROM 'true'::jsonb
    OR a.provider_code IS DISTINCT FROM 'banese_card' OR NOT a.requires_remote_cancellation
    OR a.environment IS DISTINCT FROM r->>'gateway_environment'
    OR a.remote_payment_id IS DISTINCT FROM r->>'gateway_payment_id'
    OR a.remote_payment_link_id IS NOT NULL
    OR a.polo_id IS DISTINCT FROM (r->>'polo_id')::uuid
    OR a.principal_cents IS DISTINCT FROM round((r->>'valor')::numeric*100)::bigint
    OR a.receivable_snapshot->>'gateway_status' IS DISTINCT FROM r->>'gateway_status'
    OR a.receivable_snapshot->>'gateway_boleto_nosso_numero' IS DISTINCT FROM r->>'gateway_boleto_nosso_numero'
    OR a.receivable_snapshot->>'status' IS DISTINCT FROM r->>'status'
    OR NOT EXISTS (SELECT 1 FROM public.contas_bancarias b WHERE b.id=a.account_id AND b.ativo
      AND (b.polo_id IS NULL OR b.polo_id=a.polo_id))
    OR EXISTS(SELECT 1 FROM public.financial_payment_events WHERE source_kind='RECEIVABLE' AND source_id=a.receivable_id)
    OR EXISTS(SELECT 1 FROM internal_receivable_payments.attempts WHERE receivable_id=a.receivable_id
      AND state IN ('READY','LEASED','INTENT','REVIEW')) THEN
   RAISE EXCEPTION 'MANUAL_TECHNICAL_SOURCE_CHANGED' USING ERRCODE='PT409';
 END IF;
 RETURN inspected || jsonb_build_object('sourceFingerprint',
   md5(internal_other_credit_cancellation.snapshot(a.receivable_id)::text));
END $$;
REVOKE ALL ON FUNCTION internal_receivable_payments.manual_technical_source(public.receivable_manual_settlements)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.inspect_manual_technical_receipt_service(
  p_settlement_id uuid,p_lease_token uuid,p_intent_fingerprint text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.receivable_manual_settlements%ROWTYPE; inspected jsonb; confirm_only boolean;
BEGIN
 PERFORM internal_other_credit_cancellation.service_only();
 SELECT * INTO a FROM public.receivable_manual_settlements WHERE id=p_settlement_id FOR UPDATE;
 IF NOT FOUND OR p_lease_token IS NULL OR a.state<>'STARTED' OR a.lease_token IS DISTINCT FROM p_lease_token
   OR a.lease_expires_at IS NULL OR a.lease_expires_at<=clock_timestamp() OR a.banese_terminal_evidence IS NOT NULL THEN
   RAISE EXCEPTION 'MANUAL_TECHNICAL_LEASE_INVALID' USING ERRCODE='PT409';
 END IF;
 inspected:=internal_receivable_payments.manual_technical_source(a);
 confirm_only:=a.banese_intent_at IS NOT NULL OR inspected#>>'{receivable,gateway_status}' IN ('EXPIRED','CANCELED');
 IF p_intent_fingerprint IS NULL THEN
   RETURN inspected || jsonb_build_object('mode',CASE WHEN confirm_only THEN 'CONFIRM_ONLY' ELSE 'CANCEL_ALLOWED' END,
     'previousIntent',a.banese_intent_at IS NOT NULL);
 END IF;
 IF confirm_only OR inspected->>'sourceFingerprint' IS DISTINCT FROM p_intent_fingerprint THEN
   RAISE EXCEPTION 'MANUAL_TECHNICAL_INTENT_DENIED' USING ERRCODE='PT409';
 END IF;
 UPDATE public.receivable_manual_settlements SET banese_intent_at=clock_timestamp() WHERE id=a.id;
 RETURN jsonb_build_object('started',true);
END $$;
REVOKE ALL ON FUNCTION public.inspect_manual_technical_receipt_service(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inspect_manual_technical_receipt_service(uuid,uuid,text) TO service_role;
COMMIT;
