BEGIN;
-- A saved regime must not strand an unsigned preview. Existing queue links, certificates,
-- preparation data and all signed/issued facts remain immutable. Only PREVIEW_QUEUE
-- can append a new basis. PREPARE checks the version observed by the Edge worker.

-- Keep number-only corrections separate. A simultaneous change in address, recipient,
-- amount, model, dates, issuer or any other tax field is NOT a regime revision.
CREATE FUNCTION private.nfse_ibs_cbs_regime_revision_only(p_previous jsonb,p_current jsonb,p_kind text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE STRICT SET search_path='' AS $function$
DECLARE
  v_expected jsonb:=p_previous;
  v_choice jsonb:=p_current#>'{configuration,ibsCbsRegime}';
BEGIN
  IF p_kind NOT IN ('PARTNER_SERVICE','ACADEMIC_QUEUE')
     OR p_current#>>'{configuration,opSimpNac}' IS DISTINCT FROM '3'
     OR v_choice IS NULL OR v_choice NOT IN ('"REGULAR"'::jsonb,'"SIMPLES"'::jsonb,'null'::jsonb)
     OR v_choice IS NOT DISTINCT FROM p_previous#>'{configuration,ibsCbsRegime}'
     OR jsonb_typeof(p_current->'configurationVersion') IS DISTINCT FROM 'number'
     OR jsonb_typeof(p_previous->'configurationVersion') IS DISTINCT FROM 'number'
     OR (p_current->>'configurationVersion')::integer <= (p_previous->>'configurationVersion')::integer THEN
    RETURN false;
  END IF;
  v_expected:=jsonb_set(v_expected,'{configuration,ibsCbsRegime}',v_choice);
  v_expected:=jsonb_set(v_expected,'{configurationVersion}',p_current->'configurationVersion');
  IF p_kind='ACADEMIC_QUEUE' THEN
    -- validate_nfse_queue_fiscal_review already regenerated and checked these identifiers
    -- and the review token from the canonical receipt facts, inside the same transaction.
    v_expected:=jsonb_set(v_expected,'{source,reviewId}',p_current#>'{source,reviewId}');
    v_expected:=jsonb_set(v_expected,'{source,reviewRevision}',p_current#>'{source,reviewRevision}');
    v_expected:=jsonb_set(v_expected,'{source,reviewBasis,token}',p_current#>'{source,reviewBasis,token}');
    v_expected:=jsonb_set(v_expected,'{source,reviewBasis,basis,configuration,ibsCbsRegime}',v_choice);
    v_expected:=jsonb_set(v_expected,'{source,reviewBasis,basis,issuer,configurationVersion}',p_current->'configurationVersion');
  END IF;
  RETURN v_expected IS NOT DISTINCT FROM p_current;
END;
$function$;
REVOKE ALL ON FUNCTION private.nfse_ibs_cbs_regime_revision_only(jsonb,jsonb,text)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION private.refresh_nfse_unsigned_address_for_actor(
  p_operation_id uuid,p_actor_id uuid,p_context_key uuid
) RETURNS private.nfse_individual_operations
LANGUAGE plpgsql SET search_path='' AS $function$
DECLARE
  v_op private.nfse_individual_operations%ROWTYPE;
  v_link private.nfse_queue_operation_links%ROWTYPE;
  v_cfg private.nfse_configurations%ROWTYPE;
  v_cert private.nfse_certificates%ROWTYPE;
  v_old jsonb; v_facts jsonb; v_revision integer; v_regime boolean; v_unsigned boolean;
BEGIN
  SELECT * INTO STRICT v_op FROM private.nfse_individual_operations WHERE id=p_operation_id FOR UPDATE;
  PERFORM private.authorize_nfse_individual_internal(p_actor_id,p_context_key,v_op.polo_id,v_op.environment,v_op.month);
  IF v_op.state<>'PREVIEWED' THEN RETURN v_op; END IF;
  SELECT * INTO STRICT v_link FROM private.nfse_queue_operation_links WHERE operation_id=v_op.id;
  v_old:=private.nfse_operation_effective_basis(v_op.id);
  v_unsigned:=v_op.signed_dps_xml IS NULL AND v_op.fiscal_input IS NULL AND v_op.dps_id IS NULL
    AND v_op.result IS NULL AND v_op.authorized_xml IS NULL;
  IF v_link.source_kind='ACADEMIC_QUEUE' THEN
    IF v_unsigned THEN
      PERFORM private.validate_nfse_queue_fiscal_review(p_actor_id,p_context_key,v_op.polo_id,
        v_op.environment,v_op.month,v_link.source_id,gen_random_uuid());
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('nfse-academic-scope:'||v_op.polo_id||':'||v_op.environment,0));
  ELSE
    PERFORM 1 FROM private.nfse_partner_services WHERE id=v_link.source_id FOR SHARE;
  END IF;
  PERFORM 1 FROM public.parceiros WHERE id=(v_op.command->>'partnerId')::uuid FOR SHARE;
  SELECT * INTO v_cfg FROM private.nfse_configurations
    WHERE polo_id=v_op.polo_id AND environment=v_op.environment FOR SHARE;
  v_facts:=private.nfse_queue_operation_basis(v_link.source_kind,v_link.source_id,v_op.polo_id,v_op.environment,v_op.month);
  SELECT * INTO v_cert FROM private.resolve_nfse_production_certificate(v_op.polo_id,v_op.environment,
    regexp_replace(v_op.snapshot#>>'{issuer,cnpj}','[^0-9]','','g'));
  IF v_cert.fingerprint IS DISTINCT FROM v_op.certificate_fingerprint OR v_cert.not_before>now() OR v_cert.expires_at<=now() THEN
    RAISE EXCEPTION 'O certificado mudou. Confira a preparação.' USING ERRCODE='40001';
  END IF;
  IF v_facts->>'fingerprint' IS DISTINCT FROM v_old->>'fingerprint' THEN
    v_regime:=private.nfse_ibs_cbs_regime_revision_only(v_old->'snapshot',v_facts->'snapshot',v_link.source_kind);
    IF NOT v_unsigned OR v_cfg.version IS NULL
       OR v_op.snapshot IS DISTINCT FROM ((v_old->'snapshot')||jsonb_build_object('command',v_op.command))
       OR v_old#>'{snapshot,configurationVersion}' IS DISTINCT FROM to_jsonb(v_op.configuration_version)
       OR v_facts#>'{snapshot,configurationVersion}' IS DISTINCT FROM to_jsonb(v_cfg.version)
       OR v_facts#>'{snapshot,configuration}' IS DISTINCT FROM v_cfg.definition
       OR (v_regime IS NOT TRUE AND private.nfse_address_refresh_invariants(v_old->'snapshot')
           IS DISTINCT FROM private.nfse_address_refresh_invariants(v_facts->'snapshot')) THEN
      RAISE EXCEPTION 'A origem fiscal mudou ou a DPS já foi preparada. Consulte a operação preservada.' USING ERRCODE='40001';
    END IF;
    PERFORM private.assert_nfse_ibs_cbs_calendar(v_facts->'snapshot',(v_op.command->>'competenceDate')::date);
    SELECT coalesce(max(revision),0)+1 INTO v_revision
      FROM private.nfse_operation_address_revisions WHERE operation_id=v_op.id;
    INSERT INTO private.nfse_operation_address_revisions(
      operation_id,revision,actor_id,previous_basis,basis,previous_fingerprint,basis_fingerprint)
    VALUES(v_op.id,v_revision,p_actor_id,v_old->'snapshot',v_facts->'snapshot',v_old->>'fingerprint',v_facts->>'fingerprint');
    UPDATE private.nfse_individual_operations SET snapshot=(v_facts->'snapshot')||jsonb_build_object('command',command),
      configuration_version=v_cfg.version WHERE id=v_op.id RETURNING * INTO v_op;
  END IF;
  UPDATE private.nfse_individual_operations SET expires_at=now()+interval '15 minutes',updated_at=now()
    WHERE id=v_op.id RETURNING * INTO v_op;
  INSERT INTO private.nfse_operation_actor_audit(
    operation_id,actor_id,context_id,action,before_state,after_state,dispatch)
  VALUES(v_op.id,p_actor_id,p_context_key,'REFRESH',v_op.state,v_op.state,false);
  RETURN v_op;
END;
$function$;
REVOKE ALL ON FUNCTION private.refresh_nfse_unsigned_address_for_actor(uuid,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.nfse_individual_operation_internal(
  p_actor_id uuid,p_context_key uuid,p_polo_id uuid,p_environment text,p_month text,
  p_request_id uuid,p_action text,p_preview_id uuid DEFAULT NULL,p_input jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET statement_timeout='15s' AS $function$
DECLARE v_link private.nfse_queue_operation_links%ROWTYPE; v_op private.nfse_individual_operations%ROWTYPE;
  v_facts jsonb; v_result jsonb; v_source uuid; v_cfg private.nfse_configurations%ROWTYPE;
BEGIN
  PERFORM private.authorize_nfse_individual_internal(p_actor_id,p_context_key,p_polo_id,p_environment,p_month);
  IF p_action='PREVIEW' THEN RAISE EXCEPTION 'Emita a partir da preparação de Alunos ou Serviços.' USING ERRCODE='22023'; END IF;
  IF p_action='PREVIEW_QUEUE' THEN
    IF p_preview_id IS NOT NULL THEN RAISE EXCEPTION 'Prévia inválida.' USING ERRCODE='22023'; END IF;
    RETURN private.nfse_queue_prepare_operation(p_actor_id,p_context_key,p_polo_id,p_environment,p_month,p_request_id,p_input);
  END IF;
  IF p_action='PREPARE' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('nfse-individual-scope:'||p_polo_id||':'||p_environment||':'||p_month||':'||p_request_id,0));
    SELECT * INTO v_op FROM private.nfse_individual_operations WHERE id=p_preview_id FOR UPDATE;
    IF v_op.id IS NULL OR v_op.polo_id IS DISTINCT FROM p_polo_id OR v_op.environment IS DISTINCT FROM p_environment
      OR v_op.month IS DISTINCT FROM p_month OR v_op.request_id IS DISTINCT FROM p_request_id THEN
      RAISE EXCEPTION 'Operação fora do contexto autorizado.' USING ERRCODE='42501'; END IF;
    -- A worker can be holding the previous snapshot while the user refreshes an unsigned preview.
    -- Compare to BOTH the current configuration and the operation version under the row locks.
    -- During rollout workers without a version can still sign an unchanged legacy preview.
    IF v_op.state='PREVIEWED' AND v_op.signed_dps_xml IS NULL THEN
      SELECT * INTO v_cfg FROM private.nfse_configurations
        WHERE polo_id=v_op.polo_id AND environment=v_op.environment FOR SHARE;
      IF v_op.configuration_version IS DISTINCT FROM v_cfg.version
        OR v_op.snapshot->'configuration' IS DISTINCT FROM v_cfg.definition
        OR ((p_input ? 'expectedConfigurationVersion' OR EXISTS (
          SELECT 1 FROM private.nfse_operation_address_revisions r WHERE r.operation_id=v_op.id
            AND r.previous_basis#>'{configuration,ibsCbsRegime}' IS DISTINCT FROM r.basis#>'{configuration,ibsCbsRegime}'
        )) AND p_input->'expectedConfigurationVersion' IS DISTINCT FROM to_jsonb(v_op.configuration_version)) THEN
        RAISE EXCEPTION 'A configuração fiscal mudou. Confira a prévia novamente.' USING ERRCODE='40001';
      END IF;
      PERFORM private.assert_nfse_ibs_cbs_calendar(v_op.snapshot,(v_op.command->>'competenceDate')::date);
    END IF;
    IF jsonb_typeof(p_input)='object' THEN p_input:=p_input-'expectedConfigurationVersion'; END IF;
    IF v_op.snapshot#>>'{model,definition,peopleOptions,recipientAddressSource}'='FROM_PARTNER' AND (
      coalesce(p_input#>>'{fiscalInput,recipient,address,number}','') IS DISTINCT FROM btrim(coalesce(v_op.snapshot#>>'{recipient,address,number}',''))
      OR coalesce(p_input#>>'{fiscalInput,recipient,address,street}','') IS DISTINCT FROM btrim(coalesce(v_op.snapshot#>>'{recipient,address,street}',''))
      OR coalesce(p_input#>>'{fiscalInput,recipient,address,district}','') IS DISTINCT FROM btrim(coalesce(v_op.snapshot#>>'{recipient,address,district}',''))
      OR coalesce(p_input#>>'{fiscalInput,recipient,address,complement}','') IS DISTINCT FROM btrim(coalesce(v_op.snapshot#>>'{recipient,address,complement}',''))
      OR coalesce(p_input#>>'{fiscalInput,recipient,address,postalCode}','') IS DISTINCT FROM regexp_replace(coalesce(v_op.snapshot#>>'{recipient,address,postalCode}',''),'[^0-9]','','g')) THEN
      RAISE EXCEPTION 'O endereço mudou. Atualize a prévia antes de preparar a DPS.' USING ERRCODE='40001'; END IF;
  END IF;
  IF p_action='CLAIM' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('nfse-individual-scope:'||p_polo_id||':'||p_environment||':'||p_month||':'||p_request_id,0));
    SELECT * INTO v_op FROM private.nfse_individual_operations WHERE id=p_preview_id FOR UPDATE;
    IF v_op.id IS NULL OR v_op.polo_id IS DISTINCT FROM p_polo_id OR v_op.environment IS DISTINCT FROM p_environment
      OR v_op.month IS DISTINCT FROM p_month OR v_op.request_id IS DISTINCT FROM p_request_id THEN
      RAISE EXCEPTION 'Operação fora do contexto autorizado.' USING ERRCODE='42501'; END IF;
    SELECT * INTO v_link FROM private.nfse_queue_operation_links WHERE operation_id=v_op.id;
    IF NOT FOUND AND v_op.state='PREVIEWED' THEN
      RAISE EXCEPTION 'A emissão exige uma origem normal preparada.' USING ERRCODE='42501'; END IF;
    IF v_link.operation_id IS NOT NULL AND v_op.state='PREVIEWED' THEN
      IF v_link.source_kind='ACADEMIC_QUEUE' THEN
        -- This is the same lock used by preparation/removal/review. No removal can release receipts after CLAIM.
        PERFORM pg_advisory_xact_lock(hashtextextended('nfse-academic-scope:'||p_polo_id||':'||p_environment,0));
        PERFORM 1 FROM private.nfse_queue_documents WHERE id=v_link.source_id FOR SHARE;
        FOR v_source IN SELECT DISTINCT source_receivable_id FROM private.nfse_receipt_reservations
          WHERE document_id=v_link.source_id ORDER BY source_receivable_id LOOP
          PERFORM 1 FROM public.contas_receber WHERE id=v_source FOR SHARE;
        END LOOP;
        PERFORM 1 FROM public.financial_payment_events WHERE source_kind='RECEIVABLE'
          AND source_id IN (SELECT source_receivable_id FROM private.nfse_receipt_reservations WHERE document_id=v_link.source_id)
          ORDER BY id FOR SHARE;
      ELSE
        PERFORM 1 FROM private.nfse_partner_services WHERE id=v_link.source_id FOR SHARE;
        PERFORM 1 FROM public.contas_receber WHERE id=(SELECT receivable_id FROM private.nfse_partner_services WHERE id=v_link.source_id) FOR SHARE;
      END IF;
      -- Fresh canonical source after row locks, before the one dispatch lease.
      v_facts:=private.nfse_queue_operation_basis(v_link.source_kind,v_link.source_id,p_polo_id,p_environment,p_month);
      IF private.nfse_operation_effective_basis(v_op.id)->>'fingerprint' IS DISTINCT FROM v_facts->>'fingerprint' THEN
        RAISE EXCEPTION 'A origem mudou após a prévia. Confira novamente a preparação.' USING ERRCODE='40001'; END IF;
    END IF;
  END IF;
  v_result:=public.nfse_individual_operation_core_internal(p_actor_id,p_context_key,p_polo_id,p_environment,p_month,
    p_request_id,p_action,p_preview_id,p_input);
  RETURN v_result;
END;
$function$;
REVOKE ALL ON FUNCTION public.nfse_individual_operation_internal(uuid,uuid,uuid,text,text,uuid,text,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.nfse_individual_operation_internal(uuid,uuid,uuid,text,text,uuid,text,uuid,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.nfse_individual_operation_core_internal(uuid,uuid,uuid,text,text,uuid,text,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
