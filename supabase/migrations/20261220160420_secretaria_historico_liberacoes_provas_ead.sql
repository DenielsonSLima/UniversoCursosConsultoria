BEGIN;

CREATE FUNCTION public.secretaria_historico_liberacoes_provas_ead(
  p_polo_id uuid, p_busca text DEFAULT NULL, p_pagina integer DEFAULT 1
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_busca text := lower(btrim(coalesce(p_busca, '')));
  v_page_size constant integer := 20;
  v_result jsonb;
BEGIN
  IF internal_academic.can_manage_ead_quiz_wait(p_polo_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Acesso a Provas EAD não autorizado para este polo.' USING ERRCODE = '42501';
  END IF;
  IF p_pagina IS NULL OR p_pagina NOT BETWEEN 1 AND 10000 OR length(v_busca) > 100 THEN
    RAISE EXCEPTION 'Filtro ou página inválidos.' USING ERRCODE = '22023';
  END IF;

  WITH releases AS MATERIALIZED (
    SELECT r.matricula_id, r.granted_at, r.reason, p.nome AS aluno_nome, c.nome AS curso_nome,
      coalesce(nullif(t.nome, ''), nullif(t.codigo, ''), 'Turma EAD') AS turma_nome,
      nullif(btrim(u.nome), '') AS responsavel
    FROM internal_academic.ead_quiz_early_releases r
    JOIN public.matriculas m ON m.id = r.matricula_id
    JOIN public.turmas t ON t.id = m.turma_id AND t.polo_id = p_polo_id
    JOIN public.cursos c ON c.id = t.curso_id AND c.modalidade = 'EAD'
    JOIN public.parceiros p ON p.id = m.aluno_id
    LEFT JOIN public.usuarios_sistema u ON u.auth_user_id = r.granted_by
    WHERE v_busca = '' OR strpos(lower(concat_ws(' ', p.nome, c.nome, t.nome, t.codigo, u.nome)), v_busca) > 0
  ), page_rows AS (
    SELECT * FROM releases ORDER BY granted_at DESC, matricula_id
    LIMIT v_page_size OFFSET (p_pagina - 1) * v_page_size
  )
  SELECT jsonb_build_object(
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'matriculaId', matricula_id,
      'alunoNome', aluno_nome,
      'cursoNome', curso_nome,
      'turmaNome', turma_nome,
      'liberadoPor', responsavel,
      'liberadoEm', granted_at,
      'justificativa', reason
    ) ORDER BY granted_at DESC, matricula_id) FROM page_rows), '[]'::jsonb),
    'total', (SELECT count(*) FROM releases),
    'page', p_pagina,
    'pageSize', v_page_size
  ) INTO v_result;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.secretaria_historico_liberacoes_provas_ead(uuid, text, integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.secretaria_historico_liberacoes_provas_ead(uuid, text, integer)
  TO authenticated;

COMMIT;
