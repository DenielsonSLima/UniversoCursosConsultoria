SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='15s';

CREATE TABLE internal_proesc.v2_failed_page_archive (
  task_id uuid PRIMARY KEY REFERENCES internal_proesc.v2_tasks(id),
  page_count integer NOT NULL CHECK (page_count BETWEEN 1 AND 500),
  pages jsonb NOT NULL CHECK (jsonb_typeof(pages)='array' AND jsonb_array_length(pages)=page_count),
  content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  archived_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE internal_proesc.v2_failed_page_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal_proesc.v2_failed_page_archive FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION internal_proesc.v2_pack_failed_pages(p_run uuid)
RETURNS integer LANGUAGE plpgsql SET search_path TO '' SET TimeZone TO 'UTC' AS $pack$
DECLARE v_run internal_proesc.v2_runs; v_batch record; v_moved integer; v_total integer:=0;
BEGIN
  PERFORM internal_proesc.require_archive_database_operator();
  IF NOT pg_try_advisory_xact_lock(hashtextextended('proesc:v2:runtime',0)) THEN
    RAISE EXCEPTION 'V2 ocupado; tente no próximo intervalo.' USING ERRCODE='55P03';
  END IF;
  SELECT * INTO STRICT v_run FROM internal_proesc.v2_runs WHERE id=p_run FOR UPDATE;
  IF v_run.status<>'FAILED' OR v_run.finished_at IS NULL OR v_run.finished_at>=now()-interval '30 days'
    OR EXISTS(SELECT 1 FROM internal_proesc.v2_tasks WHERE run_id=p_run AND lease_until>now()) THEN
    RAISE EXCEPTION 'Somente ciclos encerrados com falha há mais de 30 dias.' USING ERRCODE='55000';
  END IF;
  FOR v_batch IN
    SELECT p.task_id, count(*)::integer n, jsonb_agg(to_jsonb(p)-'task_id' ORDER BY p.page) payload
    FROM internal_proesc.v2_pages p JOIN internal_proesc.v2_tasks t ON t.id=p.task_id
    WHERE t.run_id=p_run GROUP BY p.task_id HAVING count(*)<=500 ORDER BY p.task_id LIMIT 50
  LOOP
    IF octet_length(v_batch.payload::text)>524288 THEN CONTINUE; END IF;
    INSERT INTO internal_proesc.v2_failed_page_archive(task_id,page_count,pages,content_sha256)
    VALUES(v_batch.task_id,v_batch.n,v_batch.payload,encode(sha256(convert_to(v_batch.payload::text,'UTF8')),'hex'));
    IF EXISTS (
      SELECT 1 FROM internal_proesc.v2_failed_page_archive a
      CROSS JOIN LATERAL jsonb_populate_recordset(NULL::internal_proesc.v2_pages,a.pages) packed
      LEFT JOIN internal_proesc.v2_pages live ON live.task_id=a.task_id AND live.page=packed.page
      WHERE a.task_id=v_batch.task_id
        AND (to_jsonb(live)-'task_id') IS DISTINCT FROM (to_jsonb(packed)-'task_id')
    ) THEN RAISE EXCEPTION 'O conteúdo restaurável não confere.'; END IF;
    DELETE FROM internal_proesc.v2_pages WHERE task_id=v_batch.task_id;
    GET DIAGNOSTICS v_moved=ROW_COUNT;
    IF v_moved<>v_batch.n THEN RAISE EXCEPTION 'Contagem da limpeza não confere.'; END IF;
    v_total:=v_total+v_moved;
  END LOOP;
  RETURN v_total;
END;
$pack$;
REVOKE ALL ON FUNCTION internal_proesc.v2_pack_failed_pages(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION internal_proesc.v2_restore_failed_pages(p_run uuid)
RETURNS integer LANGUAGE plpgsql SET search_path TO '' SET TimeZone TO 'UTC' AS $restore$
DECLARE v_batch internal_proesc.v2_failed_page_archive; v_count integer; v_total integer:=0;
BEGIN
  PERFORM internal_proesc.require_archive_database_operator();
  IF NOT pg_try_advisory_xact_lock(hashtextextended('proesc:v2:runtime',0)) THEN
    RAISE EXCEPTION 'V2 ocupado; tente no próximo intervalo.' USING ERRCODE='55P03';
  END IF;
  FOR v_batch IN SELECT a.* FROM internal_proesc.v2_failed_page_archive a
      JOIN internal_proesc.v2_tasks t ON t.id=a.task_id WHERE t.run_id=p_run ORDER BY a.task_id FOR UPDATE OF a
  LOOP
    IF encode(sha256(convert_to(v_batch.pages::text,'UTF8')),'hex')<>v_batch.content_sha256 THEN
      RAISE EXCEPTION 'Hash do arquivo técnico não confere.'; END IF;
    INSERT INTO internal_proesc.v2_pages(task_id,page,last_page,total,row_count,content_hash,observed_at,recorded_at,results)
    SELECT v_batch.task_id,p.page,p.last_page,p.total,p.row_count,p.content_hash,p.observed_at,p.recorded_at,p.results
      FROM jsonb_populate_recordset(NULL::internal_proesc.v2_pages,v_batch.pages) p
    ON CONFLICT (task_id,page) DO NOTHING;
    SELECT count(*) INTO v_count FROM jsonb_populate_recordset(NULL::internal_proesc.v2_pages,v_batch.pages) packed
      JOIN internal_proesc.v2_pages live ON live.task_id=v_batch.task_id AND live.page=packed.page
      WHERE (to_jsonb(live)-'task_id') IS NOT DISTINCT FROM (to_jsonb(packed)-'task_id');
    IF v_count<>v_batch.page_count THEN RAISE EXCEPTION 'Restauração divergente.'; END IF;
    DELETE FROM internal_proesc.v2_failed_page_archive WHERE task_id=v_batch.task_id;
    v_total:=v_total+v_count;
  END LOOP;
  RETURN v_total;
END;
$restore$;
REVOKE ALL ON FUNCTION internal_proesc.v2_restore_failed_pages(uuid) FROM PUBLIC, anon, authenticated, service_role;

DO $patch$
DECLARE v_definition text:=pg_get_functiondef('public.proesc_v2_runtime_service(text,uuid,jsonb)'::regprocedure);
  v_old text:=$old$    SELECT * INTO v_page FROM internal_proesc.v2_pages WHERE task_id=v_task.id AND page=v_page_number;
    IF FOUND THEN$old$;
  v_new text:=$new$    SELECT * INTO v_page FROM internal_proesc.v2_pages WHERE task_id=v_task.id AND page=v_page_number;
    IF NOT FOUND AND v_run.status='FAILED' THEN
      SELECT v_task.id,p.page,p.last_page,p.total,p.row_count,p.content_hash,p.observed_at,p.recorded_at,p.results
      INTO v_page
      FROM internal_proesc.v2_failed_page_archive a
      CROSS JOIN LATERAL jsonb_populate_recordset(NULL::internal_proesc.v2_pages,a.pages) p
      WHERE a.task_id=v_task.id AND p.page=v_page_number;
    END IF;
    IF FOUND THEN$new$;
BEGIN
  IF md5(v_definition)<>'3b286fce027f22b83d525fa15d040237' OR strpos(v_definition,v_old)=0 THEN
    RAISE EXCEPTION 'Rotina V2 mudou; revise antes de instalar.';
  END IF;
  EXECUTE replace(v_definition,v_old,v_new);
END;
$patch$;
