import assert from 'node:assert/strict';
import test from 'node:test';
import { id, scope, sql, installAutomaticReviewFixture } from './nfse_automatic_review.fixture.mjs';
import { testModule } from './nfse-reconciliation-fixture.mjs';

const { PGlite } = await import(testModule());
const deny = (promise, code = '40001') => assert.rejects(promise, e => e.code === code);

async function setup(db) {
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

function syntheticSignature(op, expectedConfigurationVersion) {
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

test('revisão explícita da prévia sem DPS preserva a identidade fiscal e o vínculo imutável', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await setup(db);
  const scalar = async (statement, args = []) => (await db.query(statement, args)).rows[0].result;
  const rows = table => scalar(`SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]') result FROM ${table} r`);
  const saved = () => scalar('SELECT definition result FROM private.nfse_configurations');
  const save = async (version, regime) => scalar('SELECT public.save_nfse_configuration_secure($1,$2,$3,$4,$5,$6,$7) result',
    [...scope, id(160 + version), version, { ...await saved(), ibsCbsRegime: regime }]);
  const prepared = await scalar('SELECT public.prepare_nfse_batch_secure($1,$2,$3,$4,$5,$6,$7,1,$8) result',
    [...scope, id(90), [`${id(20)}:${id(30)}`], id(60), '2026-11']);
  let actor = id(11), context = scope[0];
  const ops = [];
  const ledger = (i, action, payload = null) =>
    scalar('SELECT public.nfse_individual_operation_internal($1,$2,$3,$4,$5,$6,$7,$8,$9) result',
      [actor, context, ...scope.slice(1), id(100 + i), action, action === 'PREVIEW_QUEUE' ? null : ops[i].previewId, payload]);
  const preview = i => ledger(i, 'PREVIEW_QUEUE', i === 0 ?
    { source: { kind: 'ACADEMIC_QUEUE', id: prepared.data.documentIds[0] } } :
    { source: { kind: 'PARTNER_SERVICE', id: id(70 + i) }, competenceDate: '2026-12-01' });
  const refreshHistory = () => rows('private.nfse_operation_address_revisions');
  const operation = i => scalar('SELECT to_jsonb(o) result FROM private.nfse_individual_operations o WHERE id=$1', [ops[i].previewId]);
  const withMutation = async (mutation, assertion) => {
    await db.exec('BEGIN; ' + mutation);
    try { await assertion(); } finally { await db.exec('ROLLBACK;'); }
  };
  await db.exec("SET test.role='service_role'");
  for (const i of [0, 1, 2]) ops.push(await preview(i));
  await db.exec("UPDATE private.nfse_individual_operations SET expires_at=now()-interval '1 day'");
  const originalLinks = await rows('private.nfse_queue_operation_links');
  const originalReviews = await rows('private.nfse_fiscal_review_revisions');
  const before = await rows('private.nfse_individual_operations');
  const finance = await rows('public.contas_receber');
  await db.exec("SET test.role='authenticated'");
  await save(1, 'SIMPLES');
  await db.exec("SET test.role='service_role'");

  await t.test('reproduz a recusa anterior e aplica o ajuste sem regravar prévias, vínculos ou revisões', async () => {
    await deny(preview(1));
    await deny(preview(0));
    await db.exec(await sql('20261227122822_nfse_ibs_cbs_unsigned_refresh.sql'));
    assert.deepEqual(await rows('private.nfse_individual_operations'), before);
    assert.deepEqual(await rows('private.nfse_queue_operation_links'), originalLinks);
    assert.deepEqual(await rows('private.nfse_fiscal_review_revisions'), originalReviews);
    assert.deepEqual(await refreshHistory(), []);
  });

  await t.test('impede assinatura na versão antiga, antes da revisão, e preserva as barreiras da origem', async () => {
    await deny(ledger(1, 'PREPARE', syntheticSignature(ops[1], 1)));
    await withMutation('UPDATE public.test_context SET allowed=false', () => deny(preview(1), '42501'));
    for (const mutation of [
      "UPDATE private.nfse_certificates SET fingerprint=repeat('b',64)",
      "UPDATE private.nfse_certificates SET expires_at=now()-interval '1 day'",
      'UPDATE private.nfse_models SET version=2',
      'UPDATE private.nfse_partner_services SET amount=220.00',
      "UPDATE public.parceiros SET numero='99'",
      "UPDATE public.parceiros SET nome='OUTRO NOME'",
      "UPDATE private.nfse_configurations SET definition=definition||'{\"regApTribSN\":\"2\"}'",
      "UPDATE private.nfse_configurations SET definition=definition||'{\"ibsCbsRegime\":\"INDEVIDO\"}'",
      "UPDATE private.nfse_configurations SET definition=definition-'ibsCbsRegime'",
      'UPDATE private.nfse_configurations SET version=1',
      "UPDATE private.nfse_individual_operations SET command=command||'{\"amount\":\"1.00\"}'",
      "UPDATE private.nfse_individual_operations SET snapshot=snapshot||'{\"invalid\":true}'",
      "UPDATE private.nfse_individual_operations SET signed_dps_xml='<DPS/>'",
      "UPDATE private.nfse_individual_operations SET dps_id='DPS'",
      "UPDATE private.nfse_individual_operations SET result='{}'",
      "UPDATE private.nfse_individual_operations SET fiscal_input='{}'",
      "UPDATE private.nfse_individual_operations SET authorized_xml='<NFSe/>'",
    ]) await withMutation(mutation, () => deny(preview(1)));
    await withMutation("UPDATE public.parceiros SET numero='99'", () => deny(preview(0)));
    await withMutation(`
      INSERT INTO private.nfse_queue_removal_requests(id,actor_id,request_id,polo_id,environment,queue_month,payload,response)
        VALUES('${id(180)}','${actor}','${id(181)}','${scope[1]}','PRODUCAO','2026-12','{}','{}');
      INSERT INTO private.nfse_queue_removals(document_id,removal_id)
        VALUES('${prepared.data.documentIds[0]}','${id(180)}');`, () => deny(preview(0), '22023'));
    await withMutation("UPDATE private.nfse_partner_services SET status='REMOVIDO'", () => deny(preview(1), '42501'));
    assert.deepEqual(await rows('private.nfse_fiscal_review_revisions'), originalReviews);
    assert.deepEqual(await rows('private.nfse_individual_operations'), before);
    assert.deepEqual(await refreshHistory(), []);
  });

  await t.test('outro gestor autorizado revisa serviços e alunos, mantendo criação, numeração, comando e comprovantes', async () => {
    actor = id(12); context = id(13);
    await db.exec(`SET test.actor='${actor}'`);
    for (const i of [0, 1, 2]) {
      const old = ops[i], fresh = await preview(i), current = await operation(i);
      for (const key of ['previewId', 'series', 'number', 'issuedAt', 'state']) assert.equal(fresh[key], old[key]);
      assert.deepEqual(fresh.snapshot.command, old.snapshot.command);
      assert.equal(fresh.snapshot.configuration.ibsCbsRegime, 'SIMPLES');
      assert.equal(fresh.configurationVersion, 2);
      assert.equal(fresh.snapshot.configurationVersion, 2);
      assert.equal(current.actor_id, id(11));
      assert.equal(current.context_id, scope[0]);
      assert.equal(current.signed_dps_xml, null);
      assert.equal(current.fiscal_input, null);
      assert.equal(current.result, null);
      assert(Date.parse(fresh.expiresAt) > Date.now());
      await preview(i);
      ops[i] = fresh;
    }
    const revisions = await refreshHistory();
    assert.equal(revisions.length, 3);
    assert(revisions.every(r => r.actor_id === actor && r.revision === 1 && r.previous_basis.configurationVersion === 1
      && r.basis.configurationVersion === 2 && r.previous_fingerprint !== r.basis_fingerprint));
    assert.equal(ops[0].snapshot.source.reviewBasis.basis.configuration.ibsCbsRegime, 'SIMPLES');
    assert.equal(ops[0].snapshot.source.reviewBasis.basis.issuer.configurationVersion, 2);
    const reviews = await rows('private.nfse_fiscal_review_revisions');
    assert.equal(reviews.length, originalReviews.length + 1);
    for (const old of originalReviews) assert.deepEqual(reviews.find(r => r.id === old.id), old);
    assert.deepEqual(await rows('private.nfse_queue_operation_links'), originalLinks);
    assert.deepEqual(await rows('public.contas_receber'), finance);
    const audit = await rows('private.nfse_operation_actor_audit');
    assert(audit.every(r => r.actor_id === actor && r.context_id === context && r.action === 'REFRESH' && !r.dispatch));
    await deny(db.exec("UPDATE private.nfse_operation_address_revisions SET basis='{}'"), '55000');
  });

  await t.test('o mesmo calendário se aplica na nova revisão e preserva a operação em caso de recusa', async () => {
    // The partner's effective competence is in the immutable command, separate from the source's service date.
    for (const [date, regime, code] of [['2027-01-01', 'REGULAR', 'PFC02'], ['2027-02-28', null, 'PFC01'],
      ['2027-03-01', 'REGULAR', 'PFC02']]) {
      await withMutation(`
        UPDATE private.nfse_individual_operations SET command=jsonb_set(command,'{competenceDate}','"${date}"'),
          snapshot=jsonb_set(snapshot,'{command,competenceDate}','"${date}"');
        UPDATE private.nfse_configurations SET definition=definition||'${JSON.stringify({ ibsCbsRegime: regime })}', version=3;`,
      () => deny(ledger(1, 'PREVIEW_QUEUE', { source: { kind: 'PARTNER_SERVICE', id: id(71) } }), code));
    }
    assert.equal((await refreshHistory()).length, 3);
  });

  await t.test('corrigir só o número segue permitido e uma assinatura obsoleta não passa por PREPARE', async () => {
    await db.exec("UPDATE public.parceiros SET numero='S/N'");
    ops[0] = await preview(0);
    ops[1] = await preview(1);
    assert.equal(ops[0].snapshot.recipient.address.number, 'S/N');
    assert.equal(ops[1].snapshot.recipient.address.number, 'S/N');
    for (const version of [undefined, null, 1, '2', 3]) {
      await deny(ledger(1, 'PREPARE', syntheticSignature(ops[1], version)));
    }
    assert.equal((await operation(1)).signed_dps_xml, null);
    await deny(ledger(1, 'PREPARE', { ...syntheticSignature(ops[1], 2), field: 'undeclared' }), '22023');
    assert.equal((await refreshHistory()).length, 5);
  });

  await t.test('o gestor que confirmou a nova revisão pode assinar e obter um único despacho sintético', async () => {
    actor = id(11); context = scope[0];
    await db.exec(`SET test.actor='${actor}'`);
    for (const i of [0, 1]) {
      const signature = syntheticSignature(ops[i], 2);
      const signed = await ledger(i, 'PREPARE', signature);
      assert.equal(signed.signedDpsXml, signature.signedDpsXml);
      assert.deepEqual(signed.fiscalInput, signature.fiscalInput);
      await withMutation(`UPDATE private.nfse_configurations SET version=3,definition=definition||'{"ibsCbsRegime":"REGULAR"}'`,
        () => deny(preview(i)));
      assert.equal((await ledger(i, 'CLAIM')).dispatch, true);
      assert.equal((await ledger(i, 'CLAIM')).dispatch, false);
      assert.equal((await preview(i)).state, 'PROCESSING');
    }
    assert.deepEqual(await rows('private.nfse_queue_operation_links'), originalLinks);
    assert.deepEqual(await rows('public.contas_receber'), finance);
  });

  await t.test('prévia não revisada funciona no worker legado e os atalhos privados continuam inacessíveis', async () => {
    ops[3] = await preview(3);
    const payload = syntheticSignature(ops[3]);
    assert.equal((await ledger(3, 'PREPARE', payload)).dpsId, payload.dpsId);
    for (const f of ['private.nfse_ibs_cbs_regime_revision_only(jsonb,jsonb,text)',
      'private.refresh_nfse_unsigned_address_for_actor(uuid,uuid,uuid)']) {
      for (const role of ['anon', 'authenticated', 'service_role']) {
        assert.equal(await scalar('SELECT has_function_privilege($1,$2,\'EXECUTE\') result', [role, f]), false);
      }
    }
    assert.equal(await scalar(`SELECT has_function_privilege('authenticated',
      'public.nfse_individual_operation_internal(uuid,uuid,uuid,text,text,uuid,text,uuid,jsonb)','EXECUTE') result`), false);
  });

  await t.test('nova opção ou retirada explícita da confirmação em 2026 só revisa a operação ainda sem DPS', async () => {
    ops[2] = await preview(2);
    const blocked = await Promise.all([0, 1, 3].map(operation));
    for (const [version, regime] of [[2, 'REGULAR'], [3, null]]) {
      await db.exec("SET test.role='authenticated'");
      await save(version, regime);
      await db.exec("SET test.role='service_role'");
      const revised = await preview(2);
      assert.equal(revised.configurationVersion, version + 1);
      assert.equal(revised.snapshot.configuration.ibsCbsRegime, regime);
      assert.equal(revised.previewId, ops[2].previewId);
      await deny(preview(3));
      assert.deepEqual(await Promise.all([0, 1, 3].map(operation)), blocked);
    }
  });
});
