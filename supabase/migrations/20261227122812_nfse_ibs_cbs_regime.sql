BEGIN;

-- Keep historical configurations, models, snapshots and signed DPS untouched.
-- Existing configuration version checks, scope events and row locks remain in effect.
CREATE OR REPLACE FUNCTION private.nfse_configuration_metadata(p_polo_id uuid,p_environment text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $function$
DECLARE v_config private.nfse_configurations%ROWTYPE; v_cnpj text;
BEGIN
  SELECT * INTO v_config FROM private.nfse_configurations WHERE polo_id=p_polo_id AND environment=p_environment;
  SELECT regexp_replace(coalesce(cnpj,''),'[^0-9]','','g') INTO v_cnpj FROM public.polos WHERE id=p_polo_id;
  RETURN jsonb_build_object('poloId',p_polo_id,'environment',p_environment,'cnpj',v_cnpj,
    'version',v_config.version,'configured',v_config.version IS NOT NULL,
    'municipalityCode',v_config.definition->>'municipalityCode',
    'municipalRegistration',nullif(v_config.definition->>'municipalRegistration',''),
    'portalAccess',coalesce(v_config.definition->>'portalAccess','CERTIFICATE'),
    'credentialSource',coalesce(v_config.definition->>'credentialSource','MATRIZ'),
    'opSimpNac',v_config.definition->>'opSimpNac','regEspTrib',v_config.definition->>'regEspTrib',
    'regApTribSN',v_config.definition->>'regApTribSN',
    'ibsCbsRegime',v_config.definition->>'ibsCbsRegime',
    'certificate',jsonb_build_object('configured',false,'subject',null,'expiresAt',null),
    'portalLoginConfigured',false,'canManage',true,
    'readiness',jsonb_build_object('status','BLOCKED',
      'message','Parâmetros fiscais não comprovam habilitação. Certificado, representação e conexão fiscal aguardam validação.'));
END;
$function$;
REVOKE ALL ON FUNCTION private.nfse_configuration_metadata(uuid,text)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.save_nfse_configuration_secure(
  p_context_key uuid,p_polo_id uuid,p_environment text,p_month text,
  p_request_id uuid,p_expected_version integer,p_definition jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
SET statement_timeout='8s' AS $function$
DECLARE
  v_matrix uuid; v_credential_polo uuid; v_actor uuid:=auth.uid(); v_field text;
  v_definition jsonb:='{}'::jsonb; v_payload jsonb; v_response jsonb; v_version integer;
  v_stored_regime jsonb;
  v_previous private.nfse_configuration_requests%ROWTYPE; v_cnpj text; v_source_cnpj text;
BEGIN
  v_matrix:=private.authorize_nfse_configuration_scope(p_context_key,p_polo_id,p_environment,p_month);
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Autenticação obrigatória.' USING ERRCODE='42501';
  END IF;
  IF p_request_id IS NULL OR p_expected_version IS NULL OR p_expected_version < 0
    OR p_definition IS NULL OR jsonb_typeof(p_definition)<>'object'
    OR octet_length(p_definition::text)>2000 THEN
    RAISE EXCEPTION 'Parâmetros fiscais inválidos.' USING ERRCODE='22023';
  END IF;
  IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_definition) f(key) WHERE key NOT IN
    ('municipalityCode','municipalRegistration','portalAccess','credentialSource','opSimpNac','regEspTrib','regApTribSN','ibsCbsRegime')) THEN
    RAISE EXCEPTION 'Campo não permitido na configuração fiscal.' USING ERRCODE='22023';
  END IF;
  FOREACH v_field IN ARRAY ARRAY['municipalityCode','municipalRegistration','portalAccess','credentialSource','opSimpNac','regEspTrib'] LOOP
    IF jsonb_typeof(p_definition->v_field) IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'Parâmetro fiscal obrigatório.' USING ERRCODE='22023';
    END IF;
    v_definition:=v_definition || jsonb_build_object(v_field,btrim(p_definition->>v_field));
  END LOOP;
  IF v_definition->>'municipalityCode' !~ '^(11|12|13|14|15|16|17|21|22|23|24|25|26|27|28|29|31|32|33|35|41|42|43|50|51|52|53)[0-9]{5}$'
    OR length(v_definition->>'municipalRegistration')>15
    OR v_definition->>'municipalRegistration' ~ '[[:cntrl:]]'
    OR v_definition->>'portalAccess' NOT IN ('PASSWORD','CERTIFICATE','GOVBR')
    OR v_definition->>'credentialSource' NOT IN ('MATRIZ','PROPRIO')
    OR v_definition->>'opSimpNac' NOT IN ('1','2','3')
    OR v_definition->>'regEspTrib' NOT IN ('0','1','2','3','4','5','6','9')
    OR NOT (p_definition ? 'regApTribSN') THEN
    RAISE EXCEPTION 'Município ou regime fiscal inválido.' USING ERRCODE='22023';
  END IF;
  -- XSD permits omission. Assessment values apply only to regular Simples (3).
  IF v_definition->>'opSimpNac'='3' THEN
    IF p_definition->'regApTribSN' IS DISTINCT FROM 'null'::jsonb
      AND (jsonb_typeof(p_definition->'regApTribSN') IS DISTINCT FROM 'string'
        OR p_definition->>'regApTribSN' NOT IN ('1','2','3')) THEN
      RAISE EXCEPTION 'Informe a apuração tributária do Simples Nacional.' USING ERRCODE='22023';
    END IF;
  ELSIF p_definition->'regApTribSN' IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'Apuração do Simples incompatível com a opção informada.' USING ERRCODE='22023';
  END IF;
  v_definition:=v_definition || jsonb_build_object('regApTribSN',p_definition->'regApTribSN');
  -- Only an explicit choice by the administrator can confirm this regime.
  -- Absence is an old client; JSON null is an intentional, unconfirmed choice.
  IF p_definition ? 'ibsCbsRegime' THEN
    IF p_definition->'ibsCbsRegime' <> 'null'::jsonb AND
        (v_definition->>'opSimpNac' <> '3'
         OR p_definition->'ibsCbsRegime' NOT IN ('"SIMPLES"'::jsonb,'"REGULAR"'::jsonb)) THEN
      RAISE EXCEPTION 'Regime de IBS/CBS incompatível com a opção informada.' USING ERRCODE='22023';
    END IF;
    v_definition:=v_definition || jsonb_build_object('ibsCbsRegime',p_definition->'ibsCbsRegime');
  END IF;
  v_credential_polo:=CASE WHEN v_definition->>'credentialSource'='MATRIZ' THEN v_matrix ELSE p_polo_id END;
  SELECT regexp_replace(coalesce(cnpj,''),'[^0-9]','','g') INTO v_cnpj FROM public.polos WHERE id=p_polo_id;
  SELECT regexp_replace(coalesce(cnpj,''),'[^0-9]','','g') INTO v_source_cnpj FROM public.polos WHERE id=v_credential_polo;
  IF v_cnpj !~ '^[0-9]{14}$' OR v_source_cnpj !~ '^[0-9]{14}$'
    OR left(v_cnpj,8)<>left(v_source_cnpj,8) THEN
    RAISE EXCEPTION 'Referência de certificado exige CNPJs da mesma raiz.' USING ERRCODE='22023';
  END IF;
  v_payload:=jsonb_build_object('contextKey',p_context_key,'poloId',p_polo_id,
    'environment',p_environment,'month',p_month,'expectedVersion',p_expected_version,
    'credentialPoloId',v_credential_polo,'definition',v_definition);
  PERFORM pg_advisory_xact_lock(hashtextextended('nfse-config-request:'||v_actor::text||':'||p_request_id::text,0));
  SELECT * INTO v_previous FROM private.nfse_configuration_requests WHERE actor_id=v_actor AND request_id=p_request_id;
  IF FOUND THEN
    IF (v_previous.payload-'audit') IS DISTINCT FROM v_payload THEN
      RAISE EXCEPTION 'Solicitação já utilizada com outros dados.' USING ERRCODE='22023';
    END IF;
    RETURN v_previous.response;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('nfse-config:'||p_polo_id::text||':'||p_environment,0));
  SELECT version,definition->'ibsCbsRegime' INTO v_version,v_stored_regime
  FROM private.nfse_configurations WHERE polo_id=p_polo_id AND environment=p_environment FOR UPDATE;
  IF coalesce(v_version,0)<>p_expected_version THEN
    RAISE EXCEPTION 'A configuração mudou. Atualize antes de salvar.' USING ERRCODE='40001';
  END IF;
  IF NOT (p_definition ? 'ibsCbsRegime') AND v_stored_regime IS NOT NULL THEN
    IF v_stored_regime <> 'null'::jsonb AND v_definition->>'opSimpNac' <> '3' THEN
      RAISE EXCEPTION 'Revise a opção de IBS/CBS antes de alterar o Simples Nacional.' USING ERRCODE='22023';
    END IF;
    v_definition:=v_definition || jsonb_build_object('ibsCbsRegime',v_stored_regime);
  END IF;
  -- Replay compares the request only. Audit records the effective value even on a legacy save.
  v_payload:=v_payload || jsonb_build_object('audit',jsonb_build_object(
    'previousIbsCbsRegime',v_stored_regime,'ibsCbsRegime',v_definition->'ibsCbsRegime'));
  INSERT INTO private.nfse_configurations(polo_id,environment,credential_polo_id,definition,version,updated_by)
  VALUES(p_polo_id,p_environment,v_credential_polo,v_definition,coalesce(v_version,0)+1,v_actor)
  ON CONFLICT(polo_id,environment) DO UPDATE SET credential_polo_id=excluded.credential_polo_id,
    definition=excluded.definition,version=excluded.version,updated_by=excluded.updated_by,updated_at=now();
  v_response:=jsonb_build_object('version',1,'scope',jsonb_build_object('contextKey',p_context_key,
    'poloId',p_polo_id,'environment',p_environment,'month',p_month),
    'data',jsonb_build_object('id',p_polo_id,'version',coalesce(v_version,0)+1,'message','Parâmetros fiscais salvos.'));
  INSERT INTO private.nfse_configuration_requests(actor_id,request_id,payload,response)
  VALUES(v_actor,p_request_id,v_payload,v_response);
  RETURN v_response;
END;
$function$;
REVOKE ALL ON FUNCTION public.save_nfse_configuration_secure(uuid,uuid,text,text,uuid,integer,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.save_nfse_configuration_secure(uuid,uuid,text,text,uuid,integer,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.prepare_nfse_production_individual_secure(
  p_context_key uuid,p_polo_id uuid,p_environment text,p_month text,p_request_id uuid,
  p_source_model_id uuid,p_expected_source_version integer,p_expected_configuration_version integer,
  p_expected_certificate_fingerprint text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET statement_timeout='8s' AS $function$
DECLARE
  v_actor uuid:=auth.uid(); v_matrix uuid; v_payload jsonb; v_previous private.nfse_production_setup_requests%ROWTYPE;
  v_model private.nfse_models%ROWTYPE; v_cfg private.nfse_configurations%ROWTYPE;
  v_prod private.nfse_configurations%ROWTYPE; v_cert private.nfse_certificates%ROWTYPE;
  v_prod_cert private.nfse_certificates%ROWTYPE; v_cnpj text; v_model_id uuid; v_response jsonb;
BEGIN
  v_matrix:=private.authorize_nfse_configuration_scope(p_context_key,p_polo_id,p_environment,p_month);
  IF auth.role() IS DISTINCT FROM 'authenticated' OR p_environment IS DISTINCT FROM 'PRODUCAO' OR p_polo_id IS DISTINCT FROM v_matrix OR v_actor IS NULL THEN
    RAISE EXCEPTION 'Operação restrita à matriz em produção.' USING ERRCODE='42501'; END IF;
  IF p_request_id IS NULL OR p_source_model_id IS NULL OR p_expected_source_version<1
    OR p_expected_configuration_version<1 OR coalesce(p_expected_certificate_fingerprint,'')='' THEN
    RAISE EXCEPTION 'Revise a origem da preparação.' USING ERRCODE='22023'; END IF;
  v_payload:=jsonb_build_object('contextKey',p_context_key,'poloId',p_polo_id,'environment',p_environment,
    'month',p_month,'sourceModelId',p_source_model_id,'sourceVersion',p_expected_source_version,
    'configurationVersion',p_expected_configuration_version,'certificateFingerprint',p_expected_certificate_fingerprint);
  PERFORM pg_advisory_xact_lock(hashtextextended('nfse-production-setup:'||v_actor||':'||p_request_id,0));
  SELECT * INTO v_previous FROM private.nfse_production_setup_requests WHERE actor_id=v_actor AND request_id=p_request_id;
  IF FOUND THEN
    IF v_previous.payload IS DISTINCT FROM v_payload THEN
      RAISE EXCEPTION 'Requisição divergente.' USING ERRCODE='22023'; END IF;
    RETURN v_previous.response;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('nfse-config:'||p_polo_id||':PRODUCAO',0));
  SELECT * INTO v_model FROM private.nfse_models WHERE id=p_source_model_id AND polo_id=p_polo_id
    AND environment='HOMOLOGACAO' FOR SHARE;
  SELECT * INTO v_cfg FROM private.nfse_configurations WHERE polo_id=p_polo_id AND environment='HOMOLOGACAO' FOR SHARE;
  SELECT * INTO v_cert FROM private.nfse_certificates WHERE polo_id=p_polo_id AND environment='HOMOLOGACAO' FOR SHARE;
  SELECT regexp_replace(coalesce(cnpj,''),'[^0-9]','','g') INTO v_cnpj FROM public.polos WHERE id=p_polo_id;
  IF v_model.id IS NULL OR v_model.version IS DISTINCT FROM p_expected_source_version
    OR v_model.definition->'active' IS DISTINCT FROM 'true'::jsonb
    OR v_model.definition->>'nationalServiceCode' IS DISTINCT FROM '080201'
    OR v_cfg.version IS DISTINCT FROM p_expected_configuration_version
    OR v_cfg.credential_polo_id IS DISTINCT FROM p_polo_id
    OR v_cfg.definition->>'portalAccess' IS DISTINCT FROM 'CERTIFICATE'
    OR v_cert.fingerprint IS DISTINCT FROM p_expected_certificate_fingerprint
    OR v_cert.cnpj IS DISTINCT FROM v_cnpj OR NOT private.nfse_review_valid_document(v_cnpj)
    OR v_cert.not_before>now() OR v_cert.expires_at<=now() OR v_cert.vault_secret_id IS NULL THEN
    RAISE EXCEPTION 'Origem alterada ou indisponível. Revise novamente.' USING ERRCODE='40001'; END IF;
  SELECT * INTO v_prod FROM private.nfse_configurations WHERE polo_id=p_polo_id AND environment='PRODUCAO' FOR UPDATE;
  -- The production election stays local to that establishment and environment.
  -- All other settings must still match the approved source, as must the certificate.
  IF FOUND AND ((v_prod.definition-'ibsCbsRegime') IS DISTINCT FROM (v_cfg.definition-'ibsCbsRegime')
      OR v_prod.credential_polo_id IS DISTINCT FROM p_polo_id) THEN
    RAISE EXCEPTION 'Configuração de produção existente diverge da origem revisada.' USING ERRCODE='40001'; END IF;
  IF v_prod.version IS NULL THEN
    INSERT INTO private.nfse_configurations(polo_id,environment,credential_polo_id,definition,version,updated_by)
      VALUES(p_polo_id,'PRODUCAO',p_polo_id,v_cfg.definition-'ibsCbsRegime',1,v_actor) RETURNING * INTO v_prod;
  END IF;
  SELECT * INTO v_prod_cert FROM private.nfse_certificates WHERE polo_id=p_polo_id AND environment='PRODUCAO' FOR UPDATE;
  IF FOUND AND (v_prod_cert.fingerprint IS DISTINCT FROM v_cert.fingerprint
    OR v_prod_cert.vault_secret_id IS DISTINCT FROM v_cert.vault_secret_id OR v_prod_cert.cnpj IS DISTINCT FROM v_cnpj) THEN
    RAISE EXCEPTION 'Certificado de produção existente diverge da origem revisada.' USING ERRCODE='40001'; END IF;
  IF v_prod_cert.fingerprint IS NULL THEN
    INSERT INTO private.nfse_certificates(polo_id,environment,vault_secret_id,fingerprint,cnpj,not_before,expires_at,updated_by)
      VALUES(p_polo_id,'PRODUCAO',v_cert.vault_secret_id,v_cert.fingerprint,v_cert.cnpj,v_cert.not_before,v_cert.expires_at,v_actor);
  END IF;
  INSERT INTO private.nfse_models(polo_id,environment,definition,version,created_by,updated_by)
    VALUES(p_polo_id,'PRODUCAO',v_model.definition,1,v_actor,v_actor) RETURNING id INTO v_model_id;
  v_response:=jsonb_build_object('version',1,'scope',jsonb_build_object('contextKey',p_context_key,'poloId',p_polo_id,
    'environment',p_environment,'month',p_month),'data',jsonb_build_object('modelId',v_model_id,'modelVersion',1,
    'configurationVersion',v_prod.version,'certificateRegistered',true,'sourceEnvironment','HOMOLOGACAO','readiness','NOT_VERIFIED'));
  INSERT INTO private.nfse_production_setup_requests(actor_id,request_id,payload,response,source_snapshot)
    VALUES(v_actor,p_request_id,v_payload,v_response,jsonb_build_object('environment','HOMOLOGACAO',
      'model',jsonb_build_object('id',v_model.id,'version',v_model.version,'definition',v_model.definition),
      'configuration',jsonb_build_object('version',v_cfg.version,'definition',v_cfg.definition),
      'certificate',jsonb_build_object('fingerprint',v_cert.fingerprint,'cnpj',v_cert.cnpj,
        'notBefore',v_cert.not_before,'expiresAt',v_cert.expires_at)));
  RETURN v_response;
END;
$function$;
REVOKE ALL ON FUNCTION public.prepare_nfse_production_individual_secure(uuid,uuid,text,text,uuid,uuid,integer,integer,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.prepare_nfse_production_individual_secure(uuid,uuid,text,text,uuid,uuid,integer,integer,text) TO authenticated;
COMMENT ON FUNCTION public.prepare_nfse_production_individual_secure(uuid,uuid,text,text,uuid,uuid,integer,integer,text) IS
  'Explicit authenticated production preparation from reviewed homologation sources; no readiness claim, no transmission, no decrypted material.';

NOTIFY pgrst,'reload schema';
COMMIT;
