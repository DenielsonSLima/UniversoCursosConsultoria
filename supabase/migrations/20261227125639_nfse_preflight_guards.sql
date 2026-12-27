BEGIN;
-- The executor supports ME/EPP, assessment 1, no special ISS regime.
-- Verify the frozen model, the unit and, when supplied, the actual payload.
CREATE FUNCTION private.assert_nfse_preview_facts(
  p_snapshot jsonb, p_command jsonb, p_created_at timestamptz, p_payload jsonb DEFAULT NULL
) RETURNS void LANGUAGE plpgsql STABLE SET search_path='' AS $function$
DECLARE
  v_cfg jsonb:=p_snapshot->'configuration';
  v_model jsonb:=p_snapshot#>'{model,definition}';
  v_people jsonb:=v_model->'peopleOptions';
  v_sn text:=v_people->>'simpleNationalOption';
  v_assessment text:=v_people->>'simpleNationalAssessment';
  v_special text:=v_model#>>'{valuesOptions,iss,specialTaxRegime}';
  v_kind text:=p_command#>>'{source,kind}';
  v_day text:=p_command->>'competenceDate';
  v_mode text:=v_people->>'competenceMode';
BEGIN
  IF (v_cfg @> '{"opSimpNac":"3","regApTribSN":"1","regEspTrib":"0"}') IS NOT TRUE
    OR jsonb_typeof(v_people->'simpleNationalOption') IS DISTINCT FROM 'string'
    OR v_sn NOT IN ('3','FROM_ESTABLISHMENT')
    OR (v_assessment IS NULL AND v_sn<>'FROM_ESTABLISHMENT')
    OR (v_assessment IS NOT NULL AND (jsonb_typeof(v_people->'simpleNationalAssessment') <> 'string'
      OR v_assessment NOT IN ('1','FROM_ESTABLISHMENT')))
    OR jsonb_typeof(v_model#>'{valuesOptions,iss,specialTaxRegime}') IS DISTINCT FROM 'string'
    OR v_special NOT IN ('0','FROM_ESTABLISHMENT')
    OR (p_payload IS NOT NULL AND (p_payload->'issuer' @>
      '{"simpleNationalOption":"3","simpleNationalAssessment":"1","specialTaxRegime":"0"}') IS NOT TRUE)
  THEN
    RAISE EXCEPTION 'Confira o perfil tributário da unidade e do modelo.' USING ERRCODE='PFS01';
  END IF;
  -- For academic sources the queue basis already contains the confirmed payment reference.
  -- A fixed date must agree with that reference. Explicit service dates cannot override the model.
  IF v_day IS NULL OR v_kind IS NULL OR v_kind NOT IN ('PARTNER_SERVICE','ACADEMIC_QUEUE')
    OR v_day IS DISTINCT FROM p_command->>'serviceDate'
    OR v_day IS DISTINCT FROM p_snapshot->>'serviceDate'
    OR v_mode IS NULL OR v_mode NOT IN ('FIXED_DATE','ISSUE_DATE')
    OR (v_mode='FIXED_DATE' AND v_day IS DISTINCT FROM v_people->>'competenceDate')
    OR (v_kind='ACADEMIC_QUEUE' AND v_day IS DISTINCT FROM p_snapshot->>'competenceDate')
    OR (v_kind='PARTNER_SERVICE' AND v_mode='ISSUE_DATE'
      AND v_day IS DISTINCT FROM to_char(p_created_at AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD'))
  THEN
    RAISE EXCEPTION 'A competência não corresponde à origem e à regra do modelo.' USING ERRCODE='PFS02';
  END IF;
  PERFORM private.assert_nfse_ibs_cbs_calendar(p_snapshot,v_day::date);
END;
$function$;
REVOKE ALL ON FUNCTION private.assert_nfse_preview_facts(jsonb,jsonb,timestamptz,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;

-- Serialize with the same source locks as the logical removal RPCs. A separate
-- statement after the lock must see a removal that committed while waiting.
CREATE FUNCTION private.assert_nfse_source_active(
  p_kind text,p_id uuid,p_polo uuid,p_environment text
) RETURNS void LANGUAGE plpgsql SET search_path='' AS $function$
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'A origem exige READ COMMITTED.' USING ERRCODE='25001';
  END IF;
  IF p_kind='ACADEMIC_QUEUE' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('nfse-academic-scope:'||p_polo||':'||p_environment,0));
    PERFORM 1 FROM private.nfse_queue_documents
      WHERE id=p_id AND polo_id=p_polo AND environment=p_environment FOR SHARE;
    IF FOUND AND NOT EXISTS(SELECT 1 FROM private.nfse_queue_removals WHERE document_id=p_id) THEN RETURN; END IF;
  ELSIF p_kind='PARTNER_SERVICE' THEN
    PERFORM 1 FROM private.nfse_partner_services
      WHERE id=p_id AND polo_id=p_polo AND environment=p_environment FOR SHARE;
    IF FOUND AND NOT EXISTS(SELECT 1 FROM private.nfse_partner_service_removals WHERE service_id=p_id) THEN RETURN; END IF;
  END IF;
  RAISE EXCEPTION 'A preparação não está mais disponível na fila.' USING ERRCODE='PFS03';
END;
$function$;
REVOKE ALL ON FUNCTION private.assert_nfse_source_active(text,uuid,uuid,text)
  FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
