import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type { queryBaneseBoleto } from "../banese/core/adapter/boleto-query.ts";
import type { BaneseCreationEvidence } from "../banese/core/adapter/creation-evidence.ts";
import { normalizeBanesePixFromResponse } from "../banese/core/adapter/boleto-pix-response.ts";
import { asRecord } from "../banese/core/adapter/utils.ts";
import { assertBaneseFinancialTermsEqual } from "../banese/internal/financial-terms-response.ts";
import {
  assertTechnicalCreationIdentity,
  assertTechnicalReceiptDeadline,
  TECHNICAL_RECEIPT_DAYS,
} from "../banese/internal/technical-receipt-deadline.ts";

type Row = Record<string, unknown>;
type Title = Awaited<ReturnType<typeof queryBaneseBoleto>>;
const RPC = "technical_banese_creation_evidence_service";
const identity = ["NossoNumero", "DataVencimento", "ValorNominal", "NumeroDocumento", "IdTituloEmpresa"];
const requestKeys = [...identity, "QuantidadeDiasBaixaDevolucao"];
const responseKeys = [...identity, "NumeroLinhaDigitavel", "NumeroCodigoBarras", "DataLimitePagamento", "CodigoSituacaoBoleto"];

function selectFields(source: Row, keys: string[]) {
  const result: Row = {};
  for (const key of keys) {
    const value = source[key] ?? source[key[0].toLowerCase() + key.slice(1)];
    if (value != null) result[key] = value;
  }
  return result;
}

export async function recordTechnicalCreation(
  admin: SupabaseClient,
  id: string,
  token: string,
  creation: BaneseCreationEvidence,
) {
  const args = {
    p_id: id,
    p_token: token,
    p_evidence: {
      request: selectFields(creation.request, requestKeys),
      creationResponse: selectFields(creation.creationResponse, responseKeys),
      pixPayload: creation.pixPayload ?? null,
      pixEncodedImage: creation.pixEncodedImage ?? null,
    },
  };
  // Only the local, immutable receipt can be saved twice if transport fails.
  // Never retry the bank POST, and never leak receipt contents into error logs.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { data, error } = await admin.rpc(RPC, args);
      if (!error && data?.stored === true) return;
      if (error?.code) break;
    } catch {
      // The first write may have committed before the network disconnected.
    }
  }
  throw new Error("TECHNICAL_POST_RECEIPT_NOT_CONFIRMED");
}

export async function readTechnicalCreation(
  admin: SupabaseClient,
  row: Row,
): Promise<BaneseCreationEvidence | null> {
  const { data, error } = await admin.rpc(RPC, {
    p_id: row.id, p_token: row.gateway_creation_token, p_evidence: null,
  });
  if (error || !data || !Object.hasOwn(data, "evidence")) {
    throw new Error("TECHNICAL_POST_RECEIPT_UNAVAILABLE");
  }
  // Older attempts and connections lost before a POST response have no
  // receipt. Only a complete, freshly verified GET can recover those.
  if (data.evidence === null) return null;
  const evidence = data.evidence as BaneseCreationEvidence;
  assertTechnicalRequest(row, evidence);
  return evidence;
}

// Both native cycles and technical renegotiations use the same POST contract.
function assertTechnicalRequest(row: Row, evidence: BaneseCreationEvidence) {
  const request = asRecord(evidence?.request);
  const id = String(row.id);
  if (request.NossoNumero !== row.gateway_boleto_nosso_numero ||
    request.ValorNominal !== Number(row.valor) || request.DataVencimento !== String(row.data_vencimento).slice(0, 10) ||
    request.NumeroDocumento !== id.slice(0, 15) || request.IdTituloEmpresa !== id.slice(0, 25) ||
    request.QuantidadeDiasBaixaDevolucao !== TECHNICAL_RECEIPT_DAYS ||
    !evidence.creationResponse || typeof evidence.creationResponse !== "object" || Array.isArray(evidence.creationResponse) ||
    (evidence.pixPayload == null) !== (evidence.pixEncodedImage == null)) {
    throw new Error("TECHNICAL_POST_RECEIPT_CONFLICT");
  }
}

export async function verifyTechnicalRecovery(
  row: Row,
  evidence: BaneseCreationEvidence | null,
  snapshot: Title,
) {
  const proof = snapshot.settlementEvidence;
  if (snapshot.paid || snapshot.payments.length || snapshot.paymentsError ||
    snapshot.financialTermsError || !snapshot.financialTerms ||
    snapshot.situationCode !== 2 || snapshot.remoteStatus !== "PENDING" ||
    proof?.paymentEnvelopeIdentity !== "MATCHED" || proof.effectivePaymentCount !== 0 ||
    proof.partialPaymentAllowed === true || (proof.partialPaymentCount ?? 0) > 0 ||
    (proof.acceptedValueType != null && proof.acceptedValueType !== 3) ||
    snapshot.nossoNumero !== row.gateway_boleto_nosso_numero || snapshot.convenio !== row.gateway_boleto_convenio ||
    !row.gateway_financial_terms) {
    throw new Error("TECHNICAL_RECOVERY_TITLE_NOT_VERIFIED");
  }
  assertBaneseFinancialTermsEqual(
    row.gateway_financial_terms as Parameters<typeof assertBaneseFinancialTermsEqual>[0],
    snapshot.financialTerms,
  );
  const raw = asRecord(snapshot.raw);
  assertTechnicalReceiptDeadline(raw, String(row.data_vencimento).slice(0, 10));
  if (evidence) {
    assertTechnicalRequest(row, evidence);
    assertTechnicalCreationIdentity(evidence.request, evidence.creationResponse, raw);
  }
  if (evidence?.pixPayload) {
    const original = await normalizeBanesePixFromResponse({ QrCode: evidence.pixPayload }, Number(row.valor));
    if (!original.pixPayload || !original.pixEncodedImage ||
      original.pixEncodedImage !== evidence.pixEncodedImage ||
      (snapshot.pixPayload != null && snapshot.pixPayload !== original.pixPayload)) {
      throw new Error("TECHNICAL_RECOVERY_PIX_CONFLICT");
    }
    return { pixPayload: original.pixPayload, pixEncodedImage: original.pixEncodedImage };
  }
  if (!snapshot.pixPayload || !snapshot.pixEncodedImage) throw new Error("TECHNICAL_RECOVERY_PIX_MISSING");
  return { pixPayload: snapshot.pixPayload, pixEncodedImage: snapshot.pixEncodedImage };
}
