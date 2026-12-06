begin;

CREATE OR REPLACE FUNCTION public.get_gestao_curso_livre_evento(p_turma_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_participantes integer;
  v_certificados_ativos integer;
  v_certificados_emitidos integer;
  v_programas_distintos integer;
  v_programa jsonb;
  v_carga_horaria integer;
  v_soma_horas bigint;
  v_programacao jsonb;
begin
  if (select auth.uid()) is null
    or public.gestor_can_read_turma(p_turma_id) is not true
    or (
      public.gestor_has_tab('gestao', 'resumo') is not true
      and public.gestor_has_tab('gestao', 'grade') is not true
    )
    or not exists (select 1 from public.turmas class where class.id = p_turma_id and class.evento_extensao)
  then
    return null;
  end if;

  select count(*),
    count(validation.id) filter (where certificate.status = 'FINALIZADO' and validation.status = 'ATIVO'),
    count(certificate.id) filter (where certificate.status in ('FINALIZADO', 'CANCELADO')),
    count(distinct certificate.metadados -> 'livreCurriculum'),
    (array_agg(distinct certificate.metadados -> 'livreCurriculum')
      filter (where certificate.metadados ? 'livreCurriculum'))[1]
  into v_participantes, v_certificados_ativos, v_certificados_emitidos, v_programas_distintos, v_programa
  from internal_academic.curso_livre_conclusoes_administrativas approval
  join public.matriculas participant
    on participant.id = approval.matricula_id
    and participant.turma_id = approval.turma_id
    and participant.status = 'CONCLUIDO'
  left join public.certificados_academicos certificate
    on certificate.id = approval.certificado_id
    and certificate.matricula_id = participant.id
    and certificate.aluno_id = participant.aluno_id
    and certificate.turma_id = approval.turma_id
    and certificate.codigo_validacao = approval.codigo_validacao
    and certificate.modalidade = 'LIVRE'
    and certificate.metadados ->> 'origem' = 'EVIDENCIA_ADMINISTRATIVA_CURSO_LIVRE'
  left join public.documentos_validacao validation
    on validation.codigo = certificate.codigo_validacao
    and validation.matricula_id = participant.id
    and validation.aluno_id = participant.aluno_id
    and validation.documento = 'certificado_livre'
  where approval.turma_id = p_turma_id;

  if v_programas_distintos <> 1
    or v_programa -> 'version' is distinct from '1'::jsonb
    or jsonb_typeof(v_programa -> 'totalHours') is distinct from 'number'
    or jsonb_typeof(v_programa -> 'rows') is distinct from 'array'
  then
    raise exception 'O programa registrado nos certificados deste evento está ausente ou diverge.'
      using errcode = '55000';
  end if;

  if (v_programa -> 'totalHours')::numeric < 1
    or (v_programa -> 'totalHours')::numeric > 2147483647
    or trunc((v_programa -> 'totalHours')::numeric) <> (v_programa -> 'totalHours')::numeric
    or exists (
      select 1 from jsonb_array_elements(v_programa -> 'rows') with ordinality row(item, position)
      where row.item -> 'encontro' is distinct from to_jsonb(row.position)
        or jsonb_typeof(row.item -> 'titulo') is distinct from 'string'
        or nullif(btrim(row.item ->> 'titulo'), '') is null
        or case when jsonb_typeof(row.item -> 'cargaHoraria') = 'number' then
          (row.item -> 'cargaHoraria')::numeric < 1
          or (row.item -> 'cargaHoraria')::numeric > 2147483647
          or trunc((row.item -> 'cargaHoraria')::numeric) <> (row.item -> 'cargaHoraria')::numeric
        else true end
    )
  then
    raise exception 'A programação registrada contém atividades ou cargas horárias inconsistentes.'
      using errcode = '55000';
  end if;

  v_carga_horaria := (v_programa -> 'totalHours')::integer;
  select jsonb_agg(jsonb_build_object(
      'encontro', row.position,
      'titulo', row.item ->> 'titulo',
      'cargaHoraria', (row.item -> 'cargaHoraria')::integer
    ) order by row.position), sum((row.item -> 'cargaHoraria')::integer)
  into v_programacao, v_soma_horas
  from jsonb_array_elements(v_programa -> 'rows') with ordinality row(item, position);

  if v_soma_horas is distinct from v_carga_horaria::bigint then
    raise exception 'A soma das atividades difere da carga horária registrada.'
      using errcode = '55000';
  end if;

  return jsonb_build_object(
    'cargaHoraria', v_carga_horaria,
    'programacao', v_programacao,
    'participantes', v_participantes,
    'certificados', v_certificados_ativos,
    'certificadosEmitidos', v_certificados_emitidos,
    'certificadosAtivos', v_certificados_ativos
  );
end;
$function$;

-- O sinal contém apenas a turma, sob o mesmo canal e o mesmo RLS da Gestão.
create function internal_academic.emitir_sinal_certificacao_evento_extensao()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_turma_id uuid;
  v_polo_id uuid;
  v_matricula_id uuid;
  v_certificado_id uuid;
  v_codigo text;
  v_aluno_id uuid;
  v_event_id bigint;
begin
  if tg_table_name = 'curso_livre_conclusoes_administrativas' then
    if tg_op = 'DELETE' then
      v_turma_id := old.turma_id;
    else
      v_turma_id := new.turma_id;
    end if;
    select class.polo_id into v_polo_id
    from public.turmas class where class.id = v_turma_id and class.evento_extensao;
    if not found then return null; end if;
  elsif tg_table_name = 'documentos_validacao' then
    if tg_op = 'DELETE' then
      if old.documento <> 'certificado_livre' then return null; end if;
      v_codigo := old.codigo;
      v_matricula_id := old.matricula_id;
      v_aluno_id := old.aluno_id;
    else
      if new.documento <> 'certificado_livre' then return null; end if;
      v_codigo := new.codigo;
      v_matricula_id := new.matricula_id;
      v_aluno_id := new.aluno_id;
    end if;
  else
    if new.modalidade <> 'LIVRE' then return null; end if;
    v_certificado_id := new.id;
    v_codigo := new.codigo_validacao;
    v_matricula_id := new.matricula_id;
    v_aluno_id := new.aluno_id;
  end if;

  if v_turma_id is null then
    select class.id, class.polo_id into v_turma_id, v_polo_id
    from internal_academic.curso_livre_conclusoes_administrativas approval
    join public.turmas class on class.id = approval.turma_id and class.evento_extensao
    join public.matriculas participant on participant.id = approval.matricula_id
      and participant.turma_id = class.id and participant.aluno_id = v_aluno_id and participant.status = 'CONCLUIDO'
    join public.certificados_academicos certificate on certificate.id = approval.certificado_id
      and certificate.turma_id = class.id and certificate.matricula_id = participant.id
      and certificate.aluno_id = participant.aluno_id and certificate.codigo_validacao = approval.codigo_validacao
      and certificate.modalidade = 'LIVRE'
      and certificate.metadados ->> 'origem' = 'EVIDENCIA_ADMINISTRATIVA_CURSO_LIVRE'
    where approval.matricula_id = v_matricula_id and approval.codigo_validacao = v_codigo
      and (v_certificado_id is null or certificate.id = v_certificado_id);
  end if;

  if v_turma_id is not null then
    insert into public.gestao_realtime_events (source_table, event_type, entity_id, turma_id, polo_id)
    values ('curso_livre_evento_certificados', tg_op, v_turma_id, v_turma_id, v_polo_id)
    returning id into v_event_id;

    if v_event_id % 100 = 0 then
      delete from public.gestao_realtime_events where created_at < now() - interval '24 hours';
    end if;
  end if;

  return null;
end;
$function$;

revoke all on function internal_academic.emitir_sinal_certificacao_evento_extensao()
  from public, anon, authenticated, service_role;

create trigger documentos_validacao_livre_evento_gestao_status
after update of status on public.documentos_validacao
for each row when (old.status is distinct from new.status and new.documento = 'certificado_livre')
execute function internal_academic.emitir_sinal_certificacao_evento_extensao();

create trigger documentos_validacao_livre_evento_gestao_insercao
after insert on public.documentos_validacao
for each row when (new.documento = 'certificado_livre')
execute function internal_academic.emitir_sinal_certificacao_evento_extensao();

create trigger documentos_validacao_livre_evento_gestao_exclusao
after delete on public.documentos_validacao
for each row when (old.documento = 'certificado_livre')
execute function internal_academic.emitir_sinal_certificacao_evento_extensao();

create trigger certificados_academicos_livre_evento_gestao_status
after update of status on public.certificados_academicos
for each row when (old.status is distinct from new.status and new.modalidade = 'LIVRE')
execute function internal_academic.emitir_sinal_certificacao_evento_extensao();

-- A conclusão vincula o certificado após registrar sua emissão e o código.
create trigger curso_livre_conclusao_evento_gestao_vinculo
after update of certificado_id, codigo_validacao on internal_academic.curso_livre_conclusoes_administrativas
for each row when (
  old.certificado_id is distinct from new.certificado_id
  or old.codigo_validacao is distinct from new.codigo_validacao
)
execute function internal_academic.emitir_sinal_certificacao_evento_extensao();

create trigger curso_livre_conclusao_evento_gestao_existencia
after insert or delete on internal_academic.curso_livre_conclusoes_administrativas
for each row execute function internal_academic.emitir_sinal_certificacao_evento_extensao();

commit;
