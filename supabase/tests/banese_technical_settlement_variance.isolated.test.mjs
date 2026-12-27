import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const path = process.env.PGLITE_MODULE_PATH;
const { PGlite } = await import(path ? pathToFileURL(resolve(path)).href : '@electric-sql/pglite');
const db = new PGlite();
const source = name => readFileSync(new URL(name,import.meta.url),'utf8');
const migration = name => source('../migrations/'+name+'.sql');
const one = async (sql,params=[]) => (await db.query(sql,params)).rows[0];
const id = n => '00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const ourNumber='000004690', line='04793303180064900000704690047131114730000020000', barcode='04791147300000200003303100649000000469004713';
const request = { NossoNumero:ourNumber, NumeroDocumento:id(1).slice(0,15), IdTituloEmpresa:id(1).slice(0,25),ValorNominal:200,DataVencimento:'2026-06-10' };
const terms = { nominalAmount:200,dueDate:'2026-06-10',discount:null,
  penalty:{type:'percentage',value:2,startsOn:'2026-06-11'},interest:{type:'monthly-percentage',value:2,startsOn:'2026-06-11'} };
const keys = {
  receipt: 'status origem_pagamento forma_pagamento gateway_status gateway_creation_token gateway_financial_terms gateway_financial_terms_confirmed_at gateway_submission_channel gateway_submission_status gateway_cnab_file_id gateway_boleto_agencia gateway_boleto_linha_digitavel gateway_boleto_codigo_barras gateway_pix_payload gateway_pix_encoded_image gateway_last_error gateway_payment_id gateway_boleto_nosso_numero updated_at',
  transaction:'id amount raw_payload remote_payment_id remote_status last_error synced_at bank_slip_our_number bank_slip_digitable_line bank_slip_barcode pix_payload pix_encoded_image updated_at',
};
const pick=(o,k)=>Object.fromEntries(k.split(' ').map(key=>[key,o[key]]));
const receipt=async()=> (await one('select to_jsonb(c) v from public.contas_receber c where id=$1',[id(1)])).v;
const tx=async()=> (await one('select to_jsonb(t) v from public.payment_gateway_transactions t where id=$1',[id(2)])).v;
const policy={runId:id(3),expectedAmount:206.27,minimumAmount:206.26,maximumAmount:206.27,
  evidence:{paymentEnvelopeIdentity:'MATCHED',partialPaymentAllowed:false,partialPaymentCount:0,acceptedValueType:3,situationCode:3,effectivePaymentCount:1}};
async function snapshot(paid=206.57) {
  const c=await receipt(),t=await tx();
  return {p_receivable_id:c.id,p_environment:'production',p_nosso_numero:ourNumber,p_expected_updated_at:c.updated_at,
    p_expected_status:c.status,p_expected_gateway_status:c.gateway_status,p_expected_amount:200,p_expected_due_date:c.data_vencimento,
    p_expected_convenio:'1',p_remote_status:'PAID',p_financial_terms:terms,p_confirm_api_submission:true,p_remote_paid:true,
    p_post_settlement_required:true,p_should_settle:c.status!=='PAGO',p_payment_total:paid,p_payment_date:'2026-06-27',
    p_settlement_method:'BOLETO',p_pix_payload:null,p_pix_encoded_image:null,p_remote_digitable_line:line,p_remote_barcode:barcode,
    p_transaction_snapshot:{reconciliation:{...request,CodigoSituacaoBoleto:3,NumeroLinhaDigitavel:line,NumeroCodigoBarras:barcode},
      payments:[{ValorPago:paid,DataPagamento:'2026-06-27'}],settlementMethod:'BOLETO',convenio:'1',nossoNumero:ourNumber,financialTerms:terms},
    p_expected_transactions:[pick(t,keys.transaction)],p_expected_state:pick(c,keys.receipt)};
}
const persist=(s,p=policy)=>db.query('select public.persist_banese_technical_settlement_variance($1,$2)',[s,p]);
async function rejected(sql, getArgs=async()=>[await snapshot(),policy],pattern) {
  await db.exec('begin');
  try {
    if(sql) await db.exec(sql);
    const args=await getArgs();
    await assert.rejects(persist(...args),pattern);
  } finally {await db.exec('rollback');}
  assert.equal((await receipt()).status,'PENDENTE');
}
try {
  await db.exec(source('./banese_reviewed_payment_composition.fixture.sql'));
  await db.exec(migration('20260912221000_banese_verified_banking_grace'));
  await db.exec(migration('20260827224600_persist_banese_reconciliation_atomically'));
  const hashes=(await db.query("select proname,md5(pg_get_functiondef(oid)) hash from pg_proc where proname in ('persist_banese_reconciliation_snapshot','resolve_integrated_receivable_financial_composition')")).rows;
  const existing=migration('20261115085510_banese_reviewed_payment_composition')
    .replace('daa006fc2c4909612616d2fd65ead9bb',hashes.find(x=>x.proname==='persist_banese_reconciliation_snapshot').hash)
    .replace('d104221899227e97a2e02fb39f65860a',hashes.find(x=>x.proname==='resolve_integrated_receivable_financial_composition').hash);
  await db.exec(existing);
  await db.exec(`alter table public.contas_receber add column categoria text,add column tipo_lancamento text,add column turma_id uuid,
    add column matricula_id uuid,add column manual_settlement_reversed_at timestamptz,add column regra_financeira_renegociacao_snapshot jsonb;
    create table public.banese_reconciliation_queue(receivable_id uuid primary key,modality text,environment text,state text,lease_run_id uuid,lease_until timestamptz);
    create function public.banese_reconciliation_resolve_modality(uuid,uuid,uuid) returns text language sql as $$ select 'TECNICO'::text $$;`);
  await db.exec(`
    create schema internal_finance;
    alter table public.contas_receber add column renegotiation_agreement_id uuid;
    alter table public.banese_reconciliation_queue add column last_result text, add column last_error_class text,
      add column last_checked_at timestamptz,add column updated_at timestamptz,add column issued_at timestamptz,
      add column next_check_at timestamptz,add column attempts integer default 0,add column consecutive_failures integer default 0;
    create table public.banese_reconciliation_attempts(run_id uuid,receivable_id uuid,environment text,modality text,
      result text,remote_status text,error_class text,http_status integer,duration_ms integer,created_at timestamptz default now(),
      unique(run_id,receivable_id));
    grant select,insert,update on public.banese_reconciliation_attempts to service_role;`);
  const baseline=migration('20260727061428_harden_banese_autopilot_p10_and_worker_fencing');
  await db.exec(baseline.slice(baseline.indexOf('create or replace function public.record_banese_reconciliation_attempt('),
    baseline.indexOf('create or replace function public.finish_banese_reconciliation_run(',
      baseline.indexOf('create or replace function public.record_banese_reconciliation_attempt('))));
  const observation=migration('20261212180716_banese_payment_observations');
  await db.exec(observation);
  await db.exec(migration('20261213102138_banese_technical_settlement_variance'));
  await db.exec(migration('20261227154908_banese_imported_payment_review'));
  await db.query(`insert into public.contas_receber(id,categoria,tipo_lancamento,status,valor,data_vencimento,updated_at,
    gateway_provider,gateway_environment,gateway_payment_method,gateway_status,gateway_payment_id,gateway_boleto_nosso_numero,
    gateway_boleto_convenio,gateway_boleto_linha_digitavel,gateway_boleto_codigo_barras,gateway_financial_terms,
    gateway_financial_terms_confirmed_at,gateway_submission_channel,gateway_submission_status,conta_bancaria_id)
    values($1,'MENSALIDADE','PARCELA','PENDENTE',200,'2026-06-10','2026-06-01','banese_card','production','BOLETO','PENDING',$2,$2,
    '1',$3,$4,$5,'2026-06-01','API','API_REGISTERED',$6)`,[id(1),ourNumber,line,barcode,terms,id(50)]);
  await db.query(`insert into public.payment_gateway_transactions(id,receivable_id,provider_code,environment,payment_method,
    remote_payment_id,bank_slip_our_number,bank_slip_digitable_line,bank_slip_barcode,amount,remote_status,raw_payload,updated_at)
    values($1,$2,'banese_card','production','BOLETO',$3,$3,$4,$5,200,'PENDING',$6,'2026-06-01')`,
    [id(2),id(1),ourNumber,line,barcode,{request,response:request,convenio:'1'}]);
  await db.query("insert into public.banese_reconciliation_queue values($1,'TECNICO','production','LEASED',$2,now()+interval '1 day')",[id(1),id(3)]);
  await db.exec(`grant select,update,insert on public.contas_receber,public.payment_gateway_transactions,public.banese_reconciliation_queue to service_role;
    set role service_role;
    set request.jwt.claim.role='service_role';`);
  await testImportedReview();
  const base=await snapshot();
  for(const delta of [-31,31]) await rejected('',async()=>[await snapshot((20627+delta)/100),policy],/AMOUNT_OUTSIDE_POLICY/);
  for(const patch of [{evidence:{...policy.evidence,partialPaymentCount:1}},{evidence:{...policy.evidence,paymentEnvelopeIdentity:'UNVERIFIED'}},
    {evidence:{...policy.evidence,effectivePaymentCount:2}},{expectedAmount:206.56}]) {
    await rejected('',async()=>[base,{...policy,...patch}],/PROOF_INVALID|AMOUNT_OUTSIDE_POLICY/);
  }
  for(const [target,changes] of [['reconciliation',{NossoNumero:'000000777'}],['reconciliation',{ValorNominal:1}],
    ['reconciliation',{DataVencimento:'2026-06-09'}],['payment',{Estornado:true}],['payment',{TipoMovimento:'DEVOLUCAO'}],['payment',{Status:'DEVOLVIDO'}],
    ['payment',{ValorEstorno:0.01}],['payment',{DataEstorno:'2026-06-30'}]]) {
    const s=structuredClone(base);Object.assign(target==='payment'?s.p_transaction_snapshot.payments[0]:s.p_transaction_snapshot.reconciliation,changes);
    await rejected('',async()=>[s,policy],/PAYMENT_INVALID|SCOPE_INVALID/);
  }
  for(const sql of ["update public.banese_reconciliation_queue set state='READY'",
    "update public.banese_reconciliation_queue set lease_until=now()-interval '1 second'",
    "update public.contas_receber set updated_at=updated_at+interval '1 day'","update public.payment_gateway_transactions set synced_at=now()",
    "update public.contas_receber set manual_settlement_id=gen_random_uuid()",
    "update public.contas_receber set tipo_lancamento='REMATRICULA'",
    "update public.payment_gateway_transactions set raw_payload=raw_payload||'{\"importSource\":\"BANESE_API_LEGACY_DISCOVERY\"}'",
    `insert into public.payment_gateway_transactions(id,receivable_id,provider_code) values(gen_random_uuid(),'${id(1)}','mercado_pago')`]) {
    await rejected(sql,async()=>[base,policy],/STALE|mudou durante|SCOPE_INVALID|more than one row/);
  }
  await db.exec('begin');
  await persist(await snapshot(205.97));
  assert.equal(Number((await receipt()).valor_pago),205.97);
  await db.exec('rollback');
  await persist(base);
  const paid=await receipt(),transaction=await tx();
  const marker=paid.gateway_settlement_evidence.automaticSettlementVariance;
  assert.equal(paid.status,'PAGO');assert.equal(Number(paid.valor_pago),206.57);assert.equal(paid.data_pagamento,'2026-06-27');
  assert.equal(marker.paidComponents,null);assert.equal(marker.amount,206.57);assert.equal(marker.varianceFromCalculatedExpected,.30);
  assert.deepEqual(marker,transaction.raw_payload.automaticSettlementVariance);
  assert.equal(transaction.raw_payload.paymentVarianceReview,undefined);assert.equal(paid.conta_bancaria_id,id(50));
  const composition=await one(`select * from public.resolve_integrated_receivable_financial_composition($1,200,206.57,'2026-06-10','2026-06-27',
    $2,null,null,null,null,null,null,null,null)`,[id(1),terms]);
  assert.equal(composition.composicao_status,'NAO_DISCRIMINADA_PELO_GATEWAY');
  for(const key of ['juros','multa','acrescimo','desconto']) assert.equal(composition[key],null);
  assert.equal(Number(composition.diferenca_nao_discriminada),6.57);
  await db.exec("update public.banese_reconciliation_queue set state='DONE',lease_until=null");
  await persist(base); await persist(await snapshot());
  assert.deepEqual(await receipt(),paid);
  assert.deepEqual(await tx(),transaction);
  await assert.rejects(persist(base,{...policy,runId:id(9)}),/REPLAY_CONFLICT/);
  await assert.rejects(persist(await snapshot(206.56)),/REPLAY_CONFLICT/);
  assert.equal((await one('select count(*)::integer n from public.payment_gateway_transactions')).n,1);
  console.log('PASS: scoped 30-cent policy, CAS, original amount/date, composition, provenance, contradictory evidence and replay');
} finally {await db.close();}

async function testImportedReview() {
  const record = (title, amount) => db.query(
    "select public.record_banese_payment_observation($1,$2,10,'BANK_PAYMENT_IDENTITY_REVIEW',$3,'2026-06-27',$4,206.26,206.27,206.27)",
    [id(3),id(1),title,amount]);
  const settle = (params) => db.query(
    'select public.persist_banese_reconciliation_snapshot(' + Object.keys(params).map((_,i)=>'$'+(i+1)).join(',') + ')',
    Object.values(params).map(value=>Array.isArray(value)?JSON.stringify(value):value));
  const title = {
    environment:'production',ourNumber,transactionId:id(2),transactionUpdatedAt:(await tx()).updated_at,
    receivableUpdatedAt:(await receipt()).updated_at,identityConflict:'PAYMENT_ENVELOPE_DOCUMENT_NUMBER',
  };
  await assert.rejects(record(title,206.45),/Unverified imported/);
  for(const amount of [206.27,206.45]) {
    await db.exec('begin');
    try {
      await db.exec(`update payment_gateway_transactions set raw_payload='{"importSource":"BANESE_API_LEGACY_DISCOVERY","convenio":"1"}'`);
      const reject = async (call, expected) => {
        await db.exec('savepoint fail');
        await assert.rejects(call,expected);
        await db.exec('rollback to savepoint fail');
      };
      await reject(()=>record({...title,identityConflict:'OTHER'},amount), /Invalid Banese document/);
      await reject(()=>record({...title,transactionUpdatedAt:'2001-01-01'},amount), /Concurrent Banese/);
      await reject(async()=>settle(await snapshot(amount)), /requires verified payment identity/);
      await record(title,amount);
      await record(title,amount);
      await reject(()=>record(title,amount+1), /Conflicting/);
      await db.exec("update banese_reconciliation_queue set state='READY',last_error_class=null");
      const q=await one("select state,last_error_class,attempts from banese_reconciliation_queue");
      assert.deepEqual(q,{state:'QUARANTINED',last_error_class:'BANK_PAYMENT_IDENTITY_REVIEW',attempts:1});
      assert.equal((await receipt()).valor_pago,null);
      const evidence=(await one("select payment_review_evidence from banese_reconciliation_attempts")).payment_review_evidence;
      assert.equal(evidence.amount,amount);
      assert.equal(evidence.identityConflict,title.identityConflict);
      const s=await snapshot(amount);
      s.p_transaction_snapshot.importedPaymentIdentity='DOCUMENT_REVIEWED';
      await reject(()=>settle(s),/does not match the recorded payment/);
      s.p_transaction_snapshot.paymentVarianceReview={
        receivableId:id(1),environment:'production',nossoNumero:ourNumber,amount,paymentDate:'2026-06-27',
        authority:'EXPLICIT_MANAGER_REVIEW',reason:'OFFICIAL_PAYMENT_CONFIRMED_WITH_UNITEMIZED_VARIANCE',
        reviewedAt:'2026-06-28T12:00:00.000Z',paidComponents:null,financialTerms:terms,
        identityConflict:title.identityConflict,varianceFromCalculatedExpected:Math.round((amount-206.27)*100)/100,
        varianceFromNominal:Math.round((amount-200)*100)/100,
        calculatedRange:{minimumAmount:206.26,expectedAmount:206.27,maximumAmount:206.27},
      };
      await settle(s);
      assert.equal(Number((await receipt()).valor_pago),amount);
      assert.equal((await receipt()).gateway_settlement_evidence.paymentVarianceReview.identityConflict,title.identityConflict);
    } finally { await db.exec('rollback'); }
  }
}
