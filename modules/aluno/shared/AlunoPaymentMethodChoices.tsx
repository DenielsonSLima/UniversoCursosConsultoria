import { CreditCard, FileText, Zap } from 'lucide-react';

export const studentPaymentMethods = ['PIX', 'BOLETO', 'CREDIT_CARD'] as const;
export type StudentPaymentMethod = (typeof studentPaymentMethods)[number];
export type PaymentMethodReasons = Record<StudentPaymentMethod, string | null>;

const presentations = {
  PIX: { label: 'Pix', Icon: Zap },
  BOLETO: { label: 'Boleto', Icon: FileText },
  CREDIT_CARD: { label: 'Cartão de crédito', Icon: CreditCard },
};

export default function AlunoPaymentMethodChoices({ reasons, selected, busy, onSelect }: {
  reasons: PaymentMethodReasons;
  selected?: StudentPaymentMethod;
  busy?: boolean;
  onSelect: (method: StudentPaymentMethod) => void;
}) {
  return (
    <div role="group" className="grid grid-cols-1 gap-2 sm:grid-cols-3" aria-label="Formas de pagamento">
      {studentPaymentMethods.map(method => {
        const { label, Icon } = presentations[method];
        const reason = reasons[method];
        const active = selected === method;
        return (
          <button key={method} type="button" disabled={busy || Boolean(reason)} aria-pressed={active}
            onClick={() => onSelect(method)}
            className={`min-h-11 rounded-xl border px-3 py-2.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed ${reason
              ? 'border-slate-200 bg-slate-50 text-slate-600'
              : active ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-500'}`}>
            <span className="flex items-center justify-center gap-2"><Icon size={16} aria-hidden="true" /> {label}</span>
            {reason && <span className="mt-1 block text-xs font-normal leading-snug">{reason}</span>}
          </button>
        );
      })}
    </div>
  );
}
