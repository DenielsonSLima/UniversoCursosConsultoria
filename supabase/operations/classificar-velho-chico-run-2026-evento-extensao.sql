-- Aplicar somente após autorização explícita para esta alteração em produção.
begin;

do $operacao$
declare
  v_turma constant uuid := '9fbba3d0-1e2b-4df9-a4de-4cf85502a00b';
  v_curso constant uuid := '886236bc-4055-41ed-a6b7-c518d2a3f300';
  v_polo constant uuid := 'ff20c5e3-c816-4ee6-b9e9-e731135c9a07';
  v_registro public.turmas%rowtype;
  v_comprovacoes integer;
  v_programas_distintos integer;
  v_emissoes_antes text;
  v_emissoes_depois text;
begin
  if current_user <> 'postgres' or session_user <> 'postgres'
    or coalesce(current_setting('role', true), 'none') not in ('none', 'postgres')
  then
    raise exception 'A classificação exige a sessão de manutenção institucional.' using errcode = '42501';
  end if;

  select class.* into v_registro
  from public.turmas class
  join public.cursos course on course.id = class.curso_id
  where class.id = v_turma
    and class.codigo = 'LIVRE-CORR-INT-PRO-11/26'
    and class.curso_id = v_curso
    and class.polo_id = v_polo
    and class.data_inicio = date '2026-11-23'
    and class.data_previsao_termino = date '2026-11-29'
    and class.vagas_totais = 65
    and course.modalidade = 'LIVRE'
    and course.carga_horaria = 40
    and (now() at time zone 'America/Maceio')::date > class.data_previsao_termino
  for update of class;

  if not found or not (
    (v_registro.status = 'EM_ANDAMENTO' and not v_registro.evento_extensao)
    or (v_registro.status = 'FINALIZADA' and v_registro.evento_extensao)
  ) then
    raise exception 'A turma ou seu estado atual diverge do evento aprovado.' using errcode = '55000';
  end if;

  if not exists (
    select 1 from public.turmas_livres_academico config
    join internal_academic.curso_livre_matricula_administrativa_opt_ins enrollment using (turma_id)
    join internal_academic.curso_livre_conclusao_administrativa_opt_ins completion using (turma_id)
    where config.turma_id = v_turma
      and config.professor_id is null and config.avaliacao_id is null
      and not enrollment.permitir_regularizacao_retroativa
      and completion.data_inicio_academica = v_registro.data_inicio
      and completion.data_conclusao_academica = v_registro.data_previsao_termino
  ) then
    raise exception 'A configuração da conclusão administrativa diverge da configuração do evento.' using errcode = '55000';
  end if;

  perform 1 from public.matriculas participant
  where participant.turma_id = v_turma order by participant.id for update;

  if (select count(*) from public.matriculas where turma_id = v_turma) <> 65
    or (select count(*) from public.certificados_academicos where turma_id = v_turma) <> 65
    or (select count(*) from internal_academic.curso_livre_conclusoes_administrativas where turma_id = v_turma) <> 65
    or exists (select 1 from public.aulas_turma where turma_id = v_turma)
    or exists (select 1 from public.diario_frequencia where turma_id = v_turma)
    or exists (select 1 from public.diario_notas where turma_id = v_turma)
    or exists (select 1 from public.diario_observacoes where turma_id = v_turma)
    or exists (select 1 from public.diario_praticas where turma_id = v_turma)
    or exists (select 1 from public.diarios_validacao where turma_id = v_turma)
    or exists (select 1 from public.turmas_plano_financeiro_unico where turma_id = v_turma)
    or exists (select 1 from public.matriculas_plano_financeiro_unico where turma_id = v_turma)
    or exists (select 1 from public.matriculas_plano_financeiro_unico_config where turma_id = v_turma)
    or exists (select 1 from public.inscricoes_online where turma_id = v_turma)
    or exists (
      select 1 from public.curso_livre_tentativas attempt
      join public.matriculas participant on participant.id = attempt.matricula_id
      where participant.turma_id = v_turma
    )
    or exists (
      select 1 from public.contas_receber receipt
      where receipt.turma_id = v_turma or receipt.matricula_id in (
        select participant.id from public.matriculas participant where participant.turma_id = v_turma
      )
    )
  then
    raise exception 'A turma contém divergências no total de participantes ou registros de operação regular.'
      using errcode = '55000';
  end if;

  perform 1
  from public.certificados_academicos certificate
  join public.documentos_validacao validation on validation.codigo = certificate.codigo_validacao
  where certificate.turma_id = v_turma
  order by certificate.id
  for share of certificate, validation;

  select count(*), count(distinct certificate.metadados -> 'livreCurriculum'),
    md5(jsonb_agg(jsonb_build_array(to_jsonb(certificate), to_jsonb(validation)) order by certificate.id)::text)
  into v_comprovacoes, v_programas_distintos, v_emissoes_antes
  from public.matriculas participant
  join internal_academic.curso_livre_conclusoes_administrativas approval
    on approval.matricula_id = participant.id and approval.turma_id = participant.turma_id
  join public.certificados_academicos certificate
    on certificate.id = approval.certificado_id
    and certificate.codigo_validacao = approval.codigo_validacao
    and certificate.turma_id = participant.turma_id
    and certificate.matricula_id = participant.id
    and certificate.aluno_id = participant.aluno_id
  join public.documentos_validacao validation
    on validation.codigo = certificate.codigo_validacao
    and validation.matricula_id = participant.id
    and validation.aluno_id = participant.aluno_id
    and validation.documento = 'certificado_livre'
  where participant.turma_id = v_turma and participant.status = 'CONCLUIDO'
    and approval.data_inicio_academica = v_registro.data_inicio
    and approval.data_conclusao_academica = v_registro.data_previsao_termino
    and certificate.status = 'FINALIZADO'
    and certificate.modalidade = 'LIVRE'
    and certificate.metadados ->> 'origem' = 'EVIDENCIA_ADMINISTRATIVA_CURSO_LIVRE'
    and certificate.metadados #> '{livreCurriculum,totalHours}' = '40'::jsonb
    and certificate.metadados #> '{livreCurriculum,version}' = '1'::jsonb
    and case when jsonb_typeof(certificate.metadados #> '{livreCurriculum,rows}') = 'array' then
      jsonb_array_length(certificate.metadados #> '{livreCurriculum,rows}') = 10
      and not exists (
        select 1 from jsonb_array_elements(certificate.metadados #> '{livreCurriculum,rows}')
          with ordinality activity(item, position)
        where activity.item -> 'encontro' is distinct from to_jsonb(activity.position)
          or activity.item -> 'cargaHoraria' is distinct from '4'::jsonb
          or jsonb_typeof(activity.item -> 'titulo') is distinct from 'string'
          or nullif(btrim(activity.item ->> 'titulo'), '') is null
      )
    else false end
    and validation.dados_emissao -> 'livreCurriculum' = certificate.metadados -> 'livreCurriculum'
    and validation.status = 'ATIVO';

  if v_comprovacoes <> 65 or v_programas_distintos <> 1 then
    raise exception 'Os 65 certificados e suas evidências precisam corresponder à turma.' using errcode = '55000';
  end if;

  if not v_registro.evento_extensao then
    update public.turmas set status = 'FINALIZADA', evento_extensao = true where id = v_turma;
  end if;

  select md5(jsonb_agg(jsonb_build_array(to_jsonb(certificate), to_jsonb(validation)) order by certificate.id)::text)
    into v_emissoes_depois
  from public.certificados_academicos certificate
  join public.documentos_validacao validation on validation.codigo = certificate.codigo_validacao
  where certificate.turma_id = v_turma;

  if v_emissoes_depois is distinct from v_emissoes_antes then
    raise exception 'Os certificados e códigos devem permanecer com o conteúdo original.' using errcode = '55000';
  end if;
end;
$operacao$;

commit;
