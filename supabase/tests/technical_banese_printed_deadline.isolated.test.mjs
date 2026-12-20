import assert from 'node:assert/strict';
import { verifyProjection } from './technical_banese_projection.fixture.mjs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const localModule = process.env.PGLITE_MODULE_PATH;
const packageUrl = localModule ? pathToFileURL(resolve(localModule)).href : '@electric-sql/pglite';
const { PGlite } = await import(packageUrl);
const { pgcrypto } = await import(localModule
  ? new URL('./contrib/pgcrypto.js', packageUrl).href
  : '@electric-sql/pglite/contrib/pgcrypto');
const db = new PGlite({ extensions: { pgcrypto } });
const source = name => readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8');
const firstFunction = name => {
  const sql = source(name);
  const start = sql.indexOf('create or replace function');
  const end = sql.indexOf('$function$;', start);
  assert.ok(start >= 0 && end > start);
  return sql.slice(start, end + '$function$;'.length);
};
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0].value;
const operation = id(50);
const inspect = (verify = false, op = null, expected = null) =>
  one('select public.inspect_printed_technical_deadline($1,$2,$3,$4) value', [id(1), verify, op, expected]);
const finish = (state, limit = null, op = operation) =>
  one('select public.finish_printed_technical_deadline($1,$2,$3,$4) value', [id(1), op, state, limit]);
const journal = () => one('select to_jsonb(j) value from internal_academic.technical_printed_deadlines j');
const journalCount = () => one('select count(*)::int value from internal_academic.technical_printed_deadlines');
const ledger = () => one(`select jsonb_build_array(to_jsonb(r), to_jsonb(t)) value
  from public.contas_receber r join public.payment_gateway_transactions t on t.receivable_id=r.id`);
const role = value => one("select set_config('request.jwt.claim.role',$1,false) value", [value]);

// Minimal local schema to run the real migration. No production connection, credentials, or data.
try {
  await db.exec(`
    create schema extensions;
    create extension pgcrypto with schema extensions;
    create schema auth;
    create role anon;
    create role authenticated;
    create role service_role;
    create function auth.role() returns text language sql stable as $$
      select current_setting('request.jwt.claim.role', true);
    $$;
    create schema internal_academic;
    create schema internal_receivable_payments;
    create schema internal_proesc;
    create table public.contas_receber(
      id uuid primary key, cliente_id uuid, matricula_id uuid, turma_id uuid, polo_id uuid,
      gateway_issuer_polo_id uuid, tipo_lancamento text, categoria text default 'MENSALIDADE',
      parcela_numero int default 1, origem_cronograma_id text default 'ciclo-1-parc-1',
      valor numeric default 100, data_vencimento date default current_date + 10, status text default 'PENDENTE',
      data_pagamento date, valor_pago numeric, manual_settlement_id uuid, manual_settlement_reversed_at timestamptz,
      manual_settlement_principal_cents bigint, manual_settlement_interest_cents bigint,
      manual_settlement_penalty_cents bigint, manual_settlement_addition_cents bigint,
      manual_settlement_discount_cents bigint, manual_settlement_received_cents bigint,
      gateway_settlement_channel text, gateway_settlement_source text, gateway_settlement_evidence jsonb,
      gateway_settlement_recorded_at timestamptz, gateway_transaction_receipt_url text,
      gateway_last_error text, gateway_creation_token uuid, gateway_payment_link_id text, gateway_cnab_file_id uuid,
      renegotiation_agreement_id uuid, regra_financeira_dependencia_snapshot jsonb,
      regra_financeira_renegociacao_snapshot jsonb, regra_financeira_tecnica_snapshot jsonb,
      gateway_provider text default 'banese_card', gateway_environment text default 'production',
      gateway_payment_method text default 'BOLETO', forma_pagamento text default 'BOLETO',
      gateway_submission_channel text default 'API', gateway_submission_status text default 'API_REGISTERED',
      gateway_status text default 'PENDING', gateway_boleto_issued_at timestamptz default now(),
      gateway_financial_terms_confirmed_at timestamptz default now(), gateway_financial_terms jsonb,
      gateway_payment_id text default '000004681', gateway_boleto_nosso_numero text default '000004681',
      gateway_boleto_agencia text default '033', gateway_boleto_convenio text default '15528',
      gateway_boleto_linha_digitavel text default '04793303180064900000704681047223515390002000000',
      gateway_boleto_codigo_barras text default '04795153900020000003303100649000000468104722',
      gateway_pix_payload text default '000201BR.GOV.BCB.PIX53039865802BR6304ABCD',
      gateway_pix_encoded_image text default 'data:image/png;base64,iVBORw0KGgoAA==',
      updated_at timestamptz default clock_timestamp()
    );
    create table public.payment_gateway_transactions(
      id uuid primary key, receivable_id uuid, raw_payload jsonb, last_error text, provider_code text,
      environment text, payment_method text, remote_payment_id text, remote_status text, amount numeric,
      origin_polo_id uuid, issuer_polo_id uuid, bank_slip_our_number text, bank_slip_digitable_line text,
      bank_slip_barcode text, pix_payload text, pix_encoded_image text, updated_at timestamptz default clock_timestamp()
    );
    create table internal_academic.technical_manual_cycle_runs(
      matricula_id uuid, turma_id uuid, cycle_number smallint, state text, receivable_ids uuid[], request_id uuid,
      rule_fingerprint text, policy_fingerprint text, schedule_fingerprint text
    );
    create table internal_academic.technical_manual_receivable_issuance_authorizations(
      receivable_id uuid, matricula_id uuid, turma_id uuid, cycle_number smallint,
      first_claimed_at timestamptz, request_id uuid
    );
    create table public.matriculas(id uuid, aluno_id uuid, turma_id uuid);
    create table public.turmas(id uuid, polo_id uuid, curso_id uuid);
    create table public.cursos(id uuid, modalidade text);
    create table internal_proesc.obligation_links(receivable_id uuid);
    create table public.receivable_manual_settlements(receivable_id uuid, state text);
    create table internal_receivable_payments.attempts(receivable_id uuid, state text);
    create table public.financial_payment_events(source_kind text, source_id uuid);
    create table public.receivable_renegotiation_source_items(receivable_id uuid, released_at timestamptz);
    create table public.banese_cancellation_outbox(receivable_id uuid);
    create table internal_academic.technical_manual_banese_reissue_jobs(receivable_id uuid);
    create table public.banese_reconciliation_queue(receivable_id uuid, modality text, state text, lease_run_id uuid,
      environment text default 'production');
    create table public.parceiros(id uuid, cpf_cnpj text);
    create table public.payment_gateway_credentials(provider_code text, environment text, metadata jsonb);
  `);
  await db.exec(firstFunction('20260901120675_validate_integrated_manual_cycle_banese_terms.sql'));
  await db.exec(firstFunction('20260901120700_persist_integrated_manual_cycle_banese.sql'));
  await db.exec(source('20261220142544_technical_banese_printed_deadline.sql'));
  // The barcode and Pix strings are format fixtures for the SQL pairing checks only.
  // The Edge test independently exercises the full bank identity and EMV validation.
  await db.exec(`
    insert into public.contas_receber (id,cliente_id,matricula_id,turma_id,polo_id,gateway_issuer_polo_id,
      tipo_lancamento,regra_financeira_tecnica_snapshot)
    values ('${id(1)}','${id(2)}','${id(3)}','${id(4)}','${id(5)}','${id(6)}','PARCELA',
      '{"versao":2,"identidade":{},"origem":"TURMA","destinoCobranca":"BANESE","tipoLancamento":"MENSALIDADE",
       "valorBase":100,"descontoPontualidade":0,"jurosAtrasoPercentual":0,"multaAtrasoPercentual":0,
       "multaAtrasoValor":0,"aplicarDesconto":false,"aplicarMultaJuros":false,
       "cicloManual":{"requestId":"${id(7)}","cicloNumero":1,"regraFingerprint":"a",
         "politicaFingerprint":"b","cronogramaFingerprint":"c"}}');
    insert into internal_academic.technical_manual_cycle_runs values
      ('${id(3)}','${id(4)}',1,'LOCAL_CREATED',array['${id(1)}']::uuid[],'${id(7)}','a','b','c');
    insert into internal_academic.technical_manual_receivable_issuance_authorizations values
      ('${id(1)}','${id(3)}','${id(4)}',1,now(),'${id(8)}');
    insert into public.matriculas values ('${id(3)}','${id(2)}','${id(4)}');
    insert into public.turmas values ('${id(4)}','${id(5)}','${id(9)}');
    insert into public.cursos values ('${id(9)}','TECNICO');
    insert into public.parceiros values ('${id(2)}','00000000000');
    insert into public.payment_gateway_credentials values ('banese_card','production',
      '{"baneseConta":"031006490","baneseAgencia":"033","baneseBoletoConvenio":"15528","baneseConvenio":"15528"}');
    insert into public.banese_reconciliation_queue(receivable_id,modality,state)
      values ('${id(1)}','TECNICO','READY');
    update public.contas_receber r set gateway_financial_terms=internal_academic.technical_manual_banese_expected_terms(r);
    insert into public.payment_gateway_transactions(
      id, receivable_id, raw_payload, provider_code, environment, payment_method, remote_payment_id, remote_status,
      amount,origin_polo_id,issuer_polo_id,bank_slip_our_number,bank_slip_digitable_line,bank_slip_barcode,
      pix_payload,pix_encoded_image
    ) select '${id(10)}', r.id, jsonb_build_object(
        'manualCycleIssuance',jsonb_build_object('cycleNumber',1,'cycleRequestId','${id(7)}','authorizationRequestId','${id(8)}'),
        'request',jsonb_build_object('QuantidadeDiasBaixaDevolucao',30),
        'reconciliation',jsonb_build_object('DataLimitePagamento',data_vencimento+30,'CodigoSituacaoBoleto',2),
        'payments','[]'::jsonb
      ), gateway_provider,gateway_environment,gateway_payment_method,gateway_payment_id,gateway_status,
      valor,polo_id,gateway_issuer_polo_id,gateway_boleto_nosso_numero,gateway_boleto_linha_digitavel,
      gateway_boleto_codigo_barras,gateway_pix_payload,gateway_pix_encoded_image from public.contas_receber r;
  `);
  const inspectFn = 'public.inspect_printed_technical_deadline(uuid,boolean,uuid,text)';
  const finishFn = 'public.finish_printed_technical_deadline(uuid,uuid,text,date)';
  for (const principal of ['authenticated', 'anon', 'service_role']) {
    for (const fn of [inspectFn, finishFn]) {
      assert.equal(await one("select has_function_privilege($1,$2,'EXECUTE') value", [principal, fn]),
        principal === 'service_role');
    }
    assert.equal(await one(`select has_table_privilege($1,
      'internal_academic.technical_printed_deadlines','SELECT,INSERT,UPDATE,DELETE') value`, [principal]), false);
  }
  await role('authenticated');
  await assert.rejects(inspect(), /DEADLINE_WORKER_ONLY/);
  await assert.rejects(finish('REVIEW'), /DEADLINE_WORKER_ONLY/);
  await role('service_role');
  const preview = await inspect();
  assert.match(preview.fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(preview.title.receivableId, id(1));
  assert.equal(preview.title.financialTerms.nominalAmount, 100);
  assert.equal(await journalCount(), 0);
  await assert.rejects(inspect(true), /DEADLINE_REVIEW_REQUIRED/);
  await assert.rejects(inspect(false, operation), /DEADLINE_INVALID_INPUT/);
  await assert.rejects(inspect(false, operation, '0'.repeat(64)), /DEADLINE_PREVIEW_CHANGED/);

  const denyChange = async (sql, failure = /DEADLINE_REVIEW_REQUIRED/) => {
    await db.exec('begin');
    try {
      await db.exec(sql);
      await assert.rejects(inspect(false, operation, preview.fingerprint), failure);
    } finally {
      await db.exec('rollback');
    }
  };
  await denyChange("update public.contas_receber set updated_at=updated_at+interval '1 second'", /DEADLINE_PREVIEW_CHANGED/);
  await denyChange("update public.payment_gateway_transactions set updated_at=updated_at+interval '1 second'", /DEADLINE_PREVIEW_CHANGED/);
  await denyChange("update public.parceiros set cpf_cnpj='11111111111'", /DEADLINE_PREVIEW_CHANGED/);
  for (const key of ['baneseAgencia', 'baneseBoletoConvenio']) {
    await denyChange(`update public.payment_gateway_credentials
      set metadata=jsonb_set(metadata,'{${key}}','"999"')`, /DEADLINE_IDENTITY/);
  }
  await denyChange(`
    update public.contas_receber set data_vencimento=current_date-40;
    update public.contas_receber r set gateway_financial_terms=internal_academic.technical_manual_banese_expected_terms(r);
    update public.payment_gateway_transactions set raw_payload=jsonb_set(
      raw_payload,'{reconciliation,DataLimitePagamento}',to_jsonb(current_date-10)
    );`);
  for (const sql of [
    "update public.cursos set modalidade='EAD'",
    "update internal_academic.technical_manual_cycle_runs set state='PROTECTED_EXISTING'",
    "update internal_academic.technical_manual_receivable_issuance_authorizations set first_claimed_at=null",
    "update public.contas_receber set gateway_status='EXPIRED'",
    "update public.contas_receber set status='PAGO'",
    "update public.contas_receber set gateway_creation_token=gen_random_uuid()",
    "update public.payment_gateway_transactions set pix_payload='changed'",
    "update public.payment_gateway_transactions set raw_payload=raw_payload || '{\"importSource\":\"legacy\"}'",
    "update public.payment_gateway_transactions set raw_payload=raw_payload || '{\"payments\":[{}]}'",
    "update public.payment_gateway_transactions set raw_payload=jsonb_set(raw_payload,'{request,QuantidadeDiasBaixaDevolucao}','60')",
    "update public.banese_reconciliation_queue set state='LEASED',lease_run_id=gen_random_uuid()",
    "insert into internal_proesc.obligation_links select id from public.contas_receber",
    "insert into public.receivable_manual_settlements select id,'REVIEW_REQUIRED' from public.contas_receber",
    "insert into internal_receivable_payments.attempts select id,'INTENT' from public.contas_receber",
    "insert into public.financial_payment_events select 'RECEIVABLE',id from public.contas_receber",
    "insert into public.receivable_renegotiation_source_items select id,null from public.contas_receber",
    "insert into public.banese_cancellation_outbox select id from public.contas_receber",
    "insert into internal_academic.technical_manual_banese_reissue_jobs select id from public.contas_receber",
  ]) await denyChange(sql);
  assert.equal(await journalCount(), 0);
  const before = await ledger();
  assert.deepEqual(await inspect(false, operation, preview.fingerprint), { reserved: true });
  assert.equal((await journal()).state, 'INTENT');
  await assert.rejects(inspect(false, operation, preview.fingerprint), /DEADLINE_REVIEW_REQUIRED/);
  await assert.rejects(inspect(false, id(51), preview.fingerprint), /DEADLINE_REVIEW_REQUIRED/);
  await assert.rejects(inspect(true, operation, preview.fingerprint), /DEADLINE_INVALID_INPUT/);
  assert.equal((await inspect(true)).operationId, operation);
  assert.equal(await journalCount(), 1);
  await assert.rejects(finish('CONFIRMED', (await journal()).previous_limit), /DEADLINE_UNCONFIRMED/);
  await assert.rejects(finish('CONFIRMED', null), /DEADLINE_UNCONFIRMED/);
  await assert.rejects(finish('REVIEW', null, id(52)), /no rows|not found/i);
  await finish('AMBIGUOUS');
  assert.equal((await inspect(true)).state, 'AMBIGUOUS');
  await assert.rejects(inspect(), /DEADLINE_REVIEW_REQUIRED/);
  for (const mutation of [
    "update public.payment_gateway_transactions set raw_payload=raw_payload || '{\"payments\":[{}]}'",
    "update public.payment_gateway_transactions set raw_payload=jsonb_set(raw_payload,'{reconciliation,CodigoSituacaoBoleto}','4')",
    "insert into public.financial_payment_events select 'RECEIVABLE',id from public.contas_receber",
  ]) {
    await db.exec('begin');
    try {
      await db.exec(mutation);
      await assert.rejects(finish('CONFIRMED', (await journal()).desired_limit), /DEADLINE_REVIEW_REQUIRED/);
    } finally {
      await db.exec('rollback');
    }
  }
  await db.exec('begin');
  try {
    await db.exec("update public.parceiros set cpf_cnpj='22222222222'");
    await assert.rejects(inspect(true), /DEADLINE_CHANGED/);
  } finally {
    await db.exec('rollback');
  }
  await finish('REVIEW');
  await assert.rejects(inspect(false, id(53), preview.fingerprint), /DEADLINE_REVIEW_REQUIRED/);
  const { desired_limit } = await journal();
  await finish('CONFIRMED', desired_limit);
  const confirmed = await journal();
  assert.equal(confirmed.state, 'CONFIRMED');
  assert.ok(confirmed.confirmed_at);
  await finish('AMBIGUOUS');
  assert.deepEqual(await journal(), confirmed);
  await assert.rejects(inspect(), /DEADLINE_REVIEW_REQUIRED/);
  assert.equal((await inspect(true)).state, 'CONFIRMED');
  assert.deepEqual(await ledger(), before);
  await verifyProjection({ db, id, one, source, confirmed });
  console.log('OK: autorização, prévia, CAS, exclusões, intenção única, reconsulta, confirmação e preservação do título.');
} finally {
  await db.close();
}
