import assert from 'node:assert/strict';
import test from 'node:test';
import { id, scope, sql } from './nfse_automatic_review.fixture.mjs';
import { setup, syntheticSignature } from './nfse_preflight.fixture.mjs';
import { testModule } from './nfse-reconciliation-fixture.mjs';

const { PGlite } = await import(testModule());
const deny = (promise, code) => assert.rejects(promise, e => e.code === code);

test('proteções de prévia e assinatura da NFS-e', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await setup(db);
  await db.exec(`
    DROP FUNCTION private.resolve_nfse_service_competence(jsonb,timestamptz,text);
    ALTER TABLE private.nfse_partner_services ADD PRIMARY KEY (id);
    CREATE TABLE public.nfse_change_events(polo_id uuid,environment text,month text,resource text);
    UPDATE private.nfse_models SET definition = definition ||
      '{"peopleOptions":{"version":2,"competenceMode":"ISSUE_DATE","simpleNationalOption":"FROM_ESTABLISHMENT",
        "simpleNationalAssessment":null},"valuesOptions":{"iss":{"specialTaxRegime":"FROM_ESTABLISHMENT"}}}';
    UPDATE private.nfse_partner_services SET model_snapshot=(SELECT definition||jsonb_build_object('id',id,'version',version)
      FROM private.nfse_models);
  `);
  const competence = await sql('20261111030145_nfse_service_competence_rule.sql');
  await db.exec(competence.slice(0, competence.indexOf('CREATE OR REPLACE FUNCTION private.nfse_queue_prepare_operation')) + 'COMMIT;');
  for (const file of [
    '20261111092451_nfse_error_archive_without_identity.sql',
    '20261111105000_nfse_partner_service_removal.sql',
    '20261112173000_nfse_unsigned_service_removal.sql',
    '20261227122822_nfse_ibs_cbs_unsigned_refresh.sql',
  ]) await db.exec(await sql(file));
  for (const file of [
    '20261227125635_nfse_configuration_review_safety.sql',
    '20261227125639_nfse_preflight_guards.sql',
    '20261227125643_nfse_queue_preflight.sql',
    '20261227125647_nfse_signature_preflight.sql',
  ]) await db.exec(await sql(file));
  const scalar = async (q, params = []) => {
    await db.exec('SAVEPOINT rpc');
    try {
      const response = await db.query(q, params);
      await db.exec('RELEASE SAVEPOINT rpc');
      return response.rows[0].value;
    } catch (error) {
      await db.exec('ROLLBACK TO SAVEPOINT rpc; RELEASE SAVEPOINT rpc');
      throw error;
    }
  };
  const config = () => scalar('select definition as value from private.nfse_configurations');
  const save = async (version, regime, request = version) =>
    scalar('select public.save_nfse_configuration_secure($1,$2,$3,$4,$5,$6,$7) as value',
      [...scope, id(600+request), version, { ...await config(), ibsCbsRegime: regime }]);
  const prepareAcademic = async () => (await scalar(
    'select public.prepare_nfse_batch_secure($1,$2,$3,$4,$5,$6,$7,1,$8) as value',
    [...scope, id(90), [id(20)+':'+id(30)], id(60), '2026-11'])).data.documentIds[0];
  const changeModel = async patch => {
    await db.query("update private.nfse_models set definition=jsonb_set(definition,'{peopleOptions}',(definition->'peopleOptions')||$1::jsonb)", [patch]);
    await db.exec(`update private.nfse_partner_services set model_snapshot=(select definition||
      jsonb_build_object('id',id,'version',version) from private.nfse_models)`);
  };
  const fixed = { competenceMode: 'FIXED_DATE', competenceDate: '2026-12-01' };
  const ledger = (i, action, op, payload = null) => scalar(
    'select public.nfse_individual_operation_internal($1,$2,$3,$4,$5,$6,$7,$8,$9) as value',
    [id(11), ...scope, id(100+i), action, op?.previewId ?? null, payload]);
  const preview = (i, day) => ledger(i, 'PREVIEW_QUEUE', null, {
    source: { kind: i ? 'PARTNER_SERVICE' : 'ACADEMIC_QUEUE', id: i ? id(70+i) : academic },
    ...(day ? { competenceDate: day } : {}),
  });
  const sign = op => {
    const payload = syntheticSignature(op, op.configurationVersion);
    Object.assign(payload.fiscalInput.issuer, { simpleNationalOption: '3', simpleNationalAssessment: '1', specialTaxRegime: '0' });
    return payload;
  };
  const count = () => scalar('select count(*)::int as value from private.nfse_queue_operation_links');
  const isolated = (label, fn) => t.test(label, async () => {
    await db.exec('BEGIN');
    try { await fn(); } finally { await db.exec('ROLLBACK'); }
  });
  let academic;
  await db.exec("SET test.role='service_role'");
  await isolated('valida as datas antes de consumir qualquer número ou vínculo', async () => {
    // The stored service predates this review. A client-supplied day cannot override ISSUE_DATE.
    await deny(preview(1), 'PFS02');
    await deny(preview(1, '2026-12-01'), 'PFS02');
    await changeModel({ ...fixed, competenceDate: '2026-12-02' });
    await deny(preview(1), 'PFS02');
    await deny(preview(1, '2026-12-01'), 'PFS02');
    academic = await prepareAcademic();
    await deny(preview(0), 'PFS02');
    assert.equal(await count(), 0);
    assert.equal(await scalar('select is_called as value from private.nfse_individual_operations_number_seq'), false);
    await changeModel(fixed);
    assert.equal((await preview(1)).snapshot.command.competenceDate, fixed.competenceDate);
  });
  await isolated('modelo fixo não pode contradizer Simples, apuração ou regime especial', async () => {
    await changeModel({ ...fixed, simpleNationalOption: '3', simpleNationalAssessment: '1' });
    await db.exec(`update private.nfse_models set definition=jsonb_set(definition,'{valuesOptions,iss,specialTaxRegime}','"0"')`);
    await changeModel({});
    const original = await config();
    for (const patch of [{ opSimpNac:'1', regApTribSN:null }, { regApTribSN:'2' }, { regEspTrib:'6' }]) {
      await db.query('update private.nfse_configurations set definition=$1', [{ ...original, ...patch }]);
      await deny(preview(1), 'PFS01');
      assert.equal(await count(), 0);
    }
    await db.query('update private.nfse_configurations set definition=$1', [original]);
    const op = await preview(1);
    const payload = sign(op);
    payload.fiscalInput.issuer.simpleNationalAssessment = '2';
    await deny(ledger(1, 'PREPARE', op, payload), 'PFS01');
    assert.equal((await ledger(1, 'READ', op)).signedDpsXml, null);
  });
  await isolated('salvamento idêntico é auditado e não muda a versão, inclusive sem escolha anterior', async () => {
    assert.equal((await save(1, null, 10)).data.version, 1);
    assert.equal((await save(1, 'SIMPLES')).data.version, 2);
    const first = await save(2, 'SIMPLES');
    assert.equal(first.data.version, 2);
    assert.deepEqual(await save(2, 'SIMPLES'), first);
    await deny(save(2, 'REGULAR'), '22023');
    await deny(save(1, 'REGULAR', 99), '40001');
    assert.equal(await scalar('select count(*)::int value from private.nfse_configuration_requests'), 3);
  });
  await isolated('voltar à opção inicial permite revisar a mesma prévia de aluno e de serviço', async () => {
    await save(1, 'SIMPLES');
    academic = await prepareAcademic();
    const student = await preview(0);
    await changeModel(fixed);
    const service = await preview(1);
    await save(2, 'REGULAR');
    await save(3, 'SIMPLES');
    const revised = await preview(1);
    assert.equal(revised.previewId, service.previewId);
    assert.equal(revised.configurationVersion, 4);
    await deny(ledger(1, 'PREPARE', service, sign(service)), '40001');
    await changeModel({ competenceMode: 'ISSUE_DATE' });
    await db.exec("update private.nfse_models set definition=definition #- '{peopleOptions,competenceDate}'");
    assert.equal((await preview(0)).previewId, student.previewId);
    assert.equal(await count(), 2);
  });
  await isolated('versão legada sem escolha permite nova revisão somente se os fatos coincidem', async () => {
    await changeModel(fixed);
    const op = await preview(1);
    await db.exec("update private.nfse_configurations set version=2");
    const refreshed = await preview(1);
    assert.equal(refreshed.previewId, op.previewId);
    assert.equal(refreshed.configurationVersion, 2);
    await db.exec("update private.nfse_partner_services set amount=121; update private.nfse_configurations set version=3");
    await deny(preview(1), '40001');
    assert.equal(await count(), 1);
  });
  await isolated('calendário continua valendo para competências futuras simuladas sem gravar notas', async () => {
    const command = { source: { kind: 'PARTNER_SERVICE' }, competenceDate: '2027-01-01', serviceDate: '2027-01-01' };
    const snapshot = {
      configuration: await config(), serviceDate: command.serviceDate,
      model: { definition: await scalar('select definition as value from private.nfse_models') },
    };
    const check = () => scalar("select private.assert_nfse_preview_facts($1,$2,'2027-01-01T12:00:00-03') as value", [snapshot,command]);
    await deny(check(), 'PFC01');
    snapshot.configuration.ibsCbsRegime = 'REGULAR';
    await deny(check(), 'PFC02');
    snapshot.configuration.ibsCbsRegime = 'SIMPLES';
    await check();
    snapshot.serviceDate = command.serviceDate = command.competenceDate = '2027-03-01';
    await deny(scalar("select private.assert_nfse_preview_facts($1,$2,'2027-03-01T12:00:00-03') as value", [snapshot,command]), 'PFC02');
    assert.equal(await count(), 0);
  });
  await isolated('prévia assinada protege o intervalo entre assinatura e envio único', async () => {
    await changeModel(fixed);
    await save(1, 'SIMPLES');
    const op = await preview(1);
    await ledger(1, 'PREPARE', op, sign(op));
    assert.equal((await save(2, 'SIMPLES')).data.version, 2);
    await deny(save(2, 'REGULAR', 11), 'PFS05');
    assert.equal((await ledger(1, 'CLAIM', op)).dispatch, true);
    assert.equal((await ledger(1, 'CLAIM', op)).dispatch, false);
    assert.equal((await save(2, 'REGULAR', 11)).data.version, 3);
  });
  for (const i of [0,1]) await isolated('remoção bloqueia consulta para assinatura, renovação, assinatura e envio de '+(i?'serviço':'aluno'), async () => {
    if (i) await changeModel(fixed);
    else academic = await prepareAcademic();
    const op = await preview(i);
    const rpc = i ? 'remove_nfse_partner_services_secure' : 'remove_nfse_queue_documents_secure';
    await db.query('SELECT public.'+rpc+'($1,$2,$3,$4,$5,$6)', [...scope, id(801), [i ? id(71) : academic]]);
    await deny(ledger(i, 'READ', op), 'PFS03');
    await deny(preview(i), 'PFS03');
    await deny(ledger(i, 'PREPARE', op, sign(op)), 'PFS03');
    await deny(ledger(i, 'CLAIM', op), 'PFS03');
    assert.equal(await scalar('select count(*)::int value from private.nfse_individual_operations where signed_dps_xml is not null'), 0);
    assert.equal(await count(), 1);
  });
});
