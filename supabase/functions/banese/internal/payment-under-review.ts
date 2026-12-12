export const bankPaymentReviewMessage = "Pagamento confirmado pelo Banese, em revisão financeira.";

export const isBankPaymentUnderReview = (row: {
  gateway_provider: string | null;
  gateway_payment_method: string | null;
  gateway_environment: string | null;
  status: string | null;
  gateway_last_error?: string | null;
  data_pagamento?: string | null;
}) =>
  row.gateway_provider === "banese_card" && row.gateway_payment_method === "BOLETO" &&
  row.gateway_environment === "production" && !row.data_pagamento &&
  ["PENDENTE", "VENCIDO", "AGUARDANDO_CONFIRMACAO"].includes(row.status ?? "") &&
  row.gateway_last_error === bankPaymentReviewMessage;
