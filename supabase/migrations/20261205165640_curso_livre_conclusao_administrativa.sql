begin;

-- As políticas são inseridas por migração operacional após aprovação da Secretaria.
-- Esta migração não habilita turmas nem grava evidências.
create table internal_academic.curso_livre_conclusao_administrativa_opt_ins (
  turma_id uuid primary key
    references public.turmas_livres_academico(turma_id) on delete cascade,
  criterio text not null check (char_length(btrim(criterio)) between 1 and 1000),
  aprovacao_coordenacao_referencia text not null
    check (char_length(btrim(aprovacao_coordenacao_referencia)) between 1 and 240),
  data_inicio_academica date not null,
  data_conclusao_academica date not null,
  configurado_em timestamptz not null default now(),
  check (data_inicio_academica <= data_conclusao_academica)
);

create table internal_academic.curso_livre_conclusoes_administrativas (
  matricula_id uuid primary key references public.matriculas(id) on delete restrict,
  turma_id uuid not null references public.turmas(id) on delete restrict,
  request_id uuid not null unique,
  criterio text not null,
  evidencia_referencia text not null,
  data_inicio_academica date not null,
  data_conclusao_academica date not null,
  aprovacao_coordenacao_referencia text not null,
  aprovado_por uuid,
  origem text not null check (origem in ('PORTAL_SECRETARIA', 'OPERACAO_POSTGRES')),
  executado_por_role name not null,
  check ((origem = 'PORTAL_SECRETARIA') = (aprovado_por is not null)),
  aprovado_em timestamptz not null default now(),
  certificado_id uuid references public.certificados_academicos(id) on delete restrict,
  codigo_validacao text,
  check ((certificado_id is null) = (codigo_validacao is null))
);

revoke all on table
  internal_academic.curso_livre_conclusao_administrativa_opt_ins,
  internal_academic.curso_livre_conclusoes_administrativas
from public, anon, authenticated, service_role;

create function internal_academic.curso_livre_conclusao_aprovada(
  p_matricula_id uuid,
  p_turma_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1 from public.curso_livre_tentativas attempt
    where attempt.matricula_id = p_matricula_id and attempt.status = 'APROVADA'
  ) or exists (
    select 1 from internal_academic.curso_livre_conclusoes_administrativas approval
    where approval.matricula_id = p_matricula_id and approval.turma_id = p_turma_id
  );
$function$;

revoke all on function internal_academic.curso_livre_conclusao_aprovada(uuid, uuid)
  from public, anon, authenticated, service_role;

create or replace function internal_academic.guard_curso_livre_completion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if upper(coalesce(new.status, '')) = 'CONCLUIDO'
    and (tg_op = 'INSERT' or upper(coalesce(old.status, '')) <> 'CONCLUIDO')
    and exists (
      select 1 from public.turmas class
      join public.cursos course on course.id = class.curso_id
      where class.id = new.turma_id and upper(coalesce(course.modalidade, '')) = 'LIVRE'
    )
    and not internal_academic.curso_livre_conclusao_aprovada(new.id, new.turma_id)
  then
    raise exception 'A matrícula Livre exige aprovação na prova final ou conclusão administrativa por evidência.'
      using errcode = '23514';
  end if;
  return new;
end;
$function$;

create or replace function internal_academic.guard_curso_livre_certificate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if upper(coalesce(new.modalidade, '')) = 'LIVRE'
    and upper(coalesce(new.status, '')) = 'FINALIZADO'
    and (tg_op = 'INSERT' or upper(coalesce(old.status, '')) <> 'FINALIZADO')
    and not internal_academic.curso_livre_conclusao_aprovada(new.matricula_id, new.turma_id)
  then
    raise exception 'O certificado Livre exige aprovação na prova final ou conclusão administrativa por evidência.'
      using errcode = '23514';
  end if;
  return new;
end;
$function$;

create function internal_academic.preserve_livre_certificate_academic_period()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if (new.metadados -> 'livreAcademicPeriod') is distinct from (old.metadados -> 'livreAcademicPeriod')
    or new.data_conclusao is distinct from old.data_conclusao
  then
    raise exception 'O período acadêmico deste certificado Livre já foi congelado.'
      using errcode = '55000';
  end if;
  return new;
end;
$function$;

revoke all on function internal_academic.preserve_livre_certificate_academic_period()
  from public, anon, authenticated, service_role;

create trigger preserve_livre_certificate_academic_period
before update of data_conclusao, metadados on public.certificados_academicos
for each row when (old.metadados ? 'livreAcademicPeriod')
execute function internal_academic.preserve_livre_certificate_academic_period();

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
  v_administrative boolean := false;
  v_approval internal_academic.curso_livre_conclusoes_administrativas%rowtype;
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

  -- A prova online sempre fornece nota. A aprovação por evidência tem registro próprio.
  if p_nota_percentual is null then
    select approval.* into v_approval
    from internal_academic.curso_livre_conclusoes_administrativas approval
    where approval.matricula_id = p_matricula_id and approval.turma_id = v_certificate.turma_id;
    if not found then
      raise exception 'A conclusão administrativa do Curso Livre exige aprovação registrada.'
        using errcode = '23514';
    end if;
    v_administrative := true;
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
      data_conclusao = case when v_administrative then v_approval.data_conclusao_academica
        else certificate.data_conclusao end,
      codigo_validacao = v_code,
      emitido_em = now(),
      emitido_por = auth.uid(),
      metadados = coalesce(certificate.metadados, '{}'::jsonb) || jsonb_build_object(
        'emissaoAutomatica', not v_administrative,
        'origem', case when v_administrative then 'EVIDENCIA_ADMINISTRATIVA_CURSO_LIVRE'
          else 'PROVA_FINAL_CURSO_LIVRE' end
      ) || case when v_administrative then jsonb_build_object('livreAcademicPeriod', jsonb_build_object(
          'startedOn', v_approval.data_inicio_academica,
          'completedOn', v_approval.data_conclusao_academica
        ))
        else '{}'::jsonb end
        || case when v_curriculum is not null then jsonb_build_object('livreCurriculum', v_curriculum)
        else '{}'::jsonb end,
      updated_at = now()
  where certificate.id = v_certificate.id
  returning * into v_certificate;
  return v_certificate;
end;
$function$;

revoke all on function internal_academic.finalize_curso_livre_certificate(uuid, numeric)
  from public, anon, authenticated, service_role;

create function public.get_curso_livre_conclusao_administrativa(p_turma_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_criterio text;
begin
  if auth.uid() is null or not exists (
    select 1 from public.turmas class
    join public.cursos course on course.id = class.curso_id
    where class.id = p_turma_id and course.modalidade = 'LIVRE'
      and class.polo_id is not null
      and public.can_manage_secretaria_document('certificado_livre', class.polo_id)
  ) then
    raise exception 'Sem permissão para consultar a conclusão administrativa desta turma.'
      using errcode = '42501';
  end if;

  select policy.criterio into v_criterio
  from internal_academic.curso_livre_conclusao_administrativa_opt_ins policy
  join internal_academic.curso_livre_certificate_curriculum_opt_ins curriculum
    using (turma_id)
  join public.turmas class on class.id = policy.turma_id
  where policy.turma_id = p_turma_id
    and policy.data_inicio_academica = class.data_inicio
    and policy.data_conclusao_academica = class.data_previsao_termino
    and policy.data_conclusao_academica <= (now() at time zone 'America/Maceio')::date;

  return jsonb_build_object('habilitada', v_criterio is not null, 'criterio', v_criterio);
end;
$function$;

create function internal_academic.concluir_curso_livre_por_evidencia(
  p_matricula_id uuid,
  p_evidencia_referencia text,
  p_request_id uuid,
  p_origem text,
  p_aprovacao_coordenacao_referencia text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor_id uuid := auth.uid();
  v_evidence text := btrim(coalesce(p_evidencia_referencia, ''));
  v_turma_id uuid;
  v_class record;
  v_enrollment_status text;
  v_policy internal_academic.curso_livre_conclusao_administrativa_opt_ins%rowtype;
  v_is_operation boolean := false;
  v_coordination_reference text := nullif(btrim(p_aprovacao_coordenacao_referencia), '');
  v_approval internal_academic.curso_livre_conclusoes_administrativas%rowtype;
  v_certificate public.certificados_academicos%rowtype;
  v_previous_enrollment_guard text;
begin
  if p_matricula_id is null or p_request_id is null
    or char_length(v_evidence) not between 1 and 240
    or v_evidence ~ '[[:cntrl:]]'
  then
    raise exception 'Informe matrícula, identificação da solicitação e referência documental da evidência.'
      using errcode = '22023';
  end if;

  if p_origem = 'OPERACAO_POSTGRES' then
    v_is_operation := session_user = 'postgres'
      and current_setting('role', true) in ('none', 'postgres')
      and v_actor_id is null
      and v_coordination_reference is not null;
    if v_is_operation is not true then
      raise exception 'Operação de manutenção sem sessão postgres ou aprovação da coordenação.'
        using errcode = '42501';
    end if;
  elsif p_origem is distinct from 'PORTAL_SECRETARIA' or v_actor_id is null then
    raise exception 'A conclusão exige a identidade da Secretaria.' using errcode = '42501';
  end if;

  select enrollment.turma_id into v_turma_id
  from public.matriculas enrollment
  join public.turmas class on class.id = enrollment.turma_id
  join public.cursos course on course.id = class.curso_id
  where enrollment.id = p_matricula_id and course.modalidade = 'LIVRE'
    and class.polo_id is not null
    and (v_is_operation or public.can_manage_secretaria_document('certificado_livre', class.polo_id));
  if not found then
    raise exception 'Sem permissão para concluir esta matrícula de Curso Livre.'
      using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    'curso-livre-conclusao-administrativa:' || p_request_id::text, 0
  ));

  -- A matrícula em lote também bloqueia a turma antes de gravar matrículas.
  select class.polo_id, class.data_inicio, class.data_previsao_termino, course.modalidade
  into v_class
  from public.turmas class
  join public.cursos course on course.id = class.curso_id
  where class.id = v_turma_id
  for share of class, course;

  if not found or v_class.modalidade <> 'LIVRE' or v_class.polo_id is null
    or (not v_is_operation
      and public.can_manage_secretaria_document('certificado_livre', v_class.polo_id) is not true)
  then
    raise exception 'Sem permissão para concluir esta matrícula de Curso Livre.'
      using errcode = '42501';
  end if;

  -- O envio da prova também bloqueia a matrícula antes de alterar o estado.
  select enrollment.status into v_enrollment_status
  from public.matriculas enrollment
  where enrollment.id = p_matricula_id and enrollment.turma_id = v_turma_id
  for no key update;
  if not found then
    raise exception 'A matrícula mudou de turma durante a operação. Recarregue os dados.'
      using errcode = '40001';
  end if;

  select approval.* into v_approval
  from internal_academic.curso_livre_conclusoes_administrativas approval
  where approval.request_id = p_request_id;
  if found then
    if v_approval.aprovado_por is distinct from v_actor_id
      or v_approval.matricula_id is distinct from p_matricula_id
      or v_approval.turma_id is distinct from v_turma_id
      or v_approval.origem is distinct from p_origem
      or v_approval.evidencia_referencia is distinct from v_evidence
      or (v_is_operation
        and v_approval.aprovacao_coordenacao_referencia is distinct from v_coordination_reference)
    then
      raise exception 'Esta solicitação já foi usada com outra intenção.' using errcode = '22023';
    end if;
    return jsonb_build_object(
      'matricula_id', p_matricula_id, 'certificado_id', v_approval.certificado_id,
      'codigo_validacao', v_approval.codigo_validacao, 'reutilizado', true
    );
  end if;

  if upper(coalesce(v_enrollment_status, '')) <> 'ATIVO'
    or internal_academic.curso_livre_conclusao_aprovada(p_matricula_id, v_turma_id)
  then
    raise exception 'A conclusão administrativa exige matrícula ativa sem conclusão aprovada.'
      using errcode = '55000';
  end if;

  select policy.* into v_policy
  from internal_academic.curso_livre_conclusao_administrativa_opt_ins policy
  join internal_academic.curso_livre_certificate_curriculum_opt_ins curriculum
    using (turma_id)
  where policy.turma_id = v_turma_id
  for share of policy, curriculum;
  if not found then
    raise exception 'Esta turma não está habilitada para conclusão por evidência com programa no certificado.'
      using errcode = '55000';
  end if;

  if v_policy.data_inicio_academica is distinct from v_class.data_inicio
    or v_policy.data_conclusao_academica is distinct from v_class.data_previsao_termino
    or v_policy.data_conclusao_academica > (now() at time zone 'America/Maceio')::date
  then
    raise exception 'O período acadêmico aprovado deve corresponder ao período já encerrado da turma.'
      using errcode = '55000';
  end if;

  if v_is_operation and v_policy.aprovacao_coordenacao_referencia <> v_coordination_reference then
    raise exception 'A referência da aprovação da coordenação não corresponde à política desta turma.'
      using errcode = '42501';
  end if;

  select certificate.* into v_certificate
  from public.certificados_academicos certificate
  where certificate.matricula_id = p_matricula_id
  for update;
  if found and v_certificate.status <> 'PENDENTE' then
    raise exception 'Esta matrícula já tem um certificado finalizado ou cancelado.'
      using errcode = '55000';
  end if;

  insert into internal_academic.curso_livre_conclusoes_administrativas (
    matricula_id, turma_id, request_id, criterio, evidencia_referencia,
    data_inicio_academica, data_conclusao_academica,
    aprovacao_coordenacao_referencia, aprovado_por, origem, executado_por_role
  ) values (
    p_matricula_id, v_turma_id, p_request_id, v_policy.criterio, v_evidence,
    v_policy.data_inicio_academica, v_policy.data_conclusao_academica,
    v_policy.aprovacao_coordenacao_referencia, v_actor_id, p_origem, session_user
  );

  v_previous_enrollment_guard := current_setting('app.nontechnical_single_plan_enrollment', true);
  perform set_config('app.nontechnical_single_plan_enrollment', 'on', true);
  update public.matriculas enrollment
  set status = 'CONCLUIDO'
  where enrollment.id = p_matricula_id;
  perform set_config('app.nontechnical_single_plan_enrollment',
    coalesce(v_previous_enrollment_guard, ''), true);

  v_certificate := internal_academic.finalize_curso_livre_certificate(p_matricula_id, null);
  if v_certificate.status is distinct from 'FINALIZADO' or v_certificate.codigo_validacao is null
    or not coalesce(v_certificate.metadados ? 'livreCurriculum', false)
    or v_certificate.metadados ->> 'origem' is distinct from 'EVIDENCIA_ADMINISTRATIVA_CURSO_LIVRE'
  then
    raise exception 'O certificado não congelou o programa aprovado para esta turma.'
      using errcode = '55000';
  end if;

  update internal_academic.curso_livre_conclusoes_administrativas approval
  set certificado_id = v_certificate.id, codigo_validacao = v_certificate.codigo_validacao
  where approval.matricula_id = p_matricula_id;

  return jsonb_build_object(
    'matricula_id', p_matricula_id, 'certificado_id', v_certificate.id,
    'codigo_validacao', v_certificate.codigo_validacao, 'reutilizado', false
  );
end;
$function$;

revoke all on function internal_academic.concluir_curso_livre_por_evidencia(uuid, text, uuid, text, text)
  from public, anon, authenticated, service_role;

create function public.concluir_curso_livre_por_evidencia(
  p_matricula_id uuid,
  p_evidencia_referencia text,
  p_request_id uuid
)
returns jsonb
language sql
security definer
set search_path = ''
as $function$
  select internal_academic.concluir_curso_livre_por_evidencia(
    p_matricula_id, p_evidencia_referencia, p_request_id, 'PORTAL_SECRETARIA', null
  );
$function$;

revoke all on function public.get_curso_livre_conclusao_administrativa(uuid),
  public.concluir_curso_livre_por_evidencia(uuid, text, uuid)
from public, anon, authenticated, service_role;
grant execute on function public.get_curso_livre_conclusao_administrativa(uuid),
  public.concluir_curso_livre_por_evidencia(uuid, text, uuid)
to authenticated;

commit;
