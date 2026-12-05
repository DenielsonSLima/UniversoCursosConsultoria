begin;

-- A projeção adicional exige autorização explícita por certificado e versão
-- da política. Esta migração não ativa certificados e não regrava emissões.
create table internal_academic.curso_livre_validacao_publica_opt_ins (
  validacao_id uuid not null references public.documentos_validacao(id) on delete cascade,
  certificado_id uuid not null references public.certificados_academicos(id) on delete cascade,
  politica_versao integer not null check (politica_versao > 0),
  nome_titular text not null
    check (char_length(btrim(nome_titular)) between 1 and 240 and nome_titular !~ '[[:digit:][:cntrl:]]'),
  cpf_mascarado text check (cpf_mascarado ~ '^[*]{3}[.][*]{3}[.][*]{3}-[0-9]{2}$'),
  data_inicio date not null,
  data_termino date not null,
  autorizacao_referencia text not null,
  autorizado_por_role name not null default session_user,
  autorizado_em timestamptz not null default now(),
  primary key (validacao_id, politica_versao),
  check (data_inicio <= data_termino)
);

alter table internal_academic.curso_livre_validacao_publica_opt_ins enable row level security;
revoke all on table internal_academic.curso_livre_validacao_publica_opt_ins
  from public, anon, authenticated, service_role;

create function internal_academic.habilitar_validacao_publica_curso_livre(
  p_codigo text,
  p_autorizacao_referencia text
)
returns void
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_autorizacao text := btrim(coalesce(p_autorizacao_referencia, ''));
  v_validacao jsonb;
  v_source record;
  v_inicio date;
  v_nome text;
  v_cpf_normalizado text;
  v_cpf_mascarado text;
begin
  if current_user <> 'postgres' or session_user <> 'postgres'
    or current_setting('role', true) not in ('none', 'postgres')
  then
    raise exception 'A autorização da consulta detalhada exige manutenção institucional.'
      using errcode = '42501';
  end if;

  if char_length(v_autorizacao) not between 1 and 240 or v_autorizacao ~ '[[:cntrl:]]' then
    raise exception 'Informe a referência da autorização de publicação para o certificado.'
      using errcode = '22023';
  end if;

  v_validacao := public.validar_documento_por_codigo(p_codigo);
  if v_validacao ->> 'type' is distinct from 'certificado_livre'
    or v_validacao ->> 'status' is distinct from 'ACTIVE'
  then
    raise exception 'A autorização exige um certificado Livre com validação pública ativa.'
      using errcode = '55000';
  end if;

  select validation.id as validacao_id, certificate.id as certificado_id, policy.versao as politica_versao,
    validation.dados_emissao, certificate.data_conclusao,
    certificate.metadados -> 'livreAcademicPeriod' as periodo
  into v_source
  from public.documentos_validacao validation
  join public.documentos_validacao_politicas policy on policy.documento = validation.documento
  join public.certificados_academicos certificate
    on certificate.codigo_validacao = validation.codigo
    and certificate.matricula_id = validation.matricula_id
    and certificate.aluno_id = validation.aluno_id
  where validation.codigo = v_validacao ->> 'code'
    and validation.documento = 'certificado_livre'
    and validation.status = 'ATIVO'
    and validation.validacao_publica
    and policy.validacao_publica
    and policy.consulta_publica_ativa
    and 'studentName' = any(policy.campos_publicos)
    and 'studentName' = any(validation.campos_publicos_emissao)
    and certificate.modalidade = 'LIVRE'
    and certificate.status = 'FINALIZADO'
    and certificate.metadados ->> 'origem' = 'EVIDENCIA_ADMINISTRATIVA_CURSO_LIVRE'
  for share of validation, policy, certificate;

  if not found or jsonb_typeof(v_source.dados_emissao -> 'studentName') is distinct from 'string'
    or jsonb_typeof(v_source.periodo -> 'startedOn') is distinct from 'string'
    or jsonb_typeof(v_source.periodo -> 'completedOn') is distinct from 'string'
    or v_source.periodo ->> 'completedOn' is distinct from to_char(v_source.data_conclusao, 'YYYY-MM-DD')
    or v_source.periodo ->> 'startedOn' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  then
    raise exception 'A emissão não tem identidade e período acadêmico congelados para a consulta detalhada.'
      using errcode = '55000';
  end if;

  begin
    v_inicio := (v_source.periodo ->> 'startedOn')::date;
  exception
    when invalid_datetime_format or datetime_field_overflow then
      raise exception 'O início acadêmico congelado do certificado Livre não é válido.'
        using errcode = '55000';
  end;

  v_nome := nullif(btrim(v_source.dados_emissao ->> 'studentName'), '');
  if v_nome is null or char_length(v_nome) > 240 or v_nome ~ '[[:digit:][:cntrl:]]'
    or v_inicio > v_source.data_conclusao
  then
    raise exception 'A identidade ou o período acadêmico congelado do certificado Livre é inconsistente.'
      using errcode = '55000';
  end if;

  if v_source.dados_emissao ->> 'studentCpf' ~ '^([0-9]{11}|[0-9]{3}[.][0-9]{3}[.][0-9]{3}-[0-9]{2})$' then
    v_cpf_normalizado := regexp_replace(v_source.dados_emissao ->> 'studentCpf', '[^0-9]', '', 'g');
    if public.is_valid_cpf(v_cpf_normalizado) then
      v_cpf_mascarado := '***.***.***-' || right(v_cpf_normalizado, 2);
    end if;
  end if;

  insert into internal_academic.curso_livre_validacao_publica_opt_ins (
    validacao_id, certificado_id, politica_versao, nome_titular, cpf_mascarado,
    data_inicio, data_termino, autorizacao_referencia
  ) values (
    v_source.validacao_id, v_source.certificado_id, v_source.politica_versao, v_nome, v_cpf_mascarado,
    v_inicio, v_source.data_conclusao, v_autorizacao
  )
  on conflict (validacao_id, politica_versao) do nothing;

  if not found and not exists (
    select 1 from internal_academic.curso_livre_validacao_publica_opt_ins opt_in
    where opt_in.validacao_id = v_source.validacao_id
      and opt_in.politica_versao = v_source.politica_versao
      and opt_in.autorizacao_referencia = v_autorizacao
  ) then
    raise exception 'Já existe autorização para este certificado na versão atual da política.'
      using errcode = '22023';
  end if;
end;
$function$;

revoke all on function internal_academic.habilitar_validacao_publica_curso_livre(text, text)
  from public, anon, authenticated, service_role;

create function public.validar_documento_por_codigo_v2(p_codigo text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_resultado jsonb := public.validar_documento_por_codigo(p_codigo);
  v_detail internal_academic.curso_livre_validacao_publica_opt_ins%rowtype;
  v_fields jsonb;
begin
  -- Os clientes anteriores continuam chamando a RPC original. A consulta
  -- canônica continua sendo a única autoridade para tipo, código e estado.
  if v_resultado ->> 'type' is distinct from 'certificado_livre'
    or v_resultado ->> 'status' is distinct from 'ACTIVE'
    or not coalesce((v_resultado -> 'visibleFields') ? 'studentName', false)
  then
    return v_resultado;
  end if;

  select opt_in.* into v_detail
  from public.documentos_validacao validation
  join public.documentos_validacao_politicas policy on policy.documento = validation.documento
  join internal_academic.curso_livre_validacao_publica_opt_ins opt_in
    on opt_in.validacao_id = validation.id and opt_in.politica_versao = policy.versao
  join public.certificados_academicos certificate
    on certificate.id = opt_in.certificado_id
    and certificate.codigo_validacao = validation.codigo
    and certificate.matricula_id = validation.matricula_id
    and certificate.aluno_id = validation.aluno_id
  where validation.codigo = v_resultado ->> 'code'
    and validation.documento = 'certificado_livre'
    and validation.status = 'ATIVO'
    and validation.validacao_publica
    and policy.validacao_publica
    and policy.consulta_publica_ativa
    and 'studentName' = any(policy.campos_publicos)
    and 'studentName' = any(validation.campos_publicos_emissao)
    and certificate.modalidade = 'LIVRE'
    and certificate.status = 'FINALIZADO';

  if not found then
    return v_resultado;
  end if;

  v_fields := ((v_resultado -> 'visibleFields') - array['studentCpf', 'studentBirthDate']::text[])
    || jsonb_build_array('academicPeriodStart', 'academicPeriodEnd');

  if v_detail.cpf_mascarado is not null then
    v_fields := v_fields || jsonb_build_array('maskedStudentCpf');
  end if;

  return (v_resultado - array['studentCpf', 'studentBirthDate']::text[]) || jsonb_build_object(
    'visibleFields', v_fields,
    'studentName', v_detail.nome_titular,
    'academicPeriodStart', to_char(v_detail.data_inicio, 'YYYY-MM-DD'),
    'academicPeriodEnd', to_char(v_detail.data_termino, 'YYYY-MM-DD'),
    'livreCertificateProfileVersion', 1
  ) || case
    when v_detail.cpf_mascarado is not null then jsonb_build_object('maskedStudentCpf', v_detail.cpf_mascarado)
    else '{}'::jsonb
  end;
end;
$function$;

revoke all on function public.validar_documento_por_codigo_v2(text)
  from public, anon, authenticated, service_role;
grant execute on function public.validar_documento_por_codigo_v2(text)
  to anon, authenticated;

commit;
