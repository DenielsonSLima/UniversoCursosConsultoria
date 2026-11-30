begin;

create function public.mercado_pago_technical_card_worker_ready(p_origin text,p_token_digest text)
returns boolean language plpgsql stable security definer set search_path='' as $function$
declare v_configured boolean;
begin
  perform internal_contas.ead_assert_service_role();
  if p_origin !~ '^https://[a-z0-9]+[.]supabase[.]co$' or p_token_digest !~ '^[a-f0-9]{64}$'
    or to_regclass('cron.job') is null or to_regclass('vault.decrypted_secrets') is null then return false; end if;
  execute $ready$
    select exists(select 1 from cron.job where jobname='mercado-pago-orders-reconciliation' and active)
      and exists(select 1 from vault.decrypted_secrets where name='mercado_pago_orders_worker_origin' and decrypted_secret=$1)
      and exists(select 1 from vault.decrypted_secrets where name='mercado_pago_orders_worker_token'
        and length(decrypted_secret)>=32 and encode(sha256(convert_to(decrypted_secret,'UTF8')),'hex')=$2)
  $ready$ into v_configured using p_origin,p_token_digest;
  return coalesce(v_configured,false);
end;
$function$;

revoke all on function public.mercado_pago_technical_card_worker_ready(text,text) from public,anon,authenticated;
grant execute on function public.mercado_pago_technical_card_worker_ready(text,text) to service_role;

-- Optional for isolated local stacks. Credentials are read from Vault at execution time.
do $schedule$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is null
    or to_regclass('vault.decrypted_secrets') is null or to_regnamespace('net') is null then
    return;
  end if;

  perform cron.schedule('mercado-pago-orders-reconciliation','* * * * *',$cron$
    with configuration as (
      select max(decrypted_secret) filter (where name='mercado_pago_orders_worker_origin') as origin,
        max(decrypted_secret) filter (where name='mercado_pago_orders_worker_token') as token
      from vault.decrypted_secrets
      where name in ('mercado_pago_orders_worker_origin','mercado_pago_orders_worker_token')
      having count(*)=2
    )
    select net.http_post(
      url:=origin||'/functions/v1/payment-checkout',
      headers:=jsonb_build_object('Content-Type','application/json','X-Mercado-Pago-Worker-Token',token),
      body:='{"action":"reconcile-mercado-pago-orders"}'::jsonb,timeout_milliseconds:=42000)
    from configuration
    where length(token)>=32
      and origin ~ '^(https://[a-z0-9]+[.]supabase[.]co|http://(kong|127[.]0[.]0[.]1|localhost):[0-9]{2,5})$'
      and exists (
        select 1 from public.mercado_pago_card_attempts a join public.contas_receber r on r.id=a.receivable_id
        where a.next_reconcile_at<=now() and a.state in ('SUBMITTING','REVIEW','REGISTERED')
          and (r.status<>'PAGO' or (a.banese_payment_id is not null and a.banese_cancellation_confirmed_at is null)));
  $cron$);
end;
$schedule$;

commit;
