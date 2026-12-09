SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='15s';

CREATE FUNCTION internal_proesc.v2_pack_next_failed_pages()
RETURNS integer LANGUAGE plpgsql SET search_path TO '' AS $job$
DECLARE v_run uuid;
BEGIN
  PERFORM internal_proesc.require_archive_database_operator();
  IF NOT pg_try_advisory_xact_lock(hashtextextended('proesc:v2:runtime',0)) THEN RETURN 0; END IF;
  SELECT r.id INTO v_run
  FROM internal_proesc.v2_runs r
  WHERE r.status='FAILED' AND r.finished_at<now()-interval '30 days'
    AND NOT EXISTS(SELECT 1 FROM internal_proesc.v2_tasks t WHERE t.run_id=r.id AND t.lease_until>now())
    AND EXISTS(
      SELECT 1 FROM internal_proesc.v2_tasks t JOIN internal_proesc.v2_pages p ON p.task_id=t.id
      WHERE t.run_id=r.id GROUP BY t.id
      HAVING count(*) BETWEEN 1 AND 500 AND sum(octet_length((to_jsonb(p)-'task_id')::text)+2)<524288
    )
  ORDER BY r.finished_at,r.id LIMIT 1;
  IF v_run IS NULL THEN RETURN 0; END IF;
  RETURN internal_proesc.v2_pack_failed_pages(v_run);
END;
$job$;
REVOKE ALL ON FUNCTION internal_proesc.v2_pack_next_failed_pages() FROM PUBLIC, anon, authenticated, service_role;

SELECT cron.schedule('pack-proesc-v2-failed-pages','1,11,21,31,41,51 * * * *',
$sql$SET lock_timeout='2s'; SET statement_timeout='15s'; SELECT internal_proesc.v2_pack_next_failed_pages();$sql$);
