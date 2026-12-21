import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  Unlink2,
} from 'lucide-react';
import GoogleLogo from '../../../../../shared/auth/GoogleLogo';
import ConfirmModal from '../../../../../shared/components/ConfirmModal';
import { portalActivationService } from '../../../portal-activation.service';
import { buildConfiguredAuthRedirectUrl } from '../../../../../../lib/app-url';
import StudentEmailAccessStatus from './StudentEmailAccessStatus';
import StudentRegistrationAccess from './StudentRegistrationAccess';
import { buildStudentAccessState, hasStudentEmailLoginMismatch, type StudentCredentialEvidence } from './student-access-state';
import StudentAccessSummary from './StudentAccessSummary';
import { describePartnerGoogleIdentity, partnerGoogleStatusKey } from './partner-google-status';
import type { StudentAccessRefreshStatus } from './student-access-refresh';

type AccessToast = {
  success: (title: string, message: string) => void;
  error: (title: string, message: string) => void;
};

interface ParceiroAcessoProps {
  parceiroId: string;
  email?: string | null;
  matriculaAcesso?: string | null;
  matriculaPrincipal?: string | null;
  matriculaPrincipalStatus?: 'loading' | 'error' | 'ready';
  tipo?: 'Aluno' | 'Professor';
  acessoStatus?: string | null;
  acessoErro?: string | null;
  trocaSenhaObrigatoria?: boolean | null;
  credentialEvidence?: StudentCredentialEvidence;
  aceitouTermosUso?: boolean | null;
  aceitouTermosUsoEm?: string | null;
  termosUsoVersao?: string | null;
  toast?: AccessToast;
  accessRefreshStatus?: StudentAccessRefreshStatus;
  onRefreshAccess?: () => void;
  onRepairPendingLoginEmail?: (email: string) => Promise<void>;
}

const ParceiroAcesso: React.FC<ParceiroAcessoProps> = ({
  parceiroId,
  email,
  matriculaAcesso,
  matriculaPrincipal,
  matriculaPrincipalStatus = 'ready',
  tipo = 'Aluno',
  acessoStatus,
  acessoErro,
  trocaSenhaObrigatoria,
  credentialEvidence,
  aceitouTermosUso,
  aceitouTermosUsoEm,
  termosUsoVersao,
  toast,
  accessRefreshStatus = 'ready',
  onRefreshAccess,
  onRepairPendingLoginEmail,
}: ParceiroAcessoProps) => {
  const queryClient = useQueryClient();
  const [googleHint, setGoogleHint] = useState('');
  const [accessHint, setAccessHint] = useState('');
  const [recoveryLink, setRecoveryLink] = useState('');
  const [temporaryPassword, setTemporaryPassword] = useState('');
  const [isIssuingTemporaryPassword, setIsIssuingTemporaryPassword] = useState(false);
  const [isConfirmEmailOpen, setIsConfirmEmailOpen] = useState(false);
  const [isTemporaryPasswordConfirmOpen, setIsTemporaryPasswordConfirmOpen] = useState(false);
  const [isGoogleUnlinkConfirmOpen, setIsGoogleUnlinkConfirmOpen] = useState(false);
  const [repairTarget, setRepairTarget] = useState<{ id: string; email: string } | null>(null);
  const hasContactEmail = Boolean(String(email || '').trim());
  const isAccessCurrent = accessRefreshStatus === 'ready';
  const isAccessRefreshing = accessRefreshStatus === 'idle' || accessRefreshStatus === 'loading';

  const googleStatusQuery = useQuery({
    queryKey: partnerGoogleStatusKey(parceiroId, email),
    queryFn: () => portalActivationService.getPartnerGoogleIdentityStatus(parceiroId),
    enabled: Boolean(parceiroId),
    staleTime: 15_000,
  });

  const emailConfirmationQuery = useQuery({
    queryKey: ['partner-email-confirmation-status', parceiroId],
    queryFn: async () => {
      const [status] = await portalActivationService.getPartnerEmailStatuses([parceiroId]);
      return status || null;
    },
    enabled: tipo === 'Aluno' && Boolean(parceiroId) && hasContactEmail,
    staleTime: 15_000,
  });

  useEffect(() => { setGoogleHint(''); }, [parceiroId, email]);

  const googleStatus = googleStatusQuery.data;
  const googleLinked = Boolean(googleStatus?.google_linked);
  const emailLoginMismatch = isAccessCurrent && hasStudentEmailLoginMismatch(tipo === 'Aluno', email, googleStatus?.email);
  const canAttemptEmailRepair = emailLoginMismatch && onRepairPendingLoginEmail
    && googleStatus?.has_auth_user && !googleLinked && trocaSenhaObrigatoria === true
    && ['sem_acesso', 'pendente', 'convite_enviado', 'erro'].includes(String(acessoStatus || ''))
    && !credentialEvidence?.passwordUpdatedAt && !credentialEvidence?.temporaryPasswordPending
    && !credentialEvidence?.temporaryPasswordIssueId && !credentialEvidence?.temporaryPasswordIssueStartedAt
    && !credentialEvidence?.temporaryPasswordIssuePasswordChangedAt;
  const repairEmailMutation = useMutation({
    mutationFn: async () => {
      if (!canAttemptEmailRepair || !onRepairPendingLoginEmail || !email) return;
      await onRepairPendingLoginEmail(email);
    },
    onSettled: () => onRefreshAccess?.(),
  });
  const emailConfirmation = emailConfirmationQuery.data;
  const emailIdentityLoading = tipo === 'Aluno' && hasContactEmail && googleStatusQuery.isPending;
  const emailIdentityKnown = tipo !== 'Aluno' || !hasContactEmail || Boolean(googleStatus && !googleStatusQuery.isError);
  const emailConfirmed = emailIdentityKnown && !emailLoginMismatch && Boolean(emailConfirmation?.emailConfirmed);
  const emailValidatedByManager = emailIdentityKnown && !emailLoginMismatch && Boolean(emailConfirmation?.emailValidatedByManager);
  const emailVerifiedForAssistedAccess = emailConfirmed || emailValidatedByManager;
  const emailConfirmationStatus = emailConfirmationQuery.isError || !emailIdentityKnown || !isAccessCurrent ? 'unknown' : emailConfirmation?.status;
  const accessState = buildStudentAccessState({
    hasContactEmail, emailConfirmed, emailValidatedByManager, emailLoginMismatch,
    emailConfirmationStatus, emailStatusLoading: emailConfirmationQuery.isLoading || emailIdentityLoading,
    accessStatus: acessoStatus, requiresPasswordReset: trocaSenhaObrigatoria,
    credentialEvidence, acceptedTerms: aceitouTermosUso,
    acceptedTermsAt: aceitouTermosUsoEm, acceptedTermsVersion: termosUsoVersao,
  });
  const accessRedirectTo = buildConfiguredAuthRedirectUrl(accessState.redirectPath);

  useEffect(() => {
    if (!isAccessCurrent || !accessState.needsPasswordSetup || emailLoginMismatch) setTemporaryPassword('');
    if (emailLoginMismatch) setRecoveryLink('');
  }, [isAccessCurrent, accessState.needsPasswordSetup, emailLoginMismatch]);

  const accessMutation = useMutation({
    mutationFn: () => portalActivationService.ensureStudentAccess({
      partnerId: parceiroId,
      email: email || undefined,
      redirectTo: accessRedirectTo,
    }),
    onMutate: () => {
      setTemporaryPassword('');
    },
    onSuccess: (result) => {
      setTemporaryPassword('');
      setAccessHint(result.message || 'Acesso preparado com sucesso.');
      setRecoveryLink(result.recoveryLink || '');
      queryClient.invalidateQueries({
        queryKey: ['partner-google-identity-status', parceiroId],
      });
      queryClient.invalidateQueries({ queryKey: ['parceiro', parceiroId] });
      queryClient.invalidateQueries({ queryKey: ['parceiros'] });
      queryClient.invalidateQueries({
        queryKey: ['partner-email-confirmation-status', parceiroId],
      });
    },
    onError: (error: any) => {
      setRecoveryLink('');
      setAccessHint(error?.message || 'Não foi possível preparar o acesso do aluno.');
      onRefreshAccess?.();
    },
  });

  const confirmEmailMutation = useMutation({
    mutationFn: () => portalActivationService.confirmStudentEmail(parceiroId),
    onSuccess: (result) => {
      setAccessHint(result.message || 'Situação do e-mail atualizada.');
      toast?.success(
        result.emailConfirmed ? 'E-mail confirmado' : 'E-mail validado',
        result.message || 'A validação do e-mail foi atualizada. Confira as etapas do acesso.',
      );
      queryClient.invalidateQueries({
        queryKey: ['partner-email-confirmation-status', parceiroId],
      });
      queryClient.invalidateQueries({ queryKey: ['parceiro', parceiroId] });
      queryClient.invalidateQueries({ queryKey: ['parceiros'] });
    },
    onError: (error: any) => {
      const message = error?.message || 'Não foi possível validar o e-mail do aluno.';
      setAccessHint(message);
      toast?.error('E-mail não validado', message);
    },
  });

  const unlinkGoogleMutation = useMutation({
    mutationFn: () => portalActivationService.unlinkPartnerGoogleIdentity(parceiroId),
    onSuccess: (message) => {
      setGoogleHint(message);
      queryClient.invalidateQueries({
        queryKey: ['partner-google-identity-status', parceiroId],
      });
    },
    onError: (error: any) => {
      const message = error?.message || 'Não foi possível desvincular o Google.';
      setGoogleHint(message);
      toast?.error('Google não desvinculado', message);
    },
  });

  const copyRecoveryLink = async () => {
    if (!recoveryLink) return;
    await navigator.clipboard.writeText(recoveryLink);
    setAccessHint('Link copiado. Envie somente após confirmar a identidade do aluno.');
  };

  const issueTemporaryPassword = async () => {
    if (!isAccessCurrent || emailLoginMismatch || isIssuingTemporaryPassword || !accessState.canIssueTemporaryPassword) return;
    setIsIssuingTemporaryPassword(true);
    setTemporaryPassword('');
    setRecoveryLink('');

    try {
      const result = await portalActivationService.issueStudentTemporaryPassword(parceiroId);
      if (!result.temporaryPassword) {
        throw new Error('Não foi possível disponibilizar a senha temporária com segurança.');
      }
      setTemporaryPassword(result.temporaryPassword);
      setAccessHint(result.message || 'Senha temporária gerada.');
      toast?.success(
        'Senha temporária gerada',
        'Copie e entregue ao aluno por um canal confirmado. A senha não será exibida novamente.',
      );
      queryClient.invalidateQueries({
        queryKey: ['partner-email-confirmation-status', parceiroId],
      });
      queryClient.invalidateQueries({ queryKey: ['parceiro', parceiroId] });
      queryClient.invalidateQueries({ queryKey: ['parceiros'] });
    } catch (error: any) {
      const message = error?.message || 'Não foi possível gerar a senha temporária.';
      setAccessHint(message);
      toast?.error('Senha temporária não gerada', message);
    } finally {
      setIsIssuingTemporaryPassword(false);
    }
  };

  const copyTemporaryPassword = async () => {
    if (!temporaryPassword) return;
    try {
      await navigator.clipboard.writeText(temporaryPassword);
      setAccessHint('Senha temporária copiada. Entregue-a somente por um canal confirmado.');
    } catch {
      setAccessHint('Não foi possível copiar automaticamente. Selecione a senha e copie manualmente.');
    }
  };

  const googleDescription = (() => {
    if (googleStatusQuery.isLoading) return 'Verificando vínculo Google...';
    if (googleStatusQuery.error) {
      return googleStatusQuery.error instanceof Error
        ? googleStatusQuery.error.message
        : 'Não foi possível verificar o vínculo Google.';
    }
    if (googleHint) return googleHint;
    return describePartnerGoogleIdentity(googleStatus, tipo);
  })();

  return (
    <>
      <div className="max-w-3xl space-y-8">
        <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
            <KeyRound size={24} />
          </div>
          <div>
            <h3 className="text-xl font-black tracking-tight text-[#001a33]">
              Acesso ao Sistema
            </h3>
            <p className="text-sm font-medium text-slate-500">
              Gerencie a identidade e a recuperação de acesso deste usuário.
            </p>
          </div>
        </div>

        <div className="space-y-6">
          {tipo === 'Aluno' && (
            <StudentRegistrationAccess
              matriculaPrincipal={matriculaPrincipal}
              status={matriculaPrincipalStatus}
              legacyIdentifier={matriculaAcesso}
            />
          )}

          <StudentEmailAccessStatus
            isStudent={tipo === 'Aluno'}
            email={email}
            emailConfirmed={emailConfirmed}
            emailValidatedByManager={emailValidatedByManager}
            confirmationStatus={emailConfirmationStatus}
            emailLoginMismatch={emailLoginMismatch}
            isLoading={emailConfirmationQuery.isLoading || emailIdentityLoading || isAccessRefreshing}
            isConfirming={confirmEmailMutation.isPending}
            canConfirmEmail={isAccessCurrent && accessState.canConfirmEmail}
            onConfirmEmail={() => setIsConfirmEmailOpen(true)}
          />

        {emailLoginMismatch && (
          <div role="status" className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
            <h4 className="text-sm font-bold text-amber-950">A alteração do cadastro ainda não foi aplicada ao login</h4>
            <p className="mt-2 text-sm text-amber-900"><strong>Login atual:</strong> {googleStatus?.email}</p>
            <p className="mt-2 text-sm text-amber-900">
              {canAttemptEmailRepair
                ? 'O sistema verifica se a conta ainda pode usar a correção de primeiro acesso. Se não puder, nenhum acesso será transferido.'
                : 'O login antigo continua válido. Confirme a identidade da pessoa e solicite a revisão do acesso; alterar o cadastro não transfere uma conta já utilizada.'}
            </p>
            {canAttemptEmailRepair && <button
              type="button"
              onClick={() => { if (email) setRepairTarget({ id: parceiroId, email }); }}
              disabled={repairEmailMutation.isPending}
              className="mt-3 rounded-xl bg-[#001a33] px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
            >{repairEmailMutation.isPending ? 'Conferindo acesso…' : 'Corrigir e-mail do primeiro acesso'}</button>}
          </div>
        )}

        <div className={`rounded-2xl border p-6 ${
          googleLinked
            ? 'border-emerald-100 bg-emerald-50'
            : 'border-slate-200 bg-slate-50'
        }`}>
          <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
            <div className="flex items-start gap-3">
              <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
                googleLinked
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'border border-slate-200 bg-white text-slate-500'
              }`}>
                {googleLinked
                  ? <CheckCircle2 size={20} />
                  : <GoogleLogo className="h-5 w-5" />}
              </div>
              <div>
                <h4 className="mb-1 text-sm font-bold uppercase tracking-widest text-slate-800">
                  Login com Google
                </h4>
                <p className="text-xs font-medium leading-relaxed text-slate-500">
                  {googleDescription}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsGoogleUnlinkConfirmOpen(true)}
              disabled={!googleLinked || unlinkGoogleMutation.isPending || googleStatusQuery.isLoading}
              className="flex shrink-0 items-center justify-center gap-2 rounded-xl border border-red-100 bg-white px-6 py-3 text-xs font-bold uppercase tracking-wider text-red-600 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {unlinkGoogleMutation.isPending
                ? <Loader2 className="animate-spin" size={14} />
                : <Unlink2 size={14} />}
              Desvincular Google
            </button>
          </div>
        </div>

        {tipo === 'Aluno' && (
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-6">
            <StudentAccessSummary state={accessState} accessError={acessoErro}
              refreshStatus={accessRefreshStatus} onRefresh={onRefreshAccess} />
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div>
                <h4 className="mb-1 text-sm font-bold uppercase tracking-widest text-slate-800">
                  {accessState.actionTitle}
                </h4>
                <p className="text-xs font-medium text-slate-500">
                  {accessState.actionDescription}
                </p>
              </div>
              <button
                type="button"
                onClick={() => accessMutation.mutate()}
                disabled={!isAccessCurrent || emailLoginMismatch || accessMutation.isPending || accessState.credentialStatus === 'issuing'}
                className="flex shrink-0 items-center justify-center gap-2 rounded-xl bg-[#001a33] px-6 py-3 text-xs font-bold uppercase tracking-wider text-white transition-colors hover:bg-blue-900 disabled:opacity-60"
              >
                {accessMutation.isPending && <Loader2 className="animate-spin" size={14} />}
                {isAccessCurrent ? accessState.actionLabel : 'Verificar acesso'}
              </button>
            </div>

            {isAccessCurrent && (accessState.showTemporaryPasswordAssistance || temporaryPassword) && <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4">
              <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div>
                  <h4 className="mb-1 text-sm font-bold uppercase tracking-widest text-amber-950">
                    Senha temporária assistida
                  </h4>
                  <p className="text-xs font-medium leading-relaxed text-amber-900">
                    Disponível apenas quando há criação ou troca de senha pendente e o e-mail foi validado. A senha anterior deixa de funcionar e o aluno deverá criar outra no próximo login.
                  </p>
                </div>
                {hasContactEmail && <button
                  type="button"
                  onClick={() => setIsTemporaryPasswordConfirmOpen(true)}
                  disabled={emailLoginMismatch || !accessState.canIssueTemporaryPassword || isIssuingTemporaryPassword || emailConfirmationQuery.isLoading}
                  className="flex shrink-0 items-center justify-center gap-2 rounded-xl bg-amber-600 px-5 py-3 text-xs font-bold uppercase tracking-wider text-white transition-colors hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isIssuingTemporaryPassword && <Loader2 className="animate-spin" size={14} />}
                  Gerar senha temporária
                </button>}
              </div>

              {hasContactEmail && !emailVerifiedForAssistedAccess && !emailConfirmationQuery.isLoading && (
                <p className="mt-3 text-xs font-semibold text-amber-800">
                  Primeiro confirme que o aluno controla o e-mail cadastrado.
                </p>
              )}

              {temporaryPassword && (
                <div className="mt-4 rounded-xl border border-amber-200 bg-white p-4">
                  <p className="text-xs font-black uppercase tracking-wider text-amber-900">
                    Exiba e entregue uma única vez
                  </p>
                  <p className="mt-1 text-xs font-medium leading-relaxed text-slate-600">
                    Copie esta senha agora. Ao fechar este aviso, ela será removida desta tela; gerar outra invalidará esta.
                  </p>
                  <div className="mt-3 flex gap-3">
                    <input
                      type="text"
                      readOnly
                      autoComplete="off"
                      value={temporaryPassword}
                      className="min-w-0 flex-1 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 font-mono text-sm font-bold tracking-wider text-slate-800"
                    />
                    <button
                      type="button"
                      onClick={() => void copyTemporaryPassword()}
                      className="flex items-center gap-2 rounded-xl border border-amber-200 bg-white px-4 py-3 text-xs font-bold text-amber-800 hover:bg-amber-50"
                    >
                      <Copy size={14} />
                      Copiar
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTemporaryPassword('')}
                    className="mt-3 text-xs font-bold uppercase tracking-wider text-slate-500 hover:text-slate-700"
                  >
                    Fechar e apagar desta tela
                  </button>
                </div>
              )}
            </div>}

            {accessHint && (
              <p className="mt-4 rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-xs font-semibold leading-relaxed text-blue-800">
                {accessHint}
              </p>
            )}

            {recoveryLink && (
              <div className="mt-4 flex gap-3">
                <input
                  type="text"
                  readOnly
                  value={recoveryLink}
                  className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600"
                />
                <button
                  type="button"
                  onClick={copyRecoveryLink}
                  className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs font-bold text-slate-700 hover:bg-slate-100"
                >
                  <Copy size={14} />
                  Copiar
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      </div>

      <ConfirmModal
        isOpen={repairTarget?.id === parceiroId && repairTarget?.email === email}
        onClose={() => setRepairTarget(null)}
        onConfirm={() => {
          if (canAttemptEmailRepair && repairTarget?.id === parceiroId && repairTarget?.email === email) repairEmailMutation.mutate();
        }}
        title="Corrigir e-mail do primeiro acesso"
        message="Verifique por um canal independente que o novo endereço é da pessoa certa. Se a conta for elegível, o sistema corrige o login e envia o convite de confirmação para o e-mail cadastral."
        confirmText="Corrigir e enviar convite"
        variant="warning"
      />
      <ConfirmModal
        isOpen={isConfirmEmailOpen}
        onClose={() => setIsConfirmEmailOpen(false)}
        onConfirm={() => { if (isAccessCurrent && !emailLoginMismatch) confirmEmailMutation.mutate(); }}
        title={emailValidatedByManager ? 'Confirmar e-mail para login' : 'Validar e-mail'}
        message="Confirme esta ação somente depois de verificar, por ligação, mensagem ou presencialmente, que o aluno controla este endereço. A confirmação do e-mail preserva a senha existente e o aceite dos termos será feito pelo próprio aluno."
        confirmText="Confirmar e-mail"
        variant="warning"
      />

      <ConfirmModal
        isOpen={isTemporaryPasswordConfirmOpen}
        onClose={() => setIsTemporaryPasswordConfirmOpen(false)}
        onConfirm={() => void issueTemporaryPassword()}
        title="Gerar senha temporária"
        message="A senha atual será invalidada. Copie a nova senha e entregue-a somente pelo canal que você confirmou; o aluno terá de criar outra no primeiro login."
        confirmText="Gerar senha"
        variant="warning"
      />

      <ConfirmModal
        isOpen={isGoogleUnlinkConfirmOpen}
        onClose={() => setIsGoogleUnlinkConfirmOpen(false)}
        onConfirm={() => unlinkGoogleMutation.mutate()}
        title="Desvincular Google"
        message={`Deseja desvincular a conta Google deste ${tipo.toLowerCase()}?`}
        confirmText="Desvincular"
        variant="danger"
      />
    </>
  );
};

export default ParceiroAcesso;
