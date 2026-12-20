import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HomeFinanceAndDocuments } from '../inicio/components/AlunoHomePanels';
import { summarizeHomeReceivables } from '../inicio/home-finance-summary';
import AlunoFinanceiroList from './AlunoFinanceiroList';
import { parseAlunoFinancialListPayload } from './financeiro.contract';

const label = 'Pagamento confirmado pelo Banese, em revisão financeira';
const record = {
  id: 'synthetic-id', cliente_id: 'synthetic-client', descricao: 'Mensalidade de novembro',
  categoria: 'MENSALIDADE', tipo_lancamento: 'PARCELA', parcela_numero: 1,
  valor: 279.90, valor_pago: 0, valueOutstanding: 0, data_vencimento: '2026-11-15',
  status: 'EM_REVISAO', statusCode: 'EM_REVISAO', statusLabel: label, isOverdue: false, receiptEligible: false,
  modalidade: 'TECNICO', cursoNome: 'Enfermagem', turmaNome: 'T46', chargeKind: 'Mensalidade 1',
  isIsolatedDependency: false, parceiros: { nome: 'Pessoa fictícia', cpf_cnpj: null },
  gateway_provider: 'banese_card', gateway_environment: 'production', gateway_payment_method: 'BOLETO',
  gateway_boleto_linha_digitavel: '9'.repeat(47), gateway_boleto_codigo_barras: '9'.repeat(44),
  financial_summary: {
    baseValue: 279.9, paidValue: 0, punctualDiscount: 19.9, totalUntilDue: 260,
    interestPercent: 0, interestValue: 0, lateFeeValue: 0, totalWithLate: 279.9,
    highlightValue: 0, highlightLabel: 'Saldo a pagar', hasDiscount: true, hasLateCharge: false, canLateCharge: false,
  },
};
const payload = parseAlunoFinancialListPayload({
  items: [record], filters: { counts: { ABERTO: 1, ATRASADO: 0, PAGO: 0, TODOS: 1 } },
  pagination: { totalItems: 1, currentPage: 1, totalPages: 1, pageSize: 8 },
  summary: { totalPaid: 0, totalPending: 0, recordCount: 1, openByModality: [] },
});
const noop = () => {};
const showList = (viewMode: 'cards' | 'table', isReviewed: boolean) => {
  const item = payload.items[0];
  const items = isReviewed ? [item] : [{...item, status:'PENDENTE',statusCode:'ABERTO',statusLabel:'Em aberto'}];
  return renderToStaticMarkup(<AlunoFinanceiroList items={items} pagination={payload.pagination} viewMode={viewMode}
    onPageChange={noop} onCopyLink={noop} onOpenReceipt={noop} onPayEad={noop} onOpenBanese={noop} />);
};

for (const mode of ['cards','table'] as const) {
  test('O Financeiro identifica a revisão e suprime a cobrança no modo ' + mode, () => {
    const html = showList(mode,true);
    assert.ok(html.includes(label));
    const actionText = (rendered: string) => Array.from(rendered.matchAll(/<(button|a)\b[^>]*>(.*?)<\/\1>/gs),
      match => match[2].replace(/<[^>]*>/g,'').trim()).join(' ');
    assert.doesNotMatch(actionText(html),/pagar|boleto|copiar link|pix|recibo/i);
    assert.doesNotMatch(html,/Pagando até o vencimento|Aguardando pagamento|Sem comprovante/i);
    assert.match(actionText(showList(mode,false)),/pagar|boleto/i);
  });
}

test('A Home usa somente as parcelas que ainda podem ser cobradas', () => {
  const today = new Date(2026,11,12);
  const underReview = { ...record, status:'PENDENTE', student_banese_payment_under_review:true };
  const summary = summarizeHomeReceivables([underReview],today);
  assert.equal(summary.openTotal,0);
  assert.equal(summary.overdueCount,0);
  assert.equal(summary.overdueTotal,0);
  assert.equal(summary.nextPayment,null);
  const html = renderToStaticMarkup(<HomeFinanceAndDocuments summary={summary} loading={false} error={false} onNavigate={noop}/>);
  assert.ok(html.includes(label));
  assert.doesNotMatch(html,/Próximo pagamento|pagamento\(s\) em atraso|Vencimento em/);
  const unpaid = { ...record, status:'PENDENTE',valor:200,data_vencimento:'2026-12-15' };
  const overdue = { ...record, status:'VENCIDO',valor:180,data_vencimento:'2026-11-10' };
  const mixed = summarizeHomeReceivables([underReview,overdue,unpaid],today);
  assert.equal(mixed.openTotal,380);
  assert.equal(mixed.overdueCount,1);
  assert.equal(mixed.overdueTotal,180);
  assert.deepEqual(mixed.nextPayment,unpaid);
  const mixedHtml = renderToStaticMarkup(<HomeFinanceAndDocuments summary={mixed} loading={false} error={false} onNavigate={noop}/>);
  assert.match(mixedHtml,/1 pagamento\(s\) em atraso/);
  assert.match(mixedHtml,/15\/12\/2026/);
});
for (const viewMode of ['cards','table'] as const) {
  test('Preserva o saldo e oculta as ações de boletos técnicos restritos em ' + viewMode, () => {
    const render = (reason: string | null, modalidade = 'TECNICO') => {
      const items = parseAlunoFinancialListPayload({
        ...payload,
        items: [{
          ...record, modalidade, bankDocumentRestriction: reason, tipo_lancamento: 'RENEGOCIACAO',
          status: 'PENDENTE', statusCode: 'ATRASADO', statusLabel: 'Atrasado', valueOutstanding: 279.90,
          financial_summary: { ...record.financial_summary, highlightValue: 279.90, highlightLabel: 'Saldo em atraso' },
        }],
      }).items;
      assert.equal(items[0].valueOutstanding, 279.90);
      return renderToStaticMarkup(<AlunoFinanceiroList items={items} pagination={payload.pagination} viewMode={viewMode}
        onPageChange={noop} onCopyLink={noop} onOpenReceipt={noop} onPayEad={noop} onOpenBanese={noop} />);
    };
    for (const reason of ['EXPIRED','LIMIT_PASSED','CANCELED','AGREEMENT_INACTIVE','REVIEW','TECHNICAL_60_DAYS_PASSED']) {
      const html = render(reason);
      assert.match(html,/secretaria|financeiro/i);
      if (reason === 'TECHNICAL_60_DAYS_PASSED') assert.match(html, /60 dias do vencimento/);
      else assert.doesNotMatch(html, /60 dias/);
      assert.doesNotMatch(html,/Pagar agora|Copiar link|Abrir boleto|Pagando até o vencimento/i);
      assert.match(html,/279,90/);
    }
    assert.match(render(null),/boleto|Pix/i);
    assert.match(render(null,'EAD'),/boleto|Pix/i);
    for (const reason of ['LIMIT_PASSED','EXPIRED','REVIEW','CANCELED','CLOSED']) {
      const html = render(reason, 'EAD');
      assert.match(html, /Aguarde a confirmação/);
      assert.doesNotMatch(html, /Pagar agora|Copiar link|Abrir boleto|60 dias/);
    }
  });
}
