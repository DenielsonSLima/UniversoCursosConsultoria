begin;
set local lock_timeout='5s';

-- O claim usa estes mesmos candidatos novamente sob trava. Mantenha o valor,
-- a contagem e as chaves de deduplicação do saldo técnico. O comprovante de
-- pagamento continua elegível mesmo quando o link do boleto deixou de valer.
do $migration$
declare
  fn regprocedure:='public.whatsapp_financial_automation_candidates(date,uuid,integer)';
  body text:=pg_get_functiondef(fn);
  before_text text;
  after_text text;
begin
  for before_text,after_text in select * from (values
    ($old$coalesce(
        nullif(cr.gateway_invoice_url, ''),$old$,
     $new$case when cr.gateway_provider='banese_card' and cr.gateway_payment_method='BOLETO'
        and (internal_academic.technical_banese_window(cr) ? 'reason'
          or internal_contas.ead_banese_window(cr) ? 'reason')
        then case when cr.data_pagamento is not null then 'pagamento registrado'
          else 'entre em contato com o Financeiro para consultar as opções de regularização' end
        else coalesce(
        nullif(cr.gateway_invoice_url, ''),$new$),
    (') as link_pagamento,',') end as link_pagamento,'),
    ($old$and (cr.data_pagamento is not null or private.banese_payment_reminder_block_reason(cr) is null)$old$,
     $new$and (cr.data_pagamento is not null or (private.banese_payment_reminder_block_reason(cr) is null
        and not (internal_contas.ead_banese_window(cr) ? 'reason')))$new$)
  ) as edits(old_source,new_source) loop
    if length(body)-length(replace(body,before_text,''))<>length(before_text) then
      raise exception 'Projeção dos avisos de cobrança divergente. Confira a função instalada.';
    end if;
    body:=replace(body,before_text,after_text);
  end loop;
  execute body;
end;
$migration$;
commit;
