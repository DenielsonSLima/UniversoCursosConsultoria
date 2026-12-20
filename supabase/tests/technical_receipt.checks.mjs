import assert from 'node:assert/strict';

// This isolated database starts at the October ledger baseline. Mirror only the
// balance projection from production migration 20261014191337 before exercising
// the receipt migrations. The cash report functions are outside this fixture.
async function installBalanceStatus(db) {
  await db.exec(`
    CREATE FUNCTION internal_financial_payments.balance_status(p_remaining bigint,p_due_date date)
    RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
      SELECT CASE WHEN p_remaining=0 THEN 'PAGO' WHEN p_due_date<current_date THEN 'VENCIDO' ELSE 'PENDENTE' END;
    $$;
    REVOKE ALL ON FUNCTION internal_financial_payments.balance_status(bigint,date)
      FROM PUBLIC,anon,authenticated,service_role;
  `);
  const patches = [
    ['preview_for_actor(uuid,text,uuid,jsonb)',
      "'status',CASE WHEN remaining=principal+discount THEN 'PAGO' ELSE 'PENDENTE' END,",
      "'status',internal_financial_payments.balance_status(remaining-principal-discount,(r->>'data_vencimento')::date),"],
    ['summary(text,uuid,jsonb)',
      "'status',p_source->>'status','hasEvents',events>0",
      `'status',CASE WHEN events>0 THEN internal_financial_payments.balance_status(
        greatest(original-reduced,0),(p_source->>'data_vencimento')::date)
        ELSE p_source->>'status' END,'hasEvents',events>0`],
    ['refresh_source(text,uuid)', 'SET status=next_status,valor_pago',
      'SET status=internal_financial_payments.balance_status(nominal-reduced,data_vencimento),valor_pago', 3],
    ['protect_source()', "ARRAY['valor','valor_base'", "ARRAY['id','valor','valor_base'"],
    ['protect_source()', "NEW.status IS DISTINCT FROM (CASE WHEN reduced=nominal THEN 'PAGO' ELSE 'PENDENTE' END)",
      "(CASE WHEN reduced=nominal THEN NEW.status='PAGO' ELSE NEW.status IN ('PENDENTE','VENCIDO') END) IS NOT TRUE"],
    ['protect_source()', 'NEW.payment_summary:=internal_financial_payments.summary(kind,NEW.id,to_jsonb(NEW));',
      `NEW.status:=internal_financial_payments.balance_status(nominal-reduced,NEW.data_vencimento);
       NEW.payment_summary:=internal_financial_payments.summary(kind,NEW.id,to_jsonb(NEW));`],
  ];
  for (const [signature, before, after, occurrences = 1] of patches) {
    const result = await db.query('SELECT pg_get_functiondef($1::regprocedure) AS src',
      ['internal_financial_payments.' + signature]);
    const src = result.rows[0].src;
    assert.equal(src.split(before).length - 1, occurrences, 'Unexpected ledger fixture for ' + signature);
    await db.exec(src.replaceAll(before, after));
  }
}

export async function runTechnicalReceiptChecks({
  db, source, id, actor, account, polo, setting, scalar, rpc, fail, proof, add,
  prepare, start, complete, preview, input,
}) {
  await installBalanceStatus(db);
  await db.exec(`
    CREATE TABLE internal_academic.technical_manual_cycle_runs(
      state text,matricula_id uuid,turma_id uuid,request_id uuid,cycle_number integer,receivable_ids uuid[]);
    ALTER TABLE public.usuarios_sistema ADD COLUMN id uuid DEFAULT gen_random_uuid();
    ALTER TABLE public.contas_receber ADD COLUMN asaas_transaction_receipt_url text,
      ADD COLUMN gateway_pix_encoded_image text;
    ALTER TABLE public.payment_gateway_transactions ADD COLUMN remote_payment_link_id text;
    ALTER TABLE public.receivable_manual_settlements
      ADD COLUMN id uuid DEFAULT gen_random_uuid(), ADD COLUMN actor_id uuid, ADD COLUMN updated_at timestamptz DEFAULT now(),
      ADD COLUMN provider_code text, ADD COLUMN environment text, ADD COLUMN remote_payment_id text, ADD COLUMN remote_payment_link_id text,
      ADD COLUMN polo_id uuid, ADD COLUMN account_id uuid, ADD COLUMN payment_date date, ADD COLUMN payment_method text,
      ADD COLUMN principal_cents bigint, ADD COLUMN received_cents bigint, ADD COLUMN interest_cents bigint DEFAULT 0,
      ADD COLUMN penalty_cents bigint DEFAULT 0, ADD COLUMN addition_cents bigint DEFAULT 0, ADD COLUMN discount_cents bigint DEFAULT 0,
      ADD COLUMN lease_token uuid, ADD COLUMN lease_expires_at timestamptz, ADD COLUMN requires_remote_cancellation boolean DEFAULT true,
      ADD COLUMN remote_canceled_at timestamptz, ADD COLUMN completed_at timestamptz, ADD COLUMN reversed_at timestamptz,
      ADD COLUMN last_error text, ADD COLUMN result jsonb DEFAULT '{}', ADD COLUMN receivable_snapshot jsonb;
    CREATE TABLE public.receivable_manual_settlement_events(
      settlement_id uuid,actor_id uuid,event_type text,details jsonb,
      CONSTRAINT receivable_manual_settlement_events_type_check CHECK(event_type IS NOT NULL));
  `);
  for (const file of [
    '20261220142544_technical_banese_printed_deadline',
    '20261220142554_technical_receipt_inspection', '20261220142559_technical_receipt_completion',
    '20261220142608_manual_technical_receipt_bank', '20261220142613_finalize_manual_technical_receipt',
    '20261220142625_review_expired_technical_receipt',
  ]) await db.exec(source(`../migrations/${file}.sql`));

  const yesterday = await scalar('SELECT (current_date - 1)::text AS value');
  const title = async (n, status='EXPIRED', native=true) => {
    const rid=await add(n,true,{gateway_status:status,categoria:'MENSALIDADE',tipo_lancamento:'REMATRICULA',
      matricula_id:id(n+5000),turma_id:id(3000), data_vencimento:yesterday,
      regra_financeira_tecnica_snapshot:{cicloManual:{requestId:id(n+6000)}}});
    await db.query(`UPDATE public.payment_gateway_transactions SET remote_status=$2,raw_payload=$3
      WHERE receivable_id=$1`,[rid,status,JSON.stringify({manualCycleIssuance:{cycleNumber:2,cycleRequestId:id(n+6000)}})]);
    if (native) await db.query(`INSERT INTO internal_academic.technical_manual_cycle_runs
      VALUES('LOCAL_CREATED',$1,$2,$3,2,ARRAY[$4::uuid])`,[id(n+5000),id(3000),id(n+6000),rid]);
    return rid;
  };
  const state = async rid => (await db.query(`SELECT r.status,r.gateway_status,t.remote_status,
    (SELECT count(*)::int FROM public.financial_payment_events WHERE source_id=r.id) AS events
    FROM public.contas_receber r JOIN public.payment_gateway_transactions t ON t.receivable_id=r.id WHERE r.id=$1`,[rid])).rows[0];
  const expired = (n,patch={})=>proof(true,n,{remoteStatus:'EXPIRED',situationCode:4,mutationAttempted:false,...patch});
  for (const [i,initial] of ['EXPIRED','PENDING'].entries()) {
    const n=501+i, rid=await title(n,initial);
    assert.equal((await preview(rid,input(rid,30000+n))).requiresRemoteCancellation,initial==='PENDING');
    const {data,lease}=await prepare(rid,30000+n,'200.00');
    assert.equal(lease.technicalTitle,true);
    if(initial==='EXPIRED') {
      assert.equal(lease.mode,'CONFIRM_ONLY');
      await fail(()=>start(data.requestId,lease.leaseToken),'SNAPSHOT_CHANGED');
    }
    for (const patch of [{strictEffectivePayments:false},{identityValidated:false},{termsValidated:false},
      {paymentsCount:1},{mutationAttempted:true},{alreadyCanceled:true},{situationCode:5},{convenio:'999'}]) {
      await fail(()=>complete(data.requestId,lease.leaseToken,expired(n,patch)),'BANK_PROOF_INVALID');
    }
    assert.equal((await state(rid)).events,0);
    const e=expired(n);
    await complete(data.requestId,lease.leaseToken,e);
    assert.equal((await complete(data.requestId,lease.leaseToken,e)).replayed,true);
    assert.deepEqual(await state(rid),{status:'PAGO',gateway_status:'EXPIRED',remote_status:'EXPIRED',events:1});
  }
  await fail(async()=>prepare(await title(507,'EXPIRED',false),30507),'EXPIRED_TITLE_REQUIRES_REVIEW');
  const locked = await title(550, 'PENDING');
  await db.query(`INSERT INTO internal_academic.technical_printed_deadlines
    (receivable_id, transaction_id, operation_id, fingerprint, previous_limit, desired_limit)
    SELECT $1, id, gen_random_uuid(), repeat('a',64), current_date, current_date+30
    FROM public.payment_gateway_transactions WHERE receivable_id=$1`, [locked]);
  for (const phase of ['INTENT', 'AMBIGUOUS', 'REVIEW']) {
    await db.query('UPDATE internal_academic.technical_printed_deadlines SET state=$1', [phase]);
    await fail(()=>prepare(locked, 30550), 'TITLE_REQUIRES_REVIEW');
    assert.equal((await state(locked)).events, 0);
  }
  const partial=await title(503);
  for(const i of [0,1]) {
    const {data,lease}=await prepare(partial,30503+i,'100.00');
    assert.equal(lease.mode,'CONFIRM_ONLY');
    const result = await complete(data.requestId,lease.leaseToken,expired(503));
    const expectedStatus = i === 0 ? 'VENCIDO' : 'PAGO';
    const remaining = i === 0 ? '100.00' : '0.00';
    assert.equal(result.preview.status, expectedStatus);
    assert.equal(result.preview.remainingAfter, remaining);
    const row = await scalar('SELECT to_jsonb(r) AS value FROM public.contas_receber r WHERE id=$1', [partial]);
    assert.equal(row.valor_pago, 100 * (i + 1));
    assert.equal(row.payment_summary.status, expectedStatus);
    assert.equal(row.payment_summary.remainingBefore, remaining);
    assert.deepEqual(await state(partial), {
      status:expectedStatus,gateway_status:'EXPIRED',remote_status:'EXPIRED',events:i+1,
    });
  }
  const active=await prepare(await title(508,'PENDING'),30508,'200.00');
  await start(active.data.requestId,active.lease.leaseToken);
  await fail(()=>complete(active.data.requestId,active.lease.leaseToken,expired(508)),'BANK_PROOF_INVALID');
  await complete(active.data.requestId,active.lease.leaseToken,proof(true,508));
  assert.equal((await state(id(508))).remote_status,'CANCELED');

  const staff=await scalar('SELECT id value FROM public.usuarios_sistema WHERE auth_user_id=$1',[actor]);
  const oldError='Boleto Banese nao pode ser baixado na situacao 4 (EXPIRED).';
  const manual=async(n,review=false,status='EXPIRED')=>{
    const rid=await title(n,status);
    const sid=id(n+20000),lease=id(n+24000);
    await db.query(`INSERT INTO public.receivable_manual_settlements
      (id,actor_id,receivable_id,state,provider_code,environment,remote_payment_id,
       polo_id,account_id,payment_date,payment_method,principal_cents,received_cents,
       lease_token,lease_expires_at,last_error,receivable_snapshot)
      SELECT $1,$2,r.id,$3,'banese_card','production',r.gateway_payment_id,r.polo_id,$4,
        '2026-01-10','PIX',20000,20000,$5,CASE WHEN $5::uuid IS NULL THEN NULL ELSE now()+interval '2 min' END,$6,
        jsonb_build_object('status',r.status,'valor_cents',20000,'polo_id',r.polo_id,'gateway_provider',r.gateway_provider,
          'gateway_environment',r.gateway_environment,'gateway_payment_method','BOLETO','gateway_payment_id',r.gateway_payment_id,
          'gateway_payment_link_id',NULL,'gateway_boleto_nosso_numero',r.gateway_boleto_nosso_numero,'gateway_status',r.gateway_status,
          'asaas_payment_id',NULL,'asaas_payment_link_id',NULL,'asaas_status',NULL,'manual_settlement_context','STANDARD')
      FROM public.contas_receber r WHERE r.id=$7`,[sid,staff,review?'REVIEW_REQUIRED':'STARTED',account,review?null:lease,review?oldError:null,rid]);
    if(review) await db.query(`INSERT INTO public.receivable_manual_settlement_events
      VALUES($1,$2,'REMOTE_CANCELLATION_FAILED',jsonb_build_object('error',$3::text))`,[sid,staff,oldError]);
    return {rid,sid,lease};
  };
  const inspect=(s,intent=null)=>rpc('inspect_manual_technical_receipt_service',[s.sid,s.lease,intent]);
  const finalize=s=>rpc('finalize_receivable_manual_settlement',[s.sid,s.lease]);
  const review=(s,at,reason)=>rpc('review_expired_technical_receipt_secure',at?[s.rid,s.sid,at,reason]:[s.rid]);
  await setting('role','service_role');
  for(const [i,status] of ['EXPIRED','PENDING','CANCELED'].entries()) {
    const n=510+i,s=await manual(n,false,status);
    const c=await inspect(s);
    assert.equal(c.mode,status==='PENDING'?'CANCEL_ALLOWED':'CONFIRM_ONLY');
    if(status==='PENDING') assert.equal((await inspect(s,c.sourceFingerprint)).started,true);
    await fail(()=>inspect(s,c.sourceFingerprint),'INTENT_DENIED');
    const e=status==='EXPIRED'?expired(n):proof(true,n,{alreadyCanceled:status==='CANCELED', mutationAttempted:status==='PENDING'});
    await db.query(`UPDATE public.receivable_manual_settlements SET state='REMOTE_CANCELED_LOCAL_PENDING',
      banese_terminal_evidence=$2,remote_canceled_at=CASE WHEN $3 THEN now() END WHERE id=$1`,
      [s.sid,JSON.stringify({...e,sourceFingerprint:c.sourceFingerprint}),status!=='EXPIRED']);
    assert.equal((await finalize(s)).baneseExpired,status==='EXPIRED');
    assert.equal((await finalize(s)).replayed,true);
    const terminal=status==='EXPIRED'?'EXPIRED':'CANCELED';
    assert.deepEqual(await state(s.rid),{status:'PAGO',gateway_status:terminal,remote_status:terminal,events:0});
    assert.equal(await scalar("SELECT count(*)::int value FROM public.receivable_manual_settlement_events WHERE settlement_id=$1 AND event_type='LOCAL_SETTLEMENT_COMPLETED'",[s.sid]),1);
  }
  const s=await manual(520,true);
  await fail(()=>prepare(s.rid,30520),'TITLE_REQUIRES_REVIEW');
  await setting('role','authenticated');
  const before=await review(s);
  assert.equal(before.status,'REVIEWABLE');
  await fail(()=>review(s,before.updatedAt,'curto'),'REASON_REQUIRED');
  await fail(()=>review(s,'2026-01-02T00:00:00Z','Revisão conferida'),'REVIEW_CHANGED');
  await setting('uid',id(999999));
  await fail(()=>review(s,before.updatedAt,'Revisão conferida'),'UNAUTHORIZED');
  await setting('uid',actor);
  assert.equal((await review(s,before.updatedAt,'Revisão conferida')).status,'CLOSED');
  assert.equal((await review(s,before.updatedAt,'Revisão conferida')).replayed,true);
  assert.equal((await review(s)).status,'NONE');
  assert.deepEqual(await state(s.rid),{status:'PENDENTE',gateway_status:'EXPIRED',remote_status:'EXPIRED',events:0});
  const uncertain=await manual(521,true);
  await db.query("UPDATE public.receivable_manual_settlements SET banese_intent_at=now() WHERE id=$1",[uncertain.sid]);
  assert.equal((await review(uncertain)).status,'BLOCKED');
  await setting("role","service_role");
  console.log('Technical receipts PASS: strict 4, confirmed 2/5, history, review CAS and no duplicate settlement.');
}
