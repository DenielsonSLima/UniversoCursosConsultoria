# Correção do e-mail de acesso do aluno (rascunho)

- Acesso do gestor não apresenta confirmação antiga como sendo do novo endereço e não oferece senha temporária para endereço divergente.
- Quando cadastro e login divergem, preserva a recuperação assistida já existente, com confirmação explícita e sem enviar ou redirecionar para o novo endereço.
- Correção explícita do primeiro acesso usa o coordenador e os bloqueios existentes, com releitura de cadastro e preflight de colisão.
- Aluno com sessão autenticada pode solicitar a troca para o endereço cadastrado no Perfil > Acesso e Google. A troca passa pela confirmação nativa do Supabase. O trigger de Auth existente reconcilia o login pelo mesmo UID; não troca senha ou matrícula.
- Quando o endereço está ocupado por outro UID, não há fusão, remoção ou transferência automática. O caso exige outro endereço disponível ou um procedimento de revisão com prova das duas identidades.
- O aluno sem acesso à caixa antiga também requer recuperação institucional separada. Não desabilitar Secure email change.
- Antes de publicar: verificar Secure email change habilitado, configurar o domínio de retorno já permitido e usar `VITE_STUDENT_VERIFIED_EMAIL_CHANGE=true` apenas após o teste end-to-end de ambos os links. Aplicar e validar as migrations primeiro.
- Testar com pessoas sintéticas: primeiro acesso elegível, cadastro alterado durante a correção, papel fora do polo, destinatário Google já registrado, as duas confirmações nativas, preservação de UID e senha, recuperação anterior inválida quando aplicável, reler perfil e fazer login com novo e-mail. Não salvar dados de produção como fixture.

## Remediação quando o novo endereço tem outro UID

O cadastro e a matrícula continuam ligados ao UID acadêmico existente. Não excluir, desvincular, migrar UID ou redefinir a senha de nenhuma das contas para liberar endereço. Depois de comprovar titularidade por canal independente, a secretaria pode usar o fluxo existente de link assistido para a matrícula e entregá-lo somente por canal já verificado, ou solicitar à aluna um endereço livre para a troca formal. Autenticação Google na outra conta não comprova posse operacional do UID acadêmico. Se o canal antigo estiver indisponível ou for um endereço sintético, trocar por endereço livre não restaura o acesso sozinho. Se a pessoa exigir o endereço já ocupado, precisa de avaliação humana de ambas as identidades com registro de auditoria e processo próprio, fora deste lote.

## Manifesto explícito

Total: 26 arquivos

- `.github/workflows/partner-email-correction.yml`
- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-21-troca-verificada-email-aluno.md`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-12-21-versao-4-8-337.md`
- `internal/versioning/system-version.json`
- `modules/aluno/perfil/PerfilGoogleTab.tsx`
- `modules/aluno/perfil/PerfilLoginEmailCard.tsx`
- `modules/aluno/perfil/PerfilPage.tsx`
- `modules/aluno/perfil/perfil-login-email.test.ts`
- `modules/aluno/perfil/perfil-login-email.ts`
- `modules/gestor/parceiros/components/viewparceiros/aluno/ParceiroAlunoDetalhes.tsx`
- `modules/gestor/parceiros/components/viewparceiros/shared/ParceiroAcesso.tsx`
- `modules/gestor/parceiros/components/viewparceiros/shared/StudentEmailAccessStatus.tsx`
- `modules/gestor/parceiros/components/viewparceiros/shared/StudentLoginEmailMismatch.tsx`
- `modules/gestor/parceiros/components/viewparceiros/shared/student-access-state.test.ts`
- `modules/gestor/parceiros/components/viewparceiros/shared/student-access-state.ts`
- `modules/gestor/parceiros/parceiros.service.ts`
- `modules/gestor/parceiros/partner-email-update.test.ts`
- `modules/gestor/parceiros/partner-email-update.ts`
- `supabase/migrations/20261221195000_student_verified_email_change_snapshot.sql`
- `supabase/migrations/20261221200200_partner_email_correction_conflict_preflight.sql`
- `supabase/migrations/20261221200300_partner_email_correction_identity_status.sql`
- `supabase/tests/partner_email_correction.isolated.test.mjs`
- `supabase/tests/student_verified_email_change_snapshot.isolated.test.mjs`
