-- Bound retries after an unsuccessful full V2 inventory without touching
-- authorized financial projections, manual operations, or active runs.
SET LOCAL lock_timeout = '3s';

DO $migration$
DECLARE
  v_before constant text := $before$  IF NOT EXISTS(SELECT 1 FROM internal_proesc.v2_runs WHERE status='RUNNING')
    AND EXISTS(SELECT 1 FROM internal_proesc.v2_runs WHERE created_at>now()-interval '15 minutes') THEN$before$;
  v_after constant text := $after$  -- Do not start a new full inventory immediately after a failed apply.
  -- Active runs, manual starts, and recent-mode scheduling are untouched.
  IF NOT EXISTS(SELECT 1 FROM internal_proesc.v2_runs WHERE status='RUNNING')
    AND NOT EXISTS(SELECT 1 FROM internal_proesc.v2_runs WHERE mode='FULL' AND status='COMPLETE'
      AND finished_at>now()-interval '24 hours')
    AND EXISTS (
      SELECT 1 FROM (
        SELECT id,status,finished_at FROM internal_proesc.v2_runs WHERE mode='FULL'
        ORDER BY created_at DESC,id DESC LIMIT 1
      ) latest_full
      WHERE latest_full.status='FAILED' AND latest_full.finished_at>now()-interval '30 minutes'
        AND EXISTS (SELECT 1 FROM internal_proesc.v2_tasks t WHERE t.run_id=latest_full.id
          AND t.status='FAILED' AND t.error_code='APPLY_REJECTED')
    ) THEN
    RETURN jsonb_build_object('scheduled',false,'reason','V2_FULL_APPLY_BACKOFF');
  END IF;
  IF NOT EXISTS(SELECT 1 FROM internal_proesc.v2_runs WHERE status='RUNNING')
    AND EXISTS(SELECT 1 FROM internal_proesc.v2_runs WHERE created_at>now()-interval '15 minutes') THEN$after$;
  v_definition text := pg_get_functiondef('public.proesc_v2_worker_service(text,jsonb)'::regprocedure);
BEGIN
  IF strpos(v_definition,v_after)>0 THEN RETURN; END IF;
  IF (length(v_definition)-length(replace(v_definition,v_before,'')))<>length(v_before) THEN
    RAISE EXCEPTION 'Unexpected definition of public.proesc_v2_worker_service; no change applied';
  END IF;
  EXECUTE replace(v_definition,v_before,v_after);
END;
$migration$;
