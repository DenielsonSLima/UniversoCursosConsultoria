import assert from "node:assert/strict";
import { queryBaneseBoleto } from "../banese/core/adapter.ts";
import { BANESE_DOCUMENT_FIXTURE as fixture } from "../banese/internal/testing/document-fixture.ts";
import { normalizeBaneseFinancialTerms, mapBaneseFinancialTermsToPayload } from "../banese/internal/financial-terms.ts";
import { calculateBaneseSettlementRange } from "../banese/internal/settlement-range.ts";
import { fakeAdmin, PAYER_DOCUMENT, RECEIVABLE_ID, receivableFixture } from "../gateways/api/banese-test-harness.ts";
import { reconcileQueuedBaneseReceivable } from "./queued-payment-observation.ts";

const terms = normalizeBaneseFinancialTerms(fixture.financialTerms!);
const lateDate = "2026-08-19";
type Fields = Record<string, any>;
async function run(delta: number, changes: {
  date?: string; modality?: string; edit?: (row: Fields, tx: Fields, title: Fields, envelope: Fields) => void;
} = {}) {
  const date = changes.date ?? lateDate;
  const range = calculateBaneseSettlementRange(terms,date);
  const amount = (Math.round(range.expectedAmount*100)+delta)/100;
  const row: Fields = receivableFixture({ categoria:"MENSALIDADE",tipo_lancamento:"PARCELA", gateway_environment:"production",
    gateway_boleto_convenio: fixture.beneficiary.agreement, gateway_boleto_agencia:fixture.beneficiary.agency,
    gateway_boleto_codigo_barras:fixture.barcode, gateway_boleto_linha_digitavel:fixture.digitableLine,
    gateway_financial_terms:terms });
  const admin = fakeAdmin(row);
  const metadata = { baneseBoletoConvenio:fixture.beneficiary.agreement,baneseAgencia:fixture.beneficiary.agency,baneseConta:fixture.beneficiary.account };
  Object.assign(admin.tables.payment_gateway_credentials[0],{environment:"production",metadata});
  const issue = { NossoNumero:fixture.ourNumber, NumeroDocumento:RECEIVABLE_ID.slice(0,15), IdTituloEmpresa:RECEIVABLE_ID.slice(0,25),
    ValorNominal:terms.nominalAmount, DataVencimento:terms.dueDate };
  const title: Fields = { ...issue, ...mapBaneseFinancialTermsToPayload(terms), CodigoSituacaoBoleto:3,
    NumeroLinhaDigitavel:fixture.digitableLine, NumeroCodigoBarras:fixture.barcode, IndicadorPagamentoParcial:false,
    QuantidadePagamentoParcial:0, TipoValorAceito:3, Pagador:{TipoPessoa:"F",NumeroCPFCNPJ:PAYER_DOCUMENT} };
  const envelope: Fields = { ...issue,Pagador:title.Pagador, PagamentosEfetivados:[{DataPagamento:date,ValorPago:amount}] };
  const tx = admin.tables.payment_gateway_transactions[0];
  Object.assign(tx,{raw_payload:{request:issue,response:{...issue},convenio:fixture.beneficiary.agreement},remote_status:"PENDING",
    bank_slip_digitable_line:fixture.digitableLine,bank_slip_barcode:fixture.barcode});
  changes.edit?.(row,tx,title,envelope);
  const fetchBefore = globalThis.fetch;
  const calls: string[] = [];
  let savedPolicy: Fields | null = null;
  let lastAttempt: Fields | null = null;
  const original = admin.rpc.bind(admin);
  admin.rpc = (name,args) => {
    calls.push(name);
    if (name === "persist_banese_technical_settlement_variance") {
      savedPolicy = args.p_policy;
      return original("persist_banese_reconciliation_snapshot",args.p_snapshot);
    }
    if (name.startsWith("record_banese_")) lastAttempt = args;
    if (name.startsWith("record_banese_")) return Promise.resolve({data:{persisted:true,persistedAt:"2026-08-19T16:00:00Z"},error:null});
    return original(name,args);
  };
  const requests: string[] = [];
  globalThis.fetch = async (target,options) => {
    const kind = String(target).endsWith("/pagamentos/efetivados") ? "payments" : "title";
    requests.push(`${options?.method||"GET"} ${kind}`);
    return Response.json(kind === "payments" ? envelope : title);
  };
  const query: typeof queryBaneseBoleto = (a,e,input) => queryBaneseBoleto(a,e,{...input,accessToken:{
    accessToken:"test",tokenType:"Bearer",expiresIn:60,scope:null,raw:null}});
  try {
    const result = await reconcileQueuedBaneseReceivable(admin,RECEIVABLE_ID,query,"run",Date.now(),changes.modality ?? "TECNICO");
    return {result,calls,requests,savedPolicy:savedPolicy as Fields|null,lastAttempt:lastAttempt as Fields|null,row,amount,date};
  } finally { globalThis.fetch = fetchBefore; }
}

Deno.test("fila técnica usa dois GETs e margem inclusiva relativa ao esperado; +/-31 permanecem revisão", async () => {
  for (const delta of [-31,-30,30,31]) {
    const actual = await run(delta);
    assert.deepEqual(actual.requests,["GET title","GET payments"]);
    const eligible = Math.abs(delta)===30;
    assert.equal(actual.result.paid,eligible);
    assert.equal(actual.result.review,!eligible);
    assert.equal(actual.calls.includes("persist_banese_technical_settlement_variance"),eligible);
    if (eligible) {
      assert.equal(actual.row.valor_pago,actual.amount);
      assert.equal(actual.row.data_pagamento,actual.date);
      assert.equal(actual.savedPolicy?.evidence.paymentEnvelopeIdentity,"MATCHED");
      assert.equal(actual.savedPolicy?.evidence.partialPaymentAllowed,false);
    } else {
      assert.deepEqual(actual.calls,["record_banese_payment_observation"]);
      assert.equal(actual.lastAttempt?.p_title.variancePolicyReason,"ABOVE_THIRTY_CENTS");
    }
  }
});

Deno.test("desconto ativo conserva piso líquido; valor exato segue fluxo canônico", async () => {
  for (const delta of [-1,0,30]) {
    const actual = await run(delta,{date:terms.dueDate});
    assert.equal(actual.result.review,delta<0);
    assert.equal(actual.calls.includes("persist_banese_reconciliation_snapshot"),delta===0);
    assert.equal(actual.calls.includes("persist_banese_technical_settlement_variance"),delta>0);
  }
});

Deno.test("ausência de prova, parcial, situação 2, outra modalidade, rematrícula e importação ficam fora", async () => {
  for (const changes of [
    {modality:"EAD"},
    {edit:(r:Fields)=>{ r.tipo_lancamento="REMATRICULA"; }},
    {edit:(r:Fields)=>{ r.manual_settlement_id="another-payment"; }},
    {edit:(r:Fields)=>{ r.regra_financeira_renegociacao_snapshot={active:true}; }},
    {edit:(_r:Fields,t:Fields)=>{ t.raw_payload.importSource="OTHER_IMPORT"; }},
    {edit:(_r:Fields,t:Fields)=>{ delete t.raw_payload.response; }},
    {edit:(_r:Fields,_t:Fields,b:Fields)=>{ b.IndicadorPagamentoParcial=true; }},
    {edit:(_r:Fields,_t:Fields,b:Fields)=>{ delete b.QuantidadePagamentoParcial; }},
    {edit:(_r:Fields,_t:Fields,b:Fields)=>{ b.TipoValorAceito=2; }},
    {edit:(_r:Fields,_t:Fields,b:Fields)=>{ b.CodigoSituacaoBoleto=2; }},

  ]) {
    const actual = await run(30,changes);
    assert.deepEqual(actual.calls,["record_banese_payment_observation"]);
    assert.equal(actual.row.status,"PENDENTE");
  }
  await assert.rejects(()=>run(0,{edit:(_r,_t,_b,e)=>{delete e.NossoNumero;}}),/PAYMENT_ENVELOPE_UNVERIFIED/);
  await assert.rejects(()=>run(30,{edit:(_r,_t,_b,e)=>{e.NumeroDocumento="another";}}),/EVIDENCE_CONFLICT/);
  await assert.rejects(()=>run(30,{edit:(_r,_t,_b,e)=>{e.PagamentosEfetivados.push(e.PagamentosEfetivados[0]);}}),/EVIDENCE_CONFLICT/);
});

Deno.test("descoberta legada exige envelope íntegro mesmo para pagamento exato e nunca atesta vazio sem identidade", async () => {
  const imported = (_r:Fields,tx:Fields,title:Fields,envelope:Fields) => {
    tx.raw_payload={importSource:"BANESE_API_LEGACY_DISCOVERY",convenio:fixture.beneficiary.agreement};
    delete title.NumeroDocumento; delete title.IdTituloEmpresa;
    delete envelope.NumeroDocumento; delete envelope.IdTituloEmpresa;
  };
  for (const mode of ["conflict","absent","paid","pendingMissing","pendingConflict","pendingVerified"]) {
    const work = run(0,{edit:(r,t,b,e)=>{
      imported(r,t,b,e);
      if(mode==="conflict" || mode==="pendingConflict") e.ValorNominal=100;
      if(mode==="absent" || mode==="pendingMissing") delete e.NossoNumero;
      if(mode.startsWith("pending")) { b.CodigoSituacaoBoleto=2;e.PagamentosEfetivados=[]; }
    }});
    if(mode==="conflict" || mode==="absent") {
      await assert.rejects(()=>work,/PAYMENT_ENVELOPE_(NOMINAL_AMOUNT|UNVERIFIED)/);
    } else {
      const actual=await work;
      assert.equal(actual.result.paid,mode==="paid");
      assert.equal(actual.calls.includes("record_banese_payment_observation"),mode==="pendingVerified");
      assert.equal(actual.calls.includes("persist_banese_technical_settlement_variance"),false);
      if(mode==="pendingConflict" || mode==="pendingMissing") {
        assert.equal(actual.lastAttempt?.p_result,"PENDING");
        assert.equal(actual.lastAttempt?.p_error_class,mode==="pendingConflict"?"PAYMENT_ENVELOPE_NOMINAL_AMOUNT":"PAYMENT_ENVELOPE_UNVERIFIED");
      }
    }
  }
});

Deno.test("documento divergente em importado técnico guarda o efetivado para revisão, inclusive no valor exato", async () => {
  for (const source of ["BANESE_API_LEGACY_DISCOVERY", "BANESE_PORTAL_LEGACY_PDF"]) {
    for (const delta of [0, 18]) {
      const actual = await run(delta, { edit: (_row, tx, _title, envelope) => {
        tx.raw_payload = { importSource: source, convenio: fixture.beneficiary.agreement };
        envelope.NumeroDocumento = "documento-legado";
        if (!delta) delete envelope.Pagador;
      } });
      assert.deepEqual(actual.requests, ["GET title", "GET payments"]);
      assert.deepEqual(actual.result, { paid: false, review: true });
      assert.deepEqual(actual.calls, ["record_banese_payment_observation"]);
      assert.equal(actual.lastAttempt?.p_kind, "BANK_PAYMENT_IDENTITY_REVIEW");
      assert.equal(actual.lastAttempt?.p_title.identityConflict, "PAYMENT_ENVELOPE_DOCUMENT_NUMBER");
      assert.equal(actual.lastAttempt?.p_payment_date, actual.date);
      assert.equal(actual.lastAttempt?.p_amount, actual.amount);
      const range = calculateBaneseSettlementRange(terms, actual.date);
      assert.equal(actual.lastAttempt?.p_minimum, range.minimumAmount);
      assert.equal(actual.lastAttempt?.p_expected, range.expectedAmount);
      assert.equal(actual.lastAttempt?.p_maximum, range.maximumAmount);
      assert.equal(actual.row.status, "PENDENTE");
      assert.equal(JSON.stringify(actual.lastAttempt).includes("documento-legado"), false);
      assert.equal(JSON.stringify(actual.lastAttempt).includes(PAYER_DOCUMENT), false);
    }
  }
});

Deno.test("conflito de documento preserva outras recusas e nunca atesta pendência", async () => {
  const imported = (tx: Fields, envelope: Fields) => {
    tx.raw_payload = { importSource: "BANESE_API_LEGACY_DISCOVERY", convenio: fixture.beneficiary.agreement };
    envelope.NumeroDocumento = "outro";
  };
  for (const extra of [
    { CodigoConvenio: "888888888" }, { IdTituloEmpresa: "incompatível" },
    { Pagador: { TipoPessoa: "F", NumeroCPFCNPJ: "11111111111" } },
    { PagamentosEfetivados: [{ ValorPago: 100, DataPagamento: lateDate, Estornado: true }] },
  ]) {
    await assert.rejects(() => run(0, { edit: (_row, tx, _title, envelope) => {
      imported(tx, envelope);
      Object.assign(envelope, extra);
    } }), /PAYMENT_ENVELOPE_(AGREEMENT|COMPANY_TITLE_ID|PAYER)|REVERSAL_OR_CANCELLATION/);
  }
  const pending = await run(0, { edit: (_row, tx, title, envelope) => {
    imported(tx, envelope);
    title.CodigoSituacaoBoleto = 2;
    envelope.PagamentosEfetivados = [];
  } });
  assert.deepEqual(pending.calls, ["record_banese_reconciliation_attempt"]);
  assert.equal(pending.lastAttempt?.p_error_class, "PAYMENT_ENVELOPE_DOCUMENT_NUMBER");
  assert.equal(pending.lastAttempt?.p_result, "PENDING");
});
