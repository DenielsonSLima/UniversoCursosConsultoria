begin;
set local lock_timeout='5s';

-- O leitor autorizado aplica a mesma janela usada no PDF. O saldo e o
-- histórico continuam visíveis mesmo quando o documento deixa de ser pagável.
create function internal_academic.technical_student_payment_projection(
  r public.contas_receber, item jsonb
) returns jsonb language plpgsql stable security invoker set search_path='' as $body$
declare
  reason text;
  registered boolean;
begin
  if r.id is null or r.gateway_provider is distinct from 'banese_card' or
      r.gateway_payment_method is distinct from 'BOLETO' then return item; end if;
  reason := internal_academic.technical_banese_window(r)->>'reason';
  if reason is null then return item; end if;
  registered := length(regexp_replace(coalesce(r.gateway_boleto_linha_digitavel,''),'\D','','g'))=47
    and length(regexp_replace(coalesce(r.gateway_boleto_codigo_barras,''),'\D','','g'))=44;
  return (item - array[
    'gateway_payment_id','gateway_boleto_linha_digitavel','gateway_boleto_codigo_barras',
    'gateway_boleto_nosso_numero','gateway_pix_payload','gateway_pix_encoded_image',
    'gateway_invoice_url','gateway_bank_slip_url','asaas_invoice_url'
  ]) || jsonb_build_object('bankDocumentRestriction',reason,'restrictedRegisteredBoleto',registered);
end;
$body$;
revoke all on function internal_academic.technical_student_payment_projection(public.contas_receber,jsonb)
  from public,anon,authenticated,service_role;

-- Aplique no leitor de base para que o acesso direto e a listagem paginada
-- tenham a mesma proteção. Não muda ACL, identidade, filtros ou escopo.
do $migration$
declare
  reader regprocedure := 'public.get_aluno_financeiro_portal_secure(uuid)';
  listing regprocedure := 'public.portal_aluno_financeiro_listar(uuid,text,date,date,text,text,integer,integer,uuid)';
  definition text;
  old_text text;
  new_text text;
begin
  definition := pg_get_functiondef(reader);
  old_text := $old$element.row_data || jsonb_build_object(
        'banesePaymentUnderReview'$old$;
  new_text := $new$internal_academic.technical_student_payment_projection(recebivel, element.row_data)
      || jsonb_build_object(
        'banesePaymentUnderReview'$new$;
  if length(definition)-length(replace(definition,old_text,''))<>length(old_text) then
    raise exception 'Projeção original do aluno divergente';
  end if;
  execute replace(definition,old_text,new_text);

  -- Manter o cálculo de encargos bancários após a remoção dos códigos.
  definition := pg_get_functiondef(listing);
  for old_text,new_text in select * from (values
    ($old$) AS has_registered_banese_boleto,$old$,
     $new$) OR coalesce(element.row_data->>'restrictedRegisteredBoleto'='true',false)
        AS has_registered_banese_boleto,$new$),
    ($old$'chargeKind', CASE$old$,
     $new$'chargeKind', CASE
          WHEN modality='TECNICO' AND row_data->>'tipo_lancamento'='RENEGOCIACAO'
            THEN CASE WHEN row_data->>'parcela_numero'='0' THEN 'Entrada da renegociação'
              ELSE concat('Renegociação · parcela ', row_data->>'parcela_numero') END$new$)
  ) as edits(old_fragment,new_fragment) loop
    if length(definition)-length(replace(definition,old_text,''))<>length(old_text) then
      raise exception 'Listagem financeira do aluno divergente';
    end if;
    definition := replace(definition,old_text,new_text);
  end loop;
  execute definition;
end;
$migration$;
notify pgrst,'reload schema';
commit;
