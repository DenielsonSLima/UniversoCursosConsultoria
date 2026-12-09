import { listAuthUsersByEmail, normalizeEmail } from "../auth-users.ts";
import type { HandlerContext, Partner } from "../types.ts";
import type { StudentInviteState } from "./student-invite-state.ts";

const realEmail = (value: string) =>
  /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value) && value.length <= 254 &&
  !value.endsWith("@acesso.universocc.invalid");

export async function alignUnpreparedStudentEmail(
  context: HandlerContext,
  partner: Partner,
  requestedEmail: string | null | undefined,
  state: StudentInviteState,
): Promise<string | null> {
  const contact = normalizeEmail(partner.email);
  const previous = normalizeEmail(partner.auth_login_email);
  if (
    partner.tipo !== "Aluno" || normalizeEmail(partner.status) !== "ativo" ||
    !realEmail(contact) || !realEmail(previous) || contact === previous ||
    (requestedEmail != null && normalizeEmail(requestedEmail) !== contact) ||
    ![null, undefined, "sem_acesso", "pendente", "erro"].includes(partner.acesso_status) ||
    partner.auth_user_id || partner.acesso_ativado_em || partner.convite_enviado_em ||
    partner.aceitou_termos_uso || partner.email_validado_gestor_em ||
    partner.senha_atualizada_em || partner.senha_temporaria_pendente ||
    partner.senha_temporaria_emitida_em || partner.senha_temporaria_emissao_id ||
    partner.senha_temporaria_emissao_iniciada_em ||
    partner.senha_temporaria_emissao_senha_alterada_em ||
    partner.senha_temporaria_emissoes_revogadas?.length
  ) return null;

  // Não migra, reutiliza ou confirma uma conta de Auth existente.
  const owners = await listAuthUsersByEmail(context.admin, new Set([previous, contact]));
  if (owners.size) return null;

  // O CAS já confere escopo do gestor e alterações concorrentes do perfil.
  // O chamador só prossegue se o estado efetivamente persistido ainda estiver sem vínculo.
  const result = await state.write({ auth_login_email: contact });
  if (result.error || !state.matchesUnlinkedEmail(contact)) {
    throw new Error("Student access state changed while aligning the login contact");
  }
  return contact;
}
