import { PaymentRequestError, UUID_RE } from './contract.ts';
import type { BankCancellation, ReceiptBank } from './bank.ts';
import type { Claim, PaymentStore, PaymentEvidence } from './store.ts';
const safeFailureMessage = 'Nenhum novo recebimento foi registrado e nenhum cancelamento foi solicitado ao banco. Confira a situação da cobrança antes de revisar o pagamento.';
const digest = async (value: unknown) => Array.from(new Uint8Array(await crypto.subtle.digest(
  'SHA-256', new TextEncoder().encode(JSON.stringify(value)),
))).map(byte => byte.toString(16).padStart(2, '0')).join('');
export async function receiptBankProof(
  claim: Claim, bank: BankCancellation, mutationStarted: boolean, confirmedAt: string,
): Promise<PaymentEvidence> {
  const row = claim.receivable!;
  const expired = bank.situationCode === 4 && bank.remoteStatus === 'EXPIRED' &&
    claim.technicalTitle === true && !mutationStarted && !bank.alreadyCanceled &&
    row.gateway_status !== 'CANCELED';
  const canceled = bank.situationCode === 5 && bank.remoteStatus === 'CANCELED' &&
    bank.alreadyCanceled !== bank.mutationAttempted && row.gateway_status !== 'EXPIRED';
  if ((!expired && !canceled) || bank.pixAvailable ||
    bank.convenio !== String(row.gateway_boleto_convenio).replace(/\D/g, '') ||
    bank.nossoNumero !== row.gateway_boleto_nosso_numero || bank.mutationAttempted !== mutationStarted) {
    throw new Error('PAYMENT_BANK_CONFIRMATION_INVALID');
  }
  return {
    remoteStatus: expired ? 'EXPIRED' : 'CANCELED', situationCode: expired ? 4 : 5, confirmedAt,
    evidenceFingerprint: await digest(bank), strictEffectivePayments: true,
    identityValidated: true, termsValidated: true, paymentsCount: 0,
    mutationAttempted: bank.mutationAttempted, alreadyCanceled: bank.alreadyCanceled,
    convenio: bank.convenio, nossoNumero: bank.nossoNumero,
  };
}

export async function processReceipt(attemptId: string, receivableId: string,
  dependencies: { store: PaymentStore; bank: ReceiptBank; now?: () => Date },
) {
  const { store, bank } = dependencies;
  const claim = await store.claim(attemptId);
  if (!claim || !['CANCEL_ALLOWED', 'CONFIRM_ONLY', 'LOCAL', 'COMPLETE', 'BUSY', 'FAILED_SAFE'].includes(claim.mode)) {
    throw new Error('PAYMENT_CLAIM_INVALID');
  }
  if (claim.mode === 'COMPLETE') return claim.result;
  if (claim.mode === 'FAILED_SAFE') throw new PaymentRequestError(409, safeFailureMessage, true);
  if (claim.mode === 'BUSY') throw new PaymentRequestError(409, 'Recebimento em processamento. Retome a mesma solicitação em instantes.');
  if (!UUID_RE.test(claim.leaseToken ?? '') || claim.receivable?.id !== receivableId) {
    throw new Error('PAYMENT_CLAIM_SCOPE_MISMATCH');
  }
  const lease = claim.leaseToken!;
  let mutationStarted = false;
  let remoteConfirmed = false;
  try {
    let evidence: PaymentEvidence;
    const confirmedAt = () => (dependencies.now?.() ?? new Date()).toISOString();
    if (claim.mode === 'LOCAL') {
      evidence = { remoteStatus: 'LOCAL', situationCode: null, confirmedAt: confirmedAt(),
        evidenceFingerprint: await digest({ attemptId, receivableId, mode: 'LOCAL' }),
        strictEffectivePayments: true, identityValidated: true, termsValidated: true,
        paymentsCount: 0, mutationAttempted: false, alreadyCanceled: false, convenio: null, nossoNumero: null };
    } else {
      const canceled = await bank(claim, async () => {
        if (mutationStarted || claim.mode !== 'CANCEL_ALLOWED') throw new Error('PAYMENT_DUPLICATE_MUTATION');
        await store.start(attemptId, lease);
        mutationStarted = true;
      });
      evidence = await receiptBankProof(claim, canceled, mutationStarted, confirmedAt());
      remoteConfirmed = true;
    }
    return await store.complete(attemptId, lease, evidence);
  } catch {
    const reason = remoteConfirmed ? 'LOCAL_SYNC_AFTER_REMOTE' :
      mutationStarted || claim.mode === 'CONFIRM_ONLY' ? 'REMOTE_AMBIGUOUS' : 'REMOTE_PREFLIGHT_ERROR';
    let safeToEdit = false;
    try {
      const review = await store.review(attemptId, lease, reason);
      safeToEdit = reason === 'REMOTE_PREFLIGHT_ERROR' && review.safeToEdit === true;
    } catch { /* Preserve the same key until the server confirms a safe failure. */ }
    if (safeToEdit) throw new PaymentRequestError(409, safeFailureMessage, true);
    throw new PaymentRequestError(409, remoteConfirmed
      ? 'O encerramento bancário foi confirmado. Falta registrar o recebimento. Retome a mesma solicitação.'
      : 'Recebimento não confirmado. Retome a mesma solicitação para conferir o boleto e concluir com segurança.');
  }
}
