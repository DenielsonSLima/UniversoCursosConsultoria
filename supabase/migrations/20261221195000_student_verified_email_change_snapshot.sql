BEGIN;

-- Authorization/preflight only. Native Auth handles both verification links,
-- and the existing auth.users email trigger reconciles by immutable UID.
CREATE FUNCTION public.portal_email_aluno_troca_snapshot(p_aluno_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_target text;
  v_login text;
  v_auth_email text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('status','unavailable');
  END IF;

  SELECT lower(nullif(btrim(p.email),'')), lower(nullif(btrim(p.auth_login_email),''))
    INTO v_target, v_login
    FROM public.parceiros p
   WHERE p.id = p_aluno_id AND p.auth_user_id = v_uid AND p.tipo = 'Aluno'
     AND lower(btrim(p.status::text)) = 'ativo';

  IF NOT FOUND OR v_target IS NULL THEN
    RETURN jsonb_build_object('status','unavailable');
  END IF;

  SELECT lower(nullif(btrim(u.email),''))
    INTO v_auth_email
    FROM auth.users u
   WHERE u.id = v_uid AND u.email_confirmed_at IS NOT NULL
     AND u.deleted_at IS NULL AND NOT coalesce(u.is_sso_user,false)
     AND NOT coalesce(u.is_anonymous,false);

  IF v_auth_email IS NULL OR v_login IS DISTINCT FROM v_auth_email THEN
    RETURN jsonb_build_object('status','needs_review');
  END IF;
  IF v_target = v_auth_email THEN RETURN jsonb_build_object('status','same'); END IF;
  IF v_auth_email LIKE '%@acesso.universocc.invalid' OR v_target LIKE '%@acesso.universocc.invalid'
     OR length(v_target) > 254 OR v_target !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     OR EXISTS (SELECT 1 FROM public.parceiros WHERE auth_user_id = v_uid AND id <> p_aluno_id)
     OR EXISTS (SELECT 1 FROM public.usuarios_sistema WHERE auth_user_id = v_uid)
     OR EXISTS (SELECT 1 FROM public.responsaveis_legais WHERE auth_user_id = v_uid)
     OR NOT EXISTS (SELECT 1 FROM auth.identities WHERE user_id = v_uid AND provider = 'email') THEN
    RETURN jsonb_build_object('status','needs_review');
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users WHERE id <> v_uid AND lower(btrim(email)) = v_target)
    OR EXISTS (SELECT 1 FROM auth.identities WHERE user_id <> v_uid AND lower(btrim(email)) = v_target) THEN
    RETURN jsonb_build_object('status','occupied');
  END IF;

  RETURN jsonb_build_object('status','ready','authUserId',v_uid,'current',v_auth_email,'target',v_target);
END;
$$;
REVOKE ALL ON FUNCTION public.portal_email_aluno_troca_snapshot(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.portal_email_aluno_troca_snapshot(uuid) TO authenticated;
COMMIT;
