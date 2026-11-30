create table public.turmas_checkout_cartao_config (
  turma_id uuid primary key references public.turmas(id) on delete cascade,
  habilitado boolean not null default false,
  max_parcelas_matricula integer not null default 1 check (max_parcelas_matricula between 1 and 12),
  max_parcelas_mensalidade integer not null default 1 check (max_parcelas_mensalidade between 1 and 12),
  repassar_juros boolean not null default false,
  revisao integer not null check (revisao > 0)
);

create table public.turmas_checkout_cartao_eventos (
  turma_id uuid not null,
  revisao integer not null check (revisao > 0),
  configuracao jsonb not null,
  alterado_por uuid not null,
  alterado_em timestamptz not null default pg_catalog.now(),
  primary key(turma_id, revisao)
);

alter table public.turmas_checkout_cartao_config enable row level security;
alter table public.turmas_checkout_cartao_eventos enable row level security;
revoke all on public.turmas_checkout_cartao_config, public.turmas_checkout_cartao_eventos
  from public, anon, authenticated, service_role;
grant select on public.turmas_checkout_cartao_config to authenticated, service_role;

create policy gestor_le_configuracao_cartao_turma on public.turmas_checkout_cartao_config
  for select to authenticated using (
    (select auth.uid()) is not null
    and (select public.gestor_has_tab('gestao', 'financeiro'))
    and (select public.gestor_has_tab('gestao', 'configuracoes'))
    and public.can_write_turma(turma_id)
  );

create function internal_academic.acesso_configuracao_cartao_turma(p_turma_id uuid)
returns table (modalidade text, tem_matricula boolean)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null
    or not coalesce(public.can_write_turma(p_turma_id), false)
    or not coalesce(public.gestor_has_tab('gestao', 'financeiro'), false)
    or not coalesce(public.gestor_has_tab('gestao', 'configuracoes'), false) then
    raise exception 'Acesso à configuração de cartão da turma fora do escopo autorizado.' using errcode = '42501';
  end if;
  return query
    select c.modalidade::text,
      c.modalidade = 'TECNICO' and coalesce(t.cobrar_matricula, t.valor_matricula > 0, false)
    from public.turmas t
    join public.cursos c on c.id = t.curso_id
    where t.id = p_turma_id and c.modalidade in ('TECNICO', 'LIVRE', 'ESPECIALIZACAO');
  if not found then
    raise exception 'Modalidade indisponível para esta configuração de cartão.' using errcode = '22023';
  end if;
end;
$function$;

revoke all on function internal_academic.acesso_configuracao_cartao_turma(uuid)
  from public, anon, authenticated, service_role;

create function public.obter_configuracao_cartao_turma(p_turma_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_escopo record;
  v_config public.turmas_checkout_cartao_config%rowtype;
begin
  select * into strict v_escopo from internal_academic.acesso_configuracao_cartao_turma(p_turma_id);
  select * into v_config from public.turmas_checkout_cartao_config where turma_id = p_turma_id;

  return pg_catalog.jsonb_build_object(
    'turma_id', p_turma_id,
    'modalidade', v_escopo.modalidade,
    'tem_matricula', v_escopo.tem_matricula,
    'habilitado', coalesce(v_config.habilitado, false),
    'max_parcelas_matricula', case when v_escopo.tem_matricula then coalesce(v_config.max_parcelas_matricula, 1) else 1 end,
    'max_parcelas_mensalidade', coalesce(v_config.max_parcelas_mensalidade, 1),
    'repassar_juros', coalesce(v_config.repassar_juros, false),
    'revisao', coalesce(v_config.revisao, 0),
    'rota_global_habilitada', exists (
      select 1
      from public.payment_gateway_runtime_config runtime
      join public.payment_gateway_routes rota on rota.environment = runtime.active_environment
      where runtime.id and runtime.enabled and rota.enabled
        and rota.modalidade = v_escopo.modalidade
        and rota.payment_method = 'CREDIT_CARD' and rota.provider_code = 'mercado_pago'
    )
  );
end;
$function$;

create function public.salvar_configuracao_cartao_turma(
  p_turma_id uuid,
  p_habilitado boolean,
  p_max_parcelas_matricula integer,
  p_max_parcelas_mensalidade integer,
  p_repassar_juros boolean,
  p_revisao_esperada integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_escopo record;
  v_atual public.turmas_checkout_cartao_config%rowtype;
  v_nova public.turmas_checkout_cartao_config%rowtype;
  v_max_matricula integer;
begin
  select * into strict v_escopo from internal_academic.acesso_configuracao_cartao_turma(p_turma_id);
  if p_habilitado is null or p_repassar_juros is null
    or p_max_parcelas_matricula is null or p_max_parcelas_matricula not between 1 and 12
    or p_max_parcelas_mensalidade is null or p_max_parcelas_mensalidade not between 1 and 12
    or p_revisao_esperada is null or p_revisao_esperada < 0 then
    raise exception 'Informe a política de cartão e limites entre 1 e 12 parcelas.' using errcode = '22023';
  end if;
  v_max_matricula := case when v_escopo.tem_matricula then p_max_parcelas_matricula else 1 end;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('turma_checkout_cartao:' || p_turma_id::text, 0));
  select * into v_atual from public.turmas_checkout_cartao_config where turma_id = p_turma_id;

  if coalesce(v_atual.habilitado, false) = p_habilitado
    and coalesce(v_atual.max_parcelas_matricula, 1) = v_max_matricula
    and coalesce(v_atual.max_parcelas_mensalidade, 1) = p_max_parcelas_mensalidade
    and coalesce(v_atual.repassar_juros, false) = p_repassar_juros then
    return public.obter_configuracao_cartao_turma(p_turma_id);
  end if;
  if coalesce(v_atual.revisao, 0) <> p_revisao_esperada then
    raise exception 'Esta configuração da turma foi alterada. Confira os valores atuais antes de salvar.' using errcode = '40001';
  end if;

  insert into public.turmas_checkout_cartao_config (
    turma_id, habilitado, max_parcelas_matricula, max_parcelas_mensalidade, repassar_juros, revisao
  ) values (
    p_turma_id, p_habilitado, v_max_matricula, p_max_parcelas_mensalidade,
    p_repassar_juros, coalesce(v_atual.revisao, 0) + 1
  ) on conflict (turma_id) do update set
    habilitado = excluded.habilitado,
    max_parcelas_matricula = excluded.max_parcelas_matricula,
    max_parcelas_mensalidade = excluded.max_parcelas_mensalidade,
    repassar_juros = excluded.repassar_juros,
    revisao = excluded.revisao
  returning * into v_nova;

  insert into public.turmas_checkout_cartao_eventos (turma_id, revisao, configuracao, alterado_por)
  values (p_turma_id, v_nova.revisao, pg_catalog.to_jsonb(v_nova), auth.uid());
  return public.obter_configuracao_cartao_turma(p_turma_id);
end;
$function$;

revoke all on function public.obter_configuracao_cartao_turma(uuid) from public, anon, authenticated, service_role;
revoke all on function public.salvar_configuracao_cartao_turma(uuid, boolean, integer, integer, boolean, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.obter_configuracao_cartao_turma(uuid) to authenticated;
grant execute on function public.salvar_configuracao_cartao_turma(uuid, boolean, integer, integer, boolean, integer)
  to authenticated;

do $block$
begin
  if exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime' and not puballtables) then
    alter publication supabase_realtime add table public.turmas_checkout_cartao_config;
  end if;
end;
$block$;
