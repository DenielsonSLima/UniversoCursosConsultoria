-- Scoped preflight for edits to a student's login address. No account is claimed,
-- confirmed, reset, merged or mutated by this RPC.
CREATE OR REPLACE FUNCTION public.portal_check_student_login_email(
  p_partner_id uuid,
  p_email text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_context jsonb;
  v_target_auth uuid;
  v_email text;
  v_match_count bigint;
  v_other_id uuid;
  v_other_name text;
  v_other_registration text;
BEGIN
  IF v_actor IS NOT NULL THEN
    v_context := public.portal_identidade_actor_gestor_contexto(v_actor);
  END IF;
  IF v_context IS NULL
     OR NOT coalesce(public.portal_identidade_actor_pode_gerir_aluno(v_context, p_partner_id), false) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'GESTOR_PARCEIROS_OBRIGATORIO';
  END IF;

  SELECT p.auth_user_id INTO v_target_auth
  FROM public.parceiros p
  WHERE p.id = p_partner_id AND p.tipo = 'Aluno' AND public.is_active_status(p.status);
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'GESTOR_PARCEIROS_OBRIGATORIO';
  END IF;
  IF p_email IS NULL OR pg_catalog.octet_length(p_email) > 320 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'EMAIL_INVALIDO';
  END IF;
  v_email := pg_catalog.lower(pg_catalog.btrim(p_email));
  IF v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'EMAIL_INVALIDO';
  END IF;

  -- Sourced only from stored identifiers; never treat user-editable metadata as
  -- proof of who owns an account. More than one matching student is ambiguous.
  WITH auth_matches AS (
    SELECT u.id FROM auth.users u
    WHERE pg_catalog.lower(u.email) = v_email AND u.id IS DISTINCT FROM v_target_auth
    UNION
    SELECT i.user_id FROM auth.identities i
    WHERE pg_catalog.lower(i.email) = v_email AND i.user_id IS DISTINCT FROM v_target_auth
  ), matched AS (
    SELECT p.id, p.nome, p.matricula_acesso FROM public.parceiros p
    WHERE p.id <> p_partner_id AND p.tipo = 'Aluno'
      AND (
        pg_catalog.lower(pg_catalog.btrim(p.email)) = v_email
        OR pg_catalog.lower(pg_catalog.btrim(p.auth_login_email)) = v_email
        OR EXISTS (SELECT 1 FROM auth_matches m WHERE m.id = p.auth_user_id)
      )
    ORDER BY p.id LIMIT 2
  )
  SELECT count(*), (array_agg(m.id))[1], (array_agg(m.nome))[1], (array_agg(m.matricula_acesso))[1]
    INTO v_match_count, v_other_id, v_other_name, v_other_registration FROM matched m;

  IF v_match_count = 1 AND
     coalesce(public.portal_identidade_actor_pode_gerir_aluno(v_context, v_other_id), false) THEN
    RETURN pg_catalog.jsonb_build_object('status','student_conflict',
      'studentName',v_other_name,'studentRegistration',v_other_registration);
  END IF;
  IF v_match_count > 0 OR EXISTS (
    SELECT 1 FROM auth.users u
    WHERE pg_catalog.lower(u.email) = v_email AND u.id IS DISTINCT FROM v_target_auth
  ) OR EXISTS (
    SELECT 1 FROM auth.identities i
    WHERE pg_catalog.lower(i.email) = v_email AND i.user_id IS DISTINCT FROM v_target_auth
  ) THEN
    RETURN pg_catalog.jsonb_build_object('status','occupied');
  END IF;
  RETURN pg_catalog.jsonb_build_object('status','available');
END;
$function$;

REVOKE ALL ON FUNCTION public.portal_check_student_login_email(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.portal_check_student_login_email(uuid, text) TO authenticated;
