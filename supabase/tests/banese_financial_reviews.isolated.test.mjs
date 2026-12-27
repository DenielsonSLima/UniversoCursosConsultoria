import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(process.env.PGLITE_MODULE_PATH
  ? pathToFileURL(resolve(process.env.PGLITE_MODULE_PATH)).href : '@electric-sql/pglite');
const db = new PGlite();
const migration = readFileSync(new URL(
  '../migrations/20261227154917_banese_financial_reviews.sql', import.meta.url,
), 'utf8');
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const [polo1, polo2, polo3, company1, company2] = [101, 102, 103, 104, 105].map(id);
const current = '2025-06-15T10:30:00Z';
const identity = 'BANK_PAYMENT_IDENTITY_REVIEW';
const variance = 'BANK_PAYMENT_VARIANCE';
const generic = 'BANK_REVIEW_REQUIRED';
const manual = 'MANUAL_REVIEW_REQUIRED';
const evidence = {
  source: 'PagamentosEfetivados', amount: 105.18, paymentDate: '2025-06-14',
  minimum: 105, expected: 105, maximum: 105,
};
const identityEvidence = { ...evidence, identityConflict: 'PAYMENT_ENVELOPE_DOCUMENT_NUMBER' };
const query = async (sql, args = []) => (await db.query(sql, args)).rows;
const page = async (polo = null, n = 1, size = 20, company = null) =>
  (await query('select public.get_banese_financial_reviews($1, $2, $3, $4) result',
    [polo, n, size, company]))[0].result;
const set = (key, value) => query('select set_config($1,$2,false)', ['fixture.' + key, value]);
const denied = fn => assert.rejects(fn, error => error.code === '42501');
const record = (n, reason = identity, proof = identityEvidence, when = current) => query(
  `insert into banese_reconciliation_attempts
    (receivable_id, error_class, payment_review_evidence, created_at)
    values ($1, $2, $3, $4)`, [id(n), reason, proof, when]);

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create function auth.uid() returns uuid stable language sql as $$
      select nullif(current_setting('fixture.uid',true),'')::uuid $$;
    create function gestor_has_module(mod text) returns boolean stable language sql as $$
      select mod='financeiro' and current_setting('fixture.module',true)='yes' $$;
    create function gestor_has_financeiro_tab(tab text) returns boolean stable language sql as $$
      select tab = any(string_to_array(current_setting('fixture.tabs',true),',')) $$;
    create function gestor_allowed_polo_ids() returns uuid[] stable language sql as $$
      select string_to_array(current_setting('fixture.polos',true),',')::uuid[] $$;
    create table polos (id uuid primary key, company_id uuid);
    create table parceiros (id uuid primary key, nome text);
    create table matriculas (id uuid primary key, aluno_id uuid, turma_id uuid);
    create table turmas (id uuid primary key, nome text, codigo text, polo_id uuid);
    create table emprestimos_financeiros (conta_receber_id uuid);
    create table contas_receber (
      id uuid primary key, polo_id uuid, status text default 'PENDENTE',
      gateway_provider text default 'banese_card', gateway_environment text default 'production',
      gateway_payment_method text default 'BOLETO', data_pagamento date, valor_pago numeric,
      manual_settlement_id uuid, manual_settlement_reversed_at timestamptz,
      cliente_id uuid, matricula_id uuid, turma_id uuid, parcela_numero integer,
      data_vencimento date default '2025-06-04', valor numeric default 100
    );
    create table banese_reconciliation_queue (
      receivable_id uuid primary key, environment text default 'production',
      state text default 'QUARANTINED', last_result text default 'ERROR',
      last_error_class text default 'REVIEW_REQUIRED', last_checked_at timestamptz default '${current}',
      updated_at timestamptz default now(), lease_until timestamptz
    );
    create table banese_reconciliation_attempts (
      id bigint generated always as identity, receivable_id uuid, environment text default 'production',
      error_class text, remote_status text default 'PAID', result text default 'ERROR',
      payment_review_evidence jsonb, created_at timestamptz
    );
    create table receivable_manual_settlements (
      receivable_id uuid primary key, polo_id uuid, provider_code text default 'banese_card',
      environment text default 'production', state text default 'REVIEW_REQUIRED',
      received_cents bigint default 8912, payment_date date default '2025-05-20',
      review_required_at timestamptz, updated_at timestamptz default '${current}',
      completed_at timestamptz, reversed_at timestamptz, lease_expires_at timestamptz
    );
    insert into polos values ('${polo1}','${company1}'), ('${polo2}','${company2}'), ('${polo3}','${company2}');
    insert into parceiros values ('${id(201)}','Pessoa pagadora'), ('${id(202)}','Aluno de teste');
    insert into turmas values ('${id(203)}','Turma de teste','T1','${polo1}');
    insert into matriculas values ('${id(204)}','${id(202)}','${id(203)}');
    insert into turmas values ('${id(205)}','Outra turma','T2','${polo3}');
    insert into matriculas values ('${id(206)}','${id(202)}','${id(205)}');
  `);
  for (let n = 1; n <= 25; n++) {
    const polo = n === 6 ? polo2 : n === 7 ? polo3 : polo1;
    await query('insert into contas_receber(id,polo_id,cliente_id) values($1,$2,$3)', [id(n), polo, id(201)]);
    if ([1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 25].includes(n)) {
      await query('insert into banese_reconciliation_queue(receivable_id) values($1)', [id(n)]);
    }
    if ([1, 4, 5, 19, 20, 21, 22, 23, 24].includes(n)) {
      await query('insert into receivable_manual_settlements(receivable_id,polo_id) values($1,$2)', [id(n), polo]);
    }
  }
  await db.exec(`
    update contas_receber set matricula_id='${id(204)}', parcela_numero=5 where id='${id(1)}';
    update contas_receber set matricula_id='${id(206)}' where id='${id(2)}';
    update banese_reconciliation_queue set last_error_class='${identity}' where receivable_id='${id(1)}';
    update banese_reconciliation_queue set last_error_class='${variance}' where receivable_id='${id(2)}';
    update contas_receber set status='VENCIDO' where id='${id(5)}';
    update receivable_manual_settlements set state='REMOTE_CANCELED_LOCAL_PENDING',
      lease_expires_at=now()-interval '1 minute' where receivable_id='${id(5)}';
    update banese_reconciliation_queue set state='READY', last_result='PENDING',
      last_error_class='PAYMENT_ENVELOPE_DOCUMENT_NUMBER' where receivable_id='${id(8)}';
    update contas_receber set status='PAGO' where id in ('${id(9)}','${id(19)}');
    update contas_receber set status='CANCELADO' where id='${id(10)}';
    update contas_receber set gateway_environment='sandbox' where id='${id(11)}';
    update contas_receber set gateway_provider='other' where id='${id(12)}';
    insert into emprestimos_financeiros values ('${id(13)}');
    update banese_reconciliation_queue set environment='sandbox' where receivable_id='${id(14)}';
    update contas_receber set data_pagamento=current_date where id='${id(15)}';
    update contas_receber set valor_pago=100 where id='${id(16)}';
    update contas_receber set manual_settlement_id='${id(220)}' where id='${id(17)}';
    update banese_reconciliation_queue set state='DONE' where receivable_id='${id(18)}';
    update receivable_manual_settlements set lease_expires_at=now()+interval '10 minutes' where receivable_id='${id(20)}';
    update receivable_manual_settlements set state='CANCELED_AFTER_REVIEW' where receivable_id='${id(21)}';
    update receivable_manual_settlements set environment='sandbox' where receivable_id='${id(22)}';
    update receivable_manual_settlements set polo_id='${polo3}' where receivable_id='${id(23)}';
    update receivable_manual_settlements set completed_at=now() where receivable_id='${id(24)}';
    update banese_reconciliation_queue set lease_until=now()+interval '10 minutes' where receivable_id='${id(25)}';
  `);
  await record(1);
  await record(2, variance, evidence);
  await record(3, identity, identityEvidence, '2025-05-01');
  await db.exec(migration);
  const signature = 'public.get_banese_financial_reviews(uuid,integer,integer,uuid)';
  assert.deepEqual(await query(`select has_function_privilege('authenticated',$1,'execute') allowed,
    has_function_privilege('anon',$1,'execute') anonymous,
    has_function_privilege('service_role',$1,'execute') service`, [signature]),
  [{ allowed: true, anonymous: false, service: false }]);
  await db.exec('set role authenticated');
  await denied(() => page());
  await set('uid', id(901));
  await set('polos', [polo1, polo2].join(','));
  await set('tabs', 'receber,conciliacao-bancaria');
  await denied(() => page());
  await set('module', 'yes');
  for (const tabs of ['receber', 'conciliacao-bancaria', '']) {
    await set('tabs', tabs);
    await denied(() => page(polo1, 1, 0));
    await denied(() => page(polo1));
  }
  await set('tabs', 'receber,conciliacao-bancaria');
  await denied(() => page(polo3));
  await denied(() => page(null, 1, 0, id(999)));
  await denied(() => page(polo1, 1, 20, company2));
  await set('polos', '');
  await denied(() => page());
  await set('polos', [polo1, polo2].join(','));
  await denied(() => query('select * from public.contas_receber'));

  assert.deepEqual(await page(polo1, 7, 0), {
    items: [], total_count: 5, page: 1, page_size: 0, total_pages: 0,
  });
  const result = await page(polo1);
  assert.equal(result.total_count, 5);
  assert.deepEqual(result.items.map(row => row.reason), [identity, variance, manual, manual, generic]);
  assert.deepEqual(result.items[0], {
    receivable_id: id(1), student_name: 'Aluno de teste', class_name: 'Turma de teste',
    installment: 5, due_date: '2025-06-04', nominal_amount: 100, reason: identity,
    observed_amount: 105.18, payment_date: '2025-06-14', detected_at: '2025-06-15T10:30:00+00:00',
  });
  assert.equal(result.items[1].observed_amount, 105.18);
  assert.equal(result.items[1].student_name, 'Pessoa pagadora');
  assert.equal(result.items[1].class_name, null);
  assert.equal(result.items[2].observed_amount, 89.12);
  assert.equal(result.items[3].payment_date, '2025-05-20');
  assert.equal(result.items[4].observed_amount, null);
  assert.equal(result.items[4].payment_date, null);
  assert.equal((await page(null, 1, 20, company2)).total_count, 1);
  assert.equal((await page()).total_count, 6);
  assert.equal((await page(polo1, 0, 999)).page_size, 100);
  assert.equal((await page(polo1, 1, 2)).total_pages, 3);
  const allPages = (await Promise.all([1, 2, 3, 4].map(n => page(polo1, n, 2)))).flatMap(x => x.items);
  assert.deepEqual(allPages, result.items);
  await db.exec('reset role');

  // Erros antigos, ambíguos e sem prova não se transformam em pagamento.
  await query('update banese_reconciliation_queue set last_error_class=$1 where receivable_id=$2', [identity, id(3)]);
  const review = async () => (await page(polo1)).items.find(row => row.receivable_id === id(3));
  assert.equal((await review()).reason, generic);
  for (const patch of [
    { identityConflict: null }, { source: 'invalid' }, { amount: 'bad' }, { amount: -1 },
    { paymentDate: '2025-02-31' }, { paymentDate: '2099-01-01' },
  ]) {
    await record(3, identity, { ...identityEvidence, ...patch });
    const row = await review();
    assert.equal(row.reason, generic);
    assert.equal(row.observed_amount, null);
    assert.equal(row.payment_date, null);
  }
  await record(3);
  assert.equal((await review()).reason, identity);
  await query('update banese_reconciliation_attempts set remote_status=null where receivable_id=$1', [id(3)]);
  assert.equal((await review()).reason, generic);
  await query("update contas_receber set status='PAGO' where id=$1", [id(1)]);
  assert.equal((await page(polo1, 1, 0)).total_count, 4);
  console.log('OK: escopo, permissões, paginação, alerta e evidências da revisão Banese.');
} finally {
  await db.close();
}
