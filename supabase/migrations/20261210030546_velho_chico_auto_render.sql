begin;

create table internal_academic.velho_chico_render_tickets (
  ticket_hash bytea primary key,
  object_name text not null,
  expires_at timestamptz not null
);
create index velho_chico_render_ticket_expires_idx
  on internal_academic.velho_chico_render_tickets (expires_at);
alter table internal_academic.velho_chico_render_tickets enable row level security;
revoke all on internal_academic.velho_chico_render_tickets from public, anon, authenticated, service_role;

create function internal_academic.velho_chico_renderable_certificates()
returns table (code text, object_name text, first_name text, cpf text)
language sql stable
set search_path = ''
as $$
  with settings as (
    select concat_ws(':',
      (select extract(epoch from d.updated_at) from public.documentos_templates d where d.id = 'diplomas'),
      (select extract(epoch from d.updated_at) from public.documentos_templates d where d.id = 'assinaturas'),
      (select max(extract(epoch from s.updated_at)) from public.assinaturas_pessoas s
       where s.chave_legada in ('diretoriaGeral','secretaria','coordenacao'))
    ) as revision
  )
  select e.code, split_part(e.object_name, '/', 1) || '/' || md5(e.object_name || ':' || settings.revision) || '.pdf',
    e.first_name, e.cpf
  from internal_academic.velho_chico_run_eligible_certificates() e cross join settings;
$$;
revoke all on function internal_academic.velho_chico_renderable_certificates() from public, anon, authenticated, service_role;

create function public.resolve_velho_chico_run_certificate(p_primeiro_nome text, p_cpf text)
returns text
language sql stable security definer
set search_path = ''
as $$
  select min(e.object_name)
  from internal_academic.velho_chico_renderable_certificates() e
  where p_cpf ~ '^[0-9]{11}$' and char_length(p_primeiro_nome) between 1 and 80
    and e.cpf = p_cpf and e.first_name = lower(extensions.unaccent(btrim(p_primeiro_nome)))
  having count(*) = 1;
$$;
revoke all on function public.resolve_velho_chico_run_certificate(text, text) from public, anon, authenticated;
grant execute on function public.resolve_velho_chico_run_certificate(text, text) to service_role;

create function public.start_velho_chico_certificate_render(p_object_name text)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_ticket text;
begin
  if not exists (select 1 from internal_academic.velho_chico_renderable_certificates() e
    where e.object_name = p_object_name) then return null; end if;

  delete from internal_academic.velho_chico_render_tickets t where t.expires_at <= now();

  v_ticket := encode(extensions.gen_random_bytes(32), 'hex');
  insert into internal_academic.velho_chico_render_tickets (ticket_hash, object_name, expires_at)
    values (extensions.digest(v_ticket, 'sha256'), p_object_name, now() + interval '75 seconds');
  return v_ticket;
end;
$$;
revoke all on function public.start_velho_chico_certificate_render(text) from public, anon, authenticated;
grant execute on function public.start_velho_chico_certificate_render(text) to service_role;

create function public.claim_velho_chico_certificate_render(p_ticket text)
returns jsonb
language sql security definer
set search_path = ''
as $$
  with claimed as (
    delete from internal_academic.velho_chico_render_tickets t
    where t.ticket_hash = extensions.digest(p_ticket, 'sha256')
      and p_ticket ~ '^[a-f0-9]{64}$' and t.expires_at > now()
    returning t.object_name
  ), model as (
    select block as content from public.documentos_templates settings
    cross join lateral jsonb_array_elements(case when jsonb_typeof(settings.conteudo) = 'array'
      then settings.conteudo else '[]'::jsonb end) block
    where settings.id = 'diplomas' and block ->> 'id' = 'certificado_livre'
  ), signature_registry as (
    select s.chave_legada as slot, s.assinatura_path as path, s.assinatura_url as url,
      coalesce(nullif(p.nome, ''), s.nome) as person, s.cargo as role
    from public.assinaturas_pessoas s left join public.parceiros p on p.id = s.parceiro_id
    where s.ativo and s.chave_legada in ('diretoriaGeral', 'secretaria', 'coordenacao')
  ), signature_overrides as (
    select coalesce(jsonb_object_agg(slot, url) filter(where nullif(url, '') is not null), '{}'::jsonb)
      || coalesce(jsonb_object_agg(slot || 'Nome', person) filter(where nullif(person, '') is not null), '{}'::jsonb)
      || coalesce(jsonb_object_agg(slot || 'Cargo', role) filter(where nullif(role, '') is not null), '{}'::jsonb) as data,
      coalesce(jsonb_object_agg(slot, path) filter(where nullif(path, '') is not null), '{}'::jsonb) as paths
    from signature_registry
  )
  select jsonb_build_object(
    'code', v.codigo,
    'validationPublic', coalesce(v.validacao_publica, v.dados_emissao -> 'validationPublic' = 'true'::jsonb, true),
    'livreCurriculum', v.dados_emissao -> 'livreCurriculum',
    'template', model.content,
    'signatures', coalesce((select conteudo from public.documentos_templates where id = 'assinaturas'), '{}'::jsonb)
      || signature_overrides.data,
    'signaturePaths', signature_overrides.paths,
    'certificate', jsonb_build_object(
      'id', a.id, 'matricula_id', a.matricula_id, 'aluno_id', a.aluno_id,
      'turma_id', a.turma_id, 'curso_id', a.curso_id, 'polo_id', a.polo_id,
      'modalidade', a.modalidade, 'status', a.status, 'data_inscricao', a.data_inscricao,
      'data_conclusao', a.data_conclusao, 'nota_final', a.nota_final,
      'certificado_numero', a.certificado_numero, 'pagina_livro', a.pagina_livro,
      'livro_registro', a.livro_registro, 'validacao_sistec', a.validacao_sistec,
      'ensino_medio_estabelecimento', a.ensino_medio_estabelecimento,
      'ensino_medio_localidade_uf', a.ensino_medio_localidade_uf,
      'ensino_medio_ano_conclusao', a.ensino_medio_ano_conclusao,
      'codigo_validacao', a.codigo_validacao, 'emitido_em', a.emitido_em,
      'metadados', jsonb_build_object('livreAcademicPeriod', a.metadados -> 'livreAcademicPeriod'),
      'aluno', jsonb_build_object('nome', v.dados_emissao ->> 'studentName',
        'cpf_cnpj', v.dados_emissao ->> 'studentCpf', 'data_nascimento', v.dados_emissao ->> 'studentBirthDate',
        'rg', p.rg, 'tipo_documento', p.tipo_documento, 'naturalidade', p.naturalidade),
      'turma', jsonb_build_object('nome', coalesce(v.dados_emissao ->> 'className', t.nome), 'codigo', t.codigo),
      'curso', jsonb_build_object('nome', coalesce(v.dados_emissao ->> 'courseName', c.nome),
        'carga_horaria', c.carga_horaria, 'area', c.area,
        'ead_config', jsonb_build_object('eixo_tecnologico', coalesce(c.ead_config ->> 'eixo_tecnologico', c.ead_config ->> 'eixoTecnologico'))),
      'polo', jsonb_build_object('nome', coalesce(v.dados_emissao ->> 'unitName', l.nome), 'cidade', l.cidade, 'estado', l.estado)
    )
  )
  from claimed job
  join internal_academic.velho_chico_renderable_certificates() e on e.object_name = job.object_name
  join public.documentos_validacao v on v.codigo = e.code
  join public.certificados_academicos a on a.codigo_validacao = v.codigo and a.matricula_id = v.matricula_id
    and a.aluno_id = v.aluno_id and a.turma_id = '9fbba3d0-1e2b-4df9-a4de-4cf85502a00b'::uuid
    and a.polo_id = 'ff20c5e3-c816-4ee6-b9e9-e731135c9a07'::uuid and a.status = 'FINALIZADO'
  join public.parceiros p on p.id = a.aluno_id
  join public.turmas t on t.id = a.turma_id
  join public.cursos c on c.id = a.curso_id
  join public.polos l on l.id = a.polo_id
  cross join model cross join signature_overrides;
$$;
revoke all on function public.claim_velho_chico_certificate_render(text) from public, anon, authenticated;
grant execute on function public.claim_velho_chico_certificate_render(text) to service_role;

drop policy "velho_chico_run_official_certificate_insert" on storage.objects;
revoke execute on function public.list_velho_chico_run_certificates_to_publish() from authenticated;
revoke execute on function public.can_upload_velho_chico_run_certificate(text) from authenticated;

commit;
