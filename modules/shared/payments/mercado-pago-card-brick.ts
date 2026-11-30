const sdkUrl = 'https://sdk.mercadopago.com/js/v2';

export type MercadoPagoCardForm = { token?: string; payment_method_id?: string; installments?: number | string };
export type MercadoPagoCardInfo = { paymentTypeId?: string };

type BrickCallbacks = {
  onReady: () => void;
  onError: () => void;
  onSubmit: (form: MercadoPagoCardForm, info?: MercadoPagoCardInfo) => Promise<void>;
};

export type MercadoPagoCardBrick = { unmount: () => void };
type MercadoPagoWindow = Window & {
  MercadoPago?: new (key: string, options: { locale: string }) => {
    bricks: () => {
      create: (type: 'cardPayment', id: string, settings: {
        initialization: { amount: number };
        customization: {
          paymentMethods: { types: { excluded: string[] }; minInstallments: number; maxInstallments: number };
          visual: { texts: { formTitle: string; formSubmit: string } };
        };
        callbacks: BrickCallbacks;
      }) => Promise<MercadoPagoCardBrick>;
    };
  };
};

let sdkLoading: Promise<void> | undefined;

function loadSdk() {
  if ((window as MercadoPagoWindow).MercadoPago) return Promise.resolve();
  if (sdkLoading) return sdkLoading;
  sdkLoading = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = sdkUrl;
    script.async = true;
    const handleError = () => {
      window.clearTimeout(timer);
      script.remove();
      sdkLoading = undefined;
      reject(new Error('O formulário do Mercado Pago não carregou.'));
    };
    const timer = window.setTimeout(handleError, 15_000);
    script.addEventListener('load', () => {
      window.clearTimeout(timer);
      if ((window as MercadoPagoWindow).MercadoPago) resolve();
      else handleError();
    }, { once: true });
    script.addEventListener('error', handleError, { once: true });
    document.head.append(script);
  });
  return sdkLoading;
}

export async function mountMercadoPagoCardBrick(
  containerId: string,
  config: { publicKey: string; amount: number; maxInstallments: number; submitLabel: string },
  callbacks: BrickCallbacks,
  signal: AbortSignal,
) {
  await loadSdk();
  if (signal.aborted || !document.getElementById(containerId)) return;
  const MercadoPago = (window as MercadoPagoWindow).MercadoPago;
  if (!MercadoPago) throw new Error('O formulário do Mercado Pago não carregou.');
  return new MercadoPago(config.publicKey, { locale: 'pt-BR' }).bricks().create('cardPayment', containerId, {
    initialization: { amount: config.amount },
    customization: {
      visual: { texts: { formTitle: 'Cartão de crédito', formSubmit: config.submitLabel } },
      paymentMethods: {
        types: { excluded: ['debit_card', 'prepaid_card'] },
        minInstallments: 1,
        maxInstallments: config.maxInstallments,
      },
    },
    callbacks,
  });
}
