begin;

set local lock_timeout = '5s';

-- Títulos não EAD antes da janela de cinco minutos já usada de D-2 a D+2.
-- A fase é fixa por título para distribuir tanto a instalação quanto as rondas.
create function internal_finance.banese_future_check_at(
  p_receivable_id uuid, p_due date, p_from timestamptz, p_initial boolean
) returns timestamptz
language plpgsql immutable strict
set search_path = ''
as $function$
declare
  v_days integer := p_due - (p_from at time zone 'America/Maceio')::date;
  v_phase double precision :=
    ((pg_catalog.hashtextextended(p_receivable_id::text, 0) & 2147483647) % 3600) / 3599.0;
  v_min_seconds integer;
  v_max_seconds integer;
  v_boundary date;
  v_boundary_seconds integer;
begin
  if v_days > 7 then
    v_min_seconds := 18 * 3600;
    v_max_seconds := 24 * 3600;
    v_boundary := p_due - 7;
    v_boundary_seconds := 3600;
  elsif v_days > 2 then
    v_min_seconds := 30 * 60;
    v_max_seconds := 60 * 60;
    v_boundary := p_due - 2;
    v_boundary_seconds := 5 * 60;
  else
    raise exception 'Cadência futura Banese exige vencimento além de D+2';
  end if;
  if p_initial then v_min_seconds := 1; end if;

  return least(
    p_from + pg_catalog.make_interval(secs => v_min_seconds + floor(v_phase * (v_max_seconds - v_min_seconds))),
    (v_boundary::timestamp at time zone 'America/Maceio')
      + pg_catalog.make_interval(secs => 1 + floor(v_phase * (v_boundary_seconds - 1)))
  );
end;
$function$;
revoke all on function internal_finance.banese_future_check_at(uuid,date,timestamptz,boolean)
  from public, anon, authenticated;

-- Preserva o corpo instalado de auditoria, limites, quarentena e lease.
do $patch$
declare
  v_rpc regprocedure := 'public.record_banese_reconciliation_attempt(uuid,uuid,text,text,text,integer,integer)'::regprocedure;
  v_definition text := pg_catalog.pg_get_functiondef(v_rpc);
  v_old text := $old$when v_due > v_today + 2 then greatest(
        now() + interval '6 hours',
        ((v_due - 2)::timestamp + interval '5 minutes') at time zone 'America/Maceio'
      )$old$;
  v_new text := $new$when v_due > v_today + 2 then
        internal_finance.banese_future_check_at(p_receivable_id, v_due, now(), false)$new$;
begin
  if cardinality(string_to_array(v_definition, v_old)) <> 2 then
    raise exception 'Cadência futura Banese de origem não corresponde à definição esperada';
  end if;
  execute replace(v_definition, v_old, v_new);
end;
$patch$;

-- Corrige só esperas longas de títulos abertos cuja última consulta foi pendente.
-- O predicado de estado/lease no UPDATE também é revalidado sob disputa de linha.
update public.banese_reconciliation_queue q
set next_check_at = internal_finance.banese_future_check_at(q.receivable_id, r.data_vencimento, now(), true),
    updated_at = now()
from public.contas_receber r
where r.id = q.receivable_id
  and r.gateway_provider = 'banese_card' and r.gateway_payment_method = 'BOLETO'
  and r.gateway_environment = q.environment
  and r.status in ('PENDENTE', 'VENCIDO', 'AGUARDANDO_CONFIRMACAO')
  and q.modality <> 'EAD' and q.state = 'READY' and q.last_result = 'PENDING'
  and q.consecutive_failures = 0 and q.lease_run_id is null and q.lease_until is null
  and case when r.data_vencimento > (now() at time zone 'America/Maceio')::date + 2 then
    q.next_check_at > internal_finance.banese_future_check_at(q.receivable_id, r.data_vencimento, now(), false)
  else false end;

commit;
