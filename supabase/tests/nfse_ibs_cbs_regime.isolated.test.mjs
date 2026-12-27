import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { testModule, uid } from './nfse-reconciliation-fixture.mjs';

const { PGlite } = await import(testModule());
const sql = name => readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8');
const matrix = uid(1), branch = uid(2), context = uid(10), actor = uid(11);
const scope = [context, matrix, 'PRODUCAO', '2026-12'];
const legacy = {
  municipalityCode: '2803401', municipalRegistration: '', portalAccess: 'CERTIFICATE',
  credentialSource: 'MATRIZ', opSimpNac: '3', regEspTrib: '0', regApTribSN: '1',
};
const denies = (promise, code = '22023') => assert.rejects(promise, e => e.code === code);

async function setup(db) {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA private;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$SELECT nullif(current_setting('test.actor',true),'')::uuid$$;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$SELECT 'authenticated'::text$$;
    CREATE FUNCTION public.get_nfse_access_secure(uuid) RETURNS boolean LANGUAGE sql STABLE AS
      $$SELECT $1='${context}' AND auth.uid()='${actor}'$$;
    CREATE FUNCTION public.portal_listar_perfis() RETURNS TABLE(role text,"contextId" uuid,"allPolos" boolean,"poloIds" uuid[])
      LANGUAGE sql STABLE AS $$SELECT 'GESTOR','${context}'::uuid,true,'{}'::uuid[]$$;
    CREATE FUNCTION public.is_active_status(text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$SELECT $1='ativo'$$;
    CREATE TABLE public.perfis_acesso(id uuid,permissoes jsonb);
    CREATE TABLE public.usuarios_sistema(id uuid,auth_user_id uuid,perfil_acesso_id uuid,personalizar_permissoes boolean,permissoes jsonb);
    INSERT INTO public.usuarios_sistema VALUES('${context}','${actor}',null,false,'{"modules":["configuracoes","emissor-nfse"]}');
    CREATE TABLE public.polos(id uuid PRIMARY KEY,status text,company_id uuid,is_matriz boolean,cnpj text);
    INSERT INTO public.polos VALUES
      ('${matrix}','ativo','${uid(20)}',true,'00000000000191'),
      ('${branch}','ativo','${uid(20)}',false,'00000000000272');
    CREATE FUNCTION private.nfse_review_valid_document(text) RETURNS boolean LANGUAGE sql IMMUTABLE AS
      $$SELECT $1='00000000000191'$$;
    SET test.actor='${actor}';
  `);
  for (const name of [
    '20261108225453_nfse_models_private_store.sql',
    '20261109015954_nfse_configuration_store.sql',
    '20261109020010_nfse_configuration_rpc.sql',
    '20261109020012_nfse_certificate_store.sql',
    '20261109020015_nfse_certificate_metadata.sql',
    '20261111001714_nfse_production_preparation.sql',
  ]) await db.exec(await sql(name));
}

test('IBS/CBS configuration is explicit, versioned, authorized and isolated from promotion', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await setup(db);
  const scalar = async (query, args = []) => (await db.query(query, args)).rows[0].result;
  const get = async (polo = matrix, env = 'PRODUCAO') =>
    (await scalar('SELECT public.get_nfse_configuration_secure($1,$2,$3,$4) result',
      [context, polo, env, scope[3]])).data;
  const save = (id, version, definition, polo = matrix, env = 'PRODUCAO') =>
    scalar('SELECT public.save_nfse_configuration_secure($1,$2,$3,$4,$5,$6,$7) result',
      [context, polo, env, scope[3], uid(id), version, definition]);
  const promote = id => scalar('SELECT public.prepare_nfse_production_individual_secure($1,$2,$3,$4,$5,$6,$7,$8,$9) result',
    [...scope, uid(id), uid(30), 1, 1, 'a'.repeat(64)]);
  const oldSave = await save(40, 0, legacy, branch);
  const stored = () => scalar('SELECT to_jsonb(c) result FROM private.nfse_configurations c WHERE polo_id=$1', [branch]);
  const old = await stored();
  await denies(save(41, 1, { ...legacy, ibsCbsRegime: 'SIMPLES' }, branch));
  await db.exec(await sql('20261227122812_nfse_ibs_cbs_regime.sql'));

  await t.test('legacy data and requests survive without inferring a choice from regApTribSN', async () => {
    assert.deepEqual(await stored(), old);
    assert.deepEqual(await save(40, 0, legacy, branch), oldSave);
    const data = await get(branch);
    assert.equal(data.ibsCbsRegime, null);
    assert.equal(data.regApTribSN, '1');
    assert.equal(data.version, 1);
    assert.equal((await get()).ibsCbsRegime, null);
    assert.equal((await get(branch, 'HOMOLOGACAO')).configured, false);
  });

  await t.test('unknown fields, invalid choices and incompatible Simples profiles fail before writing', async () => {
    for (const ibsCbsRegime of ['DEFAULT', 'simples', 'REGULAR ', '', 3, [], {}, true]) {
      await denies(save(41, 1, { ...legacy, ibsCbsRegime }, branch));
    }
    for (const opSimpNac of ['1', '2']) {
      await denies(save(41, 1, { ...legacy, opSimpNac, regApTribSN: null, ibsCbsRegime: 'REGULAR' }, branch));
    }
    for (const field of ['audit', 'regApIBSCBSSN', 'allowBeforeDate', 'startDate', 'password']) {
      await denies(save(41, 1, { ...legacy, [field]: '2027-01-01' }, branch));
    }
    assert.deepEqual(await stored(), old);
  });

  await t.test('authorization precedes replay, and a changed request or stale version cannot replace a choice', async () => {
    const definition = { ...legacy, ibsCbsRegime: 'SIMPLES' };
    const result = await save(41, 1, definition, branch);
    assert.equal(result.data.version, 2);
    assert.equal((await get(branch)).ibsCbsRegime, 'SIMPLES');
    assert.equal((await get()).ibsCbsRegime, null);
    assert.deepEqual(await save(41, 1, definition, branch), result);
    await denies(save(41, 1, { ...legacy, ibsCbsRegime: 'REGULAR' }, branch));
    await denies(save(41, 1, legacy, branch));
    await denies(save(42, 1, { ...legacy, ibsCbsRegime: null }, branch), '40001');
    await db.exec(`UPDATE public.usuarios_sistema SET permissoes='{"modules":["emissor-nfse"]}'`);
    await denies(save(41, 1, definition, branch), '42501');
    await denies(get(branch), '42501');
    await db.exec(`UPDATE public.usuarios_sistema SET permissoes='{"modules":["emissor-nfse","configuracoes"]}'`);
  });

  await t.test('omission preserves the current choice and immutable replay even after a later explicit change', async () => {
    const request = { ...legacy, municipalRegistration: '100' };
    const result = await save(42, 2, request, branch);
    assert.equal((await get(branch)).ibsCbsRegime, 'SIMPLES');
    const audit = await scalar("SELECT payload->'audit' result FROM private.nfse_configuration_requests WHERE request_id=$1", [uid(42)]);
    assert.deepEqual(audit, { previousIbsCbsRegime: 'SIMPLES', ibsCbsRegime: 'SIMPLES' });
    await denies(save(43, 3, { ...legacy, opSimpNac: '1', regApTribSN: null }, branch));
    await save(43, 3, { ...legacy, ibsCbsRegime: 'REGULAR' }, branch);
    assert.deepEqual(await save(42, 2, request, branch), result);
    assert.equal((await get(branch)).ibsCbsRegime, 'REGULAR');
    await save(44, 4, { ...legacy, opSimpNac: '1', regApTribSN: null, ibsCbsRegime: null }, branch);
    assert.equal((await get(branch)).ibsCbsRegime, null);
    assert.equal((await get(branch)).version, 5);
  });

  await t.test('homologation cannot set or overwrite a production election and other divergence remains blocked', async () => {
    await save(50, 0, { ...legacy, ibsCbsRegime: 'SIMPLES' }, matrix, 'HOMOLOGACAO');
    await db.exec(`
      INSERT INTO private.nfse_models(id,polo_id,environment,definition,version,created_by,updated_by)
        VALUES('${uid(30)}','${matrix}','HOMOLOGACAO','{"active":true,"nationalServiceCode":"080201"}',1,'${actor}','${actor}');
      INSERT INTO private.nfse_certificates(polo_id,environment,vault_secret_id,fingerprint,cnpj,not_before,expires_at,updated_by)
        VALUES('${matrix}','HOMOLOGACAO','${uid(70)}',repeat('a',64),'00000000000191',now()-interval '1 day',now()+interval '1 day','${actor}');
    `);
    const initial = await promote(51);
    assert.deepEqual(await promote(51), initial);
    assert.equal((await get()).ibsCbsRegime, null);
    assert.equal((await get()).certificate.configured, true);
    assert.equal((await get()).version, 1);
    await save(52, 1, { ...legacy, ibsCbsRegime: 'REGULAR' });
    await promote(53);
    assert.equal((await get()).ibsCbsRegime, 'REGULAR');
    assert.equal((await get()).version, 2);
    assert.equal((await get(matrix, 'HOMOLOGACAO')).ibsCbsRegime, 'SIMPLES');
    await save(54, 2, { ...legacy, municipalRegistration: 'changed' });
    await denies(promote(55), '40001');
    assert.equal((await get()).ibsCbsRegime, 'REGULAR');
    assert.equal((await get(branch)).ibsCbsRegime, null);
  });

  await t.test('direct grants remain restricted', async () => {
    const roles = await db.query(`SELECT role,
      has_function_privilege(role,'public.save_nfse_configuration_secure(uuid,uuid,text,text,uuid,integer,jsonb)','EXECUTE') AS can_save,
      has_function_privilege(role,'public.prepare_nfse_production_individual_secure(uuid,uuid,text,text,uuid,uuid,integer,integer,text)','EXECUTE') AS can_promote,
      has_function_privilege(role,'private.nfse_configuration_metadata(uuid,text)','EXECUTE') AS can_read,
      has_table_privilege(role,'private.nfse_configurations','UPDATE') AS can_update
      FROM unnest(ARRAY['anon','authenticated','service_role']) AS role`);
    for (const row of roles.rows) {
      assert.equal(row.can_save, row.role === 'authenticated');
      assert.equal(row.can_promote, row.role === 'authenticated');
      assert.equal(row.can_read, false);
      assert.equal(row.can_update, false);
    }
  });
});
