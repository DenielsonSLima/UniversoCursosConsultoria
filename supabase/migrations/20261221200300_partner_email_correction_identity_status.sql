-- Keep returned fields/permissions; an existing account's email comes from its linked Auth UID.
CREATE OR REPLACE FUNCTION public.get_partner_google_identity_status(p_partner_id uuid)
 RETURNS TABLE(email text, has_auth_user boolean, google_linked boolean, google_email text, linked_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_partner public.parceiros%ROWTYPE;
  v_user auth.users%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Autenticacao necessaria.' USING ERRCODE = '42501';
  END IF;

  SELECT *
    INTO v_partner
  FROM public.parceiros p
  WHERE p.id = p_partner_id
    AND p.tipo IN ('Aluno', 'Professor');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Aluno ou professor nao encontrado.';
  END IF;

  IF NOT public.is_partner_in_gestor_scope(v_partner.polo_id, v_partner.polo_ids) THEN
    RAISE EXCEPTION 'Voce nao tem permissao para gerenciar este acesso.';
  END IF;

  SELECT *
    INTO v_user
  FROM auth.users u
  -- O contato pode mudar e nao identifica a conta Auth. Nunca use o e-mail
  -- de contato como fallback de um UID ausente/inconsistente.
  WHERE (v_partner.auth_user_id IS NOT NULL AND u.id = v_partner.auth_user_id)
     OR (v_partner.auth_user_id IS NULL
       AND nullif(btrim(v_partner.auth_login_email), '') IS NOT NULL
       AND lower(u.email) = lower(btrim(v_partner.auth_login_email)))
  ORDER BY u.created_at DESC NULLS LAST
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN QUERY SELECT lower(v_partner.email), false, false, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    lower(v_user.email) AS email,
    true AS has_auth_user,
    EXISTS (
      SELECT 1
      FROM auth.identities i
      WHERE i.user_id = v_user.id
        AND i.provider = 'google'
    ) AS google_linked,
    (
      SELECT lower(coalesce(i.email, i.identity_data ->> 'email'))
      FROM auth.identities i
      WHERE i.user_id = v_user.id
        AND i.provider = 'google'
      ORDER BY i.updated_at DESC NULLS LAST
      LIMIT 1
    ) AS google_email,
    (
      SELECT i.created_at
      FROM auth.identities i
      WHERE i.user_id = v_user.id
        AND i.provider = 'google'
      ORDER BY i.updated_at DESC NULLS LAST
      LIMIT 1
    ) AS linked_at;
END;
$function$;
