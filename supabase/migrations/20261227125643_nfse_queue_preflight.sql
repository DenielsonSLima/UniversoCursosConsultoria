BEGIN;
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
  PERFORM private.assert_nfse_source_active(v_link.source_kind,v_link.source_id,v_op.polo_id,v_op.environment);
  v_old:=private.nfse_operation_effective_basis(v_op.id);
  v_unsigned:=v_op.signed_dps_xml IS NULL AND v_op.fiscal_input IS NULL AND v_op.dps_id IS NULL
    AND v_op.result IS NULL AND v_op.authorized_xml IS NULL;
  IF v_link.source_kind='ACADEMIC_QUEUE' THEN
    IF v_unsigned THEN
      PERFORM private.validate_nfse_queue_fiscal_review(p_actor_id,p_context_key,v_op.polo_id,
        v_op.environment,v_op.month,v_link.source_id,gen_random_uuid());
    END IF;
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
    SELECT coalesce(max(revision),0)+1 INTO v_revision
      FROM private.nfse_operation_address_revisions WHERE operation_id=v_op.id;
    INSERT INTO private.nfse_operation_address_revisions(
      operation_id,revision,actor_id,previous_basis,basis,previous_fingerprint,basis_fingerprint)
    VALUES(v_op.id,v_revision,p_actor_id,v_old->'snapshot',v_facts->'snapshot',v_old->>'fingerprint',v_facts->>'fingerprint');
    UPDATE private.nfse_individual_operations SET snapshot=(v_facts->'snapshot')||jsonb_build_object('command',command),
      configuration_version=v_cfg.version WHERE id=v_op.id RETURNING * INTO v_op;
  END IF;
  -- Validate unchanged retries too. An exception rolls back any provisional revision.
  PERFORM private.assert_nfse_preview_facts(v_op.snapshot,v_op.command,v_op.created_at,v_op.fiscal_input);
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

CREATE OR REPLACE FUNCTION private.nfse_queue_prepare_operation(p_actor_id uuid, p_context_key uuid, p_polo_id uuid, p_environment text, p_month text, p_request_id uuid, p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_kind text; v_id uuid; v_competence text; v_facts jsonb; v_snapshot jsonb; v_command jsonb;
  v_link private.nfse_queue_operation_links%ROWTYPE; v_op private.nfse_individual_operations%ROWTYPE;
  v_created_at timestamptz:=now();
  v_config private.nfse_configurations%ROWTYPE; v_cert private.nfse_certificates%ROWTYPE; v_issuer text;
BEGIN
  PERFORM private.authorize_nfse_individual_internal(p_actor_id,p_context_key,p_polo_id,p_environment,p_month);
  IF p_request_id IS NULL OR p_input IS NULL OR jsonb_typeof(p_input)<>'object' OR octet_length(p_input::text)>2000
    OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_input) key WHERE key NOT IN ('source','competenceDate'))
    OR jsonb_typeof(p_input->'source') IS DISTINCT FROM 'object'
    OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(p_input->'source') key) IS DISTINCT FROM ARRAY['id','kind']::text[]
    OR p_input#>>'{source,kind}' IS NULL OR p_input#>>'{source,kind}' NOT IN ('PARTNER_SERVICE','ACADEMIC_QUEUE')
    OR coalesce(p_input#>>'{source,id}','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'Selecione uma preparação válida para emitir.' USING ERRCODE='22023'; END IF;
  v_kind:=p_input#>>'{source,kind}'; v_id:=(p_input#>>'{source,id}')::uuid;
  IF (v_kind='ACADEMIC_QUEUE' AND p_input ? 'competenceDate') OR(v_kind='PARTNER_SERVICE' AND p_input ? 'competenceDate' AND
    (jsonb_typeof(p_input->'competenceDate') IS DISTINCT FROM 'string' OR coalesce(p_input->>'competenceDate','') !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$')) THEN
    RAISE EXCEPTION 'A competência deve vir da revisão ou da confirmação do serviço.' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('nfse-individual-scope:'||p_polo_id||':'||p_environment||':'||p_month||':'||p_request_id,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('nfse-queue-source:'||v_kind||':'||v_id,0));
  SELECT * INTO v_op FROM private.nfse_individual_operations WHERE request_id=p_request_id AND polo_id=p_polo_id AND environment=p_environment AND month=p_month
    AND command->'source'=p_input->'source' FOR UPDATE;
  IF FOUND THEN
    IF v_op.polo_id IS DISTINCT FROM p_polo_id OR v_op.environment IS DISTINCT FROM p_environment
      OR v_op.month IS DISTINCT FROM p_month OR v_op.command->'source' IS DISTINCT FROM p_input->'source'
      OR(v_kind='PARTNER_SERVICE' AND p_input ? 'competenceDate' AND v_op.command->>'competenceDate' IS DISTINCT FROM p_input->>'competenceDate') THEN
      RAISE EXCEPTION 'Requisição de emissão divergente.' USING ERRCODE='22023'; END IF;
    IF v_op.state='PREVIEWED' THEN
      v_op:=private.refresh_nfse_unsigned_address_for_actor(v_op.id,p_actor_id,p_context_key);
    END IF;
    RETURN private.nfse_individual_projection(v_op);
  END IF;
  SELECT * INTO v_link FROM private.nfse_queue_operation_links WHERE source_kind=v_kind AND source_id=v_id;
  IF FOUND THEN RAISE EXCEPTION 'A preparação já possui uma operação fiscal. Consulte a mesma operação.' USING ERRCODE='40001'; END IF;
  IF v_kind='ACADEMIC_QUEUE' THEN
    -- The worker acquires review-request -> academic-scope -> source locks in the
    -- same order as the optional editor, avoiding an inverted request/scope lock.
    PERFORM pg_advisory_xact_lock(hashtextextended('nfse-fiscal-review-request:'||p_actor_id||':'||p_request_id,0));
    PERFORM private.assert_nfse_source_active(v_kind,v_id,p_polo_id,p_environment);
    PERFORM private.validate_nfse_queue_fiscal_review(p_actor_id,p_context_key,p_polo_id,p_environment,p_month,v_id,p_request_id);
  ELSE
    PERFORM private.assert_nfse_source_active(v_kind,v_id,p_polo_id,p_environment);
  END IF;
  v_facts:=private.nfse_queue_operation_basis(v_kind,v_id,p_polo_id,p_environment,p_month); v_snapshot:=v_facts->'snapshot';
  v_competence:=CASE WHEN v_kind='PARTNER_SERVICE' THEN private.resolve_nfse_service_competence(
    v_snapshot#>'{model,definition}',v_created_at,p_input->>'competenceDate') ELSE v_snapshot->>'competenceDate' END;
  IF (v_competence)::date>(now() AT TIME ZONE 'America/Sao_Paulo')::date
    OR (v_snapshot->>'serviceDate')::date>(now() AT TIME ZONE 'America/Sao_Paulo')::date
    OR (v_snapshot#>>'{source,sourceAmount}')::numeric<=0 THEN
    RAISE EXCEPTION 'Revise as datas fiscais e o valor positivo da origem.' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_config FROM private.nfse_configurations WHERE polo_id=p_polo_id AND environment=p_environment FOR SHARE;
  v_issuer:=regexp_replace(v_snapshot#>>'{issuer,cnpj}','[^0-9]','','g');
  SELECT * INTO v_cert FROM private.resolve_nfse_production_certificate(p_polo_id,p_environment,v_issuer);
  IF v_config.version IS NULL
    OR v_config.definition->>'portalAccess' IS DISTINCT FROM 'CERTIFICATE'
    OR v_cert.fingerprint IS NULL OR v_cert.expires_at<=now() OR v_cert.not_before>now() THEN
    RAISE EXCEPTION 'Revise a configuração e o certificado de produção.' USING ERRCODE='22023'; END IF;
  -- Validate the final competence before assigning an identity or linking the source.
  -- See ibs-cbs-calendar.ts. No fiscal option is taken from the client or the model.
  IF v_snapshot->'configuration' IS DISTINCT FROM v_config.definition
    OR v_snapshot->'configurationVersion' IS DISTINCT FROM to_jsonb(v_config.version) THEN
    RAISE EXCEPTION 'A configuração fiscal mudou. Confira a prévia novamente.' USING ERRCODE='40001';
  END IF;
  v_command:=jsonb_build_object('partnerId',v_snapshot#>>'{recipient,partnerId}','modelId',v_snapshot#>>'{model,id}',
    'modelVersion',v_snapshot#>'{model,version}','amount',v_snapshot#>>'{source,sourceAmount}',
    'competenceDate',v_competence,'serviceDate',v_snapshot->>'serviceDate','source',p_input->'source');
  PERFORM private.assert_nfse_preview_facts(v_snapshot,v_command,v_created_at);
  v_snapshot:=v_snapshot||jsonb_build_object('command',v_command);
  INSERT INTO private.nfse_individual_operations(actor_id,context_id,polo_id,environment,month,request_id,command,snapshot,
    configuration_version,certificate_fingerprint,created_at)
  VALUES(p_actor_id,p_context_key,p_polo_id,p_environment,p_month,p_request_id,v_command,v_snapshot,v_config.version,v_cert.fingerprint,v_created_at)
    RETURNING * INTO v_op;
  INSERT INTO private.nfse_queue_operation_links(source_kind,source_id,operation_id,basis,basis_fingerprint)
    VALUES(v_kind,v_id,v_op.id,v_facts->'snapshot',v_facts->>'fingerprint');
  RETURN private.nfse_individual_projection(v_op);
END;
$function$;
REVOKE ALL ON FUNCTION private.nfse_queue_prepare_operation(uuid,uuid,uuid,text,text,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
