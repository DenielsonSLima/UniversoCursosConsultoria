import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// In-memory PostgreSQL, synthetic rows, no linked project or network.
const localModule = process.env.PGLITE_MODULE_PATH;
const moduleUrl = localModule ? pathToFileURL(resolve(localModule)).href : '@electric-sql/pglite';
const { PGlite } = await import(moduleUrl);
const { pgcrypto } = await import(localModule
  ? new URL('./contrib/pgcrypto.js', moduleUrl).href : '@electric-sql/pglite/contrib/pgcrypto');
const db = new PGlite({ extensions: { pgcrypto } });
const source = name => readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8');
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0].value;
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const role = value => one("select set_config('request.jwt.claim.role',$1,false) value", [value]);
const call = (proof = null, token = id(8)) =>
  one('select public.technical_banese_creation_evidence_service($1,$2,$3) value', [id(1), token, proof]);
const snapshot = () => one('select to_jsonb(r) value from public.contas_receber r');
const receipt = {
  request: {
    NossoNumero: '000004681', DataVencimento: '2027-10-15', ValorNominal: 100,
    NumeroDocumento: id(1).slice(0, 15), IdTituloEmpresa: id(1).slice(0, 25), QuantidadeDiasBaixaDevolucao: 60,
  },
  creationResponse: { NossoNumero: 4681, CodigoSituacaoBoleto: 2 },
  // SQL enforces shape and pairing. Edge tests validate the actual EMV and QR.
  pixPayload: '000201BR.GOV.BCB.PIX53039865802BR6304ABCD',
  pixEncodedImage: 'data:image/png;base64,iVBORw0KGgoAA==',
};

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
    create schema internal_proesc;
    create table public.contas_receber(
      id uuid primary key, cliente_id uuid, matricula_id uuid, turma_id uuid, polo_id uuid,
      gateway_issuer_polo_id uuid, tipo_lancamento text, descricao text,
      parcela_numero int default 1, origem_cronograma_id text default 'ciclo-1-parc-1',
      valor numeric default 100, data_vencimento date default date '2027-10-15', status text default 'PENDENTE',
      data_pagamento date, valor_pago numeric, manual_settlement_id uuid, manual_settlement_reversed_at timestamptz,
      manual_settlement_principal_cents bigint, manual_settlement_interest_cents bigint,
      manual_settlement_penalty_cents bigint, manual_settlement_addition_cents bigint,
      manual_settlement_discount_cents bigint, manual_settlement_received_cents bigint,
      gateway_settlement_channel text, gateway_settlement_source text, gateway_settlement_evidence jsonb,
      gateway_settlement_recorded_at timestamptz, gateway_transaction_receipt_url text,
      gateway_creation_token uuid, gateway_payment_link_id text, gateway_cnab_file_id uuid,
      renegotiation_agreement_id uuid, regra_financeira_dependencia_snapshot jsonb,
      regra_financeira_renegociacao_snapshot jsonb, regra_financeira_tecnica_snapshot jsonb,
      gateway_provider text default 'banese_card', gateway_environment text default 'production',
      gateway_payment_method text default 'BOLETO', forma_pagamento text default 'BOLETO',
      gateway_submission_channel text, gateway_submission_status text, gateway_status text default 'CREATING',
      gateway_boleto_issued_at timestamptz, gateway_financial_terms_confirmed_at timestamptz, gateway_financial_terms jsonb,
      gateway_payment_id text, gateway_boleto_nosso_numero text default '000004681',
      gateway_boleto_agencia text default '033', gateway_boleto_convenio text default '15528',
      gateway_boleto_linha_digitavel text, gateway_boleto_codigo_barras text,
      gateway_pix_payload text, gateway_pix_encoded_image text, updated_at timestamptz default clock_timestamp()
    );
    create table public.payment_gateway_transactions(receivable_id uuid);
    create table internal_academic.technical_manual_cycle_runs(
      matricula_id uuid, turma_id uuid, cycle_number smallint, state text, receivable_ids uuid[], request_id uuid,
      rule_fingerprint text, policy_fingerprint text, schedule_fingerprint text
    );
    create table internal_academic.technical_manual_receivable_issuance_authorizations(
      receivable_id uuid, matricula_id uuid, turma_id uuid, cycle_number smallint,
      first_claimed_at timestamptz, request_id uuid, claim_count integer, receivable_fingerprint text
    );
    create table public.matriculas(id uuid, aluno_id uuid, turma_id uuid);
    create table public.turmas(id uuid, polo_id uuid, curso_id uuid);
    create table public.cursos(id uuid, modalidade text);
    create table internal_proesc.obligation_links(receivable_id uuid);
  `);
  for (const name of [
    '20260901120650_prepare_integrated_manual_cycle_banese.sql',
    '20260901120675_validate_integrated_manual_cycle_banese_terms.sql',
    '20260901120708_add_manual_cycle_banese_settlement_fence.sql',
  ]) {
    const sql = source(name);
    const start = sql.indexOf('create or replace function');
    const end = sql.indexOf('$function$;', start);
    assert.ok(start >= 0 && end > start);
    await db.exec(sql.slice(start, end + '$function$;'.length));
  }
  await db.exec(source('20260831174500_claim_banese_api_submission_before_post.sql'));
  await db.exec(source('20261220142703_technical_banese_creation_evidence.sql'));
  await db.exec(`
    insert into public.contas_receber (id,cliente_id,matricula_id,turma_id,polo_id,gateway_issuer_polo_id,
      tipo_lancamento,regra_financeira_tecnica_snapshot,gateway_creation_token)
    values ('${id(1)}','${id(2)}','${id(3)}','${id(4)}','${id(5)}','${id(6)}','PARCELA',
      '{"versao":2,"identidade":{},"origem":"TURMA","destinoCobranca":"BANESE","tipoLancamento":"MENSALIDADE",
       "valorBase":100,"descontoPontualidade":0,"jurosAtrasoPercentual":0,"multaAtrasoPercentual":0,
       "multaAtrasoValor":0,"aplicarDesconto":false,"aplicarMultaJuros":false,
       "cicloManual":{"requestId":"${id(7)}","cicloNumero":1,"regraFingerprint":"a",
         "politicaFingerprint":"b","cronogramaFingerprint":"c"}}','${id(8)}');
    insert into internal_academic.technical_manual_cycle_runs values
      ('${id(3)}','${id(4)}',1,'LOCAL_CREATED',array['${id(1)}']::uuid[],'${id(7)}','a','b','c');
    insert into internal_academic.technical_manual_receivable_issuance_authorizations
      select id,matricula_id,turma_id,1,now(),gateway_creation_token,1,
        internal_academic.technical_manual_receivable_issuance_fingerprint(r) from public.contas_receber r;
    insert into public.matriculas values ('${id(3)}','${id(2)}','${id(4)}');
    insert into public.turmas values ('${id(4)}','${id(5)}','${id(9)}');
    insert into public.cursos values ('${id(9)}','TECNICO');
    update public.contas_receber r set gateway_financial_terms=internal_academic.technical_manual_banese_expected_terms(r);
  `);
  for (const name of ['anon', 'authenticated', 'service_role']) {
    assert.equal(await one(`select has_table_privilege($1,
      'internal_academic.technical_banese_creation_evidence','SELECT, INSERT, UPDATE, DELETE') value`, [name]), false);
    assert.equal(await one(`select has_function_privilege($1,
      'public.technical_banese_creation_evidence_service(uuid,uuid,jsonb)','EXECUTE') value`, [name]), name === 'service_role');
  }
  await role('authenticated');
  await assert.rejects(call(receipt), /TECHNICAL_POST_SERVICE_ONLY/);
  await role('service_role');
  await assert.rejects(call(receipt), /TECHNICAL_POST_ATTEMPT_CHANGED/);
  const claim = () => one(`select public.claim_banese_api_submission_attempt(
    $1,'production','15528','033','000004681',100,date '2027-10-15',$2) value`, [id(1), id(8)]);
  assert.equal(await claim(), true);
  await assert.rejects(claim(), /mudou antes do POST/);
  const before = await snapshot();
  assert.deepEqual(await call(), { evidence: null });
  await assert.rejects(call(receipt, id(20)), /TECHNICAL_POST_ATTEMPT_CHANGED/);
  for (const patch of [
    { request: { ...receipt.request, QuantidadeDiasBaixaDevolucao: 30 } },
    { request: { ...receipt.request, NossoNumero: '000004682' } },
    { creationResponse: { Pagador: { nome: 'teste' } } }, { pixEncodedImage: null }, { pixPayload: null },
    { pixPayload: 'inválido' }, { pixEncodedImage: 'inválida' }, { unexpected: 'x' },
  ]) await assert.rejects(call({ ...receipt, ...patch }), /TECHNICAL_POST_INVALID_EVIDENCE/);
  assert.deepEqual(await call(receipt), { stored: true });
  assert.deepEqual(await call(receipt), { stored: true });
  assert.deepEqual(await call(), { evidence: receipt });
  await assert.rejects(call({ ...receipt, creationResponse: {} }), /TECHNICAL_POST_IMMUTABLE/);
  assert.deepEqual(await snapshot(), before);
  assert.equal(await one('select count(*)::int value from public.payment_gateway_transactions'), 0);
  assert.equal(await one('select count(*)::int value from internal_academic.technical_banese_creation_evidence'), 1);
  await db.exec('update public.contas_receber set updated_at=clock_timestamp()');
  assert.deepEqual(await call(), { evidence: receipt });
  for (const sql of [
    "update public.contas_receber set status='PAGO'",
    "update public.contas_receber set gateway_submission_status='API_REGISTERED'",
    "update public.contas_receber set gateway_boleto_nosso_numero='000004682'",
    "update public.contas_receber set gateway_pix_payload='x'",
    "update public.contas_receber set gateway_settlement_channel='PIX'",
    "update public.contas_receber set valor=101",
    "update public.contas_receber set data_vencimento=data_vencimento+1",
    "update public.contas_receber set gateway_financial_terms='{}'",
    "update public.cursos set modalidade='EAD'",
    'update internal_academic.technical_manual_receivable_issuance_authorizations set claim_count=0',
    'insert into internal_proesc.obligation_links select id from public.contas_receber',
    'insert into public.payment_gateway_transactions select id from public.contas_receber',
  ]) {
    await db.exec('begin; ' + sql);
    await assert.rejects(call(), /TECHNICAL_POST_(ATTEMPT|BINDING|FINANCIAL_TERMS)_CHANGED/);
    await db.exec('rollback');
  }
  assert.deepEqual(await call(), { evidence: receipt });
  console.log('PASS — technical creation receipt, grants, immutable claim, sanitized evidence, and recovery fences');
} finally {
  await db.close();
}
