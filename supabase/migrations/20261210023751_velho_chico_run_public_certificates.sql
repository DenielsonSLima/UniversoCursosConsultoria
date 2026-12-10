begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('velho-chico-run-certificates', 'velho-chico-run-certificates', false, 16777216, array['application/pdf']);

create function internal_academic.velho_chico_run_eligible_certificates()
returns table (code text, object_name text, first_name text, cpf text)
language sql stable security definer
set search_path = ''
as $$
  select certificate.codigo_validacao,
    validation.id::text || '/' || md5(extract(epoch from validation.updated_at)::text || ':' || extract(epoch from certificate.updated_at)::text) || '.pdf',
    lower(extensions.unaccent(split_part(regexp_replace(btrim(validation.dados_emissao ->> 'studentName'), '[[:space:]]+', ' ', 'g'), ' ', 1))),
    regexp_replace(validation.dados_emissao ->> 'studentCpf', '[^0-9]', '', 'g')
  from internal_academic.curso_livre_conclusoes_administrativas approval
  join public.turmas class on class.id = approval.turma_id and class.evento_extensao
  join public.matriculas participant on participant.id = approval.matricula_id
    and participant.turma_id = class.id and participant.status = 'CONCLUIDO'
  join public.certificados_academicos certificate on certificate.id = approval.certificado_id
    and certificate.matricula_id = participant.id and certificate.aluno_id = participant.aluno_id
    and certificate.turma_id = class.id and certificate.polo_id = class.polo_id
    and certificate.curso_id = class.curso_id and certificate.codigo_validacao = approval.codigo_validacao
  join public.documentos_validacao validation on validation.codigo = certificate.codigo_validacao
    and validation.matricula_id = participant.id and validation.aluno_id = participant.aluno_id
    and validation.polo_id = class.polo_id and validation.documento = 'certificado_livre'
  where class.id = '9fbba3d0-1e2b-4df9-a4de-4cf85502a00b'::uuid
    and class.polo_id = 'ff20c5e3-c816-4ee6-b9e9-e731135c9a07'::uuid
    and certificate.modalidade = 'LIVRE' and certificate.status = 'FINALIZADO'
    and certificate.metadados ->> 'origem' = 'EVIDENCIA_ADMINISTRATIVA_CURSO_LIVRE'
    and validation.status = 'ATIVO' and validation.revogado_em is null
    and (validation.validade_ate is null or validation.validade_ate >= now());
$$;

revoke all on function internal_academic.velho_chico_run_eligible_certificates() from public, anon, authenticated;

create function internal_academic.can_prepare_velho_chico_run_certificates()
returns boolean
language sql stable
set search_path = ''
as $$
  select (select auth.uid()) is not null
    and public.gestor_can_read_turma('9fbba3d0-1e2b-4df9-a4de-4cf85502a00b'::uuid) is true
    and public.can_manage_secretaria_document('certificado_livre', 'ff20c5e3-c816-4ee6-b9e9-e731135c9a07'::uuid) is true;
$$;

revoke all on function internal_academic.can_prepare_velho_chico_run_certificates() from public, anon, authenticated;

create function public.list_velho_chico_run_certificates_to_publish()
returns table (code text, object_name text)
language sql stable security definer
set search_path = ''
as $$
  select eligible.code, eligible.object_name
  from internal_academic.velho_chico_run_eligible_certificates() eligible
  where internal_academic.can_prepare_velho_chico_run_certificates()
    and not exists (
      select 1 from storage.objects object
      where object.bucket_id = 'velho-chico-run-certificates' and object.name = eligible.object_name
    )
  order by eligible.code;
$$;

revoke all on function public.list_velho_chico_run_certificates_to_publish() from public, anon, authenticated;
grant execute on function public.list_velho_chico_run_certificates_to_publish() to authenticated;

create function public.can_upload_velho_chico_run_certificate(p_object_name text)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select internal_academic.can_prepare_velho_chico_run_certificates()
    and exists (
      select 1 from internal_academic.velho_chico_run_eligible_certificates() eligible
      where eligible.object_name = p_object_name
    );
$$;

revoke all on function public.can_upload_velho_chico_run_certificate(text) from public, anon, authenticated;
grant execute on function public.can_upload_velho_chico_run_certificate(text) to authenticated;

create policy "velho_chico_run_official_certificate_insert"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'velho-chico-run-certificates'
  and public.can_upload_velho_chico_run_certificate(name)
);

create function public.find_velho_chico_run_certificate(p_primeiro_nome text, p_cpf text)
returns text
language sql stable security invoker
set search_path = ''
as $$
  with matched as (
    select min(eligible.object_name) as object_name
    from internal_academic.velho_chico_run_eligible_certificates() eligible
    where p_cpf ~ '^[0-9]{11}$' and char_length(p_primeiro_nome) between 1 and 80
      and eligible.cpf = p_cpf
      and eligible.first_name = lower(extensions.unaccent(btrim(p_primeiro_nome)))
    having count(*) = 1
  )
  select matched.object_name from matched
  join storage.objects object
    on object.bucket_id = 'velho-chico-run-certificates' and object.name = matched.object_name;
$$;

revoke all on function public.find_velho_chico_run_certificate(text, text) from public, anon, authenticated;
grant execute on function internal_academic.velho_chico_run_eligible_certificates() to service_role;
grant execute on function public.find_velho_chico_run_certificate(text, text) to service_role;

commit;
