import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';

const modulePath = process.env.PGLITE_MODULE_PATH;
const { PGlite } = await import(modulePath ? pathToFileURL(resolve(modulePath)).href : '@electric-sql/pglite');
const sourceRoot = process.env.UNIVERSO_SOURCE_ROOT || fileURLToPath(new URL('../../', import.meta.url));
const source = (name) => readFile(resolve(sourceRoot, 'supabase/migrations', name), 'utf8');
const patch = await readFile(new URL(
  '../migrations/20261205200842_validar_certificado_livre_publico_v2.sql', import.meta.url,
), 'utf8');

const workloadPatch = await readFile(new URL(
  '../migrations/20261206012823_validar_certificado_livre_carga_horaria.sql', import.meta.url,
), 'utf8');

function definition(sql, qualifiedName) {
  const start = sql.toLowerCase().indexOf(`create or replace function ${qualifiedName}(`);
  assert.ok(start >= 0, qualifiedName);
  const taggedBody = /as\s+(\$[a-z_]*\$)/i.exec(sql.slice(start));
  const end = sql.indexOf(taggedBody[1], start + taggedBody.index + taggedBody[0].length);
  assert.ok(end > start, qualifiedName);
  return sql.slice(start, end + taggedBody[1].length) + ';';
}

const code = (name) => `CERT-LIV-${name}`;
const legacy = (db, pCode) => db.query('select public.validar_documento_por_codigo($1) as result', [pCode])
  .then(({ rows }) => rows[0].result);
const current = (db, pCode) => db.query('select public.validar_documento_por_codigo_v2($1) as result', [pCode])
  .then(({ rows }) => rows[0].result);
const withWorkload = (db, pCode) => db.query('select public.validar_documento_por_codigo_v3($1) as result', [pCode])
  .then(({ rows }) => rows[0].result);
const authorize = (db, pCode, reference = 'ATO-FIXTURE') => db.query(
  'select internal_academic.habilitar_validacao_publica_curso_livre($1,$2)', [pCode, reference],
);

test('projeção pública Livre opt-in usa o documento congelado e preserva o contrato antigo', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema internal_academic; create schema storage;
    create table public.documentos_validacao_politicas (
      documento text primary key, validacao_publica boolean not null default true,
      consulta_publica_ativa boolean not null default true, exige_vinculo_ativo boolean not null default false,
      versao int not null default 1, campos_publicos text[] not null default array['studentName','courseName']
    );
    create table public.matriculas (id uuid primary key, status text not null, turma_id uuid not null);
    create table public.turmas (id uuid primary key, data_previsao_termino date);
    create table public.documentos_validacao (
      id uuid primary key default gen_random_uuid(), documento text references public.documentos_validacao_politicas,
      codigo text not null unique, status text not null default 'ATIVO', validacao_publica boolean not null default true,
      politica_versao_emissao int not null default 1, campos_publicos_emissao text[] not null default array['studentName','courseName'],
      dados_publicos_snapshot jsonb not null, dados_emissao jsonb not null, validade_ate timestamptz,
      matricula_id uuid not null references public.matriculas, aluno_id uuid not null
    );
    create table public.certificados_academicos (
      id uuid primary key default gen_random_uuid(), codigo_validacao text, modalidade text not null default 'LIVRE',
      status text not null default 'FINALIZADO', matricula_id uuid not null references public.matriculas,
      aluno_id uuid not null, data_conclusao date not null, metadados jsonb not null
    );
    create table public.parceiros (id uuid primary key, status text);
    create table public.documentos_validacao_preceptores (
      codigo text, status text, validacao_publica boolean, politica_versao_emissao int,
      campos_publicos_emissao text[], dados_publicos_snapshot jsonb, validade_ate timestamptz, professor_id uuid
    );
    create table public.assinatura_eletronica_envelopes (
      id uuid primary key, documento text, origem_tipo text, status text, finalizado_em timestamptz,
      documento_final_sha256 text, documento_snapshot jsonb
    );
    create table public.assinatura_eletronica_artefatos (envelope_id uuid, classe text, sha256 text, bucket_id text, storage_path text);
    create table storage.objects (bucket_id text, name text);
    create function public.dados_publicos_carteirinha_atual(public.documentos_validacao) returns jsonb
    language sql stable as $$ select $1.dados_publicos_snapshot $$;
    create function public.documento_validade_efetiva(text,timestamptz,date) returns timestamptz
    language sql stable as $$ select $2 $$;
    create function internal_academic.ead_trust_document_is_revoked(uuid) returns boolean
    language sql stable as $$ select false $$;
    insert into public.documentos_validacao_politicas(documento) values ('certificado_livre'),('certificado_ead');
  `);
  const base = await source('20261112225820_ead_trust_certificate_public_delivery.sql');
  const profiles = await source('20260728051634_version_document_validation_public_profiles.sql');
  const cpfValidation = await source('20260718211109_enforce_valid_student_cpf.sql');
  await db.exec(definition(profiles, 'public.filtrar_dados_publicos_validacao'));
  await db.exec(definition(cpfValidation, 'public.is_valid_cpf'));
  await db.exec(definition(base, 'public.validar_documento_por_codigo'));
  await db.exec(`
    revoke all on function public.validar_documento_por_codigo(text) from public, service_role;
    grant execute on function public.validar_documento_por_codigo(text) to anon, authenticated;
    insert into public.turmas values ('00000000-0000-0000-0000-000000000001','2000-11-29');
  `);

  const insertDocument = async (
    pCode, options = {},
  ) => {
    const isEad = options.isEad === true;
    const status = options.status ?? 'ATIVO';
    const period = options.period === undefined ? { startedOn: '2000-11-23', completedOn: '2000-11-29' } : options.period;
    const curriculum = options.curriculum ?? {};
    const cpf = options.cpf === undefined ? '123.456.789-09' : options.cpf;
    await db.query(`
      with enrollment as (
        insert into public.matriculas values (gen_random_uuid(), 'CONCLUIDO', '00000000-0000-0000-0000-000000000001')
        returning id
      ), document as (
        insert into public.documentos_validacao(
          documento,codigo,status,matricula_id,aluno_id,dados_emissao,dados_publicos_snapshot,validade_ate
        )
        select $1,$2,$3,id,gen_random_uuid(),$4,$5,$7 from enrollment returning *
      )
      insert into public.certificados_academicos (codigo_validacao,modalidade,matricula_id,aluno_id,data_conclusao,metadados)
      select codigo, case when documento='certificado_ead' then 'EAD' else 'LIVRE' end,
        matricula_id, aluno_id,'2000-11-29',$6 from document
    `, [
      isEad ? 'certificado_ead' : 'certificado_livre', pCode, status,
      { studentName: options.name ?? 'Participante Sintético da Silva', studentCpf: cpf, studentBirthDate: '1900-01-02', livreCurriculum: curriculum },
      { studentName: 'Participante S. d. S.', courseName: 'Curso sintético' },
      { origem: 'EVIDENCIA_ADMINISTRATIVA_CURSO_LIVRE', livreAcademicPeriod: period, livreCurriculum: curriculum },
      options.expired ? '2000-12-01T12:00:00Z' : null,
    ]);
  };

  const curriculum = { version: 1, totalHours: 40, rows: [{ titulo: 'Disciplina sintética', cargaHoraria: 40 }] };
  await insertDocument(code('OPT-IN'), { curriculum });
  await insertDocument(code('COM-GRADE-SEM-OPT-IN'), { curriculum });
  await insertDocument(code('VERSAO-DE-GRADE-INCERTA'), { curriculum: { ...curriculum, version: 2 } });
  const workloadsToOmit = [null, '40', 0, -4, 3.5, 2147483648];
  for (const [index, totalHours] of workloadsToOmit.entries()) {
    await insertDocument(code(`CARGA-INVALIDA-${index}`), { curriculum: { version: 1, totalHours } });
  }
  await insertDocument(code('LEGADO'), { period: null });
  await insertDocument(code('SEM-CPF'), { cpf: null });
  await insertDocument(code('CPF-INVALIDO'), { cpf: '123.456.789-00' });
  await insertDocument(code('NOME-COM-DIGITOS'), { name: 'Participante 123' });
  await insertDocument(code('NOME-COM-CONTROLE'), { name: 'Participante\nSintético' });
  await insertDocument(code('NOME-LONGO'), { name: 'A'.repeat(241) });
  await insertDocument(code('DATA-INVALIDA'), { period: { startedOn: '2000-02-31', completedOn: '2000-11-29' } });
  await insertDocument(code('DATA-DIVERGENTE'), { period: { startedOn: '2000-11-23', completedOn: '2000-11-28' } });
  await insertDocument(code('REVOGADO'), { status: 'REVOGADO' });
  await insertDocument(code('VENCIDO'), { expired: true });
  await insertDocument('CERT-EAD-OUTRO', { isEad: true });
  await db.exec(patch);
  await db.exec(workloadPatch);

  await t.test('nenhum certificado muda pela migração, e os cargos públicos só consultam', async () => {
    await db.exec('set role anon');
    const before = await legacy(db, code('OPT-IN'));
    assert.deepEqual(await current(db, code('OPT-IN')), before);
    assert.equal(before.studentName, 'Participante S. d. S.');
    assert.equal(await current(db, 'CODIGO-INEXISTENTE'), null);
    assert.deepEqual(await current(db, 'CERT-EAD-OUTRO'), await legacy(db, 'CERT-EAD-OUTRO'));
    await assert.rejects(() => authorize(db, code('OPT-IN')), { code: '42501' });
    await db.exec('reset role');
    const permissions = await db.query(`
      select role,
        has_function_privilege(role, 'public.validar_documento_por_codigo(text)', 'execute') as old_rpc,
        has_function_privilege(role, 'public.validar_documento_por_codigo_v2(text)', 'execute') as new_rpc,
        has_function_privilege(role, 'public.validar_documento_por_codigo_v3(text)', 'execute') as workload_rpc,
        has_function_privilege(role, 'internal_academic.habilitar_validacao_publica_curso_livre(text,text)', 'execute') as activate,
        has_table_privilege(role, 'internal_academic.curso_livre_validacao_publica_opt_ins', 'select') as read_table
      from (values ('anon'),('authenticated'),('service_role')) roles(role)
    `);
    const { rows: [configuration] } = await db.query(`
      select r.relrowsecurity as enabled,
      (select count(*)::int from pg_policy p where p.polrelid=r.oid) as policies
      from pg_class r where r.oid='internal_academic.curso_livre_validacao_publica_opt_ins'::regclass
    `);
    assert.deepEqual(configuration, { enabled: true, policies: 0 });
    assert.deepEqual(permissions.rows, [
      { role: 'anon', old_rpc: true, new_rpc: true, workload_rpc: true, activate: false, read_table: false },
      { role: 'authenticated', old_rpc: true, new_rpc: true, workload_rpc: true, activate: false, read_table: false },
      { role: 'service_role', old_rpc: false, new_rpc: false, workload_rpc: false, activate: false, read_table: false },
    ]);
  });

  await t.test('o opt-in do owner congela a projeção e expõe apenas o CPF já mascarado', async () => {
    const readLedger = () => db.query('select to_jsonb(d) as row from public.documentos_validacao d where codigo=$1', [code('OPT-IN')])
      .then(({ rows }) => rows[0].row);
    const old = await legacy(db, code('OPT-IN'));
    const rowBefore = await readLedger();
    await authorize(db, code('OPT-IN'));
    await authorize(db, code('OPT-IN'));
    assert.deepEqual(await readLedger(), rowBefore);
    await assert.rejects(() => authorize(db, code('OPT-IN'), 'OUTRO-ATO'), { code: '22023' });

    await db.exec('set role anon');
    const result = await current(db, `  ${code('OPT-IN').toLowerCase()} \n`);
    assert.deepEqual(result, {
      ...old,
      studentName: 'Participante Sintético da Silva',
      maskedStudentCpf: '***.***.***-09',
      academicPeriodStart: '2000-11-23',
      academicPeriodEnd: '2000-11-29',
      visibleFields: [...old.visibleFields, 'academicPeriodStart', 'academicPeriodEnd', 'maskedStudentCpf'],
      livreCertificateProfileVersion: 1,
    });
    assert.deepEqual(await legacy(db, code('OPT-IN')), old);
    assert.equal(JSON.stringify(result).includes('123.456.789-09'), false);
    assert.equal(JSON.stringify(result).includes('1900-01-02'), false);
    assert.equal(result.schemaVersion, old.schemaVersion);
    await db.exec('reset role');

    // Mudança cadastral posterior não é fonte para a projeção pública congelada.
    await db.query("update public.documentos_validacao set dados_emissao=dados_emissao || jsonb_build_object('studentName','Outra identidade') where codigo=$1",
      [code('OPT-IN')]);
    assert.deepEqual(await current(db, code('OPT-IN')), result);

    for (const suffix of ['SEM-CPF','CPF-INVALIDO']) {
      await authorize(db, code(suffix));
      const noCpf = await current(db, code(suffix));
      assert.equal(noCpf.livreCertificateProfileVersion, 1);
      assert.ok(!Object.hasOwn(noCpf, 'maskedStudentCpf'));
      assert.ok(!noCpf.visibleFields.includes('maskedStudentCpf'));
    }
  });

  await t.test('legados e datas inconsistentes preservam o payload anterior sem inferir período', async () => {
    for (const suffix of [
      'LEGADO','DATA-INVALIDA','DATA-DIVERGENTE','NOME-COM-DIGITOS',
      'NOME-COM-CONTROLE','NOME-LONGO','REVOGADO','VENCIDO',
    ]) {
      const pCode = code(suffix);
      await assert.rejects(() => authorize(db, pCode), { code: '55000' });
      assert.deepEqual(await current(db, pCode), await legacy(db, pCode));
    }
    await assert.rejects(() => authorize(db, 'CERT-EAD-OUTRO'), { code: '55000' });
  });

  await t.test('a v3 acrescenta apenas a carga congelada, sem alterar v1 e v2', async () => {
    const pCode = code('OPT-IN');
    await db.exec('set role anon');
    const v2 = await current(db, pCode);
    assert.deepEqual(await withWorkload(db, `  ${pCode.toLowerCase()} `), {
      ...v2,
      academicWorkloadHours: 40,
      visibleFields: [...v2.visibleFields, 'academicWorkloadHours'],
    });
    assert.equal(Object.hasOwn(v2, 'academicWorkloadHours'), false);
    assert.deepEqual(await withWorkload(db, code('COM-GRADE-SEM-OPT-IN')), await current(db, code('COM-GRADE-SEM-OPT-IN')));
    assert.deepEqual(await withWorkload(db, 'CERT-EAD-OUTRO'), await current(db, 'CERT-EAD-OUTRO'));
    assert.equal(await withWorkload(db, 'CODIGO-INEXISTENTE'), null);
    await db.exec('reset role');
  });

  await t.test('a carga ausente ou inconsistente preserva o perfil público sem o campo novo', async () => {
    const invalid = [...workloadsToOmit.map((_, index) => code(`CARGA-INVALIDA-${index}`)), code('VERSAO-DE-GRADE-INCERTA')];
    for (const pCode of invalid) await authorize(db, pCode);
    for (const pCode of [code('SEM-CPF'), ...invalid]) {
      const v2 = await current(db, pCode);
      assert.equal(v2.livreCertificateProfileVersion, 1);
      assert.deepEqual(await withWorkload(db, pCode), v2);
    }
  });

  await t.test('desativação, revogação e política atual têm precedência sobre opt-in existente', async () => {
    const pCode = code('OPT-IN');
    await db.query("update public.documentos_validacao set status='REVOGADO' where codigo=$1", [pCode]);
    assert.deepEqual(await current(db, pCode), await legacy(db, pCode));
    assert.deepEqual(await withWorkload(db, pCode), await current(db, pCode));
    await db.query("update public.documentos_validacao set status='ATIVO', validade_ate='2000-11-30' where codigo=$1", [pCode]);
    assert.deepEqual(await current(db, pCode), await legacy(db, pCode));
    assert.deepEqual(await withWorkload(db, pCode), await current(db, pCode));
    await db.query("update public.documentos_validacao set validade_ate=null where codigo=$1", [pCode]);

    await db.exec("update public.documentos_validacao_politicas set consulta_publica_ativa=false where documento='certificado_livre'");
    assert.equal(await current(db, pCode), null);
    assert.equal(await withWorkload(db, pCode), null);
    await db.exec("update public.documentos_validacao_politicas set consulta_publica_ativa=true, validacao_publica=false where documento='certificado_livre'");
    assert.deepEqual(await current(db, pCode), await legacy(db, pCode));
    assert.deepEqual(await withWorkload(db, pCode), await current(db, pCode));
    await db.exec("update public.documentos_validacao_politicas set validacao_publica=true, campos_publicos=array['courseName'] where documento='certificado_livre'");
    assert.deepEqual(await current(db, pCode), await legacy(db, pCode));
    assert.deepEqual(await withWorkload(db, pCode), await current(db, pCode));
    await db.exec("update public.documentos_validacao_politicas set campos_publicos=array['studentName','courseName'], versao=2 where documento='certificado_livre'");
    assert.deepEqual(await current(db, pCode), await legacy(db, pCode));
    assert.deepEqual(await withWorkload(db, pCode), await current(db, pCode));
  });

  await t.test('a exclusão autorizada do certificado remove a projeção adicional', async () => {
    await db.query('delete from public.certificados_academicos where codigo_validacao=$1', [code('SEM-CPF')]);
    const { rows: [row] } = await db.query(`
      select count(*)::int as remaining
      from internal_academic.curso_livre_validacao_publica_opt_ins opt_in
      join public.documentos_validacao document on document.id=opt_in.validacao_id
      where document.codigo=$1
    `, [code('SEM-CPF')]);
    assert.equal(row.remaining, 0);
    assert.deepEqual(await current(db, code('SEM-CPF')), await legacy(db, code('SEM-CPF')));
  });
});
