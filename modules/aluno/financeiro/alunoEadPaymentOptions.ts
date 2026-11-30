import type {
  CheckoutPaymentSelection,
  StudentEadPaymentOption,
} from '../../asaas/asaas.service';

export const buildAlunoEadCheckoutSelection = (
  option: StudentEadPaymentOption,
): CheckoutPaymentSelection => ({
  method: option.checkoutMethod,
  installments: 1,
  ...(option.presentation ? { presentation: option.presentation } : {}),
});

export const isInlineAlunoBolePix = (
  option: StudentEadPaymentOption,
  returnedMethod: unknown,
  returnedPresentation: unknown,
  pixQrCode?: { payload?: unknown; encodedImage?: unknown } | null,
) => option.presentation === 'PIX'
  && String(returnedMethod || '').toUpperCase() === 'BOLETO'
  && String(returnedPresentation || '').toUpperCase() === 'PIX'
  && Boolean(
    String(pixQrCode?.payload || '').trim()
      || String(pixQrCode?.encodedImage || '').trim(),
  );

export const isAlunoEadBolePixFallback = (
  option: StudentEadPaymentOption,
  returnedMethod: unknown,
  returnedPresentation: unknown,
  pixQrCode?: { payload?: unknown; encodedImage?: unknown } | null,
) => option.presentation === 'PIX'
  && String(returnedMethod || '').toUpperCase() === 'BOLETO'
  && ['PIX', 'BOLETO'].includes(
    String(returnedPresentation || '').toUpperCase(),
  )
  && !(
    String(pixQrCode?.payload || '').trim()
      || String(pixQrCode?.encodedImage || '').trim()
  );

export const matchesAlunoEadCheckoutReceivable = (
  expectedReceivableId: unknown,
  returnedReceivableId: unknown,
) => Boolean(expectedReceivableId)
  && String(returnedReceivableId || '') === String(expectedReceivableId);
export const usesRegisteredStudentPaymentChoices = (modality?: string) => modality === 'TECNICO' || modality === 'EAD';

export function mayOpenStudentPaymentOptions(item: {
  modalidade?: string;
  asaas_invoice_url?: string | null;
  gateway_invoice_url?: string | null;
  gateway_bank_slip_url?: string | null;
}) {
  if (item.modalidade === 'EAD') return true;
  return ['TECNICO', 'LIVRE', 'ESPECIALIZACAO'].includes(item.modalidade || '')
    && !item.asaas_invoice_url && !item.gateway_invoice_url && !item.gateway_bank_slip_url;
}
