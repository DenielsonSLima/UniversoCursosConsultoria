import { id, scope, sql, installAutomaticReviewFixture } from './nfse_automatic_review.fixture.mjs';

export async function setup(db) {
  await installAutomaticReviewFixture(db);
  await db.exec(`
    CREATE OR REPLACE FUNCTION private.reject_nfse_preparation_change() RETURNS trigger LANGUAGE plpgsql AS
      $$BEGIN RAISE EXCEPTION 'immutable' USING ERRCODE='55000'; END$$;
    CREATE TRIGGER immutable_link BEFORE UPDATE OR DELETE ON private.nfse_queue_operation_links
      FOR EACH ROW EXECUTE FUNCTION private.reject_nfse_preparation_change();
    ALTER TABLE public.contas_receber ADD COLUMN cliente_id uuid;
    ALTER TABLE private.nfse_configurations ADD COLUMN updated_by uuid, ADD COLUMN updated_at timestamptz,
      ADD PRIMARY KEY (polo_id,environment);
    CREATE TABLE private.nfse_configuration_requests(actor_id uuid,request_id uuid,payload jsonb,response jsonb);
    CREATE TABLE private.nfse_production_setup_requests(actor_id uuid,request_id uuid,payload jsonb,response jsonb);
    UPDATE private.nfse_configurations SET definition=definition||'{"credentialSource":"MATRIZ"}';
    UPDATE private.nfse_models SET definition=definition||'{"modelType":"AMBOS",
      "serviceOptions":{"version":1,"countryCode":"BRA","municipalityCode":"2803401","includeIbsCbs":false}}';
    UPDATE public.parceiros SET numero='00';
    UPDATE public.contas_receber SET origem_pagamento='BANESE';
    INSERT INTO public.test_context VALUES('${id(13)}','${id(12)}',true,false,ARRAY['${scope[1]}'::uuid]);
    INSERT INTO private.nfse_partner_services
      (id,polo_id,environment,service_date,status,model_id,model_snapshot,partner_id,amount,service_description)
    SELECT source_id,'${scope[1]}','PRODUCAO','2026-12-01','PREPARADO','${id(60)}',
      (SELECT definition||jsonb_build_object('id',id,'version',version) FROM private.nfse_models),
      '${id(31)}',120.00,'SERVIÇO DE TESTE' FROM unnest(ARRAY['${id(71)}'::uuid,'${id(72)}','${id(73)}']) source_id;`);
  for (const name of [
    '20261112011456_nfse_academic_cancel_release_store.sql',
    '20261112012759_nfse_operation_service_location.sql',
    '20261112152151_nfse_unsigned_address_refresh_store.sql',
    '20261112171501_nfse_multiuser_operation_core.sql',
    '20261112171502_nfse_multiuser_operation_bridge.sql',
    '20261112171503_nfse_multiuser_unsigned_refresh.sql',
    '20261112171504_nfse_multiuser_queue_preview.sql',
    '20261112203002_nfse_model_type_guards.sql',
  ]) await db.exec(await sql(name));
  const proof = await sql('20261220221328_nfse_nt009_operation_proof.sql');
  await db.exec(proof.slice(0, proof.indexOf('CREATE OR REPLACE FUNCTION public.complete_nfse_reconciliation_proof_internal')) + 'COMMIT;');
  await db.exec(await sql('20261227122812_nfse_ibs_cbs_regime.sql'));
  await db.exec(await sql('20261227122819_nfse_ibs_cbs_calendar.sql'));
}

export function syntheticSignature(op, expectedConfigurationVersion) {
  const { snapshot: { command, recipient, source, issuer } } = op;
  const cnpj = issuer.cnpj.replace(/\D/g, '');
  const dpsId = `DPS28034012${cnpj}${op.series}${op.number.padStart(15, '0')}`;
  return { expectedConfigurationVersion, dpsId,
    fiscalInput: { environment: 'PRODUCAO', schemaVersion: '1.02', series: op.series, number: op.number, issuedAt: op.issuedAt,
      competence: command.competenceDate, issuer: { taxId: { type: 'CNPJ', value: cnpj } },
      recipient: { name: recipient.name, taxId: { type: 'CPF', value: recipient.document } },
      service: { municipalityCode: '2803401', nationalTaxCode: '080201', nbs: '122020000', description: source.serviceDescription },
      values: { serviceAmount: command.amount } },
    signedDpsXml: `<DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.02" Id="${dpsId}"><Signature/></DPS>` };
}
