import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';

const modulePath = process.env.PGLITE_MODULE_PATH;
const { PGlite } = await import(modulePath ? pathToFileURL(resolve(modulePath)).href : '@electric-sql/pglite');
const migration = await readFile(new URL(
  '../migrations/20261206094403_curso_livre_evento_extensao.sql', import.meta.url,
), 'utf8');
const certificateCountsMigration = await readFile(new URL(
  '../migrations/20261206114824_curso_livre_evento_certificados.sql', import.meta.url,
), 'utf8');
const operation = await readFile(new URL(
  '../operations/classificar-velho-chico-run-2026-evento-extensao.sql', import.meta.url,
), 'utf8');

const ids = {
  event: '9fbba3d0-1e2b-4df9-a4de-4cf85502a00b',
  regular: 'e0000000-0000-4000-a000-000000000001',
  technical: 'e0000000-0000-4000-a000-000000000002',
  course: '886236bc-4055-41ed-a6b7-c518d2a3f300',
  technicalCourse: 'e0000000-0000-4000-a000-000000000003',
  unit: 'ff20c5e3-c816-4ee6-b9e9-e731135c9a07',
  staff: 'e0000000-0000-4000-a000-000000000004',
};
const activities = Array.from({ length: 10 }, (_, index) => ({
  encontro: index + 1, titulo: `Atividade de teste ${index + 1}`, cargaHoraria: 4,
}));
const curriculum = { version: 1, totalHours: 40, fingerprint: 'controle-sintetico', rows: activities };
const regularTables = [
  'aulas_turma', 'diario_frequencia', 'diario_notas', 'diario_observacoes',
  'diario_praticas', 'diarios_validacao', 'turmas_plano_financeiro_unico',
  'matriculas_plano_financeiro_unico', 'matriculas_plano_financeiro_unico_config',
];

async function returnOne(db, query, params = []) {
  const { rows } = await db.query(query, params);
  return rows[0];
}

async function readEvent(db, turma = ids.event) {
  return (await returnOne(db, 'select public.get_gestao_curso_livre_evento($1) as summary', [turma])).summary;
}

async function staff(db, unit = ids.event, tabs = 'grade') {
  await db.query("select set_config('fixture.staff_id', $1, false), set_config('fixture.scope', $2, false), set_config('fixture.tabs', $3, false)", [
    ids.staff, unit, tabs,
  ]);
  await db.exec('set role authenticated');
}

test('evento encerrado de extensão no Curso Livre', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema internal_academic;
    create table public.cursos (id uuid primary key, modalidade text not null, carga_horaria integer);
    create table public.turmas (
      id uuid primary key, codigo text unique not null, curso_id uuid references public.cursos,
      polo_id uuid, status text not null, vagas_totais integer, data_inicio date, data_previsao_termino date,
      permitir_inscricoes_online boolean default false, cobrar_matricula boolean default false,
      cobrar_rematricula boolean default false, gerar_cobrancas_futuras boolean default false,
      sincronizar_asaas_futuro boolean default false, valor_matricula numeric default 0,
      valor_rematricula numeric default 0, qtd_parcelas integer default 0, valor_parcela numeric default 0
    );
    create table public.matriculas (
      id uuid primary key default gen_random_uuid(), turma_id uuid references public.turmas,
      aluno_id uuid default gen_random_uuid(), status text not null
    );
    create table public.certificados_academicos (
      id uuid primary key default gen_random_uuid(), turma_id uuid references public.turmas,
      matricula_id uuid references public.matriculas, aluno_id uuid, codigo_validacao text unique,
      modalidade text not null, status text not null, metadados jsonb
    );
    create table public.documentos_validacao (
      id uuid primary key default gen_random_uuid(), matricula_id uuid references public.matriculas,
      aluno_id uuid, codigo text unique, documento text not null, status text not null, dados_emissao jsonb
    );
    create table internal_academic.curso_livre_conclusoes_administrativas (
      matricula_id uuid primary key references public.matriculas, turma_id uuid references public.turmas,
      certificado_id uuid references public.certificados_academicos, codigo_validacao text,
      data_inicio_academica date, data_conclusao_academica date
    );
    create table public.turmas_livres_academico (
      turma_id uuid primary key references public.turmas, professor_id uuid, avaliacao_id uuid
    );
    create table internal_academic.curso_livre_matricula_administrativa_opt_ins (
      turma_id uuid primary key references public.turmas, permitir_regularizacao_retroativa boolean not null default false
    );
    create table internal_academic.curso_livre_conclusao_administrativa_opt_ins (
      turma_id uuid primary key references public.turmas, data_inicio_academica date, data_conclusao_academica date
    );
    create table public.gestao_realtime_events (
      id bigint generated by default as identity primary key, source_table text not null,
      event_type text not null, entity_id uuid not null, turma_id uuid, polo_id uuid,
      created_at timestamptz not null default now()
    );
    create table public.inscricoes_online (turma_id uuid references public.turmas);
    create table public.curso_livre_tentativas (matricula_id uuid references public.matriculas);
    create table public.contas_receber (turma_id uuid references public.turmas, matricula_id uuid references public.matriculas);
    ${regularTables.map((table) => `create table public.${table} (turma_id uuid references public.turmas, apontamento text);`).join('\n')}
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('fixture.staff_id', true), '')::uuid
    $$;
    create function public.gestor_can_read_turma(p_id uuid) returns boolean language sql stable as $$
      select p_id::text = nullif(current_setting('fixture.scope', true), '')
    $$;
    create function public.gestor_has_tab(p_module text, p_tab text) returns boolean language sql stable as $$
      select p_module = 'gestao' and p_tab = any(string_to_array(current_setting('fixture.tabs', true), ','))
    $$;
    grant select, insert, update on public.turmas to authenticated, service_role;
    insert into public.cursos values ('${ids.course}', 'LIVRE', 40), ('${ids.technicalCourse}', 'TECNICO', 40);
    insert into public.turmas(id, codigo, curso_id, polo_id, status, vagas_totais, data_inicio, data_previsao_termino)
    values
      ('${ids.event}', 'LIVRE-CORR-INT-PRO-11/26', '${ids.course}', '${ids.unit}', 'EM_ANDAMENTO',
        65, '2026-11-23', '2026-11-29'),
      ('${ids.regular}', 'TURMA-REGULAR', '${ids.course}', '${ids.unit}', 'EM_ANDAMENTO',
        60, '2026-11-23', '2026-11-29'),
      ('${ids.technical}', 'TURMA-TECNICA', '${ids.technicalCourse}', '${ids.unit}', 'FINALIZADA',
        70, '2026-11-23', '2026-11-29');
    insert into public.turmas_livres_academico(turma_id) values ('${ids.event}');
    insert into internal_academic.curso_livre_matricula_administrativa_opt_ins(turma_id) values ('${ids.event}');
    insert into internal_academic.curso_livre_conclusao_administrativa_opt_ins
      values ('${ids.event}', '2026-11-23', '2026-11-29');
  `);

  await db.query(`
    with participants as (
      insert into public.matriculas (turma_id, status)
      select $1, 'CONCLUIDO' from generate_series(1,65)
      returning id, turma_id, aluno_id
    ), certificates as (
      insert into public.certificados_academicos
        (turma_id,matricula_id,aluno_id,codigo_validacao,modalidade,status,metadados)
      select turma_id,id,aluno_id,'CERT-LIV-FIXTURE-' || id,'LIVRE','FINALIZADO',
        jsonb_build_object('origem','EVIDENCIA_ADMINISTRATIVA_CURSO_LIVRE','livreCurriculum',$2::jsonb)
      from participants returning *
    ), validations as (
      insert into public.documentos_validacao(matricula_id, aluno_id, codigo, documento, status, dados_emissao)
      select matricula_id, aluno_id, codigo_validacao, 'certificado_livre','ATIVO',
        jsonb_build_object('livreCurriculum',$2::jsonb)
      from certificates returning *
    )
    insert into internal_academic.curso_livre_conclusoes_administrativas
      (matricula_id,turma_id,certificado_id,codigo_validacao,data_inicio_academica,data_conclusao_academica)
    select certificate.matricula_id,certificate.turma_id,certificate.id,validation.codigo,'2026-11-23','2026-11-29'
    from certificates certificate join validations validation on validation.codigo=certificate.codigo_validacao
  `, [ids.event, curriculum]);

  await db.exec(migration);

  await t.test('a migração não classifica turmas nem altera o caminho regular', async () => {
    assert.deepEqual(await returnOne(db, 'select count(*)::int as total from public.turmas where evento_extensao'), { total: 0 });
    await db.query('insert into public.aulas_turma values ($1,$2)', [ids.regular, 'Planejamento regular']);
    await staff(db);
    assert.equal(await readEvent(db), null);
    await assert.rejects(
      db.query('update public.turmas set status=\'FINALIZADA\', evento_extensao=true where id=$1', [ids.event]),
      { code: '42501' },
    );
    await db.exec('reset role');
    await db.exec('set role service_role');
    await assert.rejects(db.query('update public.turmas set evento_extensao=true where id=$1', [ids.technical]), { code: '42501' });
    await db.exec('reset role');
    await assert.rejects(db.query('update public.turmas set evento_extensao=true where id=$1', [ids.technical]), { code: '55000' });
  });

  await t.test('o aceite operacional recusa vestígio de atividade regular e preserva a turma', async () => {
    await db.query('insert into public.aulas_turma values ($1,$2)', [ids.event, 'Fixture indevida']);
    await assert.rejects(db.exec(operation), { code: '55000' });
    await db.exec('rollback');
    assert.deepEqual(await returnOne(db, 'select status,evento_extensao from public.turmas where id=$1', [ids.event]), {
      status: 'EM_ANDAMENTO', evento_extensao: false,
    });
    await db.query('delete from public.aulas_turma where turma_id=$1', [ids.event]);
    await db.query('insert into public.contas_receber(matricula_id) select id from public.matriculas where turma_id=$1 limit 1', [ids.event]);
    await assert.rejects(db.exec(operation), { code: '55000' });
    await db.exec('rollback');
    await db.exec('delete from public.contas_receber');
  });

  await t.test('a classificação fecha o evento preservando registros e tolera reaplicação', async () => {
    const snapshot = () => returnOne(db, `
      select jsonb_agg(to_jsonb(c) order by c.id) as certificates,
        (select jsonb_agg(to_jsonb(d) order by d.id) from public.documentos_validacao d) as documents,
        (select jsonb_agg(to_jsonb(m) order by m.id) from public.matriculas m) as participants
      from public.certificados_academicos c where c.turma_id=$1
    `, [ids.event]);
    const before = await snapshot();
    await db.exec(operation);
    await db.exec(operation);
    assert.deepEqual(await snapshot(), before);
    assert.deepEqual(await returnOne(db, 'select status,evento_extensao from public.turmas where id=$1', [ids.event]), {
      status: 'FINALIZADA', evento_extensao: true,
    });
  });

  await t.test('apenas gestores autenticados no polo e nas abas previstas veem o resumo', async () => {
    await db.exec("select set_config('fixture.staff_id', '', false)");
    assert.equal(await readEvent(db), null);
    await db.exec('set role anon');
    await assert.rejects(readEvent(db), { code: '42501' });
    await db.exec('reset role');
    await staff(db, ids.regular, 'grade');
    assert.equal(await readEvent(db), null);
    await db.exec('reset role');
    await staff(db, ids.event, 'diarios');
    assert.equal(await readEvent(db), null);
    await db.exec('reset role');
    await staff(db, ids.regular, 'resumo');
    assert.equal(await readEvent(db, ids.regular), null);
    await db.exec('reset role');
    await staff(db, ids.event, 'resumo');
    assert.deepEqual(await readEvent(db), { cargaHoraria: 40, programacao: activities, participantes: 65, certificados: 65 });
    await db.exec('reset role');
  });

  await t.test('a programação congelada é usada e o registro regular continua vedado apenas no evento', async () => {
    await staff(db, ids.event, 'grade');
    const before = await readEvent(db);
    assert.equal(before.cargaHoraria, 40);
    await db.exec('reset role');
    await db.query('update public.cursos set carga_horaria = 100 where id=$1', [ids.course]);
    assert.deepEqual(await readEvent(db), before);
    for (const table of regularTables) {
      await assert.rejects(db.query(`insert into public.${table} values ($1,$2)`, [ids.event, 'Apontamento indevido']), { code: '55000' });
      await db.query(`insert into public.${table} values ($1,$2)`, [ids.regular, 'Apontamento regular']);
    }
    await assert.rejects(db.query('update public.turmas set valor_parcela=15 where id=$1', [ids.event]), { code: '23514' });
    await assert.rejects(db.query('update public.turmas set data_previsao_termino=\'2026-11-30\' where id=$1', [ids.event]), { code: '55000' });
    await staff(db, ids.event, 'grade');
    await assert.rejects(db.query('update public.turmas set evento_extensao=false where id=$1', [ids.event]), { code: '42501' });
    await db.exec('reset role');
  });

  await t.test('as novas contagens preservam o contrato ativo e respeitam as permissões', async () => {
    const before = await readEvent(db);
    await db.exec(certificateCountsMigration);
    assert.deepEqual(await readEvent(db), {
      ...before,
      certificadosEmitidos: 65,
      certificadosAtivos: 65,
    });
    await db.exec('set role anon');
    await assert.rejects(readEvent(db), { code: '42501' });
    await db.exec('reset role');
    const signalGrants = await returnOne(db, `
      select has_function_privilege('authenticated',
        'internal_academic.emitir_sinal_certificacao_evento_extensao()', 'execute') as app_execute
    `);
    assert.equal(signalGrants.app_execute, false);
  });

  await t.test('revogação e cancelamento reduzem ativos e preservam o histórico de emissão', async () => {
    const doc = await returnOne(db, `
      select id,codigo,matricula_id from public.documentos_validacao order by id limit 1
    `);
    await db.query("update public.documentos_validacao set status='REVOGADO' where id=$1", [doc.id]);
    await db.query("update public.documentos_validacao set status='REVOGADO' where id=$1", [doc.id]);

    const afterRevocation = await readEvent(db);
    assert.equal(afterRevocation.certificados, 64);
    assert.equal(afterRevocation.certificadosAtivos, 64);
    assert.equal(afterRevocation.certificadosEmitidos, 65);

    await db.query(`
      update public.certificados_academicos set status='CANCELADO'
      where id=(select id from public.certificados_academicos where codigo_validacao<>$1 order by id limit 1)
    `, [doc.codigo]);
    const afterCancellation = await readEvent(db);
    assert.equal(afterCancellation.certificados, 63);
    assert.equal(afterCancellation.certificadosAtivos, 63);
    assert.equal(afterCancellation.certificadosEmitidos, 65);
    assert.equal(afterCancellation.participantes, 65);

    const { rows: signals } = await db.query(`
      select source_table,event_type,entity_id,turma_id,polo_id from public.gestao_realtime_events order by id
    `);
    const expected = {
      source_table: 'curso_livre_evento_certificados', event_type: 'UPDATE',
      entity_id: ids.event, turma_id: ids.event, polo_id: ids.unit,
    };
    assert.deepEqual(signals, [expected, expected]);
  });

  await t.test('a emissão emite sinal depois do vínculo e ignora a classe regular', async () => {
    const doc = await returnOne(db, 'select id,codigo,matricula_id,aluno_id from public.documentos_validacao order by id limit 1');
    const certificate = await returnOne(db, 'select id from public.certificados_academicos where codigo_validacao=$1', [doc.codigo]);
    const countSignals = async () => (
      await returnOne(db, 'select count(*)::int as n from public.gestao_realtime_events')
    ).n;
    const n = await countSignals();
    await db.query("update public.documentos_validacao set status='ATIVO' where id=$1", [doc.id]);
    await db.query('delete from public.documentos_validacao where id=$1', [doc.id]);
    assert.equal((await readEvent(db)).certificadosEmitidos, 65);
    assert.equal((await readEvent(db)).certificadosAtivos, 63);

    await db.query(`
      update internal_academic.curso_livre_conclusoes_administrativas
      set certificado_id=null,codigo_validacao=null where matricula_id=$1
    `, [doc.matricula_id]);
    assert.equal(await countSignals(), n + 3);
    assert.equal((await readEvent(db)).certificadosEmitidos, 64);

    await db.query(`
      insert into public.documentos_validacao(id,codigo,matricula_id,aluno_id,documento,status,dados_emissao)
      values ($1,$2,$3,$4,'certificado_livre','ATIVO','{}')
    `, [doc.id, doc.codigo, doc.matricula_id, doc.aluno_id]);
    assert.equal(await countSignals(), n + 3);
    await db.query(`
      update internal_academic.curso_livre_conclusoes_administrativas
      set certificado_id=$1,codigo_validacao=$2 where matricula_id=$3
    `, [certificate.id, doc.codigo, doc.matricula_id]);
    assert.equal(await countSignals(), n + 4);
    assert.equal((await readEvent(db)).certificadosEmitidos, 65);

    await db.query(`
      with participant as (
        insert into public.matriculas (turma_id,status) values ($1,'CONCLUIDO') returning *
      ), certificate as (
        insert into public.certificados_academicos
          (turma_id,matricula_id,aluno_id,codigo_validacao,modalidade,status,metadados)
        select turma_id,id,aluno_id,'CERT-LIV-REGULAR','LIVRE','FINALIZADO',
          jsonb_build_object('origem','EVIDENCIA_ADMINISTRATIVA_CURSO_LIVRE','livreCurriculum',$2::jsonb)
        from participant returning *
      )
      insert into internal_academic.curso_livre_conclusoes_administrativas
        (matricula_id,turma_id,certificado_id,codigo_validacao,data_inicio_academica,data_conclusao_academica)
      select matricula_id,turma_id,id,codigo_validacao,'2026-11-23','2026-11-29' from certificate
    `, [ids.regular, curriculum]);
    await db.exec(`
      insert into public.documentos_validacao(codigo,matricula_id,aluno_id,documento,status,dados_emissao)
      select codigo_validacao,matricula_id,aluno_id,'certificado_livre','ATIVO','{}'
      from public.certificados_academicos where codigo_validacao='CERT-LIV-REGULAR';
      update public.documentos_validacao set status='REVOGADO' where codigo='CERT-LIV-REGULAR';
      update public.certificados_academicos set status='CANCELADO' where codigo_validacao='CERT-LIV-REGULAR';
      delete from internal_academic.curso_livre_conclusoes_administrativas where codigo_validacao='CERT-LIV-REGULAR';
    `);
    assert.equal(await countSignals(), n + 4);
  });

  await t.test('programa divergente é sinalizado', async () => {
    await db.exec(`
      update public.certificados_academicos
      set metadados=jsonb_set(metadados,'{livreCurriculum,totalHours}','0'::jsonb)
      where id in (select id from public.certificados_academicos limit 1)
    `);
    await assert.rejects(readEvent(db), { code: '55000' });
  });
});
