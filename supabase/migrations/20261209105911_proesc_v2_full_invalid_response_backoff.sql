SET LOCAL lock_timeout = '3s';
DO $migration$
DECLARE
  v_before constant text := $before$  -- Do not start a new full inventory immediately after a failed apply.$before$;
  v_added constant text := $added$  -- Limit the automatic restart of a terminal full collection failure.
  -- An active run, a healthy full in the last day, and manual starts are unchanged.
  IF NOT EXISTS(SELECT 1 FROM internal_proesc.v2_runs WHERE status='RUNNING')
    AND NOT EXISTS(SELECT 1 FROM internal_proesc.v2_runs WHERE mode='FULL'
      AND status='COMPLETE' AND finished_at>now()-interval '24 hours')
    AND EXISTS (
      SELECT 1 FROM (
        SELECT id,status,finished_at FROM internal_proesc.v2_runs WHERE mode='FULL'
        ORDER BY created_at DESC,id DESC LIMIT 1
      ) latest_full
      WHERE latest_full.status='FAILED' AND latest_full.finished_at>now()-interval '30 minutes'
        AND EXISTS (SELECT 1 FROM internal_proesc.v2_tasks t WHERE t.run_id=latest_full.id
          AND t.status='FAILED' AND t.error_code='INVALID_RESPONSE')
    ) THEN
    RETURN jsonb_build_object('scheduled',false,'reason','V2_FULL_RESPONSE_BACKOFF');
  END IF;
$added$;
  v_definition text := pg_get_functiondef('public.proesc_v2_worker_service(text,jsonb)'::regprocedure);
BEGIN
  IF strpos(v_definition,v_added || v_before)>0 THEN RETURN; END IF;
  IF strpos(v_definition,'V2_FULL_APPLY_BACKOFF')=0
     OR strpos(v_definition,'V2_FULL_RESPONSE_BACKOFF')>0
     OR (length(v_definition)-length(replace(v_definition,v_before,'')))<>length(v_before) THEN
    RAISE EXCEPTION 'Unexpected Proesc V2 worker definition; nothing changed';
  END IF;
  EXECUTE replace(v_definition,v_before,v_added || v_before);
END;
$migration$;
