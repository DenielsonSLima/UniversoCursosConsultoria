import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { verifyPortalCutoff } from './technical_portal_cutoff.checks.mjs';

if (!process.env.PGLITE_MODULE_PATH) throw new Error('Defina PGLITE_MODULE_PATH para executar o banco isolado.');
const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE_PATH).href);
const db = new PGlite();
const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
let stage = 'base';
try {
  await db.exec(read('./receivable_renegotiation_pglite_base.sql'));
  await db.exec(`
    alter table public.contas_receber
      add constraint contas_receber_tipo_lancamento_check check(true),
      add column gateway_provider text, add column asaas_payment_id text, add column asaas_payment_link_id text,
      add column gateway_cnab_file_id uuid, add column ead_checkout_attempt_id uuid,
      add column manual_settlement_id uuid, add column gateway_settlement_recorded_at timestamptz,
      add column gateway_environment text, add column gateway_payment_method text, add column gateway_payment_id text,
      add column gateway_submission_channel text, add column gateway_issuer_polo_id uuid,
      add column gateway_boleto_convenio text, add column gateway_boleto_agencia text,
      add column gateway_boleto_nosso_numero text, add column gateway_boleto_codigo_barras text,
      add column gateway_boleto_linha_digitavel text, add column gateway_financial_terms jsonb,
      add column gateway_financial_terms_confirmed_at timestamptz, add column gateway_last_error text,
      add column gateway_synced_at timestamptz, add column gateway_creation_token uuid,
      add column categoria text, add column origem_cronograma_id text, add column forma_pagamento text,
      add column gateway_installments integer, add column gateway_pix_payload text, add column gateway_pix_encoded_image text;
    alter table public.polos add column is_matriz boolean default true;
    alter table public.parceiros add column cpf_cnpj text default '12345678901';
    create schema internal_receivable_payments;
    create table internal_receivable_payments.attempts(receivable_id uuid, state text);
    create table public.financial_payment_events(source_kind text, source_id uuid, reversed_at timestamptz);
    create table internal_academic.technical_manual_cycle_runs(
      request_id uuid, matricula_id uuid, turma_id uuid, state text, receivable_ids uuid[], cycle_number integer);
    create table payment_gateway_transactions(
      id uuid primary key default gen_random_uuid(), receivable_id uuid, remote_status text,
      remote_payment_id text, bank_slip_our_number text, bank_slip_digitable_line text, bank_slip_barcode text,
      provider_code text, environment text, payment_method text, origin_polo_id uuid, issuer_polo_id uuid,
      updated_at timestamptz, synced_at timestamptz, last_error text, raw_payload jsonb);
    create table payment_gateway_routes(id uuid primary key, modalidade text, payment_method text, environment text,
      provider_code text, enabled boolean, credential_id uuid);
    create table payment_gateway_credentials(id uuid primary key, provider_code text, environment text, metadata jsonb);
    create table payment_gateway_issuer_config(id int, issuer_polo_id uuid, active boolean, applies_to_all_polos boolean);
    insert into payment_gateway_credentials values(gen_random_uuid(),'banese_card','production',
      '{"baneseBoletoConvenio":"12345","baneseAgencia":"123","baneseConta":"123456789"}');
    insert into payment_gateway_routes select gen_random_uuid(),'TECNICO','BOLETO','production','banese_card',true,id
      from payment_gateway_credentials;
    insert into payment_gateway_issuer_config select 1,id,true,true from polos;
    create or replace function internal_academic.receivable_operation_capabilities(p_receivable public.contas_receber)
    returns jsonb language sql stable as $sql$
      select jsonb_build_object('sourceSystem',case when p_receivable.gateway_provider is null then 'LOCAL' else 'BANESE' end,
        'canCancel',p_receivable.gateway_status='PENDING','canSettle',true,'canOpenExisting',true,
        'provenanceKind',case when exists (select 1 from public.payment_gateway_transactions t
          where t.receivable_id=p_receivable.id and t.raw_payload->>'importSource'='BANESE_API_LEGACY_DISCOVERY')
          then 'BANESE_LEGACY_IMPORTED' else 'NATIVE_ISSUED' end);
    $sql$;
  `);
  const migrations = readdirSync(new URL('../migrations/', import.meta.url));
  const migration = (suffix) => {
    const matches = migrations.filter((name) => name.endsWith('_' + suffix + '.sql'));
    assert.equal(matches.length,1,suffix);
    return matches[0];
  };
  const files = migrations.filter((name) =>
    /^20261003\d+_receivable_renegotiation_/.test(name) || name.startsWith('20260912221000_')).sort();
  for (stage of files) await db.exec(read('../migrations/' + stage));
  stage = 'scenario';
  const ids = [401,402].map((id) => '00000000-0000-0000-0000-000000000' + id);
  await db.exec(`
    alter table payment_gateway_transactions add column amount numeric;
    update contas_receber set tipo_lancamento=case when valor=100 then 'MATRICULA' else 'REMATRICULA' end,
      parcela_numero=0, gateway_status=case when valor=100 then 'EXPIRED' else 'PENDING' end,
      descricao=case when valor=100 then 'Matrícula' else 'Rematrícula' end,
      gateway_environment='production',gateway_payment_method='BOLETO',gateway_provider='banese_card',
      gateway_submission_status='API_REGISTERED',gateway_submission_channel='API',
      gateway_issuer_polo_id=polo_id,gateway_boleto_convenio='12345',gateway_boleto_agencia='123',
      gateway_boleto_nosso_numero=right(id::text,9),gateway_payment_id=right(id::text,9),
      gateway_boleto_linha_digitavel=repeat('1',47),gateway_boleto_codigo_barras=repeat('2',44),
      gateway_financial_terms='{}',gateway_financial_terms_confirmed_at=now()
      where valor in (100,200);
    update contas_receber set regra_financeira_tecnica_snapshot=regra_financeira_tecnica_snapshot ||
      jsonb_build_object('tipoLancamento',tipo_lancamento,'cicloManual',jsonb_build_object('requestId',id))
      where valor in (100,200);
    insert into internal_academic.technical_manual_cycle_runs
      select id,matricula_id,turma_id,'LOCAL_CREATED',array[id],case when valor=100 then 1 else 2 end
      from contas_receber where valor in (100,200);
    insert into payment_gateway_transactions(receivable_id,remote_status,provider_code,environment,payment_method,
      amount,remote_payment_id,bank_slip_our_number,bank_slip_digitable_line,bank_slip_barcode,
      origin_polo_id,issuer_polo_id,updated_at)
      select id,gateway_status,gateway_provider,gateway_environment,gateway_payment_method,
        valor,gateway_payment_id,gateway_boleto_nosso_numero,gateway_boleto_linha_digitavel,
        gateway_boleto_codigo_barras,polo_id,polo_id,now() from contas_receber where valor in (100,200);
  `);
  const snapshot = async () => (await db.query('select * from contas_receber order by id')).rows;
  const before = await snapshot();
  const base = (await one("select (current_date + 5)::text due")).due;
  const terms = { installmentCount: 2, firstDueDate: base };
  stage = 'portal';
  await db.exec(`
    create schema portal_private;
    create function public.current_aluno_id() returns uuid language sql stable as $fn$
      select '00000000-0000-0000-0000-000000000100'::uuid;
    $fn$;
    create function public.p2_get_aluno_financeiro_portal_secure_20260812(p_aluno_id uuid)
    returns jsonb language sql stable as $fn$
      select jsonb_build_object('rows',jsonb_agg(to_jsonb(r) || jsonb_build_object(
        'modalidade','TECNICO','financial_summary',jsonb_build_object('baseValue',r.valor,
          'totalUntilDue',r.valor,'highlightValue',r.valor,'paidValue',0,'canLateCharge',true,'interestPercent',1)
      ))) from public.contas_receber r where r.cliente_id=p_aluno_id and p_aluno_id=public.current_aluno_id();
    $fn$;
    update payment_gateway_transactions t set raw_payload=jsonb_build_object(
      'manualCycleIssuance', jsonb_build_object('cycleRequestId',r.request_id,'cycleNumber',r.cycle_number))
      from internal_academic.technical_manual_cycle_runs r where t.receivable_id=any(r.receivable_ids);
  `);
  for (const name of [
    '20261008113200_student_banese_confirmed_discount',
    '20261008113210_student_banese_financial_summary',
    '20261008113220_student_banese_financial_list',
    '20261212180753_banese_student_payment_under_review',
  ]) await db.exec(read('../migrations/' + name + '.sql'));
  for (const suffix of [
    'technical_banese_printed_deadline',
    'technical_renegotiation_eligibility',
    'technical_renegotiation_closure',
    'technical_banese_payment_window',
    'technical_student_payment_window',
  ]) {
    stage = migration(suffix);
    await db.exec(read('../migrations/' + stage));
    files.push(stage);
  }
  const student = async (id) => (await one(`select portal_aluno_financeiro_listar(current_aluno_id(),
    p_lancamento_id=>$1) result`,[id])).result.items[0];
  const restricted = (row,reason) => {
    assert.equal(row.bankDocumentRestriction,reason);
    assert.equal(row.gateway_boleto_linha_digitavel,undefined);
    assert.equal(row.gateway_boleto_codigo_barras,undefined);
    assert.equal(row.gateway_pix_payload,undefined);
    assert.equal(row.gateway_pix_encoded_image,undefined);
    assert.equal(row.gateway_invoice_url,undefined);
    assert.equal(row.gateway_payment_id,undefined);
    assert.ok(row.valueOutstanding>0);
  };
  await assert.rejects(one('select portal_aluno_financeiro_listar(gen_random_uuid())'),{code:'42501'});
  const expiredItem = await student(ids[0]);
  restricted(expiredItem,'EXPIRED');
  assert.equal(expiredItem.valueOutstanding,100);
  assert.equal((await student(ids[1])).gateway_boleto_linha_digitavel,'1'.repeat(47));
  assert.equal((await one(`select has_function_privilege('authenticated',
    'internal_academic.technical_student_payment_projection(public.contas_receber,jsonb)','EXECUTE') allowed`)).allowed,false);
  await db.exec('begin');
  await one("update public.contas_receber set gateway_status='PENDING' where id=$1 returning id",[ids[0]]);
  await one(`update public.payment_gateway_transactions set remote_status='PENDING',
    raw_payload=jsonb_build_object('response',jsonb_build_object('DataLimitePagamento',current_date-2))
    where receivable_id=$1 returning id`,[ids[0]]);
  restricted(await student(ids[0]),'LIMIT_PASSED');
  const direct = (await one(`select public.get_aluno_financeiro_portal_secure(current_aluno_id()) result`)).result;
  assert.equal(direct.rows.find((r) => r.id===ids[0]).gateway_boleto_linha_digitavel,undefined);
  await one("update public.contas_receber set gateway_status='CANCELED' where id=$1 returning id",[ids[0]]);
  restricted(await student(ids[0]),'CANCELED');
  await db.exec("update public.cursos set modalidade='EAD'");
  assert.equal((await student(ids[0])).gateway_boleto_linha_digitavel,'1'.repeat(47));
  await db.exec('rollback');
  stage='portal cutoff and action eligibility';
  await verifyPortalCutoff({db,one,ids,read,student,restricted});
  stage = 'concurrency';
  const eligibility = async () => (await one(`select internal_finance.receivable_renegotiation_eligibility(
    r,current_date) result from public.contas_receber r where r.id=$1`,[ids[1]])).result.code;
  const attempt = () => one(`insert into internal_receivable_payments.attempts
    values ($1,'STARTED') returning state`,[ids[1]]);
  const reversed = () => one(`insert into public.financial_payment_events
    values ('RECEIVABLE',$1,now()) returning source_id`,[ids[1]]);
  const rejectConflict = async (insert, action) => {
    await db.exec('begin');
    try {
      await insert();
      await assert.rejects(action(),{code:'40001'});
    } finally {
      await db.exec('rollback');
    }
  };
  await db.exec('begin');
  await attempt();
  assert.equal(await eligibility(),'OPERATION_IN_PROGRESS');
  await db.exec("update internal_receivable_payments.attempts set state='FAILED_SAFE'");
  assert.equal(await eligibility(),'ELIGIBLE');
  await reversed();
  assert.equal(await eligibility(),'OPERATION_IN_PROGRESS');
  await db.exec('rollback');
  await db.exec('begin');
  await one(`update contas_receber set gateway_last_error='Pagamento confirmado pelo Banese, em revisão financeira.'
    where id=$1 returning id`,[ids[1]]);
  assert.equal(await eligibility(),'OPERATION_IN_PROGRESS');
  await db.exec('rollback');
  await db.exec('begin');
  await one(`insert into internal_academic.technical_printed_deadlines
    (receivable_id,transaction_id,operation_id,fingerprint,previous_limit,desired_limit)
    select receivable_id,id,gen_random_uuid(),repeat('a',64),current_date,current_date+30
    from payment_gateway_transactions where receivable_id=$1 returning state`,[ids[1]]);
  assert.equal(await eligibility(),'OPERATION_IN_PROGRESS');
  await db.exec("update internal_academic.technical_printed_deadlines set state='CONFIRMED',confirmed_at=now()");
  assert.equal(await eligibility(),'ELIGIBLE');
  await db.exec('rollback');
  const candidates = (await one(`select list_receivable_renegotiation_candidate_groups_v2_secure(
    $1,null,1,20,null,null,null) result`,[before[0].polo_id])).result;
  assert.equal(candidates.groups[0].openCount,3);
  const summary = (await one('select summarize_receivable_renegotiation_selection_secure($1,null) result',[ids])).result;
  assert.equal(summary.count,2);
  stage = 'preview';
  const preview = (await one('select preview_receivable_renegotiation_secure($1,$2) result',[ids,terms])).result;
  const proposal = (await one(`select save_receivable_renegotiation_proposal_secure(
    gen_random_uuid(),$1,$2,$3,'{}',null,true,'Acordo sintético para duas taxas técnicas.') result`,
    [ids,preview.proposalFingerprint,preview.terms])).result.proposal;
  assert.deepEqual(await snapshot(),before);
  const detail = async () => (await one('select get_receivable_renegotiation_proposal_secure($1) result',
    [proposal.id])).result.proposal;
  const saved = await detail();
  assert.equal(saved.capabilities.technicalActivationV1,true);
  assert.equal(saved.capabilities.canActivate,true);
  stage = 'start';
  const start = async (confirm) => (await one(`select start_receivable_renegotiation_activation_secure(
    p_agreement_id=>$1,p_request_id=>$2,p_expected_version=>$3,p_expected_fingerprint=>$4,p_confirm=>$5,
    p_approve_custom_terms=>$6) result`,[saved.id,ids[0],saved.version,saved.proposalFingerprint,confirm,
      preview.requiresApproval])).result;
  await assert.rejects(start(false),{code:'22023'});
  await rejectConflict(attempt,() => start(true));
  assert.equal((await one('select count(*)::int n from receivable_renegotiation_activation_operations')).n,0);
  const op = (await start(true)).operationId;
  assert.equal((await start(true)).operationId,op);
  assert.equal((await detail()).capabilities.canResume,true);
  assert.deepEqual(await snapshot(),before);
  restricted(await student(ids[1]),'AGREEMENT_INACTIVE');
  stage = 'claim';
  const context = (await one('select claim_receivable_renegotiation_activation_secure($1,180) result',[op])).result;
  const expired = context.sources.find((s) => s.bankSnapshot.bankStatus==='EXPIRED');
  const active = context.sources.find((s) => s.bankSnapshot.bankStatus==='PENDING');
  const args = (s) => [op,s.receivableId,context.leaseToken,s.attemptKey];
  const mark = async (s) => (await one(
    'select mark_receivable_renegotiation_cancel_intent_secure($1,$2,$3,$4) result',args(s))).result.mode;
  const confirm = async (s, code, overrides={}) => (await one(
    'select confirm_receivable_renegotiation_source_cancel_secure($1,$2,$3,$4,$5) result',[...args(s),{
      kind:'BANESE',situationCode:code,paymentsVerified:true,paymentCount:0,identityVerified:true,
      evidenceFingerprint:'a'.repeat(64),confirmedAt:new Date().toISOString(),...overrides,
    }])).result;
  const prepare = async () => (await one('select prepare_receivable_renegotiation_replacements_secure($1,$2) result',
    [op,context.leaseToken])).result;
  stage = 'proof';
  await assert.rejects(mark(expired),{code:'PT409'});
  await assert.rejects(confirm(expired,5),{code:'PT409'});
  await assert.rejects(confirm(expired,4,{paymentCount:1}),{code:'22023'});
  await assert.rejects(confirm(expired,4,{paymentsVerified:false}),{code:'PT409'});
  await assert.rejects(confirm(expired,4,{identityVerified:false}),{code:'PT409'});
  await confirm(expired,4);
  await assert.rejects(prepare(),{code:'PT409'});
  assert.deepEqual(await snapshot(),before);
  await assert.rejects(confirm(active,5),{code:'PT409'});
  await rejectConflict(attempt,() => mark(active));
  assert.equal(await mark(active),'PUT_ALLOWED');
  assert.equal(await mark(active),'GET_ONLY');
  await rejectConflict(reversed,() => confirm(active,5));
  await confirm(active,5);
  assert.deepEqual(await snapshot(),before);
  stage = 'transfer';
  await rejectConflict(reversed,prepare);
  assert.deepEqual(await snapshot(),before);
  const result = await prepare();
  assert.equal(result.replacements.length,2);
  assert.deepEqual(await prepare(),result);
  const after = await snapshot();
  const fresh = after.filter((r) => r.tipo_lancamento==='RENEGOCIACAO');
  assert.equal(fresh.length,2);
  assert.equal(fresh.reduce((sum,r) => sum + Math.round(Number(r.valor)*100),0),saved.negotiatedCents);
  assert.ok(fresh.every((r) => r.status==='PENDENTE' && r.renegotiation_agreement_id===saved.id &&
    r.regra_financeira_renegociacao_snapshot.receiptPolicy.daysAfterDue===60));
  for (const id of ids) {
    const row = after.find((r) => r.id===id);
    assert.equal(row.status,'CANCELADO');
    assert.equal(row.gateway_status,id===ids[0]?'EXPIRED':'CANCELED');
    assert.equal(row.valor_pago,null);
    assert.equal(row.data_pagamento,null);
  }
  for (const row of before.slice(2)) assert.deepEqual(after.find((r)=>r.id===row.id),row);

  stage = 'issuance';
  await db.exec(`
    alter table payment_gateway_transactions
      add column installments integer, add column remote_customer_id text, add column remote_payment_link_id text,
      add column invoice_url text, add column bank_slip_url text, add column pix_payload text,
      add column pix_encoded_image text;
    alter table contas_receber
      add column gateway_customer_id text, add column gateway_payment_link_id text, add column gateway_invoice_url text,
      add column gateway_bank_slip_url text, add column gateway_boleto_issued_at timestamptz;
  `);
  const finish = async () => (await one('select finish_receivable_renegotiation_activation_secure($1,$2) result',
    [op,context.leaseToken])).result;
  let sequence = 0;
  for (const replacement of result.replacements) {
    await assert.rejects(finish(),{code:'PT409'});
    const intent = async () => (await one(
      'select mark_receivable_renegotiation_issuance_intent_secure($1,$2,$3,$4) result',args(replacement))).result;
    const { mode, receivable } = await intent();
    assert.equal(mode,'POST_ALLOWED');
    assert.equal((await intent()).mode,'GET_ONLY');
    const number = '90000000' + (++sequence);
    // Simula apenas a reserva e o POST do adaptador externo, sem conexão de rede.
    await one(`update contas_receber set gateway_boleto_nosso_numero=$2,gateway_submission_channel='API',
      gateway_submission_status='API_AMBIGUOUS' where id=$1 returning id`,[replacement.receivableId,number]);
    const response = { request:{ nossoNumero:number,amount:receivable.valor,dueDate:receivable.data_vencimento,
      convenio:context.runtime.convenio,agency:context.runtime.agency },response:{pixPayload:'test'} };
    const record = async () => (await one(
      'select record_receivable_renegotiation_bank_response_secure($1,$2,$3,$4,$5) result',
      [...args(replacement),response])).result;
    assert.deepEqual(await record(),{recorded:true,replayed:false});
    assert.deepEqual(await record(),{recorded:true,replayed:true});
    const proof = {
      providerCode:'banese_card',remotePaymentId:number,bankSlipOurNumber:number,remoteStatus:'PENDING',
      issuerPoloId:context.runtime.issuerPoloId,financialTerms:receivable.gateway_financial_terms,
      bankSlipDigitableLine:'1'.repeat(47),
      bankSlipBarcode:'1'.repeat(9) + String(Math.round(receivable.valor*100)).padStart(10,'0') +
        '2'.repeat(11) + number + '3'.repeat(5),pixPayload:'test',pixEncodedImage:'test',rawPayload:{},
    };
    const issue = async (payload) => one(
      'select confirm_receivable_renegotiation_replacement_issued_secure($1,$2,$3,$4,$5) result',
      [...args(replacement),payload]);
    await assert.rejects(issue({...proof,pixPayload:null}),{code:'PT409'});
    await issue(proof);
    await issue(proof);
  }
  restricted(await student(fresh[0].id),'AGREEMENT_INACTIVE');
  stage = 'finish';
  assert.equal((await finish()).state,'ACTIVE');
  assert.equal((await detail()).lifecycleStatus,'ACTIVE');
  assert.equal((await one('select count(*)::int n from payment_gateway_transactions')).n,4);
  assert.deepEqual(await one(`select state,cancel_intent_count as intents,canceled_at is null as kept
    from receivable_renegotiation_activation_sources where receivable_id=$1`,[expired.receivableId]),
    {state:'EXPIRED_CONFIRMED',intents:0,kept:true});

  const authorized = await student(fresh[0].id);
  assert.equal(authorized.bankDocumentRestriction,undefined);
  assert.equal(authorized.gateway_boleto_linha_digitavel,'1'.repeat(47));
  assert.match(authorized.chargeKind,/Renegociação/);
  console.log('PASS', files.length);
} catch (error) {
  console.error(stage, error.message, error.code, error.where, error.position, error.detail, error.hint);
  process.exitCode = 1;
} finally {
  await db.close();
}
