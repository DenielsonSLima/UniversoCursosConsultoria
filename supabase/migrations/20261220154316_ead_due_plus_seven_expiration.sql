begin;
set local lock_timeout='5s';

-- The worker negotiates this rule via expirationPolicy. The legacy banking
-- calendar remains available for compensation and historical diagnostics.
-- Only initial eligibility and the instant before a new PUT use the D+8 gate.
do $policy$
declare
  claim_rpc regprocedure:='public.claim_banese_ead_checkout_expiration(text)';
  intent_rpc regprocedure:='public.start_banese_ead_checkout_expiration_mutation(uuid,uuid,date,text)';
  body text:=pg_get_functiondef(claim_rpc);
  patch record;
begin
  if position('cfg.enabled and internal_contas.ead_expiration_release_ready()' in body)=0
    or position('or j.processing_payment_detected_at is not null' in body)=0
    or position('v_job.remote_mutation_started_at is not null or v_job.processing_payment_detected_at is not null or v_paid' in body)=0
    or position('and c.polo_id=any(cfg.verified_polo_ids)' in body)=0
  then raise exception 'EAD expiration: safety guards missing'; end if;

  for patch in select * from (values
    ($old$internal_contas.ead_expiration_first_day(c.data_vencimento,cfg.verified_local_holidays)$old$,
      $new$internal_contas.ead_optional_last_day(c.data_vencimento)+1$new$,2),
    ($old$    and cfg.verified_local_holidays is not null
    and not exists(select 1 from unnest(cfg.verified_local_holidays) d where d is null or extract(year from d)<>2026)$old$,
      '',1),
    ($old$    and extract(year from internal_contas.ead_expiration_today())=2026$old$,
      $new$    and c.data_vencimento is not null$new$,1),
    ($old$      and (cfg.verified_local_holidays is not null or j.processing_payment_detected_at is not null
        or j.remote_mutation_started_at is not null
        or j.canceled_at is not null
        or internal_contas.ead_expiration_settlement_is_canonical(j.receivable_id,j.transaction_id))$old$,
      '',1),
    -- Existing retries without bank intent wait for the new date as well.
    -- Durable evidence, paid work and duplicate recovery retain their lanes.
    ($old$    and (extract(year from internal_contas.ead_expiration_today())=2026$old$,
      $new$    and (j.cancel_reason='DUPLICATE_PENDING'
      or internal_contas.ead_optional_last_day((j.snapshot->>'dueDate')::date)<internal_contas.ead_expiration_today()$new$,1),
    ($old$  update public.banese_ead_checkout_expiration_jobs
  set state='PROCESSING',processing_mode=v_mode$old$,
      $new$  if v_mode='CANCEL' and v_job.cancel_reason='EXPIRED_OPTIONAL' then
    v_job.first_expiration_day:=internal_contas.ead_optional_last_day(v_receivable.data_vencimento)+1;
  end if;
  update public.banese_ead_checkout_expiration_jobs
  set first_expiration_day=v_job.first_expiration_day,
    state='PROCESSING',processing_mode=v_mode$new$,1),
    ($old$'snapshot',v_job.snapshot,'firstExpirationDay',v_job.first_expiration_day,
    'verifiedLocalHolidays',case when v_mode='CANCEL' then v_config.verified_local_holidays
      else coalesce(v_config.verified_local_holidays,'{}'::date[]) end,$old$,
      $new$'snapshot',v_job.snapshot,'firstExpirationDay',v_job.first_expiration_day,
    'expirationPolicy','EAD_DUE_PLUS_7',
    'verifiedLocalHolidays',coalesce(v_config.verified_local_holidays,'{}'::date[]),$new$,1)
  ) p(anchor,replacement,n) loop
    if length(body)-length(replace(body,patch.anchor,''))<>patch.n*length(patch.anchor) then
      raise exception 'EAD expiration: unexpected claim definition at %',left(patch.anchor,68);
    end if;
    body:=replace(body,patch.anchor,patch.replacement);
  end loop;
  if position('2026' in body)>0 or position('ead_expiration_first_day(' in body)>0 then
    raise exception 'EAD expiration: obsolete calendar guard remains';
  end if;
  execute body;

  body:=pg_get_functiondef(intent_rpc);
  if position('if not internal_contas.ead_expiration_release_ready()' in body)=0
    or position('and v_c.polo_id=any(cfg.verified_polo_ids)' in body)=0
    or position('not internal_contas.ead_expiration_eligible(v_c.id)' in body)=0
  then raise exception 'EAD expiration: mutation protections missing'; end if;
  for patch in select * from (values
    ($old$        and extract(year from internal_contas.ead_expiration_today())=2026
        and cfg.verified_local_holidays is not null
        and not exists(select 1 from unnest(cfg.verified_local_holidays) d where d is null or extract(year from d)<>2026)
        and (v_job.cancel_reason='DUPLICATE_PENDING' or
          internal_contas.ead_expiration_first_day(v_c.data_vencimento,cfg.verified_local_holidays)
          <=internal_contas.ead_expiration_today())$old$,
      $new$        and (v_job.cancel_reason='DUPLICATE_PENDING' or (
          v_job.cancel_reason='EXPIRED_OPTIONAL'
          and v_job.first_expiration_day=internal_contas.ead_optional_last_day(v_c.data_vencimento)+1
          and v_job.first_expiration_day<=internal_contas.ead_expiration_today()))$new$)
  ) p(anchor,replacement) loop
    if length(body)-length(replace(body,patch.anchor,''))<>length(patch.anchor) then
      raise exception 'EAD expiration: unexpected mutation definition';
    end if;
    body:=replace(body,patch.anchor,patch.replacement);
  end loop;
  execute body;
end $policy$;

comment on function internal_contas.ead_expiration_release_ready() is
  'Operational enablement and verified polo scope still required. Optional EAD Banese cancellation starts after seven full calendar days past due. Durable payment evidence is recovered separately.';
commit;
