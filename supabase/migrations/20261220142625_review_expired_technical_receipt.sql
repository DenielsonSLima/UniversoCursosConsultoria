BEGIN;
-- Only the old, deterministic rejection BEFORE PUT can be closed by this route.
-- No cancellation, receipt or new idempotency key is generated here.
CREATE FUNCTION public.review_expired_technical_receipt_secure(
  p_receivable_id uuid, p_settlement_id uuid DEFAULT NULL,
  p_expected_updated_at timestamptz DEFAULT NULL, p_reason text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  r jsonb;
  a public.receivable_manual_settlements%ROWTYPE;
  actor uuid;
  closing boolean := p_settlement_id IS NOT NULL;
  previous_error constant text := 'Boleto Banese nao pode ser baixado na situacao 4 (EXPIRED).';
BEGIN
  r := internal_financial_payments.authorize_source(auth.uid(),'RECEIVABLE',p_receivable_id);
  SELECT id INTO STRICT actor FROM public.usuarios_sistema WHERE auth_user_id=auth.uid();
  IF closing AND (p_expected_updated_at IS NULL OR coalesce(length(btrim(p_reason)),0) NOT BETWEEN 10 AND 300) THEN
    RAISE EXCEPTION 'MANUAL_REVIEW_REASON_REQUIRED' USING ERRCODE='22023';
  END IF;
  IF NOT closing AND (p_expected_updated_at IS NOT NULL OR p_reason IS NOT NULL) THEN
    RAISE EXCEPTION 'MANUAL_REVIEW_PAYLOAD_INVALID' USING ERRCODE='22023';
  END IF;

  SELECT * INTO a FROM public.receivable_manual_settlements
  WHERE receivable_id=p_receivable_id
    AND ((closing AND id=p_settlement_id) OR (NOT closing AND state='REVIEW_REQUIRED'))
  FOR UPDATE;
  IF NOT FOUND THEN
    IF closing THEN RAISE EXCEPTION 'MANUAL_REVIEW_CHANGED' USING ERRCODE='PT409'; END IF;
    RETURN jsonb_build_object('status','NONE');
  END IF;
  IF closing AND a.state='CANCELED_AFTER_REVIEW' AND EXISTS (
    SELECT 1 FROM public.receivable_manual_settlement_events e
    WHERE e.settlement_id=a.id AND e.actor_id=actor AND e.event_type='REVIEW_CANCELED'
      AND e.details->>'reason'=btrim(p_reason) AND (e.details->>'previousUpdatedAt')::timestamptz=p_expected_updated_at
  ) THEN RETURN jsonb_build_object('status','CLOSED','replayed',true); END IF;

  IF a.state<>'REVIEW_REQUIRED' OR a.last_error IS DISTINCT FROM previous_error
    OR a.remote_canceled_at IS NOT NULL OR a.completed_at IS NOT NULL OR a.reversed_at IS NOT NULL
    OR a.lease_token IS NOT NULL OR a.lease_expires_at IS NOT NULL OR a.banese_intent_at IS NOT NULL
    OR a.banese_terminal_evidence IS NOT NULL OR a.result IS DISTINCT FROM '{}'::jsonb
    OR r->>'gateway_status' IS DISTINCT FROM 'EXPIRED'
    OR (closing AND a.updated_at IS DISTINCT FROM p_expected_updated_at)
    OR NOT EXISTS(SELECT 1 FROM public.receivable_manual_settlement_events e
      WHERE e.settlement_id=a.id AND e.event_type='REMOTE_CANCELLATION_FAILED'
      AND e.actor_id=a.actor_id AND e.details->>'error'=previous_error)
    OR EXISTS(SELECT 1 FROM public.receivable_manual_settlement_events e WHERE e.settlement_id=a.id
      AND (e.event_type NOT IN ('STARTED','REMOTE_CANCELLATION_FAILED')
        OR (e.event_type='REMOTE_CANCELLATION_FAILED' AND e.details->>'error' IS DISTINCT FROM previous_error))) THEN
    IF closing THEN RAISE EXCEPTION 'MANUAL_REVIEW_CHANGED' USING ERRCODE='PT409'; END IF;
    RETURN jsonb_build_object('status','BLOCKED');
  END IF;
  -- Recheck the original snapshot, effective source and other attempts with locks.
  PERFORM internal_receivable_payments.manual_technical_source(a);
  IF NOT closing THEN
    RETURN jsonb_build_object('status','REVIEWABLE','settlementId',a.id,'updatedAt',a.updated_at,
      'paymentDate',a.payment_date,'amountCents',a.received_cents,'paymentMethod',a.payment_method);
  END IF;
  UPDATE public.receivable_manual_settlements SET state='CANCELED_AFTER_REVIEW'
    WHERE id=a.id AND state='REVIEW_REQUIRED' AND updated_at=p_expected_updated_at;
  IF NOT FOUND THEN RAISE EXCEPTION 'MANUAL_REVIEW_CHANGED' USING ERRCODE='PT409'; END IF;
  INSERT INTO public.receivable_manual_settlement_events(settlement_id,actor_id,event_type,details)
    VALUES(a.id,actor,'REVIEW_CANCELED',jsonb_build_object('reason',btrim(p_reason),
      'previousUpdatedAt',a.updated_at,'outcome','EXPIRED_BEFORE_PUT','paymentRecorded',false));
  RETURN jsonb_build_object('status','CLOSED','replayed',false);
END $$;
REVOKE ALL ON FUNCTION public.review_expired_technical_receipt_secure(uuid,uuid,timestamptz,text)
  FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.review_expired_technical_receipt_secure(uuid,uuid,timestamptz,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
