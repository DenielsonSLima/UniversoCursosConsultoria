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
  '../migrations/20261205165640_curso_livre_conclusao_administrativa.sql', import.meta.url,
), 'utf8');

function functionDefinition(sql, name) {
  const marker = new RegExp(`create or replace function ${name.replace('.', '\\.')}\\(`, 'i');
  const start = sql.search(marker);
  assert.notEqual(start, -1, name);
  const tagged = /as\s+(\$[a-z_]*\$)/i.exec(sql.slice(start));
  const end = sql.indexOf(`${tagged[1]};`, start + tagged.index + tagged[0].length);
  return sql.slice(start, end + tagged[1].length + 1);
}

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const secretaria = id(1);
const courseId = id(100);
const invalidCourseId = id(101);
const poloId = id(200);
const outroPolo = id(201);
const normalClass = id(300);
const turmaAlvo = id(301);
const turmaGradeErrada = id(302);
const turmaOutraUnidade = id(303);

const aprovacao = 'COORD-EXEMPLO-1';
const evidencia = 'REGISTRO-A';
const inicio = '2000-11-23';
const conclusao = '2000-11-29';
const issueByPortal = (db, enrollment, request, reference = evidencia) => db.query(
  'select public.concluir_curso_livre_por_evidencia($1,$2,$3) as result',
  [id(enrollment), reference, id(request)],
);
const issueByOperation = (db, enrollment, request, coordination = aprovacao) => db.query(
  "select internal_academic.concluir_curso_livre_por_evidencia($1,$2,$3,'OPERACAO_POSTGRES',$4) as result",
  [id(enrollment), evidencia, id(request), coordination],
);
const status = async (db, enrollment) => (await db.query(
  'select status from public.matriculas where id=$1', [id(enrollment)],
)).rows[0].status;
const setActor = async (db, actor) => db.query("select set_config('fixture.actor', $1, false)", [actor || '']);

test('conclusão administrativa autorizada congela o período e os 10 encontros e preserva a prova comum', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());

  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema internal_academic; create schema auth; create schema extensions;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('fixture.actor', true), '')::uuid $$;
    create function extensions.digest(bytea, text) returns bytea language sql immutable as
      $$ select sha256($1) $$;
    create function public.can_manage_secretaria_document(text, uuid) returns boolean language sql stable as
      $$ select $1 = 'certificado_livre' and $2 = '${poloId}' and auth.uid() = '${secretaria}'::uuid $$;
    create table public.cursos (id uuid primary key, modalidade text not null, carga_horaria int not null);
    create table public.modulos (
      id uuid primary key, curso_id uuid not null, nome text not null, descricao text,
      ordem int, created_at timestamptz default now()
    );
    create table public.disciplinas (
      id uuid primary key, modulo_id uuid not null, nome text not null, descricao text,
      carga_horaria int not null, carga_horaria_teoria int, carga_horaria_pratica int,
      carga_horaria_estagio int, ordem int, created_at timestamptz default now()
    );
    create table public.aulas (
      id uuid primary key, disciplina_id uuid not null, titulo text, descricao text,
      carga_horaria int, ordem int, created_at timestamptz default now()
    );
    create table public.turmas (
      id uuid primary key, curso_id uuid not null references public.cursos,
      polo_id uuid not null, data_inicio date, data_previsao_termino date
    );
    create table public.turmas_livres_academico (turma_id uuid primary key references public.turmas);
    create table public.parceiros (
      id uuid primary key, escola_ensino_medio text, instituicao_origem text, cidade text,
      uf text, ano_conclusao_ensino_medio smallint
    );
    create table public.matriculas (
      id uuid primary key, turma_id uuid not null references public.turmas, status text not null default 'ATIVO',
      aluno_id uuid not null references public.parceiros, data_matricula timestamptz not null default now()
    );
    create table public.matricula_movimentacoes (
      matricula_id uuid not null, data_movimentacao date not null, tipo text not null
    );
    create table public.curso_livre_tentativas (matricula_id uuid not null references public.matriculas, status text not null);
    create table public.certificados_academicos (
      id uuid primary key default gen_random_uuid(), matricula_id uuid not null unique references public.matriculas,
      aluno_id uuid not null, turma_id uuid not null, curso_id uuid not null, polo_id uuid not null, modalidade text not null,
      status text not null default 'PENDENTE', nota_final numeric(5,2), codigo_validacao text unique,
      data_inscricao timestamptz, data_conclusao date not null default current_date,
      ensino_medio_estabelecimento text, ensino_medio_localidade_uf text, ensino_medio_ano_conclusao smallint,
      emitido_em timestamptz, emitido_por uuid, metadados jsonb not null default '{}', updated_at timestamptz default now()
    );
    create table public.documentos_validacao (
      codigo text primary key, documento text not null, matricula_id uuid not null,
      status text not null default 'ATIVO', dados_emissao jsonb not null default '{}',
      unique(documento, matricula_id)
    );
    create function public.emitir_documento_validacao_interno(text,uuid,text,text,timestamptz,uuid,boolean)
    returns table(codigo text, status text, reutilizado boolean)
    language plpgsql as $function$
    begin
      return query select doc.codigo, doc.status, true from public.documentos_validacao doc
        where doc.matricula_id = $2 and doc.documento = $1;
      if found then return; end if;
      return query insert into public.documentos_validacao as ledger(codigo, documento, matricula_id)
        values ('CERT-LIV-TEST-' || gen_random_uuid()::text, $1, $2)
        returning ledger.codigo, ledger.status, false;
    end;
    $function$;
    insert into public.cursos values ('${courseId}', 'LIVRE', 40), ('${invalidCourseId}', 'LIVRE', 40);
    insert into public.modulos(id,curso_id,nome,ordem) values
      ('${id(111)}','${courseId}','Módulo de teste',1),
      ('${id(211)}','${invalidCourseId}','Grade incompleta',1);
    insert into public.disciplinas(id,modulo_id,nome,carga_horaria,ordem)
      select gen_random_uuid(), '${id(111)}', 'Componente ' || n, 4, n from generate_series(10,1,-1) n;
    insert into public.disciplinas(id,modulo_id,nome,carga_horaria,ordem)
      values (gen_random_uuid(), '${id(211)}', 'Componente incorreto', 39, 1);
    insert into public.turmas values
      ('${normalClass}', '${courseId}', '${poloId}', '${inicio}', '${conclusao}'),
      ('${turmaAlvo}', '${courseId}', '${poloId}', '${inicio}', '${conclusao}'),
      ('${turmaGradeErrada}', '${invalidCourseId}', '${poloId}', '${inicio}', '${conclusao}'),
      ('${turmaOutraUnidade}', '${courseId}', '${outroPolo}', '${inicio}', '${conclusao}');
    insert into public.turmas_livres_academico select id from public.turmas;
    insert into public.parceiros(id) values ('${id(400)}');
    insert into public.matriculas(id,turma_id,aluno_id) values
      ('${id(501)}', '${turmaAlvo}', '${id(400)}'), ('${id(502)}', '${turmaAlvo}', '${id(400)}'),
      ('${id(503)}', '${normalClass}', '${id(400)}'), ('${id(504)}', '${turmaGradeErrada}', '${id(400)}'),
      ('${id(505)}', '${turmaOutraUnidade}', '${id(400)}'), ('${id(506)}', '${turmaAlvo}', '${id(400)}');
  `);

  const grade = await source('20260822160900_create_curso_livre_grade_workspace.sql');
  await db.exec(functionDefinition(grade, 'internal_academic.get_curso_livre_grade_payload'));
  const original = await source('20260822160700_create_curso_livre_submit_certificate.sql');
  const originalGuards = original.slice(original.indexOf('create or replace function'), original.indexOf(
    'create or replace function internal_academic.finalize_curso_livre_certificate',
  ));
  await db.exec(originalGuards);
  const sync = await source('20260718205846_fix_academic_certificate_and_student_cpf.sql');
  await db.exec(functionDefinition(sync, 'public.sincronizar_certificado_matricula'));
  await db.exec(`
    create trigger trigger_sincronizar_certificado_matricula after update of status on public.matriculas
    for each row execute function public.sincronizar_certificado_matricula();
  `);
  await db.exec(await source('20261205165629_snapshot_livre_certificate_curriculum_opt_in.sql'));
  await db.exec(patch);

  const opts = "insert into internal_academic.curso_livre_conclusao_administrativa_opt_ins";
  const active = async (turmaId) => (await db.query(
    "select public.get_curso_livre_conclusao_administrativa($1)->>'habilitada' as active", [turmaId],
  )).rows[0].active;
  await t.test('a migration não habilita, usuário autenticado precisa da Secretaria do polo', async () => {
    await db.exec('set role authenticated');
    await assert.rejects(() => issueByPortal(db, 501, 601), { code: '42501' });
    await setActor(db, secretaria);
    assert.equal(await active(turmaAlvo), 'false');
    await assert.rejects(() => issueByPortal(db, 501, 601), { code: '55000' });
    await assert.rejects(() => issueByPortal(db, 505, 605), { code: '42501' });
    await assert.rejects(() => issueByOperation(db, 501, 601), { code: '42501' });
    await assert.rejects(() => db.exec(`${opts} values (gen_random_uuid(), 'A', 'B', current_date, current_date)`), { code: '42501' });
    await db.exec('reset role');

    const signatures = await db.query(`
      select role,
        has_function_privilege(role,'public.concluir_curso_livre_por_evidencia(uuid,text,uuid)','execute') as portal,
        has_function_privilege(role,'internal_academic.concluir_curso_livre_por_evidencia(uuid,text,uuid,text,text)','execute') as private
      from (values ('anon'),('authenticated'),('service_role')) roles(role)
    `);
    assert.deepEqual(signatures.rows, [
      { role: 'anon', portal: false, private: false },
      { role: 'authenticated', portal: true, private: false },
      { role: 'service_role', portal: false, private: false },
    ]);
  });

  await db.query(`insert into internal_academic.curso_livre_certificate_curriculum_opt_ins(turma_id)
    values ($1),($2)`, [turmaAlvo, turmaGradeErrada]);
  const optColumns = '(turma_id, criterio, aprovacao_coordenacao_referencia, data_inicio_academica, data_conclusao_academica)';
  await db.query(`${opts} ${optColumns} values ($1,'CRITERIO-FIXTURE',$3,$4,$5),($2,'CRITERIO-FIXTURE',$3,$4,$5)`,
    [turmaAlvo, turmaGradeErrada, aprovacao, inicio, conclusao]);

  let finalizado;
  await t.test('portal emite uma vez, com matrícula verdadeira e grade ordenada sem nota artificial', async () => {
    const noEvidence = await db.query("select internal_academic.curso_livre_conclusao_aprovada($1,$2) as approval", [id(501), turmaAlvo]);
    assert.equal(noEvidence.rows[0].approval, false);
    await assert.rejects(() => db.query("update public.matriculas set status='CONCLUIDO' where id=$1", [id(501)]), { code: '23514' });
    await db.exec('set role authenticated');
    assert.equal(await active(turmaAlvo), 'true');
    finalizado = (await issueByPortal(db, 501, 601)).rows[0].result;
    assert.equal(finalizado.reutilizado, false);
    assert.match(finalizado.codigo_validacao, /^CERT-LIV-TEST-/);
    const replay = (await issueByPortal(db, 501, 601, ' REGISTRO-A ')).rows[0].result;
    assert.deepEqual(replay, { ...finalizado, reutilizado: true });
    await assert.rejects(() => issueByPortal(db, 501, 601, 'Outra referência'), { code: '22023' });
    await assert.rejects(() => issueByPortal(db, 502, 601), { code: '22023' });
    await assert.rejects(() => issueByPortal(db, 501, 605), { code: '55000' });
    await db.exec('reset role');

    const { rows: [certificate] } = await db.query("select * from public.certificados_academicos where id=$1", [finalizado.certificado_id]);
    assert.equal(certificate.nota_final, null);
    assert.equal(certificate.status, 'FINALIZADO');
    assert.equal(certificate.emitido_por, secretaria);
    assert.notEqual(certificate.emitido_em.toISOString().slice(0, 10), conclusao);
    assert.notEqual(certificate.data_inscricao.toISOString().slice(0, 10), inicio);
    assert.equal(certificate.data_conclusao.toISOString().slice(0, 10), conclusao);
    assert.equal(certificate.metadados.origem, 'EVIDENCIA_ADMINISTRATIVA_CURSO_LIVRE');
    assert.deepEqual(certificate.metadados.livreAcademicPeriod, { startedOn: inicio, completedOn: conclusao });
    assert.deepEqual(certificate.metadados.livreCurriculum.rows,
      Array.from({ length: 10 }, (_, i) => ({ encontro: i + 1, titulo: `Componente ${i + 1}`, cargaHoraria: 4 })));
    const { rows: [ledger] } = await db.query('select dados_emissao from public.documentos_validacao where codigo=$1', [finalizado.codigo_validacao]);
    assert.deepEqual(ledger.dados_emissao.livreCurriculum, certificate.metadados.livreCurriculum);
    assert.equal(ledger.dados_emissao.evidencia_referencia, undefined);
    const { rows: [audit] } = await db.query('select * from internal_academic.curso_livre_conclusoes_administrativas where matricula_id=$1', [id(501)]);
    assert.equal(audit.evidencia_referencia, evidencia);
    assert.equal(audit.criterio, 'CRITERIO-FIXTURE');
    assert.equal(audit.aprovado_por, secretaria);
    assert.equal(audit.aprovacao_coordenacao_referencia, aprovacao);
    assert.equal(audit.origem, 'PORTAL_SECRETARIA');
    assert.equal(await status(db, 501), 'CONCLUIDO');
    assert.deepEqual((await db.query("select count(*)::int as n from public.curso_livre_tentativas")).rows, [{ n: 0 }]);
    await assert.rejects(() => db.query("update public.certificados_academicos set data_conclusao=current_date where id=$1", [finalizado.certificado_id]), { code: '55000' });
  });

  await t.test('manutenção exige postgres real e aprovação do coordenador previamente registrada', async () => {
    await assert.rejects(() => issueByOperation(db, 502, 602), { code: '42501' });
    await setActor(db, null);
    await assert.rejects(() => issueByOperation(db, 502, 602, 'Outro ato'), { code: '42501' });
    await db.exec('set role authenticated');
    await assert.rejects(() => issueByOperation(db, 502, 602), { code: '42501' });
    await db.exec('reset role');
    const issued = (await issueByOperation(db, 502, 602)).rows[0].result;
    assert.equal(issued.reutilizado, false);
    const { rows: [audit] } = await db.query('select * from internal_academic.curso_livre_conclusoes_administrativas where matricula_id=$1', [id(502)]);
    assert.equal(audit.aprovado_por, null);
    assert.equal(audit.executado_por_role, 'postgres');
    assert.equal(audit.origem, 'OPERACAO_POSTGRES');
    assert.equal(audit.aprovacao_coordenacao_referencia, aprovacao);
    const { rows: [certificate] } = await db.query('select emitido_por from public.certificados_academicos where id=$1', [issued.certificado_id]);
    assert.equal(certificate.emitido_por, null);
    assert.deepEqual((await issueByOperation(db, 502, 602)).rows[0].result, { ...issued, reutilizado: true });
  });

  await t.test('falha de grade é atômica e período sem correspondência bloqueia antes da aprovação', async () => {
    await assert.rejects(() => issueByOperation(db, 504, 604), { code: '55000' });
    assert.equal(await status(db, 504), 'ATIVO');
    for (const table of ['public.certificados_academicos', 'public.documentos_validacao', 'internal_academic.curso_livre_conclusoes_administrativas']) {
      assert.equal((await db.query(`select count(*)::int as n from ${table} where matricula_id=$1`, [id(504)])).rows[0].n, 0);
    }
    await db.query("update public.turmas set data_previsao_termino='2000-11-30' where id=$1", [turmaAlvo]);
    await assert.rejects(() => issueByOperation(db, 506, 606), { code: '55000' });
    await setActor(db, secretaria);
    assert.equal(await active(turmaAlvo), 'false');
    assert.deepEqual((await issueByPortal(db, 501, 601)).rows[0].result, { ...finalizado, reutilizado: true });
  });

  await t.test('turma Livre normal mantém aprovação, nota e emissão da prova final', async () => {
    await assert.rejects(() => issueByPortal(db, 503, 603), { code: '55000' });
    await db.query("insert into public.curso_livre_tentativas values ($1,'APROVADA')", [id(503)]);
    await db.query("update public.matriculas set status='CONCLUIDO' where id=$1", [id(503)]);
    const { rows: [certificate] } = await db.query(
      "select to_jsonb(internal_academic.finalize_curso_livre_certificate($1, 92)) as result", [id(503)],
    );
    assert.equal(certificate.result.nota_final, 92);
    assert.equal(certificate.result.status, 'FINALIZADO');
    assert.equal(certificate.result.metadados.origem, 'PROVA_FINAL_CURSO_LIVRE');
    assert.equal(certificate.result.metadados.emissaoAutomatica, true);
    assert.equal(certificate.result.metadados.livreAcademicPeriod, undefined);
    assert.equal(certificate.result.metadados.livreCurriculum, undefined);
  });
});
