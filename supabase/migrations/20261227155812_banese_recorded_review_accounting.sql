begin;
set local lock_timeout = '5s';

-- A successfully persisted review is neither a posted payment nor a transport
-- error. Count it separately without changing the evidence or claim history.
do $upgrade$
declare
  fn regprocedure := 'public.finish_banese_reconciliation_run(uuid,integer,boolean,integer)'::regprocedure;
  body text := pg_catalog.pg_get_functiondef(fn);
  anchor text;
  replacement text;
  old_count constant text := $old$    count(*), count(*) filter (where result = 'PENDING'),
    count(*) filter (where result = 'PAID'), count(*) filter (where result = 'ERROR'),
    count(*) filter (where result = 'THROTTLED'), count(*) filter (where error_class = 'AUTH')
  into v_checked, v_pending, v_paid, v_failed, v_throttled, v_auth_failed
  from public.banese_reconciliation_attempts where run_id = p_run_id;$old$;
  new_count constant text := $new$    count(*), count(*) filter (where result = 'PENDING'),
    count(*) filter (where result = 'PAID'), count(*) filter (where result = 'ERROR' and reviewed is not true),
    count(*) filter (where result = 'THROTTLED'), count(*) filter (where error_class = 'AUTH'),
    count(*) filter (where reviewed)
  into v_checked, v_pending, v_paid, v_failed, v_throttled, v_auth_failed, v_reviews
  from (
    select result, error_class, (
      result = 'ERROR' and remote_status = 'PAID'
      and bank_observation_fingerprint is not null
      and payment_review_evidence->>'source' = 'PagamentosEfetivados'
      and jsonb_typeof(payment_review_evidence->'amount') = 'number'
      and payment_review_evidence->>'paymentDate' is not null
      and (error_class = 'BANK_PAYMENT_VARIANCE'
        or (error_class = 'BANK_PAYMENT_IDENTITY_REVIEW'
          and payment_review_evidence->>'identityConflict' = 'PAYMENT_ENVELOPE_DOCUMENT_NUMBER'))
    ) as reviewed
    from public.banese_reconciliation_attempts where run_id = p_run_id
  ) as observed;$new$;
begin
  for anchor,replacement in select * from (values
    ('v_status text;', 'v_status text; v_reviews integer;'),
    (old_count, new_count),
    ('  update public.banese_reconciliation_runs' || chr(10) || '  set status = v_status,',
     $fragment$  if v_reviews > 0 then
    v_decision := format('%s Pagamentos encaminhados para revisão financeira: %s.', v_decision, v_reviews);
  end if;

  update public.banese_reconciliation_runs
  set status = v_status,$fragment$),
    ('''paid'', v_paid, ''failed'', v_failed + v_shortfall,',
     '''paid'', v_paid, ''reviews'', v_reviews, ''failed'', v_failed + v_shortfall,')
  ) edits(previous,changed) loop
    if length(body) - length(replace(body,anchor,'')) <> length(anchor) then
      raise exception 'Unexpected Banese run accounting contract';
    end if;
    body := replace(body,anchor,replacement);
  end loop;
  execute body;
end;
$upgrade$;
commit;
