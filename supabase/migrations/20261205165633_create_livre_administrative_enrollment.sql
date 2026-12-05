begin;

-- Somente turmas explicitamente habilitadas admitem o ingresso sem financeiro.
create table internal_academic.curso_livre_matricula_administrativa_opt_ins (
  turma_id uuid primary key references public.turmas_livres_academico(turma_id) on delete cascade,
  permitir_regularizacao_retroativa boolean not null default false,
  habilitado_em timestamptz not null default now()
);

create table internal_academic.curso_livre_identidades_administrativas (
  aluno_id uuid primary key references public.parceiros(id) on delete cascade deferrable initially deferred,
  turma_id uuid not null references public.turmas(id) on delete restrict,
  polo_id uuid not null references public.polos(id) on delete restrict,
  registrado_por uuid,
  sessao_registro text not null,
  origem text not null check (origem in ('GESTOR', 'ADMINISTRACAO_SQL')),
  request_id uuid not null,
  registrado_em timestamptz not null default now()
);

create table internal_academic.curso_livre_matriculas_administrativas (
  matricula_id uuid primary key references public.matriculas(id) on delete restrict,
  turma_id uuid not null references public.turmas(id) on delete restrict,
  registrado_por uuid,
  sessao_registro text not null,
  origem text not null check (origem in ('GESTOR', 'ADMINISTRACAO_SQL')),
  request_id uuid not null,
  registrado_em timestamptz not null default now()
);

create table internal_academic.curso_livre_matricula_administrativa_requests (
  request_id uuid primary key,
  turma_id uuid not null references public.turmas(id) on delete restrict,
  registrado_por uuid,
  sessao_registro text not null,
  origem text not null check (origem in ('GESTOR', 'ADMINISTRACAO_SQL')),
  payload_hash text not null,
  resposta jsonb not null,
  registrado_em timestamptz not null default now()
);

alter table internal_academic.curso_livre_matricula_administrativa_opt_ins enable row level security;
alter table internal_academic.curso_livre_identidades_administrativas enable row level security;
alter table internal_academic.curso_livre_matriculas_administrativas enable row level security;
alter table internal_academic.curso_livre_matricula_administrativa_requests enable row level security;

revoke all on table internal_academic.curso_livre_matricula_administrativa_opt_ins,
  internal_academic.curso_livre_identidades_administrativas,
  internal_academic.curso_livre_matriculas_administrativas,
  internal_academic.curso_livre_matricula_administrativa_requests
  from public, anon, authenticated, service_role;

-- O registro acadêmico mínimo não afirma que existe um endereço sem número.
-- Somente a identidade gravada primeiro no ledger privado pode entrar sem este dado.
create or replace function public.require_student_address_number()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  if new.tipo = 'Aluno' then
    if nullif(btrim(new.numero), '') is null then
      if (tg_op = 'INSERT' and new.numero is null and new.email is null and new.auth_user_id is null
        and new.acesso_status = 'sem_acesso' and exists (
          select 1 from internal_academic.curso_livre_identidades_administrativas identity
          where identity.aluno_id = new.id and identity.polo_id = new.polo_id
        )) is not true then
        new.numero := 'S/N';
      end if;
    end if;
    if char_length(btrim(new.numero)) > 60 then
      raise exception 'O número do endereço do aluno deve ter até 60 caracteres.' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;

create function internal_academic.livre_administrative_enrollment_allowed(p_turma_id uuid)
returns boolean language sql stable security invoker set search_path = '' as $function$
  select (select auth.uid()) is not null
    and public.gestor_has_tab('gestao', 'alunos')
    and public.can_write_turma(p_turma_id);
$function$;

create function internal_academic.livre_administrative_enrollment_configured(p_turma_id uuid)
returns boolean language sql stable security invoker set search_path = '' as $function$
  select exists (
    select 1 from public.turmas class
    join public.cursos course on course.id = class.curso_id
    join internal_academic.curso_livre_matricula_administrativa_opt_ins opt_in on opt_in.turma_id = class.id
    where class.id = p_turma_id and course.modalidade = 'LIVRE' and class.polo_id is not null
      and (
        class.status in ('PLANEJADA', 'INSCRICOES_ABERTAS', 'EM_ANDAMENTO')
        or (class.status = 'FINALIZADA' and opt_in.permitir_regularizacao_retroativa)
      )
      and coalesce(class.vagas_totais, 0) > 0
      and not coalesce(class.permitir_inscricoes_online, false)
      and not coalesce(class.cobrar_matricula, false)
      and not coalesce(class.cobrar_rematricula, false)
      and coalesce(class.valor_matricula, 0) = 0
      and coalesce(class.valor_rematricula, 0) = 0
      and coalesce(class.valor_parcela, 0) = 0
      and not coalesce(class.gerar_cobrancas_futuras, false)
      and not exists (
        select 1 from public.turmas_plano_financeiro_unico plan where plan.turma_id = class.id
      )
  );
$function$;

create function internal_academic.livre_administrative_free_seats(p_turma_id uuid)
returns integer language sql stable security invoker set search_path = '' as $function$
  select greatest(0, coalesce((select vagas_totais from public.turmas where id = p_turma_id), 0)
    - (select count(*)::integer from public.matriculas enrollment
      where enrollment.turma_id = p_turma_id and enrollment.status in (
        'ATIVO', 'CONCLUIDO', 'PENDENTE', 'AGUARDANDO_PAGAMENTO', 'AGUARDANDO_CONFIRMACAO', 'TRANCADO'
      )));
$function$;

create function public.obter_contexto_participantes_curso_livre_administrativo_secure(p_turma_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
begin
  if internal_academic.livre_administrative_enrollment_allowed(p_turma_id) is not true
    or internal_academic.livre_administrative_enrollment_configured(p_turma_id) is not true then
    return jsonb_build_object('canManage', false, 'vagasDisponiveis', 0);
  end if;
  return jsonb_build_object('canManage', true,
    'vagasDisponiveis', internal_academic.livre_administrative_free_seats(p_turma_id));
end;
$function$;

revoke all on function internal_academic.livre_administrative_enrollment_allowed(uuid),
  internal_academic.livre_administrative_enrollment_configured(uuid),
  internal_academic.livre_administrative_free_seats(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.obter_contexto_participantes_curso_livre_administrativo_secure(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.obter_contexto_participantes_curso_livre_administrativo_secure(uuid)
  to authenticated;

commit;
