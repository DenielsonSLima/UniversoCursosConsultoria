begin;

alter table public.turmas add column evento_extensao boolean not null default false;
alter table public.turmas add constraint turma_evento_extensao_encerrado_gratuito check (
  not evento_extensao or (
    status = 'FINALIZADA'
    and polo_id is not null
    and data_inicio is not null
    and data_previsao_termino is not null
    and data_inicio <= data_previsao_termino
    and not coalesce(permitir_inscricoes_online, false)
    and not coalesce(cobrar_matricula, false)
    and not coalesce(cobrar_rematricula, false)
    and not coalesce(gerar_cobrancas_futuras, false)
    and not coalesce(sincronizar_asaas_futuro, false)
    and coalesce(valor_matricula, 0) = 0
    and coalesce(valor_rematricula, 0) = 0
    and coalesce(qtd_parcelas, 0) = 0
    and coalesce(valor_parcela, 0) = 0
  )
);

create function internal_academic.proteger_classificacao_evento_extensao()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_alterou_classificacao boolean;
begin
  if tg_op = 'INSERT' then
    v_alterou_classificacao := new.evento_extensao;
  else
    v_alterou_classificacao := old.evento_extensao is distinct from new.evento_extensao;
    if old.evento_extensao and (
      new.curso_id is distinct from old.curso_id
      or new.polo_id is distinct from old.polo_id
      or new.data_inicio is distinct from old.data_inicio
      or new.data_previsao_termino is distinct from old.data_previsao_termino
    ) then
      raise exception 'O curso, o polo e o período do evento de extensão estão registrados.'
        using errcode = '55000';
    end if;
  end if;

  if not v_alterou_classificacao then
    return new;
  end if;
  if current_user <> 'postgres' or session_user <> 'postgres'
    or coalesce(current_setting('role', true), 'none') not in ('none', 'postgres')
  then
    raise exception 'A classificação do evento exige manutenção institucional.'
      using errcode = '42501';
  end if;
  if new.evento_extensao and (
    new.data_previsao_termino > (now() at time zone 'America/Maceio')::date
    or not exists (
      select 1 from public.cursos course where course.id = new.curso_id and course.modalidade = 'LIVRE'
    )
  ) then
    raise exception 'A classificação exige um evento de Curso Livre cujo período já terminou.'
      using errcode = '55000';
  end if;
  return new;
end;
$function$;

revoke all on function internal_academic.proteger_classificacao_evento_extensao()
  from public, anon, authenticated, service_role;

create trigger proteger_classificacao_evento_extensao
before insert or update of evento_extensao, curso_id, polo_id, data_inicio, data_previsao_termino
on public.turmas for each row execute function internal_academic.proteger_classificacao_evento_extensao();

create function internal_academic.proteger_evento_extensao_registro_regular()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_evento_extensao boolean;
begin
  -- Sincroniza com a consolidação da turma, que mantém o registro sob FOR UPDATE.
  select class.evento_extensao into v_evento_extensao
  from public.turmas class where class.id = new.turma_id
  for key share;
  if v_evento_extensao then
    raise exception 'O evento de extensão usa conclusão por evidência e não admite registros de aula, diário ou plano financeiro.'
      using errcode = '55000';
  end if;
  return new;
end;
$function$;

revoke all on function internal_academic.proteger_evento_extensao_registro_regular()
  from public, anon, authenticated, service_role;

do $triggers$
declare
  v_tabela text;
begin
  foreach v_tabela in array array[
    'aulas_turma',
    'diario_frequencia',
    'diario_notas',
    'diario_observacoes',
    'diario_praticas',
    'diarios_validacao',
    'turmas_plano_financeiro_unico',
    'matriculas_plano_financeiro_unico',
    'matriculas_plano_financeiro_unico_config'
  ] loop
    execute format(
      'create trigger proteger_evento_extensao_registro_regular before insert or update on public.%I
      for each row execute function internal_academic.proteger_evento_extensao_registro_regular()', v_tabela
    );
  end loop;
end;
$triggers$;

create function public.get_gestao_curso_livre_evento(p_turma_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_participantes integer;
  v_certificados integer;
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

  select count(*), count(validation.id),
    count(distinct certificate.metadados -> 'livreCurriculum'),
    (array_agg(distinct certificate.metadados -> 'livreCurriculum')
      filter (where certificate.metadados ? 'livreCurriculum'))[1]
  into v_participantes, v_certificados, v_programas_distintos, v_programa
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
    and validation.status = 'ATIVO'
    and certificate.status = 'FINALIZADO'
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
    'certificados', v_certificados
  );
end;
$function$;

revoke all on function public.get_gestao_curso_livre_evento(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.get_gestao_curso_livre_evento(uuid) to authenticated;

commit;
