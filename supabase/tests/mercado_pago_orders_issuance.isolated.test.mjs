import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const packageUrl = process.env.PGLITE_MODULE_PATH
  ? pathToFileURL(resolve(process.env.PGLITE_MODULE_PATH)).href : '@electric-sql/pglite';
const { PGlite } = await import(packageUrl);
const { pgcrypto } = await import(process.env.PGLITE_MODULE_PATH
  ? new URL('./contrib/pgcrypto.js', packageUrl).href : '@electric-sql/pglite/contrib/pgcrypto');
const db = new PGlite({ extensions: { pgcrypto } });
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const fixtures = [
  'caixa_monthly_optimization.fixture.sql', 'optional_ead_checkout.fixture.sql',
  'ead_checkout_expiration.fixture.sql', 'ead_checkout_attempts.fixture.sql',
];
const initialMigrations = [
  '20261005015448_ead_checkout_expiration_schema.sql', '20261005015533_ead_checkout_attempt_model.sql',
  '20261005015535_ead_checkout_attempt_reservation.sql', '20261105230100_allow_manager_ead_private_course_checkout.sql',
];
const apply = async (files, location) => {
  for (const file of files) await db.exec(readFileSync(new URL(location + file, import.meta.url), 'utf8'));
};
const credentialUpdatedAt = '2026-11-29T12:00:00Z';
const scalar = async (sql, args = []) => (await db.query(sql, args)).rows[0].value;
const migrate = (files) => apply(files, '../migrations/');

try {
  await apply(fixtures, './');
  await db.exec(`
    alter table public.parceiros add column auth_user_id uuid;
    alter table public.cursos add column valor numeric, add column financeiro_config jsonb;
    alter table public.turmas add column status text, add column data_inicio_inscricao date,
      add column data_fim_inscricao date, add column cobrar_matricula boolean, add column valor_matricula numeric,
      add column vagas_totais integer, add column bloquear_matriculas_apos_completar_vagas boolean;
    alter table public.polos add column is_matriz boolean, add column status text;
    alter table public.contas_receber add column gateway_issuer_polo_id uuid,
      add column gateway_pix_payload text, add column gateway_pix_encoded_image text,
      add column regra_financeira_plano_unico_snapshot jsonb;
    alter table public.payment_gateway_transactions add column raw_payload jsonb;
    create table public.payment_gateway_providers (code text primary key, active boolean, supports_credit_card boolean);
    create table public.payment_gateway_routes (modalidade text, payment_method text, environment text,
      provider_code text, enabled boolean, credential_id uuid);
    create table public.payment_gateway_runtime_config (id boolean primary key, enabled boolean, active_environment text);
    create table public.payment_gateway_issuer_config (id smallint primary key, issuer_polo_id uuid,
      applies_to_all_polos boolean, active boolean);
    create table public.payment_gateway_credentials (id uuid primary key, provider_code text, environment text,
      configured boolean, last_test_status text, access_token_configured boolean, public_key_configured boolean,
      webhook_secret_configured boolean, metadata jsonb, updated_at timestamptz not null);
    create schema internal_receivable_payments;
    create table internal_receivable_payments.attempts (receivable_id uuid not null, state text not null);
    create table public.receivable_renegotiation_source_items (receivable_id uuid not null, released_at timestamptz);
    create table internal_academic.technical_manual_cycle_runs (receivable_ids uuid[]);
    create table public.financial_payment_events (source_kind text, source_id uuid);
    create function public.gestor_has_tab(text,text) returns boolean language sql as $$ select true $$;
    create function public.can_write_turma(uuid) returns boolean language sql as $$ select true $$;
    create function public.ead_activate_matricula_on_paid_inscricao() returns trigger language plpgsql as $$ begin return new; end $$;
    create function internal_contas.ead_checkout_paid_after_cutoff(uuid,date) returns boolean language sql as $$ select false $$;
    create function internal_contas.ead_expiration_write_allowed(uuid) returns boolean language sql as $$ select false $$;
    update test_caixa.access_state set role_name='service_role';
  `);
  await migrate(initialMigrations);
  await migrate(['20261004155607_classify_optional_ead_checkout.sql',
    '20261005015539_ead_checkout_attempt_projection.sql',
    '20261129121500_create_turma_checkout_card_config.sql', '20261129220000_mercado_pago_orders_checkout.sql',
    '20261129220005_mercado_pago_order_persistence.sql']);

  await db.exec(`
    insert into public.parceiros(id,auth_user_id) values('${uid(501)}','${uid(502)}'),('${uid(551)}','${uid(552)}');
    insert into public.polos(id,is_matriz,status) values('${uid(503)}',true,'Ativo');
    insert into public.cursos(id,nome,modalidade,valor,financeiro_config) values('${uid(504)}','Curso QA','EAD',99.90,
      '{"metodosRecebimento":{"cartao":true},"cartao":{"aceitar":true,"maxParcelas":3,"repassarCustoParcelamento":true}}');
    insert into public.turmas(id,curso_id,polo_id,status) values('${uid(505)}','${uid(504)}','${uid(503)}','EM_ANDAMENTO');
    insert into public.payment_gateway_runtime_config values(true,true,'sandbox');
    insert into public.payment_gateway_providers values('mercado_pago',true,true);
    insert into public.payment_gateway_credentials values('${uid(506)}','mercado_pago','sandbox',true,'OK',true,true,true,
      '{"merchantId":"1001","applicationId":"1002"}','${credentialUpdatedAt}');
    insert into public.payment_gateway_routes values('EAD','CREDIT_CARD','sandbox','mercado_pago',true,'${uid(506)}');
    insert into public.payment_gateway_issuer_config values(1,'${uid(503)}',true,true);
  `);
  const reserve = (n, actor = 502, installments = 3, hash = 'a', amount = 99.9, version = credentialUpdatedAt) => scalar(
    `select public.mercado_pago_reserve_card_checkout($1,$2,null,$3,$4,'Curso QA',current_date+7,
      'sandbox',$5,$6,$7,$8,'visa',$9,'1001','1002',$10) value`,
    [uid(n), uid(actor), uid(504), uid(505), uid(506), uid(503), amount, installments, hash.repeat(64), version],
  );
  await assert.rejects(() => reserve(507, 502, 4), /parcelamento mudaram/);
  assert.equal(await scalar("select count(*)::int value from public.matriculas where aluno_id=$1", [uid(501)]), 0,
    'A recusa de parcelamento desfaz a reserva acadêmica');
  await assert.rejects(() => reserve(507, 502, 3, 'a', 99.89), /indisponíveis/);
  await assert.rejects(() => reserve(507, 502, 3, 'a', 99.90, '2026-11-29T11:00:00Z'), /configuração bancária mudou/);
  const claimed = await reserve(507);
  assert.ok(claimed.receivableId);
  assert.equal(claimed.submit, true);
  assert.equal((await reserve(507)).submit, false);
  assert.equal((await reserve(508)).requestId, uid(507));
  await assert.rejects(() => reserve(507, 502, 3, 'b'), /já vinculado/);
  await assert.rejects(() => reserve(507, 552), /reutilizado/);

  const order = { resourceType: 'order', orderId: 'ORDTST01JS2V6CM8KJ0EC4H502TGK1WP', paymentId: 'PAY1234',
    merchantId: '1001', applicationId: '1002', externalReference: claimed.receivableId,
    status: 'processed', statusDetail: 'accredited', paymentStatus: 'processed', paymentStatusDetail: 'accredited' };
  const bind = (snapshot) => scalar('select public.mercado_pago_bind_card_order($1,$2,$3) value', [uid(507), uid(502), snapshot]);
  await assert.rejects(() => bind({ ...order, merchantId: '123' }), /divergente/);
  await assert.rejects(() => bind({ ...order, token: 'not-personal' }), /inválida/);
  assert.equal((await bind(order)).orderId, order.orderId);
  assert.equal((await bind(order)).orderId, order.orderId);
  assert.deepEqual(await scalar(`select jsonb_build_object('orderId',r.gateway_payment_id,'installments',tx.installments,
    'titleStatus',r.status,'gatewayStatus',r.gateway_status,'attemptState',ead.state,'inscriptionStatus',i.status) value
    from public.contas_receber r join public.ead_checkout_attempts ead on ead.receivable_id=r.id
    join public.payment_gateway_transactions tx on tx.id=ead.transaction_id
    join public.inscricoes_online i on i.id=tx.inscricao_online_id where r.id=$1`, [claimed.receivableId]),
  { orderId: order.orderId, installments: 3, titleStatus: 'PENDENTE', gatewayStatus: 'PENDING', attemptState: 'OPEN',
    inscriptionStatus: 'AGUARDANDO_PAGAMENTO' });

  const eligible = (receipt, actor = 502) => scalar(
    'select public.mercado_pago_card_receivable_eligible($1,$2) value', [uid(receipt), uid(actor)],
  );
  const reserveExisting = (request, receipt, course, turma, installments) => scalar(
    `select public.mercado_pago_reserve_card_checkout($1,$2,$3,$4,$5,'Curso QA',current_date+7,
      'sandbox',$6,$7,99.90,$8,'visa',$9,'1001','1002',$10) value`,
    [uid(request), uid(502), uid(receipt), uid(course), uid(turma), uid(506), uid(503), installments, 'c'.repeat(64), credentialUpdatedAt],
  );
  for (const [n, modality, type, maximum] of [[601, 'TECNICO', 'MATRICULA', 2],
    [611, 'TECNICO', 'REMATRICULA', 2], [621, 'TECNICO', 'PARCELA', 5],
    [631, 'LIVRE', 'PARCELA', 5], [641, 'ESPECIALIZACAO', 'PARCELA', 5]]) {
    await db.query('insert into public.cursos(id,modalidade) values($1,$2)', [uid(n), modality]);
    await db.query('insert into public.turmas(id,curso_id,polo_id) values($1,$2,$3)', [uid(n + 1), uid(n), uid(503)]);
    await db.query('insert into public.matriculas(id,turma_id,aluno_id,status) values($1,$2,$3,\'ATIVO\')', [uid(n + 2), uid(n + 1), uid(501)]);
    await db.query(`insert into public.turmas_checkout_cartao_config(turma_id,habilitado,max_parcelas_matricula,
      max_parcelas_mensalidade,repassar_juros,revisao) values($1,true,2,5,true,1)`, [uid(n + 1)]);
    if (n === 601 || modality !== 'TECNICO') {
      await db.query(`insert into public.payment_gateway_routes values($1,'CREDIT_CARD','sandbox','mercado_pago',true,$2)`, [modality, uid(506)]);
    }
    const technical = modality === 'TECNICO' ? { aplicarDesconto: false, aplicarMultaJuros: false } : null;
    const simple = modality === 'TECNICO' ? null : { origem: 'PLANO_UNICO', descontoPontualidade: 0, jurosAtrasoPercentual: 0, multaAtraso: 0 };
    await db.query(`insert into public.contas_receber(id,cliente_id,polo_id,matricula_id,turma_id,valor,status,tipo_lancamento,
      data_vencimento,regra_financeira_tecnica_snapshot,regra_financeira_plano_unico_snapshot)
      values($1,$2,$3,$4,$5,99.90,'PENDENTE',$6,current_date+5,$7,$8)`,
    [uid(n + 3), uid(501), uid(503), uid(n + 2), uid(n + 1), type, technical, simple]);
    const receivableId = uid(n + 3);
    if (technical) {
      assert.equal(await eligible(n + 3), false, 'Técnico exige BolePix Banese comprovado');
      const ourNumber = String(n).padStart(9, '0');
      const digitableLine = '1'.repeat(47);
      const barcode = '2'.repeat(44);
      await db.query(`update public.contas_receber set gateway_provider='banese_card', gateway_environment='sandbox',
        gateway_payment_method='BOLETO', gateway_submission_channel='API', gateway_submission_status='API_REGISTERED',
        gateway_status='PENDING', gateway_payment_id=$2, gateway_boleto_nosso_numero=$2, gateway_boleto_convenio='15528',
        gateway_boleto_agencia='038', gateway_boleto_linha_digitavel=$3, gateway_boleto_codigo_barras=$4,
        gateway_boleto_issued_at=now(), gateway_financial_terms_confirmed_at=now(), gateway_financial_terms='{}',
        gateway_issuer_polo_id=$5 where id=$1`, [receivableId, ourNumber, digitableLine, barcode, uid(503)]);
      await db.query(`insert into public.payment_gateway_transactions(receivable_id,provider_code,environment,payment_method,
        remote_payment_id,remote_status,amount,origin_polo_id,issuer_polo_id,bank_slip_our_number,
        bank_slip_digitable_line,bank_slip_barcode) values($1,'banese_card','sandbox','BOLETO',$2,'PENDING',
        99.90,$5,$5,$2,$3,$4)`, [receivableId, ourNumber, digitableLine, barcode, uid(503)]);
      await db.query(`insert into internal_receivable_payments.attempts values($1,'INTENT')`, [receivableId]);
      assert.equal(await eligible(n + 3), false, 'Baixa manual em andamento bloqueia nova ordem');
      await db.query(`delete from internal_receivable_payments.attempts where receivable_id=$1`, [receivableId]);
      await db.query(`update public.contas_receber set regra_financeira_tecnica_snapshot=$2 where id=$1`,
        [receivableId, { ...technical, aplicarDesconto: true, descontoPontualidade: 15 }]);
      assert.equal(await eligible(n + 3), false, 'Desconto em título técnico impede preço bruto');
      await db.query(`update public.contas_receber set regra_financeira_tecnica_snapshot=$2 where id=$1`, [receivableId, technical]);
    } else {
      await db.query(`update public.contas_receber set gateway_payment_id='banese-known' where id=$1`, [receivableId]);
      assert.equal(await eligible(n + 3), false, 'Título com vínculo bancário não tem nova ordem');
      await db.query('update public.contas_receber set gateway_payment_id=null where id=$1', [receivableId]);
    }
    assert.equal(await eligible(n + 3), true, modality);
    assert.equal(await eligible(n + 3, 552), false, 'Outro aluno não pode consultar o título');
    await assert.rejects(() => reserveExisting(n + 4, n + 3, n, n + 1, maximum + 1), /parcelamento mudaram/);
    assert.equal((await reserveExisting(n + 4, n + 3, n, n + 1, maximum)).submit, true);
    const replay = await reserveExisting(n + 5, n + 3, n, n + 1, maximum);
    assert.equal(replay.submit, false);
    assert.equal(replay.requestId, uid(n + 4));
    if (technical) {
      assert.equal(await scalar('select gateway_provider value from public.contas_receber where id=$1', [receivableId]), 'banese_card');
    } else {
      assert.equal(await eligible(n + 3), false, 'A tentativa já reservou o título');
    }
  }
  console.info('Reserva idempotente, rollback pré-envio e vínculo EAD sem baixa verificados no PostgreSQL isolado.');
} catch (error) {
  console.error(error.message, error.where || error.detail || '');
  process.exitCode = 1;
} finally {
  await db.close();
}
