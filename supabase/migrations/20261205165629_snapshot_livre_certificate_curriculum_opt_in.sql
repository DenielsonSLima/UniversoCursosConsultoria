begin;

-- A presença de uma turma nesta tabela habilita o programa na primeira emissão.
-- Nenhuma turma é inscrita pela migration.
create table internal_academic.curso_livre_certificate_curriculum_opt_ins (
  turma_id uuid primary key
    references public.turmas_livres_academico(turma_id) on delete cascade,
  ativado_em timestamptz not null default now()
);

revoke all on table internal_academic.curso_livre_certificate_curriculum_opt_ins
  from public, anon, authenticated, service_role;

create function internal_academic.snapshot_curso_livre_certificate_curriculum(
  p_curso_id uuid
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $function$
declare
  v_grade jsonb;
  v_course_hours integer;
  v_total_hours integer;
  v_rows jsonb;
  v_has_valid_rows boolean;
begin
  select course.carga_horaria, internal_academic.get_curso_livre_grade_payload(course.id)
  into v_course_hours, v_grade
  from public.cursos course
  where course.id = p_curso_id and course.modalidade = 'LIVRE';

  if not found then
    raise exception 'Curso Livre não encontrado para compor o conteúdo do certificado.'
      using errcode = '55000';
  end if;

  with curriculum as (
    select row_number() over (order by module.position, discipline.position) as encontro,
      nullif(btrim(discipline.item ->> 'nome'), '') as titulo,
      (discipline.item ->> 'cargaHoraria')::integer as carga_horaria
    from jsonb_array_elements(v_grade -> 'modulos') with ordinality as module(item, position)
    cross join lateral jsonb_array_elements(module.item -> 'disciplinas')
      with ordinality as discipline(item, position)
  )
  select coalesce(sum(carga_horaria), 0),
    jsonb_agg(jsonb_build_object(
      'encontro', encontro,
      'titulo', titulo,
      'cargaHoraria', carga_horaria
    ) order by encontro),
    count(*) > 0 and bool_and(titulo is not null and carga_horaria is not null and carga_horaria > 0)
  into v_total_hours, v_rows, v_has_valid_rows
  from curriculum;

  if v_has_valid_rows is not true or v_total_hours is distinct from v_course_hours then
    raise exception 'A grade do Curso Livre precisa ter componentes válidos e a mesma carga horária do curso.'
      using errcode = '55000';
  end if;

  return jsonb_build_object(
    'version', 1,
    'courseId', p_curso_id,
    'fingerprint', v_grade ->> 'fingerprint',
    'totalHours', v_total_hours,
    'rows', v_rows
  );
end;
$function$;

revoke all on function internal_academic.snapshot_curso_livre_certificate_curriculum(uuid)
  from public, anon, authenticated, service_role;

create function internal_academic.preserve_livre_certificate_curriculum()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  if (to_jsonb(new) -> tg_argv[0] -> 'livreCurriculum')
    is distinct from (to_jsonb(old) -> tg_argv[0] -> 'livreCurriculum') then
    raise exception 'O conteúdo programático deste certificado Livre já foi congelado.'
      using errcode = '55000';
  end if;
  return new;
end;
$function$;

revoke all on function internal_academic.preserve_livre_certificate_curriculum()
  from public, anon, authenticated, service_role;

create trigger preserve_livre_certificate_academic_curriculum
before update of metadados on public.certificados_academicos
for each row when (old.metadados ? 'livreCurriculum')
execute function internal_academic.preserve_livre_certificate_curriculum('metadados');

create trigger preserve_livre_certificate_validation_curriculum
before update of dados_emissao on public.documentos_validacao
for each row when (old.dados_emissao ? 'livreCurriculum')
execute function internal_academic.preserve_livre_certificate_curriculum('dados_emissao');

create or replace function internal_academic.finalize_curso_livre_certificate(
  p_matricula_id uuid,
  p_nota_percentual numeric
)
returns public.certificados_academicos
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_certificate public.certificados_academicos%rowtype;
  v_code text;
  v_document_status text;
  v_document_reused boolean;
  v_curriculum jsonb;
begin
  select certificate.* into v_certificate
  from public.certificados_academicos certificate
  where certificate.matricula_id = p_matricula_id
  for update;

  if not found then
    raise exception 'A fila do certificado Livre não foi criada.' using errcode = '55000';
  end if;
  if v_certificate.status = 'FINALIZADO' and v_certificate.codigo_validacao is not null then
    return v_certificate;
  end if;

  select issuance.codigo, issuance.status, issuance.reutilizado
  into v_code, v_document_status, v_document_reused
  from public.emitir_documento_validacao_interno(
    'certificado_livre', p_matricula_id, null, null, null, auth.uid(), false
  ) issuance;
  if v_code is null or v_document_status <> 'ATIVO' then
    raise exception 'Não foi possível emitir a validação do certificado Livre.'
      using errcode = '55000';
  end if;

  -- Uma validação antiga só pode fornecer seu próprio conteúdo já congelado.
  if v_document_reused then
    select validation.dados_emissao -> 'livreCurriculum' into v_curriculum
    from public.documentos_validacao validation
    where validation.codigo = v_code and validation.documento = 'certificado_livre'
      and validation.matricula_id = p_matricula_id;
  elsif exists (
    select 1 from internal_academic.curso_livre_certificate_curriculum_opt_ins opt_in
    where opt_in.turma_id = v_certificate.turma_id
  ) then
    v_curriculum := internal_academic.snapshot_curso_livre_certificate_curriculum(v_certificate.curso_id);

    update public.documentos_validacao validation
    set dados_emissao = coalesce(validation.dados_emissao, '{}'::jsonb)
      || jsonb_build_object('livreCurriculum', v_curriculum)
    where validation.codigo = v_code and validation.documento = 'certificado_livre'
      and validation.matricula_id = p_matricula_id;

    if not found then
      raise exception 'A validação nova do certificado Livre não foi encontrada para congelar sua grade.'
        using errcode = '55000';
    end if;
  end if;

  update public.certificados_academicos certificate
  set status = 'FINALIZADO',
      nota_final = p_nota_percentual,
      codigo_validacao = v_code,
      emitido_em = now(),
      emitido_por = auth.uid(),
      metadados = coalesce(certificate.metadados, '{}'::jsonb) || jsonb_build_object(
        'emissaoAutomatica', true,
        'origem', 'PROVA_FINAL_CURSO_LIVRE'
      ) || case when v_curriculum is not null then jsonb_build_object('livreCurriculum', v_curriculum)
        else '{}'::jsonb end,
      updated_at = now()
  where certificate.id = v_certificate.id
  returning * into v_certificate;
  return v_certificate;
end;
$function$;

revoke all on function internal_academic.finalize_curso_livre_certificate(uuid, numeric)
  from public, anon, authenticated, service_role;

commit;
