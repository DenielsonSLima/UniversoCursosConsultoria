BEGIN;
CREATE OR REPLACE FUNCTION public.save_nfse_configuration_secure(
  p_context_key uuid,p_polo_id uuid,p_environment text,p_month text,
  p_request_id uuid,p_expected_version integer,p_definition jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
SET statement_timeout='8s' AS $function$
DECLARE
  v_matrix uuid; v_credential_polo uuid; v_actor uuid:=auth.uid(); v_field text;
  v_definition jsonb:='{}'::jsonb; v_payload jsonb; v_response jsonb; v_version integer;
  v_stored_regime jsonb; v_existing private.nfse_configurations%ROWTYPE; v_unchanged boolean;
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
  SELECT * INTO v_existing FROM private.nfse_configurations
    WHERE polo_id=p_polo_id AND environment=p_environment FOR UPDATE;
  v_version:=v_existing.version;
  v_stored_regime:=v_existing.definition->'ibsCbsRegime';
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
  -- Older clients omitted the optional regime. Missing and explicitly unconfirmed are equivalent.
  v_unchanged:=v_version IS NOT NULL AND v_existing.credential_polo_id=v_credential_polo
    AND (v_existing.definition-'ibsCbsRegime')=(v_definition-'ibsCbsRegime')
    AND (v_existing.definition->>'ibsCbsRegime') IS NOT DISTINCT FROM (v_definition->>'ibsCbsRegime');
  IF v_unchanged IS NOT TRUE THEN
    -- PREPARE holds a shared configuration lock until its signed bytes commit.
    -- Never change the version under a signed document awaiting its first claim.
    IF p_environment='PRODUCAO' AND EXISTS (
      SELECT 1 FROM private.nfse_individual_operations o
      WHERE o.polo_id=p_polo_id AND o.environment=p_environment AND o.state='PREVIEWED'
        AND o.signed_dps_xml IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'Existe uma declaração assinada aguardando envio.' USING ERRCODE='PFS05';
    END IF;
    v_version:=coalesce(v_version,0)+1;
    INSERT INTO private.nfse_configurations(polo_id,environment,credential_polo_id,definition,version,updated_by)
    VALUES(p_polo_id,p_environment,v_credential_polo,v_definition,v_version,v_actor)
    ON CONFLICT(polo_id,environment) DO UPDATE SET credential_polo_id=excluded.credential_polo_id,
      definition=excluded.definition,version=excluded.version,updated_by=excluded.updated_by,updated_at=now();
  END IF;
  v_response:=jsonb_build_object('version',1,'scope',jsonb_build_object('contextKey',p_context_key,
    'poloId',p_polo_id,'environment',p_environment,'month',p_month),
    'data',jsonb_build_object('id',p_polo_id,'version',v_version,'message',CASE WHEN v_unchanged THEN 'Parâmetros já atualizados.' ELSE 'Parâmetros fiscais salvos.' END));
  INSERT INTO private.nfse_configuration_requests(actor_id,request_id,payload,response)
  VALUES(v_actor,p_request_id,v_payload,v_response);
  RETURN v_response;
END;
$function$;
REVOKE ALL ON FUNCTION public.save_nfse_configuration_secure(uuid,uuid,text,text,uuid,integer,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.save_nfse_configuration_secure(uuid,uuid,text,text,uuid,integer,jsonb) TO authenticated;

-- Keep number-only corrections separate. A simultaneous change in address, recipient,
-- amount, model, dates, issuer or any other tax field is NOT a regime revision.
CREATE OR REPLACE FUNCTION private.nfse_ibs_cbs_regime_revision_only(p_previous jsonb,p_current jsonb,p_kind text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE STRICT SET search_path='' AS $function$
DECLARE
  v_expected jsonb:=p_previous;
  v_choice jsonb:=p_current#>'{configuration,ibsCbsRegime}';
BEGIN
  IF p_kind NOT IN ('PARTNER_SERVICE','ACADEMIC_QUEUE')
     OR p_current#>>'{configuration,opSimpNac}' IS DISTINCT FROM '3'
     OR (v_choice IS NULL AND p_previous#>'{configuration,ibsCbsRegime}' IS NOT NULL)
     OR v_choice NOT IN ('"REGULAR"'::jsonb,'"SIMPLES"'::jsonb,'null'::jsonb)
     OR jsonb_typeof(p_current->'configurationVersion') IS DISTINCT FROM 'number'
     OR jsonb_typeof(p_previous->'configurationVersion') IS DISTINCT FROM 'number'
     OR (p_current->>'configurationVersion')::integer <= (p_previous->>'configurationVersion')::integer THEN
    RETURN false;
  END IF;
  -- A round trip to the original regime can change only the version. Every other field must still match.
  IF v_choice IS NOT NULL THEN
    v_expected:=jsonb_set(v_expected,'{configuration,ibsCbsRegime}',v_choice);
  END IF;
  v_expected:=jsonb_set(v_expected,'{configurationVersion}',p_current->'configurationVersion');
  IF p_kind='ACADEMIC_QUEUE' THEN
    -- validate_nfse_queue_fiscal_review already regenerated and checked these identifiers
    -- and the review token from the canonical receipt facts, inside the same transaction.
    v_expected:=jsonb_set(v_expected,'{source,reviewId}',p_current#>'{source,reviewId}');
    v_expected:=jsonb_set(v_expected,'{source,reviewRevision}',p_current#>'{source,reviewRevision}');
    v_expected:=jsonb_set(v_expected,'{source,reviewBasis,token}',p_current#>'{source,reviewBasis,token}');
    IF v_choice IS NOT NULL THEN
      v_expected:=jsonb_set(v_expected,'{source,reviewBasis,basis,configuration,ibsCbsRegime}',v_choice);
    END IF;
    v_expected:=jsonb_set(v_expected,'{source,reviewBasis,basis,issuer,configurationVersion}',p_current->'configurationVersion');
  END IF;
  RETURN v_expected IS NOT DISTINCT FROM p_current;
END;
$function$;
REVOKE ALL ON FUNCTION private.nfse_ibs_cbs_regime_revision_only(jsonb,jsonb,text)
  FROM PUBLIC,anon,authenticated,service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
