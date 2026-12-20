begin;
set local lock_timeout='5s';

-- These scoped readers already guard technical titles. Compose the optional
-- EAD window in the same SQL read so a cached link gets the same decision.
do $document$
declare
  patch record;
  body text;
begin
  for patch in select * from (values
    ('public.technical_banese_document_windows(uuid[])'::regprocedure,
      $old$jsonb_object_agg(r.id::text,internal_academic.technical_banese_window(r))$old$,
      $new$jsonb_object_agg(r.id::text,internal_academic.technical_banese_window(r)
      || internal_contas.ead_banese_window(r))$new$),
    ('internal_academic.technical_student_payment_projection(public.contas_receber,jsonb)'::regprocedure,
      $old$reason := internal_academic.technical_banese_window(r)->>'reason';$old$,
      $new$reason := coalesce(internal_academic.technical_banese_window(r)->>'reason',
    internal_contas.ead_banese_window(r)->>'reason');$new$)
  ) p(target,anchor,replacement) loop
    body:=pg_get_functiondef(patch.target);
    if length(body)-length(replace(body,patch.anchor,''))<>length(patch.anchor) then
      raise exception 'EAD document window: unexpected definition of %',patch.target;
    end if;
    execute replace(body,patch.anchor,patch.replacement);
  end loop;
end $document$;
commit;
