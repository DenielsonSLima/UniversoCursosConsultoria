import assert from 'node:assert/strict';

const cutoff = 'TECHNICAL_60_DAYS_PASSED';

export async function verifyPortalCutoff({ db, one, ids, read, student, restricted }) {
  const [expired, pending] = ids;
  const today = "(now() at time zone 'America/Maceio')::date";
  const inspection = read('../migrations/20261220142554_technical_receipt_inspection.sql');
  const end = inspection.indexOf('-- Both entry points');
  assert.ok(end > 0);
  await db.exec(inspection.slice(0, end) + 'commit;');
  // A janela EAD é exercitada em sua suíte. Aqui simule só a fronteira da composição.
  await db.exec(`
    create schema internal_contas;
    create function internal_contas.ead_banese_window(r public.contas_receber)
    returns jsonb language sql stable as $$
      select case when exists(select 1 from public.cursos where modalidade='EAD')
        then '{"policy":"EAD","reason":"LIMIT_PASSED"}' else '{}' end::jsonb;
    $$;`);
  await db.exec(read('../migrations/20261220154321_ead_optional_document_guard.sql'));
  await db.exec(read('../migrations/20261220154325_technical_banese_portal_cutoff.sql'));
  const view = (id) => one(`select r.status, r.gateway_status, r.valor_pago,
    internal_academic.technical_banese_window(r) win,
    internal_academic.receivable_operation_capabilities(r) caps,
    internal_finance.receivable_renegotiation_eligibility(r,null) eligibility
    from public.contas_receber r where r.id=$1`, [id]);
  const scenario = async (run) => {
    await db.exec('begin');
    try { await run(); } finally { await db.exec('rollback'); }
  };
  const age = async (id, days) => db.query(
    `update public.contas_receber set data_vencimento=${today}-$2::int where id=$1`, [id, days]);
  const setLimit = async (days) => db.query(`update public.payment_gateway_transactions t
    set raw_payload=raw_payload||jsonb_build_object('reconciliation',
      jsonb_build_object('DataLimitePagamento',r.data_vencimento+$2::int))
    from public.contas_receber r where r.id=$1 and t.receivable_id=r.id`, [pending, days]);
  const imported = async () => {
    await db.query(`update public.contas_receber set tipo_lancamento='PARCELA',parcela_numero=2,
      regra_financeira_tecnica_snapshot=jsonb_set(regra_financeira_tecnica_snapshot,
        '{tipoLancamento}',to_jsonb('MENSALIDADE'::text)) where id=$1`, [pending]);
    await db.query(`update public.payment_gateway_transactions
      set raw_payload='{"importSource":"BANESE_API_LEGACY_DISCOVERY"}' where receivable_id=$1`, [pending]);
  };
  assert.equal((await one(`select has_function_privilege('authenticated',
    'internal_academic.receivable_window_capabilities(public.contas_receber)','EXECUTE') allowed`)).allowed,false);
  for (const [elapsed, limit, expected] of [
    [59,60,null], [60,60,null], [61,60,cutoff], [60,75,null], [61,75,cutoff], [61,null,cutoff],
    [30,30,null], [31,30,'LIMIT_PASSED'], [60,30,'LIMIT_PASSED'], [60,null,null],
  ]) {
    await scenario(async () => {
      await age(pending,elapsed);
      if (limit!==null) await setLimit(limit);
      const { caps, win, status, gateway_status, valor_pago }=await view(pending);
      assert.equal(win.reason??null,expected,`D+${elapsed}, banco D+${limit}`);
      if (limit===75) {
        const dates=await one(`select (data_vencimento+60)::text portal,(data_vencimento+75)::text bank
          from public.contas_receber where id=$1`,[pending]);
        assert.equal(win.lastPaymentDate,dates.portal);
        assert.equal(win.bankLastPaymentDate,dates.bank);
      }
      if (limit===null) assert.equal(win.lastPaymentDate,undefined);
      assert.equal(caps.canOpenExisting,!expected);
      assert.equal(caps.canSettle,true);
      assert.equal(caps.canCancel,true);
      assert.equal(status,'PENDENTE');
      assert.equal(gateway_status,'PENDING');
      assert.equal(valor_pago,null);
      if (expected) {
        assert.equal(caps.canRenegotiate,true);
        restricted(await student(pending),expected);
      }
    });
  }
  await scenario(async () => {
    await age(expired,61);
    const {caps, gateway_status}=await view(expired);
    assert.equal(caps.bankDocumentRestriction,cutoff);
    assert.equal(gateway_status,'EXPIRED');
    assert.equal(caps.canCancel,false);
    assert.equal(caps.canSettle,true);
    assert.equal(caps.canRenegotiate,true);
    await db.query("update public.contas_receber set gateway_status='CANCELED' where id=$1",[expired]);
    assert.equal((await view(expired)).win.reason,'CANCELED');
  });
  await scenario(async () => {
    await age(pending,61);
    await setLimit(30);
    await db.query(`insert into internal_academic.technical_printed_deadlines
        (receivable_id,transaction_id,operation_id,fingerprint,previous_limit,desired_limit)
      select receivable_id,id,gen_random_uuid(),repeat('b',64),current_date-31,current_date-1
      from public.payment_gateway_transactions where receivable_id=$1`,[pending]);
    const {win,caps}=await view(pending);
    assert.equal(win.reason,'REVIEW');
    assert.equal(caps.canCancel,false);
    assert.equal(caps.canSettle,false);
    assert.equal(caps.canRenegotiate,false);
  });
  await scenario(async () => {
    await imported();
    for (const days of [15,...Array.from({length:25},(_,i)=>70+Math.round(i*153/24))]) {
      await age(pending,days);
      const {caps,win,eligibility,status,gateway_status}=await view(pending);
      assert.equal(win.reason??null,days>60?cutoff:null);
      assert.equal(caps.canOpenExisting,days<=60);
      assert.equal(caps.bankDocumentReviewOnly,days>60?true:undefined);
      assert.equal(caps.canSettle,days<=60);
      assert.equal(caps.canRenegotiate,days>60?false:undefined);
      assert.equal(eligibility.eligible,false);
      assert.equal(eligibility.code,'UNSUPPORTED_SOURCE');
      assert.equal(status,'PENDENTE');
      assert.equal(gateway_status,'PENDING');
    }
    restricted(await student(pending),cutoff);
    await assert.rejects(one('select preview_receivable_renegotiation_secure($1,$2) result',
      [[pending],{installmentCount:2,firstDueDate:'2030-06-01'}]),
      {code:'23514', message:'RENEGOTIATION_UNSUPPORTED_SOURCE'});
  });
  await scenario(async () => {
    await age(pending,90);
    await db.exec("update public.cursos set modalidade='EAD'");
    const {caps,win}=await view(pending);
    assert.deepEqual(win,{});
    assert.equal(caps.pastDue,undefined);
    assert.equal(caps.bankDocumentRestriction,'LIMIT_PASSED');
    assert.equal(caps.canOpenExisting,false);
    assert.equal(caps.canRenegotiate,false);
    restricted(await student(pending),'LIMIT_PASSED');
  });
  console.log('PASS: técnico D+60 / D+61, 25 situações importadas, prazos menores, revisão, baixa e acordo.');
}
