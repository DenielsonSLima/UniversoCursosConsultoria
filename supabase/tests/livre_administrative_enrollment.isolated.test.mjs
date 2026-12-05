import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const packagePath = process.env.PGLITE_MODULE_PATH;
const packageUrl = packagePath ? pathToFileURL(resolve(packagePath)) : '@electric-sql/pglite';
const { PGlite } = await import(packageUrl);
const { pgcrypto } = await import(packagePath ? new URL('./contrib/pgcrypto.js', packageUrl) : '@electric-sql/pglite/contrib/pgcrypto');
const { unaccent } = await import(packagePath ? new URL('./contrib/unaccent.js', packageUrl) : '@electric-sql/pglite/contrib/unaccent');
const db = new PGlite({ extensions: { pgcrypto, unaccent } });

const id = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const cpf = n => {
  const prefix = String(n).padStart(9, '0');
  const digit = s => String((s.split('').reduce((sum, digit, i) => sum + Number(digit) * (s.length + 1 - i), 0) * 10 % 11) % 10);
  const first = prefix + digit(prefix);
  return first + digit(first);
};
const participant = (idx, nome) => ({ nome, cpf: cpf(idx) });
const rows = (sql, args) => db.query(sql, args).then(result => result.rows);
const scalar = (sql, args) => rows(sql, args).then(result => result[0].value);
const count = table => scalar(`select count(*)::int value from ${table}`);
const migration = async name => {
  const filename = `${name}.sql`;
  try { return await readFile(new URL(`../migrations/${filename}`, import.meta.url), 'utf8'); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return readFile(resolve('supabase/migrations', filename), 'utf8');
  }
};
function extract(sql, name) {
  const start = sql.toLowerCase().indexOf(`create or replace function ${name}(`);
  assert.ok(start >= 0, name);
  const tail = sql.slice(start);
  const tag = tail.match(/\bas\s+(\$[a-z_]*\$)/i)[1];
  return tail.slice(0, tail.indexOf(`${tag};`) + tag.length + 1);
}
const installFunction = async (filename, name) => db.exec(extract(await migration(filename), name));
const ADMIN = 'internal_academic.processar_participantes_curso_livre_administrativo';
const target = id(201), otherPolo = id(206), gestor = id(301);
const setActor = actor => scalar("select set_config('fixture.actor', $1, false) as value", [actor]);
const preview = (classId, input) => scalar(
  'select public.prever_participantes_curso_livre_administrativo_secure($1,$2::jsonb) value', [classId, JSON.stringify(input)],
);
const confirm = (classId, input, request) => scalar(
  'select public.matricular_participantes_curso_livre_administrativo_secure($1,$2::jsonb,$3) value', [classId, JSON.stringify(input), request],
);
const backstage = (classId, input, request, shouldConfirm) => scalar(
  `select ${ADMIN}($1,$2::jsonb,$3,$4,'ADMINISTRACAO_SQL') value`, [classId, JSON.stringify(input), request, shouldConfirm],
);
const seedPerson = (key, name, cpfValue, polo, authUser = null) => db.query(`
  insert into public.parceiros (id,tipo,nome,cpf_cnpj,polo_id,polo_ids,numero,auth_user_id,acesso_status)
  values($1,'Aluno',$2,$3,$4,array[$4]::uuid[],'1',$5,case when $5::uuid is null then 'sem_acesso' else 'ativo' end)
`, [id(key), name, cpfValue, id(polo), authUser]);
const status = result => result.itens.map(item => item.status);

try {
  await db.exec(await readFile(new URL('./livre_administrative_enrollment.fixture.sql', import.meta.url), 'utf8'));
  await installFunction('20260718211109_enforce_valid_student_cpf', 'public.is_valid_cpf');
  await installFunction('20260702001000_block_duplicate_course_enrollments', 'public.assert_aluno_sem_matricula_curso_duplicada');
  await installFunction('20260728150552_secure_student_registration_portal_auth', 'public.assign_student_portal_identity');
  await installFunction('20260728150552_secure_student_registration_portal_auth', 'public.format_student_access_registration');
  await installFunction('20260819203143_create_portal_multi_profile_identities','public.link_parceiro_auth_identity');
  await db.exec(`
    create trigger assign_student_portal_identity_trigger before insert on public.parceiros
      for each row execute function public.assign_student_portal_identity();
    create trigger trg_link_parceiro_auth_identity before insert on public.parceiros
      for each row execute function public.link_parceiro_auth_identity();
  `);
  const technical = '20260809060000_create_deferred_technical_financial_activation';
  await installFunction(technical, 'internal_academic.ensure_technical_financial_pending');
  await installFunction(technical, 'public.criar_financeiro_ao_matricular');
  await db.exec(`create trigger criar_financeiro_ao_matricular_trigger
    after insert or update of status on public.matriculas for each row when (new.status = 'ATIVO')
    execute function public.criar_financeiro_ao_matricular()`);
  await db.exec(await migration('20261205165633_create_livre_administrative_enrollment'));
  await db.exec(await migration('20261205165637_process_livre_administrative_enrollment_batches'));
  for (const num of [101, 102]) await db.query('insert into public.polos values($1)',[id(num)]);
  for (const [num, modality] of [[121,'LIVRE'], [122,'LIVRE'], [123,'TECNICO']]) {
    await db.query('insert into public.cursos values($1,$2)',[id(num),modality]);
  }
  for (const [num, course, polo, phase, seats] of [
    [201,121,101,'EM_ANDAMENTO',2], [202,121,101,'EM_ANDAMENTO',20], [203,122,101,'FINALIZADA',3],
    [204,122,101,'EM_ANDAMENTO',10], [205,122,101,'EM_ANDAMENTO',10], [206,122,102,'EM_ANDAMENTO',10],
    [207,123,101,'EM_ANDAMENTO',10], [208,122,101,'EM_ANDAMENTO',10], [209,122,101,'EM_ANDAMENTO',10],
    [210,122,101,'EM_ANDAMENTO',30], [211,122,101,'EM_ANDAMENTO',1],
  ]) {
    await db.query('insert into public.turmas (id,curso_id,polo_id,status,vagas_totais) values($1,$2,$3,$4,$5)', [id(num),id(course),id(polo),phase,seats]);
    await db.query('insert into public.turmas_livres_academico values($1)',[id(num)]);
    if (num !== 204) await db.query('insert into internal_academic.curso_livre_matricula_administrativa_opt_ins(turma_id) values($1)',[id(num)]);
  }
  await db.query('insert into public.turmas_plano_financeiro_unico values($1)',[id(205)]);
  await db.query('update public.turmas set permitir_inscricoes_online=true where id=$1',[id(208)]);
  await db.query('update public.turmas set gerar_cobrancas_futuras=true where id=$1',[id(209)]);
  await db.query('insert into auth.users values($1,$2)',[id(302),'fixture@invalid.example']);
  await seedPerson(401,'Ágata Teste',cpf(1),101,id(302));
  await seedPerson(402,'Nome de Outro Polo',cpf(2),102);
  await seedPerson(403,'Vínculo em Outra Turma',cpf(3),101);
  await db.query("insert into public.matriculas(aluno_id,turma_id,status) values($1,$2,'ATIVO')",[id(403),id(202)]);
  await setActor(gestor);

  await test('funciona só em turma Livre gratuita, habilitada, no polo e aba autorizados', async () => {
    const ctx = id => scalar('select public.obter_contexto_participantes_curso_livre_administrativo_secure($1) value',[id]);
    assert.deepEqual(await ctx(target), { canManage: true, vagasDisponiveis: 2 });
    for (const turma of [203,204,205,207,208,209]) {
      assert.deepEqual(await ctx(id(turma)),{ canManage:false,vagasDisponiveis:0 });
      await assert.rejects(preview(id(turma),[participant(7,'Nome Sintético')]),{ code:'PT409' });
    }
    await assert.rejects(preview(otherPolo,[participant(7,'Nome Sintético')]),{ code:'42501' });
    await db.exec("select set_config('fixture.no_tab','true',false)");
    await assert.rejects(preview(target,[participant(7,'Nome Sintético')]), { code:'42501' });
    await db.exec("select set_config('fixture.no_tab','false',false)");
    const perms = await rows(`select role,
      has_function_privilege(role, '${ADMIN}(uuid,jsonb,uuid,boolean,text)', 'EXECUTE') core,
      has_function_privilege(role, 'public.prever_participantes_curso_livre_administrativo_secure(uuid,jsonb)', 'EXECUTE') preview
      from unnest(array['anon','authenticated','service_role']) roles(role)`);
    assert.ok(perms.every(p => !p.core && p.preview === (p.role === 'authenticated')));
  });

  const input = [
    participant(1,'Agata  Teste'), participant(4,'Participante Quatro'), { aluno_id: id(401) },
    { nome:'CPF Inválido',cpf:'11111111111' }, participant(2,'Nome de Outro Polo'),
    participant(3,'Vínculo em Outra Turma'), participant(5,'Mais Um Participante'),
    participant(6,'Ágata Teste'), participant(1,'Nome Divergente'), { aluno_id:'inválido' },
  ];
  const expected = ['VINCULAVEL','NOVO', ...Array(8).fill('PENDENCIA')];

  await test('prévia reconcilia CPF, valida cadastro sem expor CPF e preserva capacidade', async () => {
    const data = await preview(target,input);
    assert.deepEqual(status(data), expected);
    assert.equal(data.itens[0].aluno_id,id(401));
    assert.equal(data.itens[4].aluno_id,undefined);
    assert.equal(data.itens[6].mensagem,'Turma sem vagas disponíveis para nova matrícula.');
    assert.ok(data.itens.every((line,i) => line.index === i && !('cpf' in line) && !('nome' in line)));
    assert.equal(await count('public.parceiros'),3);
    await assert.rejects(preview(target,Array.from({length:101},()=>input[0])),{code:'22023'});
    assert.deepEqual(status(await preview(target,[participant(7,'Mesmo Nome'),participant(8,'Mesmo Nome')])),['NOVO','PENDENCIA']);
  });

  await test('confirma o lote sem endereço fictício, cobranças, autenticação ou conclusão', async () => {
    const result = await confirm(target,input,id(501));
    assert.deepEqual(status(result), ['MATRICULADO','MATRICULADO', ...Array(8).fill('PENDENCIA')]);
    assert.ok(result.itens[0].matricula_id);
    assert.equal(await count('public.parceiros'),4);
    const base = await rows(`select numero,email,auth_user_id,acesso_status,cpf_cnpj
      from public.parceiros where id=$1`,[result.itens[1].aluno_id]);
    assert.deepEqual(base,[{numero:null,email:null,auth_user_id:null,acesso_status:'sem_acesso',cpf_cnpj:cpf(4)}]);
    assert.equal(await scalar('select auth_user_id value from public.parceiros where id=$1',[id(401)]),id(302));
    assert.equal(await count('auth.users'),1);
    for (const table of ['contas_receber','inscricoes_online','payment_gateway_transactions','portal_access_test_outbox','matriculas_tecnicas_financeiro_config']) {
      assert.equal(await count(`public.${table}`),0);
    }
    const allFree = await scalar(`select bool_and(status='ATIVO' and not financeiro_herdado and
      not gerar_cobranca_inicial and not gerar_cobranca_futura and not sincronizar_asaas) value
      from public.matriculas where turma_id=$1`,[target]);
    assert.equal(allFree,true);
    assert.equal(await count('public.matricula_movimentacoes'),2);
    assert.equal(await count('internal_academic.curso_livre_identidades_administrativas'),1);
    assert.equal(await count('internal_academic.curso_livre_matriculas_administrativas'),2);
  });

  await test('replay verifica escopo e intenção e não duplica movimentos', async () => {
    assert.equal((await confirm(target,input,id(501))).replayed,true);
    assert.equal(await count('public.matricula_movimentacoes'),2);
    await assert.rejects(confirm(target,[input[0]],id(501)),{code:'22023'});
    await setActor(id(303));
    await assert.rejects(confirm(target,input,id(501)),{code:'22023'});
    await setActor(gestor);
    assert.deepEqual(status(await preview(target,[{ aluno_id:id(401) }])),['EXISTENTE']);
    await setActor('');
    await assert.rejects(confirm(target,input,id(501)),{code:'42501'});
  });

  await test('operação administrativa direta registra sessão real e exige opt-in retroativo explícito', async () => {
    await setActor(gestor);
    await assert.rejects(backstage(id(203),[participant(8,'Participante Retroativo')],id(502),true),{code:'42501'});
    await setActor('');
    await assert.rejects(backstage(id(203),[participant(8,'Participante Retroativo')],id(502),true),{code:'PT409'});
    await db.query('update internal_academic.curso_livre_matricula_administrativa_opt_ins set permitir_regularizacao_retroativa=true where turma_id=$1',[id(203)]);
    const result = await backstage(id(203),[participant(8,'Participante Retroativo')],id(502),true);
    assert.deepEqual(status(result),['MATRICULADO']);
    const [audit] = await rows('select registrado_por,sessao_registro,origem,request_id from internal_academic.curso_livre_matriculas_administrativas where matricula_id=$1',[result.itens[0].matricula_id]);
    assert.equal(audit.registrado_por,null);
    assert.equal(audit.sessao_registro,await scalar('select session_user::text value'));
    assert.equal(audit.origem,'ADMINISTRACAO_SQL');
    assert.equal(audit.request_id,id(502));
    assert.equal((await backstage(id(203),[participant(8,'Participante Retroativo')],id(502),true)).replayed,true);
    const provisional = () => scalar(`insert into public.parceiros(id,tipo,nome,cpf_cnpj,polo_id)
      values($1,'Aluno','Aluno Comum',$2,$3) returning numero value`,[id(441),cpf(9),id(101)]);
    assert.equal(await provisional(),'S/N');
    await assert.rejects(db.query('update public.parceiros set numero=repeat($1,61) where id=$2',['A',id(441)]),
      {code:'23514', message:'O número do endereço do aluno deve ter até 60 caracteres.'});
  });
  await test('lote de 65 requer capacidade explícita e preserva a quantidade ajustada', async () => {
    const people = Array.from({length:65},(_,index)=>participant(100+index,`Participante Síntese ${index+1}`));
    const lowCapacity = await backstage(id(210),people,null,false);
    assert.equal(status(lowCapacity).filter(value=>value==='NOVO').length,30);
    assert.equal(status(lowCapacity).filter(value=>value==='PENDENCIA').length,35);
    await db.query('update public.turmas set vagas_totais=65 where id=$1',[id(210)]);
    const expanded = await backstage(id(210),people,id(503),true);
    assert.equal(status(expanded).filter(value=>value==='MATRICULADO').length,65);
    assert.equal(expanded.vagasDisponiveis,0);
    assert.equal(await scalar('select vagas_totais value from public.turmas where id=$1',[id(210)]),65);
    assert.equal(await count('public.contas_receber'),0);
  });

  await test('efeito financeiro indevido reverte aluno, matrícula e ledger na transação inteira', async () => {
    const before = await count('public.parceiros');
    await db.exec(`
      create function public.fixture_gerador_incorreto() returns trigger language plpgsql as $$
      begin
        insert into public.contas_receber(matricula_id,tipo_lancamento) values(new.id,'MATRICULA');
        return new;
      end;
      $$;
      create trigger fixture_gerador_incorreto after insert on public.matriculas
        for each row execute function public.fixture_gerador_incorreto();
    `);
    await assert.rejects(backstage(id(211),[participant(170,'Pessoa Teste Cobrança')],id(504),true), {code:'PT409'});
    await db.exec('drop trigger fixture_gerador_incorreto on public.matriculas');
    assert.equal(await count('public.parceiros'),before);
    assert.equal(await count('public.contas_receber'),0);
    assert.equal(await scalar('select count(*)::int value from public.matriculas where turma_id=$1',[id(211)]),0);
    assert.equal(await scalar('select count(*)::int value from internal_academic.curso_livre_matricula_administrativa_requests where request_id=$1',[id(504)]),0);
  });
} finally {
  await db.close();
}
