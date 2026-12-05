begin;

create function internal_academic.contract_is_batch_emission(p_mode text, p_target_count integer)
returns boolean
language sql
immutable
security invoker
set search_path = ''
as $function$
  select p_mode = 'LOTE' or (p_mode = 'PERSONALIZADO' and p_target_count > 1);
$function$;

create function internal_academic.contract_student_is_minor(p_birth date, p_reference_date date)
returns boolean
language sql
immutable
security invoker
set search_path = ''
as $function$
  select coalesce(
    p_birth > (p_reference_date - interval '18 years')::date and p_birth <= p_reference_date,
    false
  );
$function$;

create function internal_academic.contract_party_identity_ready(p_name text, p_cpf text)
returns boolean
language sql
immutable
security invoker
set search_path = ''
as $function$
  select lower(btrim(coalesce(p_name, ''))) not in ('', '-', '—', 'não informado', 'nao informado', 'n/a', 'null')
    and length(regexp_replace(coalesce(p_cpf, ''), '[^0-9]', '', 'g')) = 11;
$function$;

create function internal_academic.contract_guardian_pending(
  p_birth date, p_name text, p_cpf text, p_reference_date date
)
returns boolean
language sql
immutable
security invoker
set search_path = ''
as $function$
  select internal_academic.contract_student_is_minor(p_birth, p_reference_date)
    and not internal_academic.contract_party_identity_ready(p_name, p_cpf);
$function$;

revoke all on function internal_academic.contract_is_batch_emission(text, integer),
  internal_academic.contract_student_is_minor(date, date),
  internal_academic.contract_party_identity_ready(text, text),
  internal_academic.contract_guardian_pending(date, text, text, date)
  from public, anon, authenticated, service_role;

-- Preserva os snapshots, o emissor público e as validações já versionadas.
do $wire_guardian_pending$
declare
  v_definition text;
  v_anchor text;
  v_base_model_anchor constant text := '  loop
    select model.*
    into v_model';
  v_wrapper_model_anchor constant text := '  for v_modalidade in
    select distinct upper(coalesce(course.modalidade, '''')) as modalidade
    from public.matriculas enrollment
    join public.turmas class on class.id = enrollment.turma_id
    join public.cursos course on course.id = class.curso_id';
begin
  v_definition := pg_get_functiondef('internal_academic.contract_party_snapshot(jsonb,date)'::regprocedure);
  v_anchor := 'if v_birth <= (p_reference_date - interval ''18 years'')::date then';
  if position(v_anchor in v_definition) = 0 then
    raise exception 'Regra de maioridade contratual não encontrada.';
  end if;
  v_definition := replace(v_definition, v_anchor,
    'if not internal_academic.contract_student_is_minor(v_birth, p_reference_date) then');

  v_anchor := 'if v_party ->> ''nome'' is null or length(v_cpf) <> 11 then';
  if position(v_anchor in v_definition) = 0 then
    raise exception 'Regra de identificação do contratante não encontrada.';
  end if;
  execute replace(v_definition, v_anchor,
    'if not internal_academic.contract_party_identity_ready(v_party ->> ''nome'', v_party ->> ''cpf'') then');

  v_definition := pg_get_functiondef('public.get_secretaria_contratos_aluno_workspace_secure(uuid)'::regprocedure);
  v_anchor := '''mensagem_elegibilidade'', case';
  if position(v_anchor in v_definition) = 0 then
    raise exception 'Projeção da matrícula no workspace de contratos não encontrada.';
  end if;
  execute replace(v_definition, v_anchor, $workspace$
        'pendencia_responsavel', internal_academic.contract_guardian_pending(
          student.data_nascimento, student.responsavel_nome, student.responsavel_cpf,
          (now() at time zone 'America/Maceio')::date
        ),
        'mensagem_elegibilidade', case$workspace$);

  v_definition := pg_get_functiondef('public.preparar_emissao_contrato_aluno_secure(uuid,text,uuid[],text,uuid)'::regprocedure);
  v_anchor := '  v_approval_id uuid;';
  if position(v_anchor in v_definition) = 0 or position(v_wrapper_model_anchor in v_definition) = 0 then
    raise exception 'Ponto de aprovação do modelo do contrato não encontrado.';
  end if;
  v_definition := replace(v_definition, v_anchor, v_anchor || $declarations$
  v_is_batch boolean;
  v_reference_date date := (now() at time zone 'America/Maceio')::date;$declarations$);

  v_definition := replace(v_definition, v_wrapper_model_anchor, $lock_students$
  v_is_batch := internal_academic.contract_is_batch_emission(v_mode, v_expected_count);
  if v_is_batch then
    -- Mantém os dados cadastrais estáveis até a emissão. NOWAIT evita esperar
    -- por fluxos que travam o cadastro antes de alterar a matrícula.
    begin
      perform student.id
      from public.parceiros student
      where student.id in (
        select enrollment.aluno_id from public.matriculas enrollment
        where enrollment.id = any(v_locked_enrollment_ids)
      )
      order by student.id
      for share nowait;
    exception when lock_not_available then
      raise exception 'Há cadastro de aluno em atualização. Aguarde a conclusão e tente emitir os contratos novamente.'
        using errcode = '55P03';
    end;
  end if;

$lock_students$ || v_wrapper_model_anchor || $join_student$
    left join public.parceiros student on student.id = enrollment.aluno_id$join_student$);

  v_anchor := '      and upper(coalesce(course.modalidade, '''')) in (''TECNICO'', ''LIVRE'', ''SUPERIOR'')
    order by modalidade';
  if position(v_anchor in v_definition) = 0 then
    raise exception 'Seleção de modalidades na aprovação do contrato não encontrada.';
  end if;
  execute replace(v_definition, v_anchor, $skip_pending_modality$      and upper(coalesce(course.modalidade, '')) in ('TECNICO', 'LIVRE', 'SUPERIOR')
      and (not v_is_batch or not internal_academic.contract_guardian_pending(
        student.data_nascimento, student.responsavel_nome, student.responsavel_cpf, v_reference_date
      ))
    order by modalidade$skip_pending_modality$);

  v_definition := pg_get_functiondef('public.preparar_emissao_contrato_aluno_base_secure(uuid,text,uuid[],text,uuid)'::regprocedure);
  v_anchor := '  v_documents jsonb := ''[]''::jsonb;';
  if position(v_anchor in v_definition) = 0 or position(v_base_model_anchor in v_definition) = 0 then
    raise exception 'Ponto de preparação do lote de contratos não encontrado.';
  end if;
  v_definition := replace(v_definition, v_anchor, v_anchor || $declarations$
  v_guardian_pending jsonb := '[]'::jsonb;
  v_reference_date date := (now() at time zone 'America/Maceio')::date;$declarations$);

  v_definition := replace(v_definition, v_base_model_anchor, $skip_minor$  loop
    if internal_academic.contract_is_batch_emission(v_mode, v_expected_count)
      and internal_academic.contract_guardian_pending(
        v_target.data_nascimento, v_target.responsavel_nome, v_target.responsavel_cpf, v_reference_date
      ) then
      v_guardian_pending := v_guardian_pending || jsonb_build_array(jsonb_build_object(
        'matricula_id', v_target.matricula_id,
        'data_matricula', v_target.data_matricula,
        'polo_id', p_polo_id,
        'aluno_nome', v_target.aluno_nome,
        'turma', v_target.turma_nome,
        'curso', v_target.curso_nome
      ));
      continue;
    end if;

    select model.*
    into v_model$skip_minor$);

  v_anchor := '    ''documents'', v_documents,';
  if position(v_anchor in v_definition) = 0 then
    raise exception 'Resposta idempotente da preparação dos contratos não encontrada.';
  end if;
  execute replace(v_definition, v_anchor, v_anchor || $response$
    'pendencias_responsavel', v_guardian_pending,$response$);
end;
$wire_guardian_pending$;

commit;
