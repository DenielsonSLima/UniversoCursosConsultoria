import { createReceiptBank } from "../../financial-receivable-payment/bank.ts";
import { receiptBankProof } from "../../financial-receivable-payment/processor.ts";
import type { Claim } from "../../financial-receivable-payment/store.ts";
import { RemoteCancellationPreflightError } from "../../gateways/api/remote-cancellation-errors.ts";
import { manualSettlementAuditedReceivableSnapshot } from "./manual-settlement.repository.ts";
import type {
  ManualSettlementAttempt,
  ManualSettlementRepository,
  ManualSettlementServiceDependencies,
  NormalizedManualSettlementRequest,
} from "./manual-settlement.types.ts";

export const usesTechnicalReceipt = (row: any) =>
  row.gateway_provider === "banese_card" &&
  Boolean(row.regra_financeira_tecnica_snapshot?.cicloManual?.requestId) &&
  ["MATRICULA", "REMATRICULA", "PARCELA"].includes(row.tipo_lancamento);

// This path never writes the bank projection from JavaScript. SQL validates
// the proof and applies it to both records together with the local receipt.
export async function confirmTechnicalReceiptBank(
  dependencies: ManualSettlementServiceDependencies,
  repository: ManualSettlementRepository,
  request: NormalizedManualSettlementRequest,
  attempt: ManualSettlementAttempt,
  lease: string,
) {
  const { admin } = dependencies;
  const inspect = async (intent: string | null) => {
    const { data, error } = await admin.rpc("inspect_manual_technical_receipt_service", {
      p_settlement_id: attempt.id, p_lease_token: lease, p_intent_fingerprint: intent,
    });
    if (error || !data) throw new Error("TECHNICAL_RECEIPT_SNAPSHOT_CHANGED");
    return data;
  };
  let mutationStarted = false;
  let priorIntent = Boolean(attempt.banese_intent_at);
  let confirmed = false;
  try {
    const claim: Claim = await inspect(null);
    if (!claim.technicalTitle || claim.receivable?.id !== request.receivableId ||
      !claim.sourceFingerprint || !["CANCEL_ALLOWED", "CONFIRM_ONLY"].includes(claim.mode)) {
      throw new Error("TECHNICAL_RECEIPT_NOT_AUTHORIZED");
    }
    if (priorIntent && (claim.previousIntent !== true || claim.mode !== "CONFIRM_ONLY")) {
      throw new Error("TECHNICAL_RECEIPT_INTENT_CONFLICT");
    }
    priorIntent = claim.previousIntent === true;
    const bank = await createReceiptBank(admin)(claim, async () => {
      if (mutationStarted || claim.mode !== "CANCEL_ALLOWED") throw new Error("RECEIPT_DUPLICATE_INTENT");
      // A lost response to this call may also mean that intent is durable.
      mutationStarted = true;
      if ((await inspect(claim.sourceFingerprint!)).started !== true) {
        throw new Error("RECEIPT_INTENT_NOT_CONFIRMED");
      }
    });
    const proof = await receiptBankProof(claim, bank, mutationStarted, new Date().toISOString());
    confirmed = true;
    return await repository.markRemoteReady(attempt.id, lease, {
      banese_terminal_evidence: { ...proof, sourceFingerprint: claim.sourceFingerprint },
      remote_canceled_at: proof.situationCode === 5 ? proof.confirmedAt : null,
      receivable_snapshot: manualSettlementAuditedReceivableSnapshot(
        claim.receivable, request.settlementContext,
      ),
    });
  } catch (cause) {
    // Never persist untrusted API bodies, payer data or credentials in errors.
    if (mutationStarted || priorIntent || confirmed) {
      throw new Error("Não foi possível confirmar o encerramento e o recebimento. Confira a conciliação antes de prosseguir.", { cause });
    }
    throw new RemoteCancellationPreflightError(
      "Confira a identidade, os termos e os pagamentos do boleto antes de tentar receber.",
      { cause },
    );
  }
}
