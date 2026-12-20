import assert from 'node:assert/strict';

// Exercise the original projection definitions plus the actual migrations.
// External domains outside this fixture (permissions, local waivers) stay fixed.
export async function verifyProjection({ db, id, one, source, confirmed }) {
  await db.exec(`
    alter table public.contas_receber add origem_pagamento text, add descricao text;
    alter table public.payment_gateway_transactions add synced_at timestamptz;
    alter table public.matriculas add status text default 'ATIVO';
    alter table internal_academic.technical_manual_cycle_runs add item_count integer default 1,
      add first_due_date date default current_date+10, add total_amount numeric default 100;
    alter table public.receivable_manual_settlements add id uuid, add reversed_at timestamptz,
      add received_cents bigint, add payment_date date;
    alter table public.financial_payment_events add payment_cents bigint, add reversed_at timestamptz;
    create table public.receivable_renegotiation_agreements(id uuid, matricula_id uuid,
      polo_id uuid, aluno_id uuid, lifecycle_status text);
    create table public.receivable_renegotiation_activation_sources(receivable_id uuid, transaction_id uuid,
      cancellation_evidence_fingerprint text, state text, canceled_at timestamptz, operation_id uuid);
    create table public.receivable_renegotiation_activation_operations(id uuid,state text);
    create table public.matriculas_tecnicas_financeiro_config(matricula_id uuid);
    insert into public.matriculas_tecnicas_financeiro_config values ('${id(3)}');
    create table internal_academic.technical_imported_cycle_facts(matricula_id uuid, cycle_number integer);
    create table internal_academic.technical_external_cycle_coverage(matricula_id uuid, scope text);
    create schema internal_financial_correction;
    create function internal_academic.is_manual_technical_enrollment(uuid) returns boolean language sql as 'select true';
    create function internal_academic.technical_imported_cycle_has_conflict(uuid) returns boolean language sql as 'select false';
    create function internal_academic.receivable_trancamento_cancellation(public.contas_receber)
      returns jsonb language sql as 'select null::jsonb';
    create function internal_academic.receivable_operation_capabilities(p_receivable public.contas_receber)
      returns jsonb language sql stable as $$ select '{"sourceSystem":"BANESE","canSettle":true,
        "canOpenExisting":true,"canEmit":false,"canCancel":true}'::jsonb $$;
    update public.payment_gateway_transactions set raw_payload=jsonb_set(raw_payload,
      '{manualCycleIssuance,cycleNumber}', '1');
  `);
  for (const fn of ['internal_academic.manual_cycle_has_local_intent',
    'internal_academic.manual_cycle_local_receivable_complete',
    'internal_academic.technical_manual_banese_receivable_paid_issued',
    'internal_financial_correction.local_waiver_complete']) {
    await db.exec(`create function ${fn}(public.contas_receber) returns boolean language sql as 'select false'`);
  }
  for (const [file, fn] of [
    ['20261001023050_restore_receivable_cycle_presentation_dependency.sql', 'receivable_cycle_presentation'],
    ['20261027151020_manual_cycle_manager_choice.sql', 'manual_cycle_manager_options'],
    ['20261027151020_manual_cycle_manager_choice.sql', 'technical_manual_cycle_manager_state'],
    ['20261027175524_scoped_manual_cycle_progress.sql', 'manual_cycle_issuance_snapshot'],
  ]) {
    const sql = source(file);
    const start = sql.search(new RegExp('create (?:or replace )?function internal_academic[.]' + fn + '[(]', 'i'));
    const end = sql.indexOf('$function$', sql.indexOf('$function$', start) + 10);
    assert.ok(start >= 0 && end > start, fn);
    await db.exec(sql.slice(start, end + 10) + ';');
  }
  await db.exec(source('20261220142652_technical_banese_payment_window.sql'));
  await db.exec(source('20261220142657_technical_banese_issued_history.sql'));
  const window = () => one(`select public.technical_banese_document_windows(array[id])->id::text value from public.contas_receber`);
  const display = () => one(`select internal_academic.receivable_cycle_presentation(r) ||
    jsonb_build_object('operation_capabilities',internal_academic.receivable_operation_capabilities(r))
    value from public.contas_receber r`);
  const cycle = () => one(`select internal_academic.manual_cycle_issuance_snapshot('${id(3)}',1)->'ciclo' value`);
  const mode = () => one(`select internal_academic.manual_cycle_manager_options('${id(3)}','{}')#>>'{opcoes,0,acao}' value`);
  const scenario = async (sql, check) => {
    await db.exec('begin');
    try {
      await db.exec(sql);
      await check();
    } finally {
      await db.exec('rollback');
    }
  };
  assert.equal((await window()).lastPaymentDate, confirmed.desired_limit);
  assert.equal(await one("select has_function_privilege('authenticated','public.technical_banese_document_windows(uuid[])','EXECUTE') value"), false);
  await scenario("update internal_academic.technical_printed_deadlines set state='AMBIGUOUS', confirmed_at=null", async () => {
    assert.equal((await window()).reason, 'REVIEW');
    const caps = (await display()).operation_capabilities;
    assert.equal(caps.canOpenExisting, false);
    assert.equal(caps.canCancel, false);
    assert.equal(caps.canSettle, false);
  });
  await scenario('update public.payment_gateway_transactions set synced_at=clock_timestamp()', async () => {
    assert.equal((await window()).reason, 'REVIEW');
  });
  await scenario("update public.cursos set modalidade='EAD'", async () => assert.deepEqual(await window(), {}));
  await scenario(`insert into public.receivable_renegotiation_activation_operations values ('${id(22)}','CANCELING_SOURCES');
    insert into public.receivable_renegotiation_activation_sources(receivable_id,operation_id)
      values ('${id(1)}','${id(22)}')`, async () => {
    assert.equal((await window()).reason, 'AGREEMENT_INACTIVE');
    assert.equal((await display()).operation_capabilities.canSettle, false);
  });
  await scenario(`update public.contas_receber set tipo_lancamento='RENEGOCIACAO',gateway_status='CREATING',
      renegotiation_agreement_id='${id(11)}'`, async () => {
    assert.equal((await window()).reason, 'AGREEMENT_INACTIVE');
    assert.equal((await display()).operation_capabilities.canSettle, false);
    await db.exec(`insert into public.receivable_renegotiation_agreements select renegotiation_agreement_id,
      matricula_id,polo_id,cliente_id,'ACTIVE' from public.contas_receber;
      update public.contas_receber set gateway_status='PENDING'`);
    assert.equal((await window()).reason, undefined);
  });
  await db.exec('delete from internal_academic.technical_printed_deadlines');
  assert.equal((await window()).lastPaymentDate, confirmed.previous_limit);
  await db.exec(`update public.contas_receber set data_vencimento=current_date-40;
    update public.contas_receber r set gateway_financial_terms=internal_academic.technical_manual_banese_expected_terms(r);
    update public.payment_gateway_transactions set raw_payload=jsonb_set(raw_payload,
      '{reconciliation,DataLimitePagamento}', to_jsonb(current_date-10))`);
  assert.equal((await window()).reason, 'LIMIT_PASSED');
  assert.equal((await display()).operation_capabilities.canOpenExisting, false);
  await db.exec(`update public.contas_receber set gateway_status='EXPIRED';
    update public.payment_gateway_transactions set remote_status='EXPIRED',raw_payload=jsonb_set(raw_payload,
      '{reconciliation,CodigoSituacaoBoleto}', '4')`);
  const expired = await display();
  assert.equal(expired.emissao_ciclo_status, 'EMITIDO');
  assert.deepEqual(expired.operation_capabilities, { sourceSystem:'BANESE', canSettle:true,
    canOpenExisting:false, canEmit:false, canCancel:false, pastDue:true, bankDocumentRestriction:'EXPIRED' });
  assert.equal((await cycle()).status, 'EMITIDO_BANESE');
  assert.equal((await cycle()).recebiveis[0].status, 'PENDENTE');
  assert.equal(await mode(), 'CONSULTAR');
  for (const bad of [
    "update public.payment_gateway_transactions set raw_payload=raw_payload || '{\"payments\":[{}]}'",
    "update public.payment_gateway_transactions set remote_payment_id='999999999'",
    'insert into internal_proesc.obligation_links select id from public.contas_receber',
    'update internal_academic.technical_manual_receivable_issuance_authorizations set first_claimed_at=null',
  ]) await scenario(bad, async () => {
    assert.equal((await display()).emissao_ciclo_status, 'REVISAO');
    assert.equal((await cycle()).pendentesEmissao, 1);
    assert.equal(await mode(), 'RETOMAR');
  });
  await scenario(`update public.contas_receber set status='PAGO',valor_pago=100,
      manual_settlement_id='${id(11)}',data_pagamento=current_date, gateway_status='CANCELED';
    update public.payment_gateway_transactions set remote_status='CANCELED'`, async () => {
    assert.equal((await display()).emissao_ciclo_status, 'REVISAO');
    await db.exec(`insert into public.receivable_manual_settlements
      values ('${id(1)}','COMPLETED','${id(11)}',null,10000,current_date)`);
    assert.equal((await cycle()).emitidosBanese, 1);
    assert.equal(await mode(), 'CONSULTAR');
  });
  await scenario(`update public.contas_receber set status='CANCELADO';
    insert into public.receivable_renegotiation_activation_sources
    values ('${id(1)}','${id(10)}','proof','EXPIRED_CONFIRMED',null)`, async () => {
    assert.equal(await mode(), 'CONSULTAR');
    assert.equal((await cycle()).recebiveis[0].renegotiatedSourceProven, true);
    assert.equal((await display()).operation_capabilities.canOpenExisting, false);
  });
  console.log('OK: extrato, acordo, D+30, D+60, ciclo já emitido, histórico e prova divergente.');
}
