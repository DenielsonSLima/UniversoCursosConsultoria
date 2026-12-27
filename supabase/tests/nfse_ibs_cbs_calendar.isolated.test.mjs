import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { id, scope, sql, installAutomaticReviewFixture } from './nfse_automatic_review.fixture.mjs';

const { PGlite } = await import(pathToFileURL(resolve(process.env.NFSE_TEST_PGLITE_MODULE)).href);
const denied = (promise, code) => assert.rejects(promise, error => error.code === code);

test('competência e regime no servidor antes de vincular o serviço à DPS', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await installAutomaticReviewFixture(db);
  // Freeze only the future-date guard. Fiscal dates still come from the real queue preparation.
  const migration = await sql('20261227122819_nfse_ibs_cbs_calendar.sql');
  await db.exec(migration.replaceAll("now() AT TIME ZONE 'America/Sao_Paulo'", "TIMESTAMP '2027-03-03'"));
  await db.exec(`
    CREATE OR REPLACE FUNCTION private.nfse_queue_operation_basis(
      p_kind text, p_id uuid, p_polo uuid, p_environment text, p_month text
    ) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT current_setting('test.calendar_basis')::jsonb $$;
    SET test.role='service_role';`);
  const base = (await db.query('SELECT definition FROM private.nfse_configurations')).rows[0].definition;
  const counts = async () => (await db.query(`
    SELECT (SELECT count(*)::int FROM private.nfse_individual_operations) AS operations,
      (SELECT count(*)::int FROM private.nfse_queue_operation_links) AS links,
      (SELECT is_called FROM private.nfse_individual_operations_number_seq) AS allocated`)).rows[0];
  async function preview(i, day, regime, declared = false, patch = {}) {
    const configuration = regime === undefined ? base : { ...base, ibsCbsRegime: regime };
    await db.query('UPDATE private.nfse_configurations SET definition=$1', [configuration]);
    const snapshot = {
      configuration, configurationVersion: 1, issuer: { cnpj: '00000000000191' }, recipient: { partnerId: id(30) },
      model: { id: id(60), version: 1, definition: { nationalServiceCode: '080201', serviceOptions: { includeIbsCbs: declared } } },
      source: { sourceAmount: '100.00' }, serviceDate: '2026-12-31', competenceDate: '2026-12-31', ...patch,
    };
    await db.query("SELECT set_config('test.calendar_basis',$1,false)", [JSON.stringify({ snapshot, fingerprint: 'a'.repeat(64) })]);
    const args = [id(11), ...scope, id(100+i), { source: { kind: 'PARTNER_SERVICE', id: id(200+i) }, competenceDate: day }];
    return (await db.query('SELECT private.nfse_queue_prepare_operation($1,$2,$3,$4,$5,$6,$7) AS op', args)).rows[0].op;
  }
  await t.test('bloqueios não consomem a numeração nem deixam referências', async () => {
    await denied(preview(1, '2027-01-01'), 'PFC01');
    await denied(preview(1, '2027-02-28', null), 'PFC01');
    await denied(preview(1, '2027-02-28', 'OUTRO', true), 'PFC01');
    await denied(preview(1, '2027-01-01', 'REGULAR'), 'PFC02');
    await denied(preview(1, '2027-03-01', 'SIMPLES'), 'PFC02');
    await denied(preview(1, '2027-03-01', null), 'PFC02');
    await denied(preview(1, '2027-03-01', 'REGULAR', 'true'), 'PFC02');
    await denied(preview(1, '2027-01-01', 'SIMPLES', false, { configurationVersion: 2 }), '40001');
    await denied(preview(1, '2027-01-01', 'REGULAR', false, { configuration: { ...base, ibsCbsRegime:'SIMPLES' } }), '40001');
    assert.deepEqual(await counts(), { operations: 0, links: 0, allocated: false });
  });
  await t.test('a mesma origem pode ser corrigida e usa a competência final, inclusive em março', async () => {
    const first = await preview(1, '2027-02-28', 'SIMPLES');
    assert.equal(first.number, '1');
    assert.equal(first.snapshot.command.competenceDate, '2027-02-28');
    assert.equal(first.snapshot.configuration.ibsCbsRegime, 'SIMPLES');
    await preview(2, '2027-01-01', 'SIMPLES');
    await preview(3, '2026-12-31', 'REGULAR');
    await preview(4, '2027-03-01', 'SIMPLES', true);
    await preview(5, '2027-01-01', undefined, true);
    await preview(6, '2027-03-01', 'REGULAR', true);
    assert.deepEqual(await counts(), { operations: 6, links: 6, allocated: true });
  });
  await t.test('autorização e proibição de competência futura permanecem vigentes', async () => {
    await denied(preview(7, '2027-03-04', 'SIMPLES', true), '22023');
    await db.exec("SET test.role='authenticated'");
    await denied(preview(7, '2027-03-01', 'REGULAR', true), '42501');
  });
});
