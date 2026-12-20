BEGIN;
-- TSChaveNFSe from NT009. Numeric historical keys remain valid without rewriting a row.
ALTER TABLE private.nfse_individual_cancellations
  DROP CONSTRAINT nfse_individual_cancellations_access_key_check,
  ADD CONSTRAINT nfse_individual_cancellations_access_key_check
    CHECK (access_key COLLATE "C" ~ '^[0-9]{9}[0-9A-Z]{14}[0-9]{22}[0-9A-Z]{4}[0-9]$');
ALTER TABLE private.nfse_external_imports
  DROP CONSTRAINT nfse_external_imports_access_key_check,
  ADD CONSTRAINT nfse_external_imports_access_key_check
    CHECK (access_key COLLATE "C" ~ '^[0-9]{9}[0-9A-Z]{14}[0-9]{22}[0-9A-Z]{4}[0-9]$');

CREATE FUNCTION private.nfse_key_matches_layout(p_key text,p_version text,p_series text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT coalesce(CASE p_version
    WHEN '1.01' THEN p_key COLLATE "C" ~ '^[0-9]{50}$'
    WHEN '1.02' THEN p_key COLLATE "C" ~ '^[0-9]{9}[0-9A-Z]{14}[0-9]{22}[0-9A-Z]{4}[0-9]$'
      AND p_series COLLATE "C" ~ '^[0-9]{1,5}$' AND substr(p_key,41,5)=lpad(p_series,5,'0')
    ELSE false END,false)
$$;
REVOKE ALL ON FUNCTION private.nfse_key_matches_layout(text,text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION private.nfse_external_document_facts(p_xml_bytes bytea)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $function$
DECLARE v_xml text; v_document xml; v_fact record; v_count integer; v_key text;
BEGIN
  IF p_xml_bytes IS NULL OR octet_length(p_xml_bytes) NOT BETWEEN 100 AND 4500000 THEN
    RAISE EXCEPTION 'Tamanho do XML inválido.' USING ERRCODE='22023'; END IF;
  v_xml:=convert_from(p_xml_bytes,'UTF8');
  IF upper(v_xml) LIKE '%<!DOCTYPE%' OR upper(v_xml) LIKE '%<!ENTITY%' THEN
    RAISE EXCEPTION 'Declarações externas não são permitidas.' USING ERRCODE='22023'; END IF;
  v_document:=xmlparse(document v_xml);
  SELECT count(*) INTO v_count FROM XMLTABLE(
    XMLNAMESPACES('http://www.sped.fazenda.gov.br/nfse' AS n),
    '/n:NFSe/n:infNFSe' PASSING v_document COLUMNS id text PATH '@Id') document;
  IF v_count<>1 THEN RAISE EXCEPTION 'Uma única NFS-e nacional é obrigatória.' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_fact FROM XMLTABLE(
    XMLNAMESPACES('http://www.sped.fazenda.gov.br/nfse' AS n),
    '/n:NFSe/n:infNFSe' PASSING v_document COLUMNS
    id text PATH '@Id', layout text PATH '../@versao', dps_layout text PATH 'n:DPS/@versao',
    number text PATH 'n:nNFSe', status text PATH 'n:cStat',
    processed_at text PATH 'n:dhProc', issuer_document text PATH 'n:emit/n:CNPJ',
    issuer_name text PATH 'n:emit/n:xNome', liquid_amount text PATH 'n:valores/n:vLiq',
    environment text PATH 'n:DPS/n:infDPS/n:tpAmb', dps_id text PATH 'n:DPS/n:infDPS/@Id',
    dps_issued_at text PATH 'n:DPS/n:infDPS/n:dhEmi', series text PATH 'n:DPS/n:infDPS/n:serie',
    dps_number text PATH 'n:DPS/n:infDPS/n:nDPS', competence text PATH 'n:DPS/n:infDPS/n:dCompet',
    provider_document text PATH 'n:DPS/n:infDPS/n:prest/n:CNPJ',
    recipient_document text PATH 'n:DPS/n:infDPS/n:toma/n:CNPJ',
    recipient_name text PATH 'n:DPS/n:infDPS/n:toma/n:xNome',
    amount text PATH 'n:DPS/n:infDPS/n:valores/n:vServPrest/n:vServ',
    description text PATH 'n:DPS/n:infDPS/n:serv/n:cServ/n:xDescServ',
    national_code text PATH 'n:DPS/n:infDPS/n:serv/n:cServ/n:cTribNac',
    nbs_code text PATH 'n:DPS/n:infDPS/n:serv/n:cServ/n:cNBS',
    operation_indicator text PATH 'n:DPS/n:infDPS/n:IBSCBS/n:cIndOp') document;
  v_key:=substr(v_fact.id,4);
  IF left(coalesce(v_fact.id,''),3)<>'NFS'
    OR NOT private.nfse_key_matches_layout(v_key,coalesce(v_fact.layout,'1.01'),v_fact.series)
    OR coalesce(v_fact.dps_layout,'1.01') IS DISTINCT FROM coalesce(v_fact.layout,'1.01') OR v_fact.status IS DISTINCT FROM '100'
    OR v_fact.environment IS DISTINCT FROM '1' OR coalesce(v_fact.number,'') !~ '^[1-9][0-9]*$'
    OR coalesce(v_fact.issuer_document,'') !~ '^[0-9]{14}$'
    OR v_fact.issuer_document IS DISTINCT FROM v_fact.provider_document
    OR substr(v_key,10,14) IS DISTINCT FROM v_fact.issuer_document
    OR coalesce(v_fact.recipient_document,'') !~ '^[0-9]{14}$'
    OR coalesce(v_fact.processed_at,'') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*[+-][0-9]{2}:[0-9]{2}$'
    OR coalesce(v_fact.competence,'') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    OR coalesce(v_fact.amount,'') !~ '^[0-9]{1,12}[.][0-9]{2}$'
    OR coalesce(v_fact.liquid_amount,'') !~ '^[0-9]{1,12}[.][0-9]{2}$'
    OR v_fact.amount::numeric<=0 OR v_fact.liquid_amount::numeric<0
    OR length(coalesce(v_fact.description,'')) NOT BETWEEN 1 AND 2000
    OR length(coalesce(v_fact.recipient_name,'')) NOT BETWEEN 1 AND 150
    OR coalesce(v_fact.national_code,'') !~ '^[0-9]{6}$'
    OR coalesce(v_fact.nbs_code,'') !~ '^[0-9]{9}$' THEN
    RAISE EXCEPTION 'Identidade ou dados da NFS-e incompatíveis.' USING ERRCODE='22023'; END IF;
  PERFORM v_fact.processed_at::timestamptz,v_fact.competence::date;
  RETURN to_jsonb(v_fact)||jsonb_build_object('access_key',v_key,
    'emission_month',to_char(v_fact.processed_at::timestamptz AT TIME ZONE 'America/Maceio','YYYY-MM'),
    'signature_validation','NOT_PERFORMED');
END;
$function$;
REVOKE ALL ON FUNCTION private.nfse_external_document_facts(bytea) FROM PUBLIC,anon,authenticated,service_role;



-- Read-only reference for the authenticated health probe. No allocation, lease,
-- XML, credential, operation transition, fiscal write or financial mutation.
CREATE OR REPLACE FUNCTION public.get_nfse_health_reference_internal(
  p_actor_id uuid,p_context_key uuid,p_polo_id uuid,p_environment text,p_month text
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
SET statement_timeout='8s' AS $function$
DECLARE v_reference jsonb;
BEGIN
  PERFORM private.authorize_nfse_individual_internal(
    p_actor_id,p_context_key,p_polo_id,p_environment,p_month);
  SELECT jsonb_build_object('dpsId',o.dps_id,'accessKey',o.result->>'accessKey',
    'schemaVersion',coalesce(o.fiscal_input->>'schemaVersion','1.01'),
    'issuerCnpj',regexp_replace(coalesce(o.snapshot#>>'{issuer,cnpj}',''),'[^0-9]','','g'))
    INTO v_reference FROM private.nfse_individual_operations o
    WHERE o.polo_id=p_polo_id AND o.environment=p_environment AND o.state='AUTHORIZED'
      AND o.authorized_xml IS NOT NULL AND o.dps_id~'^DPS[0-9]{42}$'
      AND private.nfse_key_matches_layout(o.result->>'accessKey',coalesce(o.fiscal_input->>'schemaVersion','1.01'),o.series)
    ORDER BY o.updated_at DESC,o.id DESC LIMIT 1;
  RETURN jsonb_build_object('reference',v_reference);
END;
$function$;
REVOKE ALL ON FUNCTION public.get_nfse_health_reference_internal(uuid,uuid,uuid,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_nfse_health_reference_internal(uuid,uuid,uuid,text,text) TO service_role;
COMMENT ON FUNCTION public.get_nfse_health_reference_internal(uuid,uuid,uuid,text,text) IS
  'Server-only scoped existing DPS reference for GET health observation; never allocate or mutate fiscal records.';
NOTIFY pgrst,'reload schema';
COMMIT;
