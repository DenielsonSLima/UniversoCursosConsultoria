begin;

create or replace function public.claim_velho_chico_certificate_render(p_ticket text)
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
      'metadados', jsonb_build_object('origem', a.metadados ->> 'origem',
        'livreAcademicPeriod', a.metadados -> 'livreAcademicPeriod'),
      'aluno', jsonb_build_object('nome', v.dados_emissao ->> 'studentName',
        'cpf_cnpj', v.dados_emissao ->> 'studentCpf', 'data_nascimento', v.dados_emissao ->> 'studentBirthDate',
        'rg', coalesce(v.dados_emissao ->> 'studentRg', p.rg),
        'tipo_documento', coalesce(v.dados_emissao ->> 'studentDocumentType', p.tipo_documento),
        'naturalidade', p.naturalidade),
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

commit;
