import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { id, scope, sql, installAutomaticReviewFixture } from './nfse_automatic_review.fixture.mjs';
import { testModule } from './nfse-reconciliation-fixture.mjs';

const { PGlite } = await import(testModule());
const issuer = '00000000000191';
const recipient = '00000000000272';
const namespace = 'xmlns="http://www.sped.fazenda.gov.br/nfse" xmlns:ds="http://www.w3.org/2000/09/xmldsig#"';
const keyPrefix = '280340122' + issuer + '9'.padStart(13, '0') + '2612';
const alpha = keyPrefix + '49998A0Z19';
const numeric = keyPrefix + '4999812345';
const old = keyPrefix + '0123456789';

async function setup(db) {
  await installAutomaticReviewFixture(db);
  await db.exec(`CREATE OR REPLACE FUNCTION private.reject_nfse_preparation_change() RETURNS trigger LANGUAGE plpgsql AS
    $$BEGIN RAISE EXCEPTION 'immutable' USING ERRCODE='55000'; END$$;
    ALTER TABLE private.nfse_partner_services ADD PRIMARY KEY(id);
    CREATE VIEW private.nfse_operation_source_projection AS SELECT o.id operation_id,o.request_id,l.source_kind,l.source_id,
      NULL::uuid cancel_preview_id,o.state,o.result->>'number' number,o.result->>'accessKey' access_key,o.result->>'message' message
      FROM private.nfse_individual_operations o JOIN private.nfse_queue_operation_links l ON l.operation_id=o.id;
    UPDATE private.nfse_models SET definition=definition||
      '{"serviceOptions":{"version":1,"countryCode":"BRA","municipalityCode":"2803401"}}';
    SET test.role='service_role';`);
  for (const name of [
    '20261112012759_nfse_operation_service_location.sql', '20261112171501_nfse_multiuser_operation_core.sql',
    '20261111113000_nfse_health_reference.sql', '20261112020706_nfse_external_document_import.sql',
    '20261112220000_nfse_reconciliation_queue.sql',
  ]) await db.exec(await sql(name));
  const material = await sql('20261112220100_nfse_reconciliation_material.sql');
  await db.exec(material.slice(0, material.indexOf('CREATE FUNCTION public.get_nfse_reconciliation_material_internal')) + 'COMMIT;');
  await db.exec(await sql('20261112220200_nfse_reconciliation_proof.sql'));
  await db.exec(await sql('20261220221319_nfse_nt009_keys.sql'));
  await db.exec(await sql('20261220221328_nfse_nt009_operation_proof.sql'));
  for (const name of ['20261110221936_nfse_model_preset_rules.sql',
    '20261110221924_nfse_model_fiscal_catalog.sql', '20261110221929_nfse_model_service_codes_1.sql',
    '20261110221934_nfse_model_service_codes_3.sql', '20261220221334_nfse_nt009_operation_catalog.sql']) {
    await db.exec(await sql(name));
  }
}

test('NT009 local database accepts versioned proof without changing prior operations or client permissions', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await setup(db);
  const scalar = async (statement, args = []) => (await db.query(statement, args)).rows[0].result;
  const people = { version: 2, competenceMode: 'ISSUE_DATE', competenceDate: null, dpsSeriesMode: 'AUTOMATIC',
    dpsSeries: null, issuerRole: 'PROVIDER', simpleNationalOption: 'FROM_ESTABLISHMENT', simpleNationalAssessment: null,
    recipientSource: 'AT_ISSUANCE', recipientAddressSource: 'FROM_PARTNER', recipientIsDestination: null,
    destinationSource: null, intermediarySource: 'NONE' };
  const normalize = (options, includeIbsCbs) => scalar(
    'SELECT private.normalize_nfse_model_people_options($1,$2,$3) result', [options, { includeIbsCbs }, id(1)]);
  assert.deepEqual(await normalize(people, false), people);
  const same = { ...people, recipientIsDestination: true };
  assert.deepEqual(await normalize(same, false), same);
  assert.deepEqual(await normalize(same, true), same);
  await assert.rejects(normalize(same, null), /Destinatário/);
  await assert.rejects(normalize(people, true), /estratégia/);
  await assert.rejects(normalize({ ...people, recipientIsDestination: false, destinationSource: 'AT_ISSUANCE' }, false), /Destinatário/);
  const catalog = JSON.parse(await readFile(new URL(
    '../../modules/gestor/emissor-nfse/modelos/catalogos/generated/nfse-fiscal-catalogs.json', import.meta.url), 'utf8'));
  const active = await scalar(`SELECT jsonb_agg(definition ORDER BY code) result FROM private.nfse_service_code_catalog
    WHERE kind='OPERATION' AND release_id='NT009_INDOP_10300'`);
  assert.deepEqual(active, catalog.operationIndicators);
  assert.equal(active.length, 28);
  assert.equal(await scalar(`SELECT count(*)::int result FROM private.nfse_service_code_catalog
    WHERE kind='OPERATION' AND release_id='ANNEX_B_C_20261108'`), 5);
  const valid = (key, layout) => scalar("SELECT private.nfse_key_matches_layout($1,$2,'49998') result", [key, layout]);
  assert.equal(await valid(old, '1.01'), true);
  assert.equal(await valid(alpha, '1.01'), false);
  assert.equal(await valid(alpha, '1.02'), true);
  assert.equal(await valid(numeric, '1.02'), true);
  for (const invalid of [old, alpha.toLowerCase(), 'Z' + alpha.slice(1), alpha.slice(0, -1) + 'X', null]) {
    assert.equal(await valid(invalid, '1.02'), false);
  }
  for (const role of ['authenticated', 'anon']) {
    for (const name of ['public.get_nfse_health_reference_internal(uuid,uuid,uuid,text,text)',
      'public.complete_nfse_reconciliation_proof_internal(uuid,uuid,jsonb)',
      'private.nfse_key_matches_layout(text,text,text)']) {
      assert.equal(await scalar("SELECT has_function_privilege($1,$2,'execute') result", [role, name]), false);
    }
  }
  const claimJob = async () => {
    await db.exec("UPDATE private.nfse_reconciliation_jobs SET next_check_at=now() WHERE state='READY'");
    return (await scalar('SELECT public.claim_nfse_reconciliation_jobs_internal(10) result'))[0];
  };
  const finishJob = (job, proof) => scalar('SELECT public.complete_nfse_reconciliation_proof_internal($1,$2,$3) result',
    [job.jobId, job.leaseToken, proof]);
  const actor = id(11);
  const model = await scalar('SELECT definition result FROM private.nfse_models WHERE id=$1', [id(60)]);
  for (const [index, layout, accessKey] of [[1, '1.01', old], [2, '1.02', alpha], [3, '1.02', numeric]]) {
    const op = id(500 + index), request = id(600 + index);
    const command = { amount: '1.00', competenceDate: '2026-12-01', modelId: id(60), modelVersion: 1 };
    const snapshot = { model: { definition: model }, configuration: { municipalityCode: '2803401' },
      source: { serviceDescription: 'TESTE' }, issuer: { cnpj: issuer }, recipient: { name: 'TESTE', document: recipient } };
    const number = await scalar(`INSERT INTO private.nfse_individual_operations
      (id,actor_id,context_id,polo_id,environment,month,request_id,command,snapshot,configuration_version,
        certificate_fingerprint,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,1,repeat('a',64),'2026-12-01T12:00:00-03:00')
        RETURNING number::text result`, [op, actor, ...scope, request, command, snapshot]);
    const core = (action, payload = null) => scalar(
      'SELECT public.nfse_individual_operation_core_internal($1,$2,$3,$4,$5,$6,$7,$8,$9) result',
      [actor, ...scope, request, action, op, payload]);
    const dpsId = 'DPS28034012' + issuer + '49998' + number.padStart(15, '0');
    const fiscalInput = { environment: 'PRODUCAO', series: '49998', number, competence: command.competenceDate,
      issuedAt: '2026-12-01T12:00:00-03:00', values: { serviceAmount: command.amount },
      issuer: { taxId: { type: 'CNPJ', value: issuer } }, recipient: { name: 'TESTE', taxId: { type: 'CNPJ', value: recipient } },
      service: { municipalityCode: '2803401', nationalTaxCode: '080201', nbs: '122020000', description: 'TESTE' },
      ...(layout === '1.02' ? { schemaVersion: layout } : {}) };
    // Structural XML only. The Deno tests exercise XSD and cryptographic signatures separately.
    const signedDpsXml = `<DPS ${namespace} versao="${layout}"><infDPS Id="${dpsId}"><tpAmb>1</tpAmb><serie>49998</serie>
      <dCompet>2026-12-01</dCompet><prest><CNPJ>${issuer}</CNPJ></prest><toma><CNPJ>${recipient}</CNPJ><xNome>TESTE</xNome></toma>
      <serv><cServ><cTribNac>080201</cTribNac><cNBS>122020000</cNBS><xDescServ>TESTE</xDescServ></cServ></serv>
      <valores><vServPrest><vServ>1.00</vServ></vServPrest></valores></infDPS><ds:Signature/></DPS>`;
    const prepared = { dpsId, fiscalInput, signedDpsXml };
    await assert.rejects(core('PREPARE', { ...prepared, signedDpsXml: signedDpsXml.replace(layout, '1.03') }), /Versão/);
    assert.equal((await core('READ')).nt009Ready, true);
    assert.equal((await core('PREPARE', prepared)).dpsId, dpsId);
    assert.equal((await core('CLAIM')).dispatch, true);
    assert.equal((await core('CLAIM')).dispatch, false);
    const authorizedXml = `<NFSe ${namespace} versao="${layout}"><infNFSe Id="NFS${accessKey}"><nNFSe>9</nNFSe>
      <cStat>100</cStat><dhProc>2026-12-01T12:00:01-03:00</dhProc><emit><CNPJ>${issuer}</CNPJ></emit>
      <valores><vLiq>1.00</vLiq></valores>${signedDpsXml}</infNFSe><ds:Signature/></NFSe>`;
    const proof = { state: 'AUTHORIZED', dpsId, accessKey, authorizedXml, number: '9', message: 'TESTE' };
    const external = xml => scalar('SELECT private.nfse_external_document_facts($1) result', [Buffer.from(xml)]);
    assert.equal((await external(authorizedXml)).access_key, accessKey);
    await assert.rejects(external(authorizedXml.replace(layout, '1.03')), /incompatíveis/);
    await assert.rejects(core('FINISH', { ...proof, authorizedXml: authorizedXml.replace('100</cStat>', '101</cStat>') }), /Prova/);
    if (index === 2) {
      await core('FINISH', { state: 'AWAITING_CONFIRMATION', dpsId, message: 'TESTE' });
      const job = await claimJob();
      await assert.rejects(finishJob(job, { ...proof, accessKey: numeric }), /mismatch/);
      assert.equal(await finishJob(job, proof), true);
      await assert.rejects(finishJob(job, proof), /lease/);
    } else {
      assert.equal((await core('FINISH', proof)).state, 'AUTHORIZED');
    }
    const restored = await core('READ');
    assert.equal(restored.authorizedXml, authorizedXml);
    assert.equal(restored.result.accessKey, accessKey);
    const health = await scalar('SELECT public.get_nfse_health_reference_internal($1,$2,$3,$4,$5) result', [actor, ...scope]);
    assert.equal(health.reference.schemaVersion, layout);
    assert.equal(health.reference.accessKey, accessKey);
    if (index === 2) {
      const reference = 'PRE' + accessKey + '101101';
      const eventId = 'EVT' + accessKey + '101101001';
      await db.query(`INSERT INTO private.nfse_individual_cancellations(operation_id,reason_code,justification,access_key,
        event_reference_id,state,event_input,signed_event_xml) VALUES($1,'1','Apenas teste local',$2,$3,
        'CANCELLATION_PENDING',$4,'synthetic')`, [op, accessKey, reference, { schemaVersion: layout }]);
      const job = await claimJob();
      const eventXml = `<evento ${namespace} versao="1.02"><infEvento Id="${eventId}"><pedRegEvento versao="1.02">
        <infPedReg Id="${reference}"><tpAmb>1</tpAmb><chNFSe>${accessKey}</chNFSe><e101101/></infPedReg>
        </pedRegEvento></infEvento><ds:Signature/></evento>`;
      const result = { state: 'CONFIRMED', code: 'CONFIRMED', cancellationState: 'CANCELLED', eventCode: '101101',
        accessKey, eventId, eventXml };
      await assert.rejects(finishJob(job, { ...result, eventXml: eventXml.replace('1.02', '1.01') }), /mismatch/);
      assert.equal(await finishJob(job, result), true);
      assert.equal(await scalar('SELECT state result FROM private.nfse_individual_cancellations WHERE operation_id=$1', [op]), 'CANCELLED');
    }
  }
  assert.equal(await scalar("SELECT count(*)::int result FROM private.nfse_operation_actor_audit WHERE dispatch"), 3);
});
