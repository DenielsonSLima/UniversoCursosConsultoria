BEGIN;
-- Anexo VII, cIndOp Public, indNFSe = S. Retain previous entries as historical references.
-- Never rewrite a model or any prepared, signed or issued document.
INSERT INTO private.nfse_fiscal_catalog_releases(id,provenance) VALUES ('NT009_INDOP_10300',
  jsonb_build_object('version','1.03.00','nfseCount',28,'retrievedAt','2026-12-17',
    'sourceUrl','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/rtc/anexovii-indop_ibscbs_v1-03-00-nt009.xlsx',
    'sha256','95f30a44ee94adeea57fb92f3a0337b1e62fdc106f393e73894087889be9e5aa'));
INSERT INTO private.nfse_service_code_catalog(kind,code,definition,release_id)
SELECT 'OPERATION',r->>'code',r,'NT009_INDOP_10300'
FROM jsonb_array_elements($indop$[
{"code": "010101", "description": "Bem Móvel Material — Estabelecimento do fornecedor como o local da entrega ou disponibilização do bem ao destinatário"},
{"code": "010102", "description": "Bem Móvel Material — Local da realização da operação e sua retirada"},
{"code": "010103", "description": "Bem Móvel Material — Endereço do destinatário fornecido para entrega ou disponibilização (assim considerado o destino final indicado pelo adquirente)"},
{"code": "010106", "description": "Bem Móvel Material — Local do domicílio principal do adquirente (estabelecimento matriz)"},
{"code": "020101", "description": "Operação com bem imóvel, bem móvel imaterial, inclusive direito, relacionada a bem imóvel — Localidade do imóvel"},
{"code": "020102", "description": "Operação com bem imóvel, bem móvel imaterial, inclusive direito, relacionada a Bem Imóvel de Características Especiais (BICE) — Localidade do imóvel (BICE)"},
{"code": "020201", "description": "Serviço prestado fisicamente sobre bem imóvel — Localidade do imóvel"},
{"code": "020202", "description": "Serviço prestado fisicamente sobre bem imóvel — Localidade do imóvel (BICE)"},
{"code": "020301", "description": "Serviço de administração e intermediação de bem imóvel — Localidade do imóvel"},
{"code": "020401", "description": "Serviços de locação, sublocação, arrendamento, direito de passagem ou permissão de uso, compartilhado ou não, de ferrovia, rodovia, postes, cabos, dutos e condutos de qualquer natureza (quando caracterize operação tributável pelo ISSQN) — Localidade do imóvel (BICE)"},
{"code": "030101", "description": "Serviço prestado fisicamente sobre a pessoa ou fruído presencialmente por pessoa física — Estabelecimento do fornecedor como local da prestação"},
{"code": "030102", "description": "Serviço prestado fisicamente sobre a pessoa ou fruído presencialmente por pessoa física — Local da prestação do serviço diverso do estabelecimento do fornecedor"},
{"code": "040101", "description": "Serviço de planejamento, organização e administração de feiras, exposições, congressos, espetáculos, exibições e congêneres — Local do evento a que se refere o serviço"},
{"code": "050101", "description": "Serviço prestado fisicamente sobre bem móvel material — Estabelecimento do fornecedor como local da prestação"},
{"code": "050102", "description": "Serviço prestado fisicamente sobre bem móvel material — Local da prestação do serviço diverso do estabelecimento do fornecedor"},
{"code": "050201", "description": "Serviços portuários — Local do porto como local da prestação"},
{"code": "060101", "description": "Serviço de transporte de passageiros — Local de início do transporte"},
{"code": "070101", "description": "Serviço de transporte de carga — Endereço fornecido para entrega do bem"},
{"code": "070102", "description": "Serviço de transporte de carga — Local da retirada do bem"},
{"code": "100101", "description": "Cessão de espaço para prestação de serviços publicitários, em operações onerosas — Local do domicílio principal do adquirente residente ou domiciliado no País. Nas aquisições indicadas no art. 11, §4º, II, considera-se domicílio principal do adquirente o estabelecimento matriz"},
{"code": "100102", "description": "Cessão de espaço para prestação de serviços publicitários, em operações onerosas — Local do domicílio principal do destinatário residente ou domiciliado no País, caso o adquirente não seja residente ou domiciliado no País"},
{"code": "100201", "description": "Cessão de espaço para prestação de serviços publicitários, em operações não onerosas — local do domicílio principal do destinatário residente ou domiciliado no País"},
{"code": "100301", "description": "Demais serviços, em operações onerosas — Local do domicílio principal do adquirente residente ou domiciliado no País. Nas aquisições indicadas no art. 11, §4º, II, considera-se domicílio principal do adquirente o estabelecimento matriz"},
{"code": "100302", "description": "Demais serviços, em operações onerosas — Local do domicílio principal do destinatário residente ou domiciliado no País, caso o adquirente não seja residente ou domiciliado no País"},
{"code": "100401", "description": "Demais serviços, em operações não onerosas — local do domicílio principal do destinatário residente ou domiciliado no País"},
{"code": "100501", "description": "Demais bens, em operações onerosas — Local do domicílio principal do adquirente residente ou domiciliado no País. Nas aquisições indicadas no art. 11, §4º, II, considera-se domicílio principal do adquirente o estabelecimento matriz"},
{"code": "100502", "description": "Demais bens, em operações onerosas — Local do domicílio principal do destinatário residente ou domiciliado no País, caso o adquirente não seja residente ou domiciliado no País"},
{"code": "100601", "description": "Demais bens, em operações não onerosas — local do domicílio principal do destinatário residente ou domiciliado no País"}
]$indop$::jsonb) r
ON CONFLICT(kind,code) DO UPDATE SET definition=excluded.definition,release_id=excluded.release_id;

-- NT009 requires indDest even when IBS/CBS is absent. Preserve historical nulls
-- and permit explicit same-recipient confirmation without adding a participant.
CREATE OR REPLACE FUNCTION private.normalize_nfse_model_people_options(p_options jsonb,p_service_options jsonb,p_polo_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $function$
DECLARE v_mode text; v_series text; v_option text; v_assessment text; v_relation boolean; v_destination text;
  v_ibs boolean:=p_service_options->'includeIbsCbs'='true'::jsonb; v_date date;
BEGIN
  IF p_options IS NULL OR p_options='null'::jsonb THEN RETURN 'null'::jsonb; END IF;
  PERFORM private.nfse_preset_object(p_options,ARRAY['version','competenceMode','competenceDate','dpsSeriesMode',
    'dpsSeries','issuerRole','simpleNationalOption','simpleNationalAssessment','recipientSource',
    'recipientAddressSource','recipientIsDestination','destinationSource','intermediarySource']);
  IF p_options->'version'<>'2'::jsonb THEN
    RAISE EXCEPTION 'Revise as estratégias sem participantes fixos.' USING ERRCODE='22023'; END IF;
  v_mode:=private.nfse_preset_choice(p_options->'competenceMode',ARRAY['ISSUE_DATE','FIXED_DATE']);
  IF v_mode='FIXED_DATE' THEN
    v_date:=private.nfse_preset_date(p_options->'competenceDate');
    IF v_ibs IS TRUE AND v_date<DATE '2026-01-01' THEN
      RAISE EXCEPTION 'O preenchimento IBS/CBS exige competência a partir de 01/01/2026.' USING ERRCODE='22023'; END IF;
  ELSIF p_options->'competenceDate'<>'null'::jsonb THEN
    RAISE EXCEPTION 'Competência pela emissão não armazena data concreta.' USING ERRCODE='22023'; END IF;
  v_mode:=private.nfse_preset_choice(p_options->'dpsSeriesMode',ARRAY['AUTOMATIC','CUSTOM']);
  IF v_mode='CUSTOM' THEN
    v_series:=private.nfse_preset_code(p_options->'dpsSeries','^[0-9]{1,5}$');
    IF v_series::integer NOT BETWEEN 1 AND 49999 THEN
      RAISE EXCEPTION 'A série de integração deve estar entre 1 e 49999.' USING ERRCODE='22023'; END IF;
  ELSIF p_options->'dpsSeries'<>'null'::jsonb THEN
    RAISE EXCEPTION 'Série automática não armazena série concreta.' USING ERRCODE='22023'; END IF;
  PERFORM private.nfse_preset_choice(p_options->'issuerRole',ARRAY['PROVIDER','RECIPIENT','INTERMEDIARY']);
  v_option:=private.nfse_preset_choice(p_options->'simpleNationalOption',ARRAY['FROM_ESTABLISHMENT','1','2','3']);
  v_assessment:=private.nfse_preset_choice(p_options->'simpleNationalAssessment',ARRAY['FROM_ESTABLISHMENT','1','2','3'],true);
  IF (v_option IN ('1','2') AND v_assessment IS NOT NULL) OR (v_option='3' AND v_assessment IS NULL) THEN
    RAISE EXCEPTION 'Apuração incompatível ou não confirmada para a opção do Simples.' USING ERRCODE='22023'; END IF;
  PERFORM private.nfse_preset_choice(p_options->'recipientSource',ARRAY['AT_ISSUANCE']);
  PERFORM private.nfse_preset_choice(p_options->'recipientAddressSource',ARRAY['FROM_PARTNER','OMIT']);
  PERFORM private.nfse_preset_choice(p_options->'intermediarySource',ARRAY['NONE','AT_ISSUANCE']);
  IF jsonb_typeof(p_options->'recipientIsDestination') NOT IN ('boolean','null') THEN
    RAISE EXCEPTION 'Confirme a relação entre adquirente e destinatário.' USING ERRCODE='22023'; END IF;
  v_relation:=(p_options->>'recipientIsDestination')::boolean;
  v_destination:=private.nfse_preset_choice(p_options->'destinationSource',ARRAY['AT_ISSUANCE'],true);
  IF v_ibs IS TRUE THEN
    IF v_relation IS NULL OR (v_relation AND v_destination IS NOT NULL) OR (NOT v_relation AND v_destination IS NULL) THEN
      RAISE EXCEPTION 'Defina a estratégia de destinatário IBS/CBS.' USING ERRCODE='22023'; END IF;
  ELSIF v_destination IS NOT NULL OR v_relation IS FALSE
     OR (v_relation IS TRUE AND (p_service_options->'includeIbsCbs') IS DISTINCT FROM 'false'::jsonb) THEN
    RAISE EXCEPTION 'Destinatário adicional permitido somente com IBS/CBS.' USING ERRCODE='22023'; END IF;
  -- Country, legal identity and government-recipient requirements are resolved
  -- against the participants of the individual operation, not guessed here.
  RETURN p_options;
END;
$function$;
REVOKE ALL ON FUNCTION private.normalize_nfse_model_people_options(jsonb,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Read by the service before signing. Older installations cannot claim support for NT009.
CREATE OR REPLACE FUNCTION private.nfse_individual_projection(p_row private.nfse_individual_operations,p_dispatch boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $function$
  SELECT jsonb_build_object('nt009Ready',true,'previewId',p_row.id,'expiresAt',p_row.expires_at,'state',p_row.state,'dispatch',p_dispatch,
    'snapshot',p_row.snapshot,'series',p_row.series,'number',p_row.number::text,'dpsId',p_row.dps_id,
    'issuedAt',to_char(p_row.created_at AT TIME ZONE 'America/Maceio','YYYY-MM-DD"T"HH24:MI:SS')||'-03:00',
    'fiscalInput',p_row.fiscal_input,'signedDpsXml',p_row.signed_dps_xml,'result',p_row.result,
    'configurationVersion',p_row.configuration_version,'certificateFingerprint',p_row.certificate_fingerprint,
    'authorizedXml',p_row.authorized_xml)
$function$;
REVOKE ALL ON FUNCTION private.nfse_individual_projection(private.nfse_individual_operations,boolean)
  FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
