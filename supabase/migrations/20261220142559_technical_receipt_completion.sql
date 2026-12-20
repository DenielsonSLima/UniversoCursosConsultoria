BEGIN;
CREATE FUNCTION internal_receivable_payments.valid_terminal_proof(
  inspected jsonb, proof jsonb, had_intent boolean
) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(
   inspected->>'mode'='BANK'
   AND jsonb_typeof(proof)='object'
   AND proof->>'evidenceFingerprint' ~ '^[a-f0-9]{64}$'
   AND (proof->>'confirmedAt')::timestamptz BETWEEN clock_timestamp()-interval '2 minutes'
     AND clock_timestamp()+interval '30 seconds'
   AND proof->>'convenio'=inspected#>>'{receivable,gateway_boleto_convenio}'
   AND proof->>'nossoNumero'=inspected#>>'{receivable,gateway_boleto_nosso_numero}'
   AND proof->'strictEffectivePayments'='true'::jsonb AND proof->'identityValidated'='true'::jsonb
   AND proof->'termsValidated'='true'::jsonb AND proof->'paymentsCount'='0'::jsonb
   AND jsonb_typeof(proof->'mutationAttempted')='boolean' AND jsonb_typeof(proof->'alreadyCanceled')='boolean'
   AND (
     (proof->>'remoteStatus'='CANCELED' AND proof->'situationCode'='5'::jsonb
      AND inspected#>>'{receivable,gateway_status}'<>'EXPIRED'
      AND proof->'mutationAttempted'<>proof->'alreadyCanceled'
      AND (proof->'mutationAttempted'='false'::jsonb OR had_intent))
     OR
     (proof->>'remoteStatus'='EXPIRED' AND proof->'situationCode'='4'::jsonb
      AND inspected->'technicalTitle'='true'::jsonb AND NOT had_intent
      AND inspected#>>'{receivable,gateway_status}' IN ('PENDING','OVERDUE','EXPIRED')
      AND proof->'mutationAttempted'='false'::jsonb AND proof->'alreadyCanceled'='false'::jsonb)
   ),false);
$$;
REVOKE ALL ON FUNCTION internal_receivable_payments.valid_terminal_proof(jsonb,jsonb,boolean)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.complete_receivable_payment_service(p_attempt_id uuid,p_lease_token uuid,p_evidence jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a internal_receivable_payments.attempts%ROWTYPE; inspected jsonb; confirmed_at timestamptz; v_result jsonb;
BEGIN
 a:=internal_receivable_payments.lock_attempt(p_attempt_id);
 IF p_lease_token IS NULL OR a.lease_token IS DISTINCT FROM p_lease_token THEN RAISE EXCEPTION 'PAYMENT_LEASE_MISMATCH'; END IF;
 IF a.state='COMPLETE' THEN
   IF a.evidence IS DISTINCT FROM p_evidence THEN RAISE EXCEPTION 'PAYMENT_EVIDENCE_CONFLICT'; END IF;
   RETURN a.result||'{"replayed":true}'::jsonb;
 END IF;
 IF a.state NOT IN ('LEASED','INTENT') OR a.lease_until IS NULL OR a.lease_until<=clock_timestamp() THEN
   RAISE EXCEPTION 'PAYMENT_LEASE_EXPIRED';
 END IF;
 inspected:=internal_receivable_payments.inspect(a.receivable_id,a.input);
 IF internal_other_credit_cancellation.snapshot(a.receivable_id) IS DISTINCT FROM a.snapshot THEN
   RAISE EXCEPTION 'PAYMENT_SNAPSHOT_CHANGED';
 END IF;
 IF jsonb_typeof(p_evidence) IS DISTINCT FROM 'object'
   OR coalesce(p_evidence->>'evidenceFingerprint','') !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'PAYMENT_EVIDENCE_MISSING'; END IF;
 confirmed_at:=(p_evidence->>'confirmedAt')::timestamptz;
 IF confirmed_at IS NULL OR confirmed_at<clock_timestamp()-interval '2 minutes'
   OR confirmed_at>clock_timestamp()+interval '30 seconds' THEN RAISE EXCEPTION 'PAYMENT_STALE_PROOF'; END IF;
 IF inspected->>'mode'='LOCAL' THEN
   IF p_evidence->>'remoteStatus' IS DISTINCT FROM 'LOCAL' OR a.intent_at IS NOT NULL
     OR p_evidence->>'convenio' IS NOT NULL OR p_evidence->>'nossoNumero' IS NOT NULL
     OR p_evidence->'mutationAttempted' IS DISTINCT FROM 'false'::jsonb THEN
     RAISE EXCEPTION 'PAYMENT_LOCAL_PROOF_INVALID';
   END IF;
 ELSE
   IF NOT internal_receivable_payments.valid_terminal_proof(
     inspected,p_evidence,a.intent_at IS NOT NULL) THEN
     RAISE EXCEPTION 'PAYMENT_BANK_PROOF_INVALID';
   END IF;
 END IF;
 -- Release only within this transaction. Any failure rolls the state back; the
 -- source row remains locked through ledger append and remote-state projection.
 UPDATE internal_receivable_payments.attempts SET state='COMPLETE' WHERE id=a.id;
 v_result:=internal_financial_payments.append_payment(a.actor_id,'RECEIVABLE',a.receivable_id,a.input,inspected->>'mode'='BANK');
 IF inspected->>'mode'='BANK' THEN
   UPDATE public.payment_gateway_transactions SET remote_status=p_evidence->>'remoteStatus',last_error=NULL,
     synced_at=clock_timestamp(),updated_at=clock_timestamp()
     WHERE id=(inspected->>'transactionId')::uuid AND receivable_id=a.receivable_id;
   UPDATE public.contas_receber SET gateway_status=p_evidence->>'remoteStatus',gateway_synced_at=clock_timestamp(),
     gateway_last_error=NULL,updated_at=clock_timestamp() WHERE id=a.receivable_id;
 END IF;
 UPDATE public.banese_reconciliation_queue SET state='DONE',next_check_at=NULL,
   lease_run_id=NULL,lease_until=NULL,last_result='MANUAL_PAYMENT_RECORDED',updated_at=clock_timestamp()
   WHERE receivable_id=a.receivable_id;
 UPDATE internal_receivable_payments.attempts SET evidence=p_evidence,result=v_result,
   completed_at=clock_timestamp(),lease_until=NULL,review_reason=NULL WHERE id=a.id;
 RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.complete_receivable_payment_service(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.complete_receivable_payment_service(uuid,uuid,jsonb) TO service_role;
-- A financial event may only project the confirmed terminal status while
-- the transaction completing the corresponding receipt still holds the locks.
DO $patch$
DECLARE src text; patched text;
BEGIN
 src:=pg_get_functiondef('internal_receivable_payments.protect_ledger_bank_identity()'::regprocedure);
 patched:=replace(src,$old$NEW.gateway_status='CANCELED' AND OLD.gateway_status$old$,
   $new$NEW.gateway_status IN ('CANCELED','EXPIRED') AND OLD.gateway_status$new$);
 IF src=patched THEN RAISE EXCEPTION 'PAYMENT_RECEIVABLE_FENCE_DRIFT'; END IF;
 src:=patched;
 patched:=replace(src,$old$NEW.remote_status='CANCELED' AND OLD.remote_status$old$,
   $new$NEW.remote_status IN ('CANCELED','EXPIRED') AND OLD.remote_status$new$);
 IF src=patched THEN RAISE EXCEPTION 'PAYMENT_TRANSACTION_FENCE_DRIFT'; END IF;
 EXECUTE patched;
END $patch$;
COMMIT;
