-- Preserve the exact historical cancellation/renegotiation decision.
-- Non-canceled snapshots with an empty accounting_lines array cannot match it.
-- The implied prefilter matches the already-deployed partial history index.
SET LOCAL lock_timeout = '3s';

DO $migration$
DECLARE
  v_before constant text := $before$WHERE historical.link_id=v_link.id AND (historical.source_status='CANCELED'$before$;
  v_after constant text := $after$WHERE historical.link_id=v_link.id
      AND (historical.evidence_kind='PORTAL_CONFIRMED' OR historical.source_status='CANCELED'
        OR historical.accounting_lines<>'[]'::jsonb)
      AND (historical.source_status='CANCELED'$after$;
  v_definition text := pg_get_functiondef('internal_proesc.v2_apply_invoice(uuid,uuid)'::regprocedure);
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_index
    WHERE indexrelid=to_regclass('internal_proesc.proesc_snapshots_early_rule_history_idx')
      AND indrelid='internal_proesc.financial_snapshots'::regclass
      AND indisvalid AND indisready
  ) THEN RAISE EXCEPTION 'Required Proesc history index missing or invalid'; END IF;
  IF strpos(v_definition,v_after)>0 THEN RETURN; END IF;
  IF (length(v_definition)-length(replace(v_definition,v_before,'')))<>length(v_before) THEN
    RAISE EXCEPTION 'Unexpected definition of internal_proesc.v2_apply_invoice; no change applied';
  END IF;
  EXECUTE replace(v_definition,v_before,v_after);
END;
$migration$;
