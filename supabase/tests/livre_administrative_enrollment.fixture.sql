create schema auth;
create schema internal_academic;
create schema extensions;
create extension pgcrypto schema extensions;
create extension unaccent schema extensions;
create role anon;
create role authenticated;
create role service_role;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql as $$
  select nullif(current_setting('fixture.actor', true), '')::uuid;
$$;
create function auth.role() returns text language sql as $$
  select case when auth.uid() is not null then 'authenticated' end;
$$;
create function public.gestor_has_tab(text, text) returns boolean language sql as $$
  select $1 = 'gestao' and $2 = 'alunos' and auth.uid() is not null
    and coalesce(current_setting('fixture.no_tab', true), '') <> 'true';
$$;
create function public.can_write_turma(uuid) returns boolean language sql as $$
  select auth.uid() is not null and $1 <> '10000000-0000-4000-8000-000000000206'::uuid;
$$;
create function public.is_gestor_global() returns boolean language sql as $$ select false $$;
create function internal_academic.resolve_responsavel(uuid) returns uuid language sql as $$ select auth.uid() $$;

create sequence public.portal_student_access_number_seq;
create table public.polos (id uuid primary key);
create table public.cursos (id uuid primary key, modalidade text not null);
create table public.turmas (
  id uuid primary key, polo_id uuid, curso_id uuid, status text not null, vagas_totais integer not null,
  permitir_inscricoes_online boolean not null default false, cobrar_matricula boolean not null default false,
  cobrar_rematricula boolean not null default false, valor_matricula numeric not null default 0,
  valor_rematricula numeric not null default 0, valor_parcela numeric not null default 0,
  gerar_cobrancas_futuras boolean not null default false, data_inicio date
);
create table public.turmas_livres_academico (turma_id uuid primary key references public.turmas(id));
create table public.turmas_plano_financeiro_unico (turma_id uuid primary key references public.turmas(id));
create table public.parceiros (
  id uuid primary key, tipo text not null, nome text not null, cpf_cnpj text, polo_id uuid, polo_ids uuid[],
  status text not null default 'ativo', acesso_status text not null default 'sem_acesso',
  email text, numero text, auth_user_id uuid, auth_login_email text, matricula_acesso text
);
create unique index idx_parceiros_cpf_cnpj_tipo_unique
  on public.parceiros ((regexp_replace(coalesce(cpf_cnpj, ''), '\D', '', 'g')), tipo)
  where nullif(regexp_replace(coalesce(cpf_cnpj, ''), '\D', '', 'g'), '') is not null;
create table public.matriculas (
  id uuid primary key default gen_random_uuid(), aluno_id uuid references public.parceiros(id),
  turma_id uuid not null references public.turmas(id), status text not null,
  financeiro_herdado boolean not null default false, gerar_cobranca_inicial boolean not null default true,
  gerar_cobranca_futura boolean, sincronizar_asaas boolean,
  fluxo_operacional text default 'REGULAR', data_primeiro_vencimento_financeiro date,
  constraint turma_e_aluno_unicos unique (turma_id, aluno_id)
);
create table public.matricula_movimentacoes (
  matricula_id uuid, aluno_id uuid, tipo text, status_novo text, turma_destino_id uuid,
  motivo text, responsavel_id uuid, metadados jsonb
);
create table public.contas_receber (matricula_id uuid, tipo_lancamento text, status text, asaas_status text);
create table public.inscricoes_online (matricula_id uuid, status text);
create table public.payment_gateway_transactions (id uuid);
create table public.matriculas_tecnicas_financeiro_config (matricula_id uuid);
create table public.portal_access_test_outbox (id uuid);

-- A fixture injetará as funções candidatas e as definições produtivas usadas por estas guardas.
create function public.require_student_address_number() returns trigger language plpgsql as $$
begin
  if new.tipo = 'Aluno' then
    if nullif(btrim(new.numero), '') is null then new.numero := 'S/N'; end if;
    if char_length(btrim(new.numero)) > 60 then
      raise exception 'O número do endereço do aluno deve ter até 60 caracteres.' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
create trigger require_student_address_number before insert or update of numero,tipo on public.parceiros
for each row execute function public.require_student_address_number();
