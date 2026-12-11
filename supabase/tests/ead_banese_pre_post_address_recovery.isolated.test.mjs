import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const entry = pathToFileURL(process.env.PGLITE_MODULE_PATH);
const { PGlite } = await import(entry.href);
const { pgcrypto } = await import(new URL('./contrib/pgcrypto.js', entry).href);
const db = new PGlite({ extensions: { pgcrypto } });
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const error = 'Boleto Banese requer endereco, CEP, bairro, cidade e UF completos do pagador.';
const oldDate = '2026-12-10T17:14:18Z';

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema extensions;
    create extension pgcrypto with schema extensions;
    create schema internal_contas; create schema internal_academic; create schema internal_financial_correction;
    create function auth.role() returns text language sql stable as $$
      select current_setting('test.role',true)
    $$;
    create function internal_contas.ead_assert_service_role() returns void language plpgsql as $$
      begin if auth.role() is distinct from 'service_role' then raise exception 'unauthorized'; end if; end;
    $$;
    create function internal_contas.ead_expiration_today() returns date language sql as $$ select date '2026-12-10' $$;
    create function internal_contas.ead_checkout_can_expire(uuid) returns boolean language sql as $$ select true $$;
    create table public.matriculas(id uuid primary key);
    create table public.parceiros(id uuid primary key,nome text,cpf_cnpj text,endereco text,cep text,bairro text,cidade text,uf text,status text,tipo text);
    create table public.ead_checkout_attempts(id uuid primary key,matricula_id uuid,aluno_id uuid,receivable_id uuid,inscription_id uuid,transaction_id uuid,state text,is_current boolean,paid_at timestamptz);
    create table public.contas_receber(
      id uuid primary key,ead_checkout_attempt_id uuid,matricula_id uuid,cliente_id uuid,
      updated_at timestamptz,status text,origem_pagamento text,
      gateway_provider text,gateway_payment_method text,gateway_environment text,gateway_status text,
      gateway_creation_token uuid,gateway_submission_channel text,gateway_submission_status text,gateway_last_error text,
      data_vencimento date,gateway_boleto_nosso_numero text,gateway_boleto_convenio text,gateway_boleto_agencia text,
      gateway_boleto_issued_at timestamptz,gateway_boleto_codigo_barras text,gateway_boleto_linha_digitavel text,
      gateway_cnab_file_id uuid,gateway_financial_terms_confirmed_at timestamptz,gateway_financial_terms jsonb,
      gateway_payment_id text,gateway_payment_link_id text,gateway_invoice_url text,gateway_bank_slip_url text,
      gateway_pix_payload text,gateway_pix_encoded_image text,asaas_payment_id text,asaas_payment_link_id text,
      gateway_settlement_recorded_at timestamptz,manual_settlement_id uuid,data_pagamento date,valor_pago numeric,
      gateway_customer_id text,gateway_installment_id text,gateway_transaction_receipt_url text,
      gateway_fee_value numeric,gateway_net_value numeric,gateway_synced_at timestamptz
    );
    create table public.inscricoes_online(id uuid primary key,receivable_id uuid,ead_checkout_attempt_id uuid,
      gateway_payment_id text,gateway_payment_link_id text,asaas_payment_id text,asaas_payment_link_id text);
    create table public.payment_gateway_transactions(id uuid primary key,receivable_id uuid,inscricao_online_id uuid,
      remote_payment_id text,provider_code text,payment_method text,environment text);
    create table public.banese_boleto_collision_audit(receivable_id uuid);
    create table public.banese_boleto_recovery_targets(receivable_id uuid);
    create table public.banese_cancellation_outbox(receivable_id uuid);
    create table public.banese_ead_checkout_expiration_jobs(receivable_id uuid);
    create table public.ead_payment_reviews(attempt_id uuid,receivable_id uuid,other_attempt_id uuid,
      reason text,state text,resolution_action text,resolved_at timestamptz,updated_at timestamptz);
    create function internal_academic.service_fee_replacement_reset_valid(public.contas_receber,public.contas_receber) returns boolean language sql as $$ select false $$;
    create function internal_academic.rejected_fee_reset_transition_valid(public.contas_receber,public.contas_receber) returns boolean language sql as $$ select false $$;
    create function internal_financial_correction.reset_transition_valid(public.contas_receber,public.contas_receber) returns boolean language sql as $$ select false $$;
    create function internal_academic.technical_manual_due_date_correction_bypass_valid(uuid) returns boolean language sql as $$ select false $$;
    create function internal_academic.technical_manual_banese_reissue_bypass_valid(uuid) returns boolean language sql as $$ select false $$;
    create function internal_academic.technical_manual_banese_expected_terms(public.contas_receber) returns jsonb language sql as $$ select null::jsonb $$;
    create function public.banese_ead_replacement_bypass_valid(uuid) returns boolean language sql as $$ select false $$;
    create function internal_contas.mercado_pago_direct_release_transition(public.contas_receber,public.contas_receber) returns boolean language sql as $$ select false $$;
  `);
  await db.exec(readFileSync(new URL('../migrations/20261210185104_ead_banese_pre_post_address_recovery.sql', import.meta.url),'utf8'));
  await db.exec(`
    create function public.current_aluno_id() returns uuid language sql stable as $$
      select nullif(current_setting('test.aluno',true),'')::uuid
    $$;
    alter table public.ead_checkout_attempts add curso_id uuid, add turma_id uuid default '00000000-0000-4000-8000-000000000900',
      add created_at timestamptz default now();
    alter table public.matriculas add status text default 'PENDENTE';
    alter table public.contas_receber add polo_id uuid, add turma_id uuid default '00000000-0000-4000-8000-000000000900';
    alter table public.inscricoes_online add status text default 'AGUARDANDO_PAGAMENTO', add pago_em timestamptz, add confirmado_em timestamptz;
    alter table public.payment_gateway_transactions add remote_status text;
    alter table public.banese_ead_checkout_expiration_jobs add state text;
  `);
  const migrations = new URL('../migrations/', import.meta.url);
  const catalogMigrations = readdirSync(migrations).filter((file) => file.endsWith('_ead_catalog_local_address_retry.sql'));
  assert.equal(catalogMigrations.length,1);
  await db.exec(readFileSync(new URL(catalogMigrations[0],migrations),'utf8'));
  await db.exec(`
    create trigger real_external_submission_fence before update on public.contas_receber
    for each row execute function public.enforce_receivable_gateway_submission_fence();
    set test.role = 'service_role';
  `);
  const provision = async (n, bankNumber = null) => {
    const ids = Array.from({length: 6}, (_,offset) => id(n+offset));
    const [recv, attempt, aluno, matricula, insc, oldToken] = ids;
    await db.query('insert into public.matriculas values ($1)',[matricula]);
    await db.query("insert into public.parceiros values ($1,'Aluno','12345678900','Rua','49950000','Centro','Japoatã','SE','ATIVO','ALUNO')",[aluno]);
    await db.query("insert into public.ead_checkout_attempts values ($1,$2,$3,$4,$5,null,'RESERVED',true,null)",[attempt,matricula,aluno,recv,insc]);
    await db.query("insert into public.inscricoes_online values ($1,$2,$3,null,null,null,null)",[insc,recv,attempt]);
    await db.query(`insert into public.contas_receber(id,ead_checkout_attempt_id,matricula_id,cliente_id,
      updated_at,status,origem_pagamento,gateway_provider,gateway_payment_method,gateway_environment,
      gateway_status,gateway_creation_token,gateway_submission_channel,gateway_submission_status,gateway_last_error,data_vencimento,gateway_boleto_nosso_numero)
      values ($1,$2,$3,$4,$5,'PENDENTE','GATEWAY_EAD','banese_card','BOLETO','sandbox','CREATING',
      $6,'API','API_AMBIGUOUS',$7,date '2026-12-17',$8)`,[recv,attempt,matricula,aluno,oldDate,oldToken,error,bankNumber]);
    await db.query("insert into public.ead_payment_reviews(attempt_id,receivable_id,reason,state) values($1,$2,'CHECKOUT_CREATION_UNCERTAIN','OPEN')",[attempt,recv]);
    return { recv, attempt, aluno, matricula, insc, oldToken };
  };
  const claim = async (x) => (await db.query(
    "select public.ead_claim_banese_pre_post_address_failure($1,$2,$3,$4,'sandbox') as value",
    [x.recv,x.attempt,x.aluno,oldDate],
  )).rows[0].value;
  const fixture = await provision(1);
  const catalog = async (x) => (await db.query(
    'select public.ead_get_student_checkout_states($1) as states',[x.aluno],
  )).rows[0].states[0];
  await db.exec("set test.role='authenticated'");
  await assert.rejects(() => catalog(fixture),/outro aluno/);
  await db.query("select set_config('test.aluno',$1,false)",[fixture.aluno]);
  await db.exec('set role authenticated');
  const offered = await catalog(fixture);
  assert.equal(offered.canResumeAfterAddress,true);
  assert.equal(offered.canPay,false);
  assert.equal(offered.reviewRequired,true);
  assert.equal(offered.receivableId,fixture.recv);
  await db.exec("reset role; set test.role='service_role'");
  await db.query("update public.parceiros set endereco=null where id=$1",[fixture.aluno]);
  assert.equal((await catalog(fixture)).canResumeAfterAddress,true,'Can open the missing-address guidance');
  assert.equal(await claim(fixture),null,'An incomplete saved address cannot claim the reservation');
  await db.query("update public.parceiros set endereco='Rua' where id=$1",[fixture.aluno]);
  const anotherReview = await provision(201);
  await db.query("insert into public.ead_payment_reviews(attempt_id,other_attempt_id,receivable_id,reason,state) values($1,$2,$3,'DUPLICATE_PAYMENT','OPEN')",
    [id(910),anotherReview.attempt,anotherReview.recv]);
  assert.equal((await catalog(anotherReview)).canResumeAfterAddress,false);
  assert.equal(await claim(anotherReview),null,'A related review arriving after projection also fences issuance');
  const unknown = await provision(301);
  await db.query("update public.contas_receber set gateway_last_error='Timeout' where id=$1",[unknown.recv]);
  assert.equal((await catalog(unknown)).canResumeAfterAddress,false);
  assert.equal(await claim(unknown),null);
  const withTransaction = await provision(401);
  await db.query("insert into public.payment_gateway_transactions(id,receivable_id,remote_payment_id) values($1,$2,'remote')",[id(911),withTransaction.recv]);
  assert.equal((await catalog(withTransaction)).canResumeAfterAddress,false);
  await assert.rejects(db.query("update public.contas_receber set gateway_submission_status=null where id=$1",[fixture.recv]),/Transicao invalida/);
  await db.exec("set test.role='authenticated'");
  await assert.rejects(claim(fixture),/unauthorized/);
  await db.exec("set test.role='service_role'");
  assert.equal(await claim({...fixture,aluno:id(900)}),null);
  const bank = await provision(101,'123456789');
  assert.equal((await catalog(bank)).canResumeAfterAddress,false);
  assert.equal(await claim(bank),null);
  const [r1,r2] = await Promise.all([claim(fixture),claim(fixture)]);
  const valid = [r1,r2].filter(Boolean);
  assert.equal(valid.length,1);
  assert.equal(valid[0].receivableId,fixture.recv);
  assert.equal(valid[0].matriculaId,fixture.matricula);
  assert.notEqual(valid[0].creationToken,fixture.oldToken);
  assert.equal((await catalog(fixture)).canResumeAfterAddress,false,'The same attempt cannot be reopened after its claim');
  assert.equal(await claim(fixture),null,'Retry after lost response cannot win a second claim');
  assert.equal((await db.query('select state from public.ead_payment_reviews where attempt_id=$1',[fixture.attempt])).rows[0].state,'OPEN');
  const tx = id(800);
  await db.query(`update public.contas_receber set gateway_payment_id='123456789',gateway_boleto_issued_at=now(),
    gateway_creation_token=null,gateway_submission_channel='API',gateway_submission_status='API_REGISTERED' where id=$1`,[fixture.recv]);
  await db.query("insert into public.payment_gateway_transactions values($1,$2,$3,'123456789','banese_card','BOLETO','sandbox')",[tx,fixture.recv,fixture.insc]);
  await db.query("update public.ead_checkout_attempts set state='OPEN',transaction_id=$2 where id=$1",[fixture.attempt,tx]);
  assert.equal((await db.query('select state from public.ead_payment_reviews where attempt_id=$1',[fixture.attempt])).rows[0].state,'RESOLVED');
  assert.equal((await catalog(fixture)).canResumeAfterAddress,false);
  console.log('BolePix local retry: access, fence, single claim, replay and confirmed bind verified.');
} finally {
  await db.close();
}
