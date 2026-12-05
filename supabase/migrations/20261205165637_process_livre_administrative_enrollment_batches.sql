begin;

create function internal_academic.normalize_livre_participant_name(p_nome text)
returns text language sql stable strict security invoker set search_path = '' as $function$
  select lower(extensions.unaccent(btrim(regexp_replace(p_nome, '[[:space:]]+', ' ', 'g'))));
$function$;

create function internal_academic.processar_participantes_curso_livre_administrativo(
  p_turma_id uuid,
  p_participantes jsonb,
  p_request_id uuid,
  p_confirmar boolean,
  p_origem text
)
returns jsonb language plpgsql security invoker set search_path = '' as $function$
declare
  v_actor uuid := auth.uid();
  v_session text := session_user::text;
  v_responsavel uuid;
  v_class public.turmas%rowtype;
  v_request internal_academic.curso_livre_matricula_administrativa_requests%rowtype;
  v_payload_hash text;
  v_input jsonb;
  v_index integer;
  v_name text;
  v_name_key text;
  v_raw_cpf text;
  v_cpf text;
  v_id_text text;
  v_aluno public.parceiros%rowtype;
  v_matches bigint;
  v_aluno_id uuid;
  v_matricula_id uuid;
  v_matricula_status text;
  v_status text;
  v_message text;
  v_available integer;
  v_seen text[] := array[]::text[];
  v_seen_new_names text[] := array[]::text[];
  v_items jsonb := '[]'::jsonb;
  v_response jsonb;
begin
  if p_origem is null or p_origem not in ('GESTOR', 'ADMINISTRACAO_SQL') or p_confirmar is null then
    raise exception 'Operação administrativa de matrícula inválida.' using errcode = '22023';
  end if;
  if p_origem = 'ADMINISTRACAO_SQL' and (v_session <> 'postgres' or v_actor is not null) then
    raise exception 'A origem administrativa SQL exige sessão postgres sem identidade de aplicação.'
      using errcode = '42501';
  end if;
  if p_origem = 'GESTOR' and internal_academic.livre_administrative_enrollment_allowed(p_turma_id) is not true then
    raise exception 'Sem permissão para matricular participantes nesta turma.' using errcode = '42501';
  end if;
  if p_turma_id is null or jsonb_typeof(p_participantes) is distinct from 'array'
    or pg_column_size(p_participantes) > 65536 or (p_confirmar and p_request_id is null) then
    raise exception 'Turma, lista de participantes e chave da confirmação são obrigatórias.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_participantes) not between 1 and 100 then
    raise exception 'Envie entre 1 e 100 participantes.' using errcode = '22023';
  end if;

  if p_confirmar then
    -- Serializa estes lotes curtos inclusive quando envolvem a mesma identidade em turmas distintas.
    perform pg_advisory_xact_lock(hashtextextended('curso-livre-matricula-administrativa', 0));
    v_payload_hash := encode(extensions.digest(convert_to(
      jsonb_build_array(p_turma_id, p_participantes)::text, 'UTF8'
    ), 'sha256'), 'hex');
    select * into v_request from internal_academic.curso_livre_matricula_administrativa_requests
    where request_id = p_request_id;
    if found then
      if v_request.registrado_por is distinct from v_actor or v_request.sessao_registro <> v_session
        or v_request.origem <> p_origem or v_request.payload_hash <> v_payload_hash then
        raise exception 'A chave já foi usada com outra solicitação.' using errcode = '22023';
      end if;
      return jsonb_set(v_request.resposta, '{replayed}', 'true'::jsonb);
    end if;

    select * into v_class from public.turmas where id = p_turma_id for update;
  else
    select * into v_class from public.turmas where id = p_turma_id;
  end if;
  if internal_academic.livre_administrative_enrollment_configured(p_turma_id) is not true then
    raise exception 'A turma não está habilitada para matrículas administrativas gratuitas.' using errcode = 'PT409';
  end if;
  -- Revalida depois de tomar o lock da turma para cobrir mudanças de escopo simultâneas.
  if p_origem = 'GESTOR' and internal_academic.livre_administrative_enrollment_allowed(p_turma_id) is not true then
    raise exception 'Sem permissão para matricular participantes nesta turma.' using errcode = '42501';
  end if;
  if p_confirmar and p_origem = 'GESTOR' then
    v_responsavel := internal_academic.resolve_responsavel(null);
  end if;
  v_available := internal_academic.livre_administrative_free_seats(p_turma_id);

  for v_input, v_index in
    select item, (position - 1)::integer from jsonb_array_elements(p_participantes)
      with ordinality as items(item, position)
  loop
    v_status := 'PENDENCIA';
    v_message := null;
    v_aluno := null;
    v_aluno_id := null;
    v_matricula_id := null;
    v_name := nullif(btrim(regexp_replace(coalesce(v_input ->> 'nome', ''), '[[:space:]]+', ' ', 'g')), '');
    v_name_key := internal_academic.normalize_livre_participant_name(v_name);
    v_raw_cpf := nullif(btrim(v_input ->> 'cpf'), '');
    v_cpf := regexp_replace(v_raw_cpf, '\D', '', 'g');
    v_id_text := nullif(btrim(v_input ->> 'aluno_id'), '');

    -- Resolve cada linha sem expor dados de terceiros na resposta ou no diagnóstico.
    <<linha>>
    begin
      if jsonb_typeof(v_input) is distinct from 'object'
        or (v_input ? 'nome' and jsonb_typeof(v_input -> 'nome') not in ('string', 'null'))
        or (v_input ? 'cpf' and jsonb_typeof(v_input -> 'cpf') not in ('string', 'null'))
        or (v_input ? 'aluno_id' and jsonb_typeof(v_input -> 'aluno_id') not in ('string', 'null'))
        or v_input - array['nome', 'cpf', 'aluno_id'] <> '{}'::jsonb then
        v_message := 'Linha de participante inválida.';
        exit linha;
      end if;
      if (v_id_text is null or v_name is not null) and (
        v_name is null or char_length(v_name) not between 3 and 200 or v_name !~ '[[:alpha:]]'
      ) then
        v_message := 'Informe um nome válido para o participante.';
        exit linha;
      end if;
      if (v_id_text is null or v_raw_cpf is not null) and (
        v_raw_cpf is null or v_raw_cpf !~ '^([0-9]{11}|[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2})$'
        or public.is_valid_cpf(v_cpf) is not true
      ) then
        v_message := 'CPF ausente ou inválido. Confira o cadastro.';
        exit linha;
      end if;
      if v_id_text is not null then
        if v_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
          v_message := 'Cadastro do participante inválido.';
          exit linha;
        end if;
        select * into v_aluno from public.parceiros where id = v_id_text::uuid and tipo = 'Aluno';
        if not found or (v_raw_cpf is not null
          and v_cpf is distinct from regexp_replace(v_aluno.cpf_cnpj, '\D', '', 'g')) then
          v_message := 'Confira o cadastro selecionado para o participante.';
          exit linha;
        end if;
        v_cpf := regexp_replace(v_aluno.cpf_cnpj, '\D', '', 'g');
        if public.is_valid_cpf(v_cpf) is not true then
          v_message := 'CPF ausente ou inválido. Confira o cadastro.';
          exit linha;
        end if;
      else
        -- A expressão coincide com o índice único existente de CPF normalizado por perfil.
        select count(*), min(student.id::text)::uuid into v_matches, v_aluno_id
        from public.parceiros student
        where student.tipo = 'Aluno'
          and nullif(regexp_replace(coalesce(student.cpf_cnpj, ''), '\D', '', 'g'), '') is not null
          and regexp_replace(coalesce(student.cpf_cnpj, ''), '\D', '', 'g') = v_cpf;
        if v_matches > 1 then
          v_aluno_id := null;
          v_message := 'Há cadastros conflitantes para o participante. Revise a identidade.';
          exit linha;
        elsif v_matches = 1 then
          select * into v_aluno from public.parceiros where id = v_aluno_id;
        end if;
      end if;

      v_aluno_id := null;
      if v_aluno.id is not null then
        if (v_name_key is not null
          and v_name_key is distinct from internal_academic.normalize_livre_participant_name(v_aluno.nome))
          or (p_origem = 'GESTOR' and not coalesce(
            v_aluno.polo_id = v_class.polo_id or v_class.polo_id = any(v_aluno.polo_ids) or public.is_gestor_global(), false
          )) or lower(coalesce(v_aluno.status, '')) <> 'ativo' then
          v_message := 'Confira o cadastro do participante antes de vincular.';
          exit linha;
        end if;
        v_aluno_id := v_aluno.id;
      elsif v_name_key = any(v_seen_new_names) or exists (
        select 1 from public.parceiros student
        where student.tipo = 'Aluno'
          and internal_academic.normalize_livre_participant_name(student.nome) = v_name_key
          and (p_origem = 'ADMINISTRACAO_SQL' or public.is_gestor_global()
            or student.polo_id = v_class.polo_id or v_class.polo_id = any(student.polo_ids))
      ) then
        v_message := 'Há identificação semelhante. Confira nome e CPF antes de criar cadastro.';
        exit linha;
      end if;

      if v_cpf = any(v_seen) then
        v_aluno_id := null;
        v_message := 'Participante repetido no lote.';
        exit linha;
      end if;
      v_seen := array_append(v_seen, v_cpf);

      if v_aluno_id is not null then
        select id, status into v_matricula_id, v_matricula_status from public.matriculas
        where aluno_id = v_aluno_id and turma_id = p_turma_id;
        if found then
          if v_matricula_status in ('ATIVO', 'CONCLUIDO') then
            v_status := 'EXISTENTE';
          else
            v_matricula_id := null;
            v_message := 'O participante já tem vínculo nesta turma e precisa de revisão.';
          end if;
          exit linha;
        end if;

        begin
          perform public.assert_aluno_sem_matricula_curso_duplicada(v_aluno_id, v_class.curso_id, p_turma_id);
        exception when unique_violation then
          v_message := 'O participante já possui um vínculo no curso. Confira antes de matricular.';
        end;
        if v_message is not null then exit linha; end if;
      end if;

      if v_available < 1 then
        v_message := 'Turma sem vagas disponíveis para nova matrícula.';
        exit linha;
      end if;

      if v_aluno_id is null then
        v_seen_new_names := array_append(v_seen_new_names, v_name_key);
      end if;
      if p_confirmar then
        begin
          if v_aluno_id is null then
            v_aluno_id := gen_random_uuid();
            insert into internal_academic.curso_livre_identidades_administrativas
              (aluno_id, turma_id, polo_id, registrado_por, sessao_registro, origem, request_id)
            values (v_aluno_id, p_turma_id, v_class.polo_id, v_actor, v_session, p_origem, p_request_id);
            insert into public.parceiros (id, tipo, nome, cpf_cnpj, polo_id, polo_ids)
            values (v_aluno_id, 'Aluno', v_name, v_cpf, v_class.polo_id, array[v_class.polo_id]);
            if exists (select 1 from public.parceiros where id = v_aluno_id
              and (auth_user_id is not null or acesso_status <> 'sem_acesso')) then
              raise exception 'O cadastro acadêmico mínimo não pode provisionar acesso.' using errcode = 'PT409';
            end if;
          end if;

          insert into public.matriculas (
            aluno_id, turma_id, status, financeiro_herdado, gerar_cobranca_inicial,
            gerar_cobranca_futura, sincronizar_asaas
          ) values (v_aluno_id, p_turma_id, 'ATIVO', false, false, false, false)
          returning id into v_matricula_id;
          if exists (select 1 from public.contas_receber where matricula_id = v_matricula_id)
            or exists (select 1 from public.inscricoes_online where matricula_id = v_matricula_id) then
            raise exception 'A matrícula administrativa produziu um registro financeiro imprevisto.' using errcode = 'PT409';
          end if;
          insert into internal_academic.curso_livre_matriculas_administrativas
            (matricula_id, turma_id, registrado_por, sessao_registro, origem, request_id)
          values (v_matricula_id, p_turma_id, v_actor, v_session, p_origem, p_request_id);
          insert into public.matricula_movimentacoes
            (matricula_id, aluno_id, tipo, status_novo, turma_destino_id, motivo, responsavel_id, metadados)
          values (v_matricula_id, v_aluno_id, 'MATRICULA', 'ATIVO', p_turma_id,
            'Matrícula administrativa gratuita em Curso Livre.', v_responsavel,
            jsonb_build_object('origem', p_origem, 'requestId', p_request_id));
        exception
          when unique_violation then
            -- Nenhum cadastro mínimo ou movimento novo sobrevive a uma colisão nesta linha.
            v_aluno_id := null;
            v_matricula_id := null;
            v_message := 'O cadastro ou vínculo mudou durante o processamento. Faça uma nova prévia.';
            exit linha;
          when check_violation or foreign_key_violation or not_null_violation or data_exception then
            raise exception 'A gravação da linha % foi revertida por uma restrição de cadastro.', v_index + 1
              using errcode = sqlstate;
        end;
        v_status := 'MATRICULADO';
      else
        v_status := case when v_aluno_id is null then 'NOVO' else 'VINCULAVEL' end;
      end if;
      v_available := v_available - 1;
    end linha;

    v_items := v_items || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'index', v_index, 'status', v_status, 'aluno_id', v_aluno_id,
      'matricula_id', v_matricula_id, 'mensagem', v_message
    )));
  end loop;

  v_response := jsonb_build_object('itens', v_items, 'replayed', false, 'vagasDisponiveis', v_available);
  if p_confirmar then
    insert into internal_academic.curso_livre_matricula_administrativa_requests
      (request_id, turma_id, registrado_por, sessao_registro, origem, payload_hash, resposta)
    values (p_request_id, p_turma_id, v_actor, v_session, p_origem, v_payload_hash, v_response);
  end if;
  return v_response;
end;
$function$;

create function public.prever_participantes_curso_livre_administrativo_secure(
  p_turma_id uuid, p_participantes jsonb
)
returns jsonb language sql security definer set search_path = '' as $function$
  select internal_academic.processar_participantes_curso_livre_administrativo(
    p_turma_id, p_participantes, null, false, 'GESTOR'
  );
$function$;

create function public.matricular_participantes_curso_livre_administrativo_secure(
  p_turma_id uuid, p_participantes jsonb, p_request_id uuid
)
returns jsonb language sql security definer set search_path = '' as $function$
  select internal_academic.processar_participantes_curso_livre_administrativo(
    p_turma_id, p_participantes, p_request_id, true, 'GESTOR'
  );
$function$;

revoke all on function internal_academic.normalize_livre_participant_name(text),
  internal_academic.processar_participantes_curso_livre_administrativo(uuid,jsonb,uuid,boolean,text)
  from public, anon, authenticated, service_role;
revoke all on function public.prever_participantes_curso_livre_administrativo_secure(uuid,jsonb),
  public.matricular_participantes_curso_livre_administrativo_secure(uuid,jsonb,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.prever_participantes_curso_livre_administrativo_secure(uuid,jsonb),
  public.matricular_participantes_curso_livre_administrativo_secure(uuid,jsonb,uuid)
  to authenticated;

commit;
