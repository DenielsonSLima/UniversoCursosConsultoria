import { useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { paymentCheckoutService } from '../../../asaas/asaas.service';
import { isBanesePayment } from '../../financeiro/banese/banese-payment.utils';
import { alunoFinanceiroPaymentOptions } from '../../financeiro/financeiro.queries';
import { EAD_CARD_CHECKOUT_TEMPORARILY_DISABLED } from '../eadCheckoutOptions';
import EadCheckoutReviewModal from './EadCheckoutReviewModal';
import OperationalCardCheckout from '../../shared/OperationalCardCheckout';
import useOperationalCardTerms from '../../shared/useOperationalCardTerms';
import { isOperationalCardId } from '../../shared/mercado-pago-card.service';
import { invalidateAlunoCourseAccessQueries } from '../../shared/aluno-course-access.queries';

export default function EadOperationalCheckoutReview({ view, alunoId }: { view: any; alunoId?: string }) {
  const queryClient = useQueryClient();
  const courseId = view.eadCheckoutReview?.course?.id as string | undefined;
  const purchase = view.eadCheckoutReview?.course?.eadPurchase;
  const purchasePaid = purchase?.attemptState === 'PAID';
  const receivableId = purchase?.canPay === true && isOperationalCardId(purchase.receivableId) ? purchase.receivableId : null;
  const hasCoupon = Boolean(view.eadCoupon?.code?.trim() || view.eadCoupon?.quote);
  const target = useMemo(() => receivableId ? { receivableId } : courseId ? { courseId } : null, [courseId, receivableId]);
  const title = useQuery(alunoFinanceiroPaymentOptions(alunoId ?? '', receivableId ?? ''));
  const bankTitleOnly = isBanesePayment(title.data);
  const bankOptions = useQuery({
    queryKey: ['aluno-ead-payment-options', alunoId, receivableId],
    queryFn: () => paymentCheckoutService.getStudentEadPaymentOptions(receivableId!),
    enabled: Boolean(alunoId && receivableId),
    staleTime: 15_000,
    retry: 1,
  });
  const allowCardQuote = !EAD_CARD_CHECKOUT_TEMPORARILY_DISABLED && !purchasePaid && (!receivableId || Boolean(title.data && !bankTitleOnly));
  const card = useOperationalCardTerms(alunoId, target, allowCardQuote, !EAD_CARD_CHECKOUT_TEMPORARILY_DISABLED);
  const trackingCard = card.hasOpenAttempt || card.settled;
  const cardForm = target && card.storageKey && card.isAvailable && (!hasCoupon || trackingCard) ? <OperationalCardCheckout
    target={target} terms={card.terms} storageKey={card.storageKey}
    lookupStatus={card.lookupStatus} lookupReady={card.lookupReady} lookupFailed={card.lookupFailed} refreshTerms={card.refreshTerms}
    publishStatus={card.publishStatus}
    onConfirmed={() => { if (alunoId) invalidateAlunoCourseAccessQueries(queryClient, alunoId); }}
  /> : null;
  const cardBlockedReason = trackingCard ? null
    : purchasePaid ? 'Pagamento já confirmado.'
    : EAD_CARD_CHECKOUT_TEMPORARILY_DISABLED ? 'Cartão indisponível para este curso.'
    : hasCoupon ? 'O desconto do cupom está disponível pelo BolePix.'
    : bankTitleOnly ? 'Esta cobrança tem um boleto Banese vinculado.'
    : receivableId && title.isPending ? 'Consultando a cobrança.'
    : card.lookupFailed ? 'Não foi possível consultar o cartão.'
    : card.termsPending || !card.lookupReady ? 'Consultando condições do cartão.'
    : card.termsFailed ? 'A consulta do cartão está indisponível.'
    : !card.terms ? 'Cartão indisponível para este curso.' : null;
  const bankReason = (method: 'PIX' | 'BOLETO') => !receivableId ? null
    : bankOptions.isPending ? 'Consultando o boleto desta compra.'
    : bankOptions.isError ? 'Não foi possível consultar esta opção.'
    : bankOptions.data?.options.some(option => option.id === method && option.checkoutMethod === 'BOLETO')
      ? null : 'Esta opção está indisponível para a cobrança.';
  return <EadCheckoutReviewModal view={view} existingTitle={Boolean(receivableId)}
    bankReasons={{ PIX: bankReason('PIX'), BOLETO: bankReason('BOLETO') }} cartaoEmbutido={{
    form: cardForm, tracking: trackingCard, bankBlockReason: purchasePaid ? 'Pagamento já confirmado.' : card.bankBlockReason,
    reason: cardBlockedReason, amount: card.terms?.amount,
  }} />;
}
