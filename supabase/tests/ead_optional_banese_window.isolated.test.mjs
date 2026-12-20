import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {loadEadExpirationTestSetup} from './ead_checkout_expiration_test_setup.mjs';

// Isolated PostgreSQL/WASM only. Synthetic checkout, no bank or network.
const path=process.env.PGLITE_MODULE_PATH;
const pkg=path?pathToFileURL(resolve(path)).href:'@electric-sql/pglite';
const {PGlite}=await import(pkg);
const {pgcrypto}=await import(path?new URL('./contrib/pgcrypto.js',pkg).href:'@electric-sql/pglite/contrib/pgcrypto');
const db=new PGlite({extensions:{pgcrypto}});
const source=name=>readFileSync(new URL(`../migrations/${name}.sql`,import.meta.url),'utf8');
const partial=(name,start,end)=>{
  const sql=source(name);
  const i=sql.indexOf(start),j=sql.indexOf(end,i+1);
  assert.ok(i>=0&&j>i,name);
  return sql.slice(i,j);
};
const scalar=async(sql,args=[])=>(await db.query(sql,args)).rows[0].value;
const scenario=async test=>{
  await db.exec('begin');
  try{await test();}finally{await db.exec('rollback');}
};
const refusal=async fn=>{
  await db.exec('savepoint denied');
  await assert.rejects(fn,e=>e.code==='PT409');
  await db.exec('rollback to savepoint denied');
};
const fakeDay=iso=>db.exec(`create or replace function internal_contas.ead_expiration_today(p_instant timestamptz default now())
  returns date language sql stable set search_path='' as $$select date '${iso}'$$`);
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const turma='00000000-0000-0000-0000-000000000022';
const polo='00000000-0000-0000-0000-000000000001';
const due='2026-12-23';
const bankLimit='2027-01-22';
const request=(requestId=101,date=due,n=1)=>scalar(`select public.ead_prepare_checkout_attempt(
  $1,$2,$3,'banese_card','production','BOLETO',99.90,$4,'Curso QA',null,null) value`,[id(n),turma,id(requestId),date]);
const issue=async(n=1,date=due)=>{
  await db.query("insert into public.parceiros(id,nome,tipo) values($1,'Aluno QA','ALUNO')",[id(n)]);
  const a=await request(n+100,date,n);
  assert.equal(a.action,'CREATE');
  await scalar('select public.ead_validate_checkout_attempt_for_issuance($1,$2,$3) value',
    [a.attemptId,a.receivableId,a.creationToken]);
  const line='0479'+'0'.repeat(43),bar='0479'+'0'.repeat(40),number=String(n).padStart(9,'0');
  await db.query(`update public.contas_receber set gateway_status='PENDING',gateway_creation_token=null,
    gateway_payment_id=$2,gateway_boleto_nosso_numero=$2,gateway_boleto_convenio='1',gateway_boleto_agencia='001',
    gateway_boleto_linha_digitavel=$3,gateway_boleto_codigo_barras=$4,gateway_submission_channel='API',
    gateway_submission_status='API_REGISTERED',gateway_financial_terms=$5,gateway_financial_terms_confirmed_at=now(),
    updated_at=now()
    where id=$1`,[a.receivableId,number,line,bar,{nominalAmount:99.9,dueDate:date,discount:null,penalty:null,interest:null}]);
  await db.query('update public.inscricoes_online set gateway_payment_id=$2 where id=$1',[a.inscricaoId,number]);
  const tx=await scalar(`insert into public.payment_gateway_transactions(receivable_id,inscricao_online_id,provider_code,
    environment,remote_payment_id,remote_status,payment_method,bank_slip_our_number,bank_slip_digitable_line,
    bank_slip_barcode,amount,raw_payload)
    values($1,$2,'banese_card','production',$3,'PENDING','BOLETO',$3,$4,$5,99.9,$6) returning id value`,
  [a.receivableId,a.inscricaoId,number,line,bar,{request:{QuantidadeDiasBaixaDevolucao:30},
    reconciliation:{DataLimitePagamento:bankLimit}}]);
  await db.query("insert into public.banese_reconciliation_queue(receivable_id,state,next_check_at) values($1,'READY',now())",[a.receivableId]);
  await scalar('select public.ead_bind_checkout_attempt($1,$2,$3,$4) value',[a.attemptId,a.receivableId,tx,a.inscricaoId]);
  return a;
};
const student=async(n=1)=>(await scalar('select public.ead_get_student_checkout_states($1) value',[id(n)]))[0];
const visible=rid=>scalar(`select internal_contas.ead_checkout_receivable_presentation(c) value
  from public.contas_receber c where c.id=$1`,[rid]);
const doc=rid=>scalar('select public.technical_banese_document_windows(array[$1::uuid])->($1::uuid)::text value',[rid]);
const card=rid=>scalar(`select internal_academic.technical_student_payment_projection(c,
  '{"status":"PENDENTE","gateway_pix_payload":"fixture","gateway_boleto_linha_digitavel":"fixture"}') value
  from public.contas_receber c where c.id=$1`,[rid]);
const claim=(lane='ACTION')=>scalar('select public.claim_banese_ead_checkout_expiration($1) value',[lane]);
const start=c=>scalar('select public.start_banese_ead_checkout_expiration_mutation($1,$2,$3,$4) value',
  [c.jobId,c.leaseToken,bankLimit,'a'.repeat(64)]);
const finish=(c,remote='CANCELED',code=5,count=0)=>scalar(`select public.finish_banese_ead_checkout_expiration(
  $1,$2,'CANCELED',$3,$4,$5,$6,null,$7) value`,[c.jobId,c.leaseToken,remote,code,count,'a'.repeat(64),bankLimit]);

try {
  await loadEadExpirationTestSetup(db);
  await db.exec(source('20261005015530_ead_checkout_expiration_release_gate'));
  await db.exec(source('20261005020051_release_ead_checkout_lifecycle'));
  await db.exec(source('20261005022413_cache_optional_ead_expiration_eligibility'));
  await db.exec(partial('20261005023342_preserve_ead_expiration_review_recovery','do $recovery$','do $schedule$'));
  await db.exec(source('20261105230100_allow_manager_ead_private_course_checkout'));
  await db.exec(partial('20261124001601_project_ead_optional_checkout_receivables','CREATE FUNCTION','-- Enrich'));
  await db.exec(partial('20261129220000_mercado_pago_orders_checkout','do $function$','create table public.mercado_pago_card_attempts'));
  await db.exec(`alter table public.payment_gateway_transactions add column raw_payload jsonb;
    create table public.payment_gateway_runtime_config(id boolean,enabled boolean,active_environment text);
    create table public.payment_gateway_routes(environment text,enabled boolean,modalidade text,provider_code text,payment_method text);
    create table public.mercado_pago_card_attempts(receivable_id uuid,environment text,state text,order_id text);
    create function internal_academic.technical_deadline_worker() returns void language sql as $$select$$;
    create function internal_academic.technical_banese_window(r public.contas_receber)
      returns jsonb language sql as $$select '{}'::jsonb$$;
    update test_caixa.access_state set role_name='service_role';
    update public.banese_ead_checkout_expiration_config set enabled=true,verified_local_holidays='{}',
      verified_polo_ids=array['${polo}'::uuid] where environment='production';`);
  await db.exec(partial('20261220142652_technical_banese_payment_window',
    'create function public.technical_banese_document_windows','-- Keep all origin'));
  await db.exec(partial('20261220142708_technical_student_payment_window',
    'create function internal_academic.technical_student_payment_projection','-- Aplique'));
  const a=await issue();
  const rid=a.receivableId;
  await scenario(async()=>{
    await fakeDay('2026-12-24');
    assert.equal((await request()).action,'AWAITING_CONFIRMATION');
    assert.equal((await student()).canPay,false);
    assert.equal(await visible(rid),'AWAITING_BANK_VERIFICATION');
    await fakeDay('2026-12-30');
    assert.equal((await claim()).claimed,true,'Before migration the worker can cancel on D+7');
  });
  const access=()=>scalar(`select jsonb_object_agg(oid::text,proacl) value from pg_proc
    where proname in ('ead_prepare_checkout_attempt','ead_get_student_checkout_states','technical_banese_document_windows',
      'claim_banese_ead_checkout_expiration','start_banese_ead_checkout_expiration_mutation')`);
  const before=await access();
  for(const file of ['20261220154311_ead_optional_banese_payment_window',
    '20261220154316_ead_due_plus_seven_expiration','20261220154321_ead_optional_document_guard']){
    await db.exec(source(file));
  }
  assert.deepEqual(await access(),before,'Existing function identities and ACLs preserved');
  assert.equal(await scalar(`select has_function_privilege('authenticated',
    'internal_contas.ead_banese_window(public.contas_receber)','execute') value`),false);
  assert.equal(await scalar(`select internal_contas.ead_expiration_today('2026-12-31T02:59:59.999Z')::text value`),'2026-12-30');
  assert.equal(await scalar(`select internal_contas.ead_expiration_today('2026-12-31T03:00:00Z')::text value`),'2026-12-31');
  await scenario(async()=>{
    for(const observed of ['2026-12-23','2026-12-24','2026-12-30']){
      await fakeDay(observed);
      assert.equal((await student()).canPay,true);
      assert.equal((await request()).action,'REUSE');
      assert.equal((await request(202)).receivableId,rid);
      assert.equal(await visible(rid),'PENDING');
      assert.deepEqual(await doc(rid),{policy:'EAD',lastPaymentDate:'2026-12-30'});
      assert.equal((await card(rid)).gateway_pix_payload,'fixture');
      assert.equal((await claim()).claimed,false);
    }
    await fakeDay('2026-12-31');
    assert.equal((await student()).canPay,false);
    assert.equal((await student()).canRebuy,false);
    assert.equal((await request(203)).action,'AWAITING_CONFIRMATION');
    assert.equal(await visible(rid),'AWAITING_BANK_VERIFICATION');
    assert.equal((await doc(rid)).reason,'LIMIT_PASSED');
    const hidden=await card(rid);
    assert.equal(hidden.bankDocumentRestriction,'LIMIT_PASSED');
    assert.equal(hidden.gateway_pix_payload,undefined);
    assert.equal(hidden.gateway_boleto_linha_digitavel,undefined);
    assert.equal(hidden.status,'PENDENTE');
    const c=await claim();
    assert.equal(c.mode,'CANCEL');
    assert.equal(c.expirationPolicy,'EAD_DUE_PLUS_7');
    assert.equal(c.firstExpirationDay,'2026-12-31');
    assert.equal((await claim()).claimed,false);
    await fakeDay('2026-12-30');
    await refusal(()=>start(c));
    await fakeDay('2026-12-31');
    assert.equal(await start(c),true);
    await refusal(()=>start(c));
    await refusal(()=>finish(c,'CANCELED',5,1));
    assert.equal((await finish(c)).state,'DONE');
    assert.equal((await student()).canRebuy,true);
    assert.equal((await request(204,'2027-01-08')).action,'CREATE');
  });
  await scenario(async()=>{
    await fakeDay('2026-12-29');
    await db.query("update public.contas_receber set status='VENCIDO' where id=$1",[rid]);
    assert.equal((await student()).canPay,true);
    for(const [payload,expected] of [
      [{reconciliation:{DataLimitePagamento:'2026-12-29'}},null],
      [{response:{DataLimitePagamento:'2026-12-28T23:59:59-03:00'}},'LIMIT_PASSED'],
      [{reconciliation:{quantidadeDiasBaixaDevolucao:5}},'LIMIT_PASSED'],
      [{request:{QuantidadeDiasBaixaDevolucao:7}},null],
      [{response:{DataLimitePagamento:'2026-02-30'}},'REVIEW'],
      [{response:{DataLimitePagamento:'2026-12-19'}},'REVIEW'],
      [{},'REVIEW']
    ]){
      await db.query('update public.payment_gateway_transactions set raw_payload=$2 where receivable_id=$1',[rid,payload]);
      assert.equal((await doc(rid)).reason??null,expected);
      assert.equal((await student()).canPay,!expected);
      assert.equal((await request()).action,expected?'AWAITING_CONFIRMATION':'REUSE');
    }
  });
  await scenario(async()=>{
    await fakeDay('2026-12-30');
    await db.query("update public.payment_gateway_transactions set remote_status='PAID' where receivable_id=$1",[rid]);
    assert.equal((await student()).canPay,false);
    assert.equal((await request()).action,'AWAITING_CONFIRMATION');
    await fakeDay('2027-01-01');
    assert.equal((await claim()).claimed,false);
    assert.equal((await student()).canRebuy,false);
  });
  await scenario(async()=>{
    await fakeDay('2026-12-31');
    await db.query("update public.matriculas set status='ATIVO' where id=$1",[a.matriculaId]);
    assert.deepEqual(await doc(rid),{},'Existing academic obligation is outside the optional rule');
    assert.equal((await claim()).claimed,false);
    assert.equal((await request()).action,'ALREADY_PAID');
  });
  await scenario(async()=>{
    // A lease created by the former worker must not authorize an early
    // cancellation after deployment. A retry must use the revised date.
    await fakeDay('2026-12-31');
    const original=await claim();
    await db.query("update public.banese_ead_checkout_expiration_jobs set first_expiration_day='2026-12-30' where id=$1",
      [original.jobId]);
    await fakeDay('2026-12-30');
    await refusal(()=>start(original));
    await db.query("update public.banese_ead_checkout_expiration_jobs set lease_until=now()-interval '1 second' where id=$1",
      [original.jobId]);
    assert.equal((await claim()).claimed,false);
    await fakeDay('2026-12-31');
    const retry=await claim();
    assert.equal(retry.jobId,original.jobId);
    assert.equal(retry.firstExpirationDay,'2026-12-31');
    assert.equal(await start(retry),true);
  });
  await scenario(async()=>{
    await fakeDay('2026-12-31');
    await db.query("update public.contas_receber set gateway_status='EXPIRED' where id=$1",[rid]);
    await db.query("update public.payment_gateway_transactions set remote_status='EXPIRED' where receivable_id=$1",[rid]);
    assert.equal((await doc(rid)).reason,'EXPIRED');
    assert.equal((await student()).canRebuy,false);
    const c=await claim();
    assert.equal(c.mode,'VERIFY');
    await refusal(()=>start(c));
    await refusal(()=>finish(c,'EXPIRED',4,1));
    assert.equal((await finish(c,'EXPIRED',4)).state,'DONE');
    assert.equal((await student()).canRebuy,true);
    await db.query("update public.banese_ead_checkout_expiration_jobs set next_attempt_at=now() where id=$1",[c.jobId]);
    await db.exec('update public.banese_ead_checkout_expiration_config set enabled=false');
    await fakeDay('2027-01-01');
    const late=await claim('OBSERVE');
    assert.equal(late.mode,'OBSERVE');
    const recover=amount=>scalar('select public.recover_banese_ead_checkout_payment($1,$2,$3) value',
      [late.jobId,late.leaseToken,{paymentCount:1,paymentDate:'2026-12-30',totalAmountCents:amount,
        lastPaymentDate:bankLimit,settlementMethod:'BOLETO',evidenceFingerprint:'b'.repeat(64),expectedSnapshot:late.snapshot}]);
    await db.exec('savepoint late_payment');
    assert.equal((await recover(10010)).state,'REVIEW_REQUIRED');
    assert.equal((await student()).canRebuy,false);
    assert.equal((await request(205,'2027-01-09')).action,'REVIEW');
    await db.exec('rollback to savepoint late_payment');
    assert.equal((await recover(9990)).paid,true);
    assert.equal((await recover(9990)).paid,true);
    assert.equal((await request(205,'2027-01-09')).action,'ALREADY_PAID');
    assert.equal((await student()).canRebuy,false);
    assert.equal(await scalar('select count(*)::int value from public.ead_checkout_attempts'),1);
  });
  await scenario(async()=>{
    // A different enrollment crosses the year with its original issue date and
    // no verified banking holiday list. Keep the operator and polo checks.
    await db.query("update public.matriculas set status='ATIVO' where id=$1",[a.matriculaId]);
    const next=await issue(2,'2026-12-28');
    await db.exec('update public.banese_ead_checkout_expiration_config set verified_local_holidays=null');
    await fakeDay('2027-01-04');
    assert.equal((await student(2)).canPay,true);
    assert.equal((await doc(next.receivableId)).lastPaymentDate,'2027-01-04');
    assert.equal((await claim()).claimed,false);
    await fakeDay('2027-01-05');
    await db.exec('update public.banese_ead_checkout_expiration_config set enabled=false');
    assert.equal((await claim()).claimed,false);
    await db.exec("update public.banese_ead_checkout_expiration_config set enabled=true,verified_polo_ids='{}'");
    assert.equal((await claim()).claimed,false);
    await db.query("update public.banese_ead_checkout_expiration_config set verified_polo_ids=array[$1::uuid]",[polo]);
    const c=await claim();
    assert.equal(c.receivableId,next.receivableId);
    assert.equal(c.firstExpirationDay,'2027-01-05');
    assert.equal(c.mode,'CANCEL');
    assert.deepEqual(c.verifiedLocalHolidays,[]);
    await db.exec('update public.banese_ead_checkout_expiration_config set enabled=false');
    await refusal(()=>start(c));
    await db.exec('update public.banese_ead_checkout_expiration_config set enabled=true');
    assert.equal(await start(c),true);
    await db.exec('update public.banese_ead_checkout_expiration_config set enabled=false');
    await db.query("update public.banese_ead_checkout_expiration_jobs set lease_until=now()-interval '1 second' where id=$1",[c.jobId]);
    const recovered=await claim();
    assert.equal(recovered.mode,'VERIFY','A prior PUT is never retried');
    await refusal(()=>start(recovered));
    assert.equal((await finish(recovered)).state,'DONE');
  });
  console.log('PASS: old D+1 block, same title through D+7, private documents, D+8 claim, identity, cancellation proof and rebuy.');
  console.log('PASS: earlier limits, 2027, disabled/polo gates, situation 4, GET-only recovery, review and late settlement.');
} catch(error) {
  console.error(error.message,error.where?.slice(-500),error.stack?.split('\n').slice(1,4));
  process.exitCode=1;
} finally {await db.close();}
