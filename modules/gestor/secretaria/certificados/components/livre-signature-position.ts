type SignatureScope = {
  modalidade: string;
  curso_id: string;
  polo_id: string | null;
};

type TemplateBlock = {
  page: string;
  type: string;
  y: number;
};

/** Offsets in the saved model are percentage points of the landscape page height. */
export function getLivreSignatureY(
  block: TemplateBlock,
  certificate: SignatureScope,
  offsets?: Record<string, number>,
): number {
  if (certificate.modalidade !== 'LIVRE' || !certificate.polo_id || block.page !== 'frente'
    || (block.type !== 'signature' && block.type !== 'signatureImage')) return block.y;

  const offset = offsets?.[`${certificate.polo_id}:${certificate.curso_id}`];
  return typeof offset === 'number' && Number.isFinite(offset) && block.y + offset >= 0 && block.y + offset < 100
    ? block.y + offset : block.y;
}
