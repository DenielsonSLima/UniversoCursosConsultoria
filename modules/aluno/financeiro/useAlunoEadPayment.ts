import React, { useState } from 'react';
import { useQuery, type QueryClient } from '@tanstack/react-query';

import { paymentCheckoutService } from '../../asaas/asaas.service';
import type { EadPaymentPanelData } from '../../ead/components/EadPaymentModal';
import { useEadPaymentConfirmationWatcher } from '../../ead/hooks/useEadPaymentConfirmationWatcher';
import { EAD_CARD_CHECKOUT_TEMPORARILY_DISABLED } from '../cursos/eadCheckoutOptions';
import useOperationalCardTerms from '../shared/useOperationalCardTerms';
import { studentPaymentMethods, type PaymentMethodReasons } from '../shared/AlunoPaymentMethodChoices';
import type { StudentEadPaymentOption } from '../../asaas/asaas.service';
import { fetchBaneseBoletoDocument } from '../shared/baneseBoletoDocument';
import {
  preparePaymentWindow,
  renderPdfInPaymentWindow,
  renderPaymentWindowError,
} from '../shared/paymentWindow';
import {
  alunoEadPaymentErrorMessage,
  normalizeAlunoEadPaymentMethod,
} from './financeiro.presentation';
import {
  buildAlunoEadCheckoutSelection,
  isAlunoEadBolePixFallback,
  isInlineAlunoBolePix,
  matchesAlunoEadCheckoutReceivable,
} from './alunoEadPaymentOptions';
import { canPayBaneseRecord, getBanesePixPresentation, hasRegisteredBaneseBoleto, hasSameRegisteredBaneseTitle, isBanesePayment } from './banese/banese-payment.utils';
import useBanesePaymentDetails from './banese/hooks/useBanesePaymentDetails';
import type {
  AlunoEadPaymentMethod,
  AlunoFinancialItem,
} from './financeiro.types';

interface UseAlunoEadPaymentOptions {
  alunoId: string;
  queryClient: QueryClient;
  invalidateFinance: () => void;
  showNotice: (message: string, duration?: number) => void;
  openRegisteredBanese: (item: AlunoFinancialItem, presentation: 'PIX' | 'BOLETO') => void;
}

const useAlunoEadPayment = ({
  alunoId,
  queryClient,
  invalidateFinance,
  showNotice,
  openRegisteredBanese,
}: UseAlunoEadPaymentOptions) => {
  const [selectedPayment, setSelectedPayment] = useState<AlunoFinancialItem | null>(null);
  const [method, setMethod] = useState<AlunoEadPaymentMethod>('PIX');
  const [isStarting, setIsStarting] = useState(false);
  const [panel, setPanel] = useState<EadPaymentPanelData | null>(null);
  const isEad = selectedPayment?.modalidade === 'EAD';
  const receivableId = selectedPayment?.id;
  const cardTarget = React.useMemo(() => receivableId ? { receivableId } : null, [receivableId]);
  const bankTitleOnly = selectedPayment?.modalidade !== 'TECNICO' && isBanesePayment(selectedPayment);
  const cardDisabledForEad = isEad && EAD_CARD_CHECKOUT_TEMPORARILY_DISABLED;
  const card = useOperationalCardTerms(alunoId, cardTarget, !bankTitleOnly && !cardDisabledForEad, !cardDisabledForEad);
  const registeredSummary = selectedPayment && hasRegisteredBaneseBoleto(selectedPayment) ? selectedPayment : null;
  const bankDetails = useBanesePaymentDetails({ alunoId, paymentId: receivableId ?? null, summary: registeredSummary });
  const officialTitle = registeredSummary && bankDetails.data?.find(item => hasSameRegisteredBaneseTitle(registeredSummary, item));
  const paymentOptionsQuery = useQuery({
    queryKey: [
      'aluno-ead-payment-options',
      alunoId,
      selectedPayment?.id || null,
    ],
    queryFn: () => paymentCheckoutService.getStudentEadPaymentOptions(
      String(selectedPayment?.id || ''),
    ),
    enabled: Boolean(alunoId && selectedPayment?.id && isEad && !registeredSummary),
    staleTime: 0,
    refetchOnMount: 'always',
    retry: 1,
  });
  const paymentOptions = paymentOptionsQuery.data?.options || [];
  const bankMethodReason = (presentation: 'PIX' | 'BOLETO') => {
    if (card.bankBlockReason) return card.bankBlockReason;
    if (registeredSummary) {
      if (bankDetails.isPending) return 'Consultando o título Banese.';
      if (bankDetails.isError || !officialTitle) return 'Dados oficiais do título indisponíveis.';
      if (!canPayBaneseRecord(officialTitle)) return 'O título Banese está indisponível para pagamento.';
      if (presentation === 'BOLETO') return null;
      const pix = getBanesePixPresentation(officialTitle);
      return pix.state === 'available' ? null : pix.state === 'sandbox-unavailable'
        ? 'Pix indisponível neste ambiente.' : 'O Banese ainda não disponibilizou o Pix deste boleto.';
    }
    if (!isEad) return 'O título Banese ainda não está disponível.';
    if (paymentOptionsQuery.isError) return 'Não foi possível consultar esta opção.';
    if (paymentOptionsQuery.isPending || paymentOptionsQuery.isFetching) return 'Consultando as opções do curso.';
    if (paymentOptionsQuery.data?.bankNotice) return 'Complete o cadastro para usar esta opção.';
    return paymentOptions.some(option => option.id === presentation && option.checkoutMethod === 'BOLETO')
      ? null : 'Esta opção está indisponível para a cobrança.';
  };
  const trackingCard = card.hasOpenAttempt || card.settled;
  const disabledReasons: PaymentMethodReasons = {
    PIX: bankMethodReason('PIX'),
    BOLETO: bankMethodReason('BOLETO'),
    CREDIT_CARD: trackingCard ? null : cardDisabledForEad ? 'Cartão indisponível para esta cobrança.' : bankTitleOnly ? 'Esta cobrança tem um boleto Banese vinculado.' : card.lookupFailed ? card.bankBlockReason
      : card.termsPending || !card.lookupReady ? 'Consultando condições do cartão.'
      : card.termsFailed ? 'Não foi possível consultar o cartão.'
      : card.terms ? null : selectedPayment?.modalidade === 'TECNICO' && !registeredSummary
        ? 'Cartão disponível após o registro do boleto Banese.' : 'Cartão indisponível para esta cobrança.',
  };
  const preferred = trackingCard ? 'CREDIT_CARD' : method;
  const currentMethod = disabledReasons[preferred] ? studentPaymentMethods.find(option => !disabledReasons[option]) : preferred;

  const confirmPayment = React.useCallback(() => {
    setPanel(null);
    showNotice('Pagamento confirmado automaticamente. Curso liberado em Meus Cursos.', 6500);
    invalidateFinance();
  }, [invalidateFinance, showNotice]);

  useEadPaymentConfirmationWatcher({
    alunoId,
    panel,
    queryClient,
    onConfirmed: confirmPayment,
  });

  const open = (item: AlunoFinancialItem) => {
    if (item.modalidade === 'EAD' && !item.cursoId) {
      showNotice('Não foi possível localizar o curso desta cobrança EAD. Fale com a secretaria.', 4500);
      return;
    }
    setSelectedPayment(item);
    setMethod(normalizeAlunoEadPaymentMethod(item.forma_pagamento));
  };

  const close = () => {
    if (!isStarting) setSelectedPayment(null);
  };

  const start = async () => {
    if (!selectedPayment || !currentMethod || currentMethod === 'CREDIT_CARD' || disabledReasons[currentMethod]) return;
    if (registeredSummary) {
      setSelectedPayment(null);
      openRegisteredBanese(registeredSummary, currentMethod);
      return;
    }
    if (!selectedPayment.cursoId || !isEad) return;
    const selectedOption: StudentEadPaymentOption | undefined = paymentOptions.find(
      option => option.id === currentMethod && option.checkoutMethod === 'BOLETO',
    );
    if (!selectedOption) {
      showNotice('Nenhuma forma de pagamento está disponível para esta cobrança EAD.', 4500);
      return;
    }
    const paymentSelection = buildAlunoEadCheckoutSelection(selectedOption);
    const paymentWindow = paymentSelection.presentation === 'BOLETO'
      ? preparePaymentWindow()
      : null;
    setIsStarting(true);
    try {
      const result = await paymentCheckoutService.getPublicCheckout(
        selectedPayment.cursoId,
        alunoId,
        selectedPayment.turma_id || undefined,
        paymentSelection,
        selectedPayment.id,
      );
      const checkoutResult = result as unknown as {
        url?: string;
        presentation?: 'BOLETO' | 'PIX';
        presentationFallbackReason?: 'PIX_UNAVAILABLE_USE_BOLETO';
        receivableId?: string;
        paymentLinkUrl?: string;
        alreadyPaid?: boolean;
        payment?: {
          provider?: string;
          method?: string;
          invoiceUrl?: string;
          pixQrCode?: { payload?: string; encodedImage?: string };
        };
      };
      const provider = String(checkoutResult.payment?.provider || '').toLowerCase();
      const checkoutUrl = checkoutResult.url
        || checkoutResult.payment?.invoiceUrl
        || checkoutResult.paymentLinkUrl;
      const returnedMethod = String(checkoutResult.payment?.method || '').toUpperCase();
      const returnedPresentation = checkoutResult.presentation;
      if (!matchesAlunoEadCheckoutReceivable(
        selectedPayment.id,
        checkoutResult.receivableId,
      )) {
        throw new Error('O backend não confirmou o mesmo título financeiro selecionado.');
      }
      if (checkoutResult.alreadyPaid) {
        paymentWindow?.close();
        setSelectedPayment(null);
        invalidateFinance();
        showNotice('Este pagamento já foi confirmado.', 4000);
        return;
      }
      if (provider !== 'banese_card' || returnedMethod !== 'BOLETO') {
        throw new Error('O servidor ainda não confirmou o boleto Banese desta cobrança.');
      }
      const bolePixFallback = isAlunoEadBolePixFallback(
        selectedOption,
        returnedMethod,
        returnedPresentation,
        checkoutResult.payment?.pixQrCode,
      );
      if (
        paymentSelection.presentation
        && returnedPresentation !== paymentSelection.presentation
        && !bolePixFallback
      ) {
        throw new Error('O backend não confirmou a apresentação de pagamento solicitada.');
      }

      if (isInlineAlunoBolePix(
        selectedOption,
        returnedMethod,
        returnedPresentation,
        checkoutResult.payment?.pixQrCode,
      )) {
        setSelectedPayment(null);
        setPanel({
          ...(result as EadPaymentPanelData),
          presentation: 'PIX',
        });
        invalidateFinance();
        return;
      }
      if (bolePixFallback) {
        setSelectedPayment(null);
        setPanel({
          ...(result as EadPaymentPanelData),
          presentation: 'BOLETO',
        });
        invalidateFinance();
        showNotice(
          'O Pix não foi disponibilizado pelo banco. Use o boleto oficial deste mesmo título.',
          5500,
        );
        return;
      }
      if (paymentSelection.presentation === 'BOLETO' && !checkoutUrl) {
        throw new Error('O Banese registrou a cobrança, mas não retornou a rota autenticada do boleto.');
      }
      if (paymentSelection.presentation === 'BOLETO' && checkoutUrl) {
        invalidateFinance();
        setSelectedPayment(null);
        try {
          const pdf = await fetchBaneseBoletoDocument(String(checkoutResult.receivableId || ''));
          if (!renderPdfInPaymentWindow(paymentWindow, pdf)) {
            throw new Error('O navegador bloqueou a nova aba do boleto.');
          }
        } catch (error) {
          const message = alunoEadPaymentErrorMessage(error, 'BOLETO');
          renderPaymentWindowError(paymentWindow, message);
          setPanel(result as EadPaymentPanelData);
          showNotice(`${message} Use “Abrir boleto” para tentar novamente sem sair do portal.`, 5500);
        }
        return;
      }
      setSelectedPayment(null);
      setPanel(result as EadPaymentPanelData);
    } catch (error) {
      const message = alunoEadPaymentErrorMessage(error, 'CHECKOUT');
      renderPaymentWindowError(paymentWindow, message);
      showNotice(message, 5500);
      void paymentOptionsQuery.refetch();
    } finally {
      setIsStarting(false);
    }
  };

  return {
    selectedPayment,
    method: currentMethod,
    disabledReasons,
    card,
    cardTarget,
    bankNotice: isEad && !registeredSummary && !paymentOptionsQuery.isFetching && paymentOptionsQuery.isSuccess
      ? paymentOptionsQuery.data?.bankNotice : null,
    paymentOptionsError: isEad && !registeredSummary && paymentOptionsQuery.isError
      ? alunoEadPaymentErrorMessage(paymentOptionsQuery.error, 'CHECKOUT') : null,
    isStarting,
    panel,
    setMethod,
    setPanel,
    retryPaymentOptions: () => { void paymentOptionsQuery.refetch(); },
    open,
    close,
    start,
  };
};

export default useAlunoEadPayment;
