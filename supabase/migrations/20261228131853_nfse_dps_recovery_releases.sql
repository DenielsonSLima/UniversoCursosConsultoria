CREATE TABLE IF NOT EXISTS private.nfse_dps_recovery_releases (
 operation_id uuid PRIMARY KEY REFERENCES private.nfse_individual_operations(id),
 prior_job_id uuid NOT NULL REFERENCES private.nfse_reconciliation_jobs(id),
 original_result jsonb NOT NULL,
 signed_sha256 text NOT NULL CHECK (signed_sha256 ~ '^[0-9a-f]{64}$'),
 observed_at timestamptz NOT NULL,
 observed_http_status integer NOT NULL CHECK (observed_http_status=404),
 evidence text NOT NULL,
 released_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE private.nfse_dps_recovery_releases FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE private.nfse_dps_recovery_releases ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION private.guard_nfse_released_dps_removal()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS (
 SELECT 1 FROM private.nfse_queue_operation_links l
 JOIN private.nfse_dps_recovery_releases r ON r.operation_id=l.operation_id
 JOIN private.nfse_individual_operations o ON o.id=l.operation_id
 WHERE l.source_kind='ACADEMIC_QUEUE' AND l.source_id=NEW.document_id
 AND o.state IN ('PREVIEWED','PROCESSING','AWAITING_CONFIRMATION')
 ) THEN RAISE EXCEPTION 'DPS original preservada. Consulte ou emita esta mesma preparação.' USING ERRCODE='40001'; END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION private.guard_nfse_released_dps_removal() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER nfse_guard_released_dps_removal BEFORE INSERT ON private.nfse_queue_removals FOR EACH ROW EXECUTE FUNCTION private.guard_nfse_released_dps_removal();
CREATE OR REPLACE FUNCTION private.rearm_nfse_released_dps_job()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF OLD.state='PREVIEWED' AND NEW.state='PROCESSING' AND EXISTS (
 SELECT 1 FROM private.nfse_dps_recovery_releases r WHERE r.operation_id=NEW.id
 AND r.signed_sha256=encode(sha256(convert_to(NEW.signed_dps_xml,'UTF8')),'hex')
 ) THEN
 WITH resumed AS (
 UPDATE private.nfse_reconciliation_jobs SET state='READY',last_code='PENDING',lease_token=NULL,lease_until=NULL,
 next_check_at=now()+interval '3 seconds',updated_at=now()
 WHERE operation_id=NEW.id AND target_kind='ISSUE' AND target_id=NEW.id AND state='DONE' AND last_code='INELIGIBLE'
 RETURNING id,attempt_count)
 INSERT INTO private.nfse_reconciliation_audit(job_id,action,attempt_count,code)
 SELECT id,'ENQUEUE',attempt_count,'RECOVERY_REARMED' FROM resumed;
 END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION private.rearm_nfse_released_dps_job() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_nfse_released_dps_rearm AFTER UPDATE OF state ON private.nfse_individual_operations FOR EACH ROW EXECUTE FUNCTION private.rearm_nfse_released_dps_job();