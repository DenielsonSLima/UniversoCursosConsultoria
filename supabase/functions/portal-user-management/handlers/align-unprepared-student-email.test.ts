import assert from "node:assert/strict";
import { alignUnpreparedStudentEmail } from "./align-unprepared-student-email.ts";
import { handleSendStudentInvite } from "./send-student-invite.ts";
import { createStudentInviteState } from "./student-invite-state.ts";
import type { HandlerContext, Partner } from "../types.ts";

const previous = "anterior@example.test";
const current = "novo@example.test";
const base: Partner = {
  id: "22222222-2222-4222-8222-222222222222",
  tipo: "Aluno",
  nome: "Aluno fictício",
  status: "ATIVO",
  acesso_status: "erro",
  email: current,
  auth_login_email: previous,
};

function setup(partner = base, users: string[] = [], failure?: "race" | "linked") {
  const writes: Array<Record<string, unknown>> = [];
  let lookups = 0;
  const context = {
    gestor: { auth_user_id: "11111111-1111-4111-8111-111111111111" },
    admin: {
      auth: { admin: { listUsers: async () => {
        lookups++;
        return { data: { users: users.map((email) => ({ email })) }, error: null };
      } } },
      rpc: async (_name: string, args: {
        p_expected_snapshot: Record<string, unknown>;
        p_patch: Record<string, unknown>;
      }) => {
        writes.push(args.p_patch);
        assert.equal(args.p_expected_snapshot.auth_login_email, partner.auth_login_email);
        return failure === "race" ? { data: null, error: { code: "40001" } } : {
          data: { id: partner.id, ...args.p_expected_snapshot, ...args.p_patch,
            auth_user_id: failure === "linked" ? "33333333-3333-4333-8333-333333333333" : null },
          error: null,
        };
      },
    },
  } as HandlerContext;
  const state = createStudentInviteState(context, partner);
  return { writes, lookups: () => lookups,
    align: (email?: string) => alignUnpreparedStudentEmail(context, partner, email, state) };
}

Deno.test("alinha apenas o e-mail de login com o contato persistido", async () => {
  const h = setup();
  assert.equal(await h.align(" NOVO@example.test "), current);
  assert.deepEqual(h.writes, [{ auth_login_email: current }]);
});

Deno.test("preserva contas vinculadas, senha, convites, matrícula e endereços não salvos", async () => {
  for (const patch of [
    { auth_user_id: "33333333-3333-4333-8333-333333333333" },
    { senha_atualizada_em: new Date().toISOString() },
    { convite_enviado_em: new Date().toISOString() },
    { senha_temporaria_pendente: true },
    { email_validado_gestor_em: new Date().toISOString() },
    { auth_login_email: "univ00000001@acesso.universocc.invalid" },
    { acesso_status: "ativo" },
    { status: "INATIVO" },
  ]) {
    const h = setup({ ...base, ...patch });
    assert.equal(await h.align(), null);
    assert.equal(h.lookups(), 0);
    assert.deepEqual(h.writes, []);
  }
  const h = setup();
  assert.equal(await h.align("terceiro@example.test"), null);
  assert.equal(h.lookups(), 0);
  assert.deepEqual(h.writes, []);
});

Deno.test("nenhum dos endereços pode já ter conta de autenticação", async () => {
  for (const owner of [previous, current]) {
    const h = setup(base, [owner]);
    assert.equal(await h.align(), null);
    assert.deepEqual(h.writes, []);
  }
});

Deno.test("aborta a preparação se o cadastro ou o vínculo mudou durante a gravação", async () => {
  for (const outcome of ["race", "linked"] as const) {
    const h = setup(base, [], outcome);
    await assert.rejects(h.align());
    assert.equal(h.writes.length, 1);
  }
});

Deno.test("fluxo de primeiro acesso tenta convidar somente o contato novo e só depois do CAS", async () => {
  const calls: Array<string> = [];
  const context = {
    gestor: { auth_user_id: "11111111-1111-4111-8111-111111111111" },
    json: (body: unknown, status = 200) => new Response(JSON.stringify(body), { status }),
    admin: {
      rpc: async (name: string, args: {
        p_expected_snapshot: Record<string, unknown>;
        p_patch: Record<string, unknown>;
      }) => {
        if (name !== "portal_atualizar_acesso_aluno_por_gestor_cas") {
          return { data: "a".repeat(64), error: null };
        }
        if (args.p_patch.auth_login_email && args.p_expected_snapshot.auth_login_email === previous) {
          calls.push(`align:${args.p_patch.auth_login_email}`);
          assert.equal(args.p_expected_snapshot.auth_login_email, previous);
        }
        return { data: { id: base.id, ...args.p_expected_snapshot, ...args.p_patch }, error: null };
      },
      auth: { admin: {
        listUsers: async () => ({ data: { users: [] }, error: null }),
        inviteUserByEmail: async (email: string) => {
          calls.push(`invite:${email}`);
          // Sem serviço de e-mail real: a falha simulada não cria nem confirma conta.
          return { data: null, error: { code: "mock_no_delivery" } };
        },
      } },
    },
  } as unknown as HandlerContext;
  const result = await handleSendStudentInvite(context, base, {
    email: current,
    redirectTo: "https://universocc.com.br/login",
    supabaseUrl: "https://project.supabase.co",
    publicApiKey: { apiKey: null, message: null },
  });
  assert.equal(result.status, 500);
  assert.deepEqual(calls, [`align:${current}`, `invite:${current}`]);
});
