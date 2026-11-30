import { useId } from 'react';
import { sanitizeCurrencyInput } from '../../../../../shared/utils/currency-input';
import InstitutionalSelect from '../../../../../shared/components/InstitutionalSelect';
import { CheckCircle2, CreditCard, Info, Link2 } from "lucide-react";
import { EAD_CARD_INSTALLMENT_LIMIT, type EadCourseCardSettings } from '../eadCourseCardSettings';

interface FinanceStepProps {
  valorText: string;
  setValorText?: (value: string) => void;
  onBlur?: () => void;
  courseCard?: { value: EadCourseCardSettings; onChange: (value: EadCourseCardSettings) => void };
  homologacao?: {
    passInstallmentCost: boolean;
    maxInstallments: number;
    courseMaxInstallments: number;
    installmentLimit: number;
    saving: boolean;
    error?: string;
    onChange: (enabled: boolean) => void;
    onChangeLimit: (limit: number) => void;
  };
}

export const EadCourseFinanceStep = ({ valorText, setValorText, onBlur, homologacao, courseCard }: FinanceStepProps) => {
  const priceId = useId();
  const installmentId = useId();
  const showCard = Boolean(homologacao || courseCard?.value.enabled);
  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
        <span className="rounded-xl bg-emerald-50 p-2.5 text-emerald-700">
          <CreditCard size={20} />
        </span>
        <div>
          <h4 className="text-lg font-black uppercase tracking-tight text-[#001a33]">
            Financeiro e checkout
          </h4>
          <p className="mt-0.5 text-xs font-medium text-slate-400">
            Defina o valor e as formas de recebimento do curso EAD.
          </p>
        </div>
      </div>

      <div className="space-y-1.5">
        <label htmlFor={priceId} className="block text-[10px] font-black uppercase tracking-widest text-slate-400">
          Valor do curso *
        </label>
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 transition-all focus-within:border-emerald-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-emerald-100">
          <span className="text-sm font-bold text-slate-400">R$</span>
          <input
            id={priceId}
            type="text"
            inputMode="decimal"
            placeholder="Ex: 299,90"
            className="w-full border-none bg-transparent text-sm font-semibold text-slate-800 outline-none placeholder-slate-400"
            value={valorText}
            readOnly={!setValorText}
            onChange={(event) => setValorText?.(sanitizeCurrencyInput(event.target.value, valorText))}
            onBlur={onBlur}
          />
        </div>
      </div>

      <div className="rounded-3xl border border-slate-200 bg-slate-50/70 p-5">
        <h5 className="mb-4 text-sm font-black uppercase tracking-tight text-[#001a33]">
          Formas de recebimento no checkout
        </h5>
        <div className={`grid grid-cols-1 gap-3 ${showCard ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
          {(showCard ? ["Pix", "Boleto", "Cartão de crédito"] : ["Pix", "Boleto"]).map((label) => (
            <div
              key={label}
              className="flex items-center justify-between rounded-2xl border border-emerald-200 bg-white px-4 py-4 text-left text-xs font-black uppercase tracking-wide text-emerald-700 shadow-sm"
            >
              <span>{label}</span>
              <CheckCircle2 size={16} />
            </div>
          ))}
        </div>
        <p className="mt-3 text-[10px] font-bold uppercase tracking-wide text-slate-400">
          {homologacao ? "Prévia local de homologação EAD" : "Disponibilidade conforme Integrações Bancárias."}
        </p>
      </div>

      {homologacao ? (
        <section className="rounded-2xl border border-blue-100 bg-blue-50/70 p-4">
          <h5 className="text-sm font-semibold text-[#001a33]">Parcelamento do curso</h5>
          <label className="mt-3 flex items-center gap-2 text-sm font-medium text-slate-800">
            <input
              type="checkbox"
              checked={homologacao.passInstallmentCost}
              disabled={homologacao.saving}
              onChange={(event) => homologacao.onChange(event.currentTarget.checked)}
              className="size-4 accent-blue-700"
            />
            Permitir parcelamento com juros para o aluno
          </label>
          <div className="mt-3 max-w-xs space-y-1.5">
            <label htmlFor={installmentId} className="block text-xs font-medium text-slate-700">
              Limite de parcelas do curso
            </label>
            <InstitutionalSelect
              id={installmentId}
              ariaLabel="Limite de parcelas do curso"
              ariaDescribedBy={`${installmentId}-help`}
              className="w-full"
              value={String(homologacao.courseMaxInstallments)}
              options={Array.from({ length: homologacao.installmentLimit - 1 }, (_, index) => ({
                value: String(index + 2),
                label: `${index + 2}x`,
              }))}
              disabled={homologacao.saving || !homologacao.passInstallmentCost}
              onValueChange={(value) => homologacao.onChangeLimit(Number(value))}
            />
          </div>
          <p id={`${installmentId}-help`} className="mt-2 text-xs leading-relaxed text-slate-600">
            {homologacao.passInstallmentCost
              ? `Até ${homologacao.maxInstallments}x. O Mercado Pago consulta as opções ao preencher o cartão e mostra as parcelas e o total antes de pagar.`
              : "O checkout de teste aceita cartão em uma parcela. Ative o parcelamento para alterar o limite."}
          </p>
          {homologacao.error && <p className="mt-2 text-xs text-rose-700" role="alert">{homologacao.error}</p>}
        </section>
      ) : courseCard ? (
        <section className="space-y-3 rounded-2xl border border-blue-100 bg-blue-50/70 p-4">
          <h5 className="text-sm font-semibold text-[#001a33]">Cartão de crédito</h5>
          <label className="flex items-center gap-2 text-sm font-medium text-slate-800">
            <input type="checkbox" className="size-4 accent-blue-700" checked={courseCard.value.enabled}
              onChange={event => courseCard.onChange({ ...courseCard.value, enabled: event.currentTarget.checked })} />
            Aceitar cartão neste curso
          </label>
          <div className="max-w-xs space-y-1.5">
            <label htmlFor={installmentId} className="block text-xs font-medium text-slate-700">Limite de parcelas do curso</label>
            <InstitutionalSelect id={installmentId} ariaLabel="Limite de parcelas do curso"
              value={String(courseCard.value.maxInstallments)} disabled={!courseCard.value.enabled}
              options={Array.from({ length: EAD_CARD_INSTALLMENT_LIMIT }, (_, index) => ({ value: String(index + 1), label: `${index + 1}x` }))}
              onValueChange={value => courseCard.onChange({ ...courseCard.value, maxInstallments: Number(value) })} />
          </div>
          <label className="flex items-center gap-2 text-sm font-medium text-slate-800">
            <input type="checkbox" className="size-4 accent-blue-700" checked={courseCard.value.passInstallmentCost}
              disabled={!courseCard.value.enabled}
              onChange={event => courseCard.onChange({ ...courseCard.value, passInstallmentCost: event.currentTarget.checked })} />
            Permitir parcelamento com juros para o aluno
          </label>
          <p className="text-xs text-slate-600">
            Com o repasse desligado, o checkout oferece 1x. Com o repasse ligado, o Mercado Pago mostra as opções do cartão até o limite do curso, os juros e o total antes de pagar.
          </p>
        </section>
      ) : <div className="rounded-3xl border border-blue-100 bg-blue-50/70 p-5">
        <div className="flex items-start gap-3">
          <Info size={18} className="mt-0.5 shrink-0 text-blue-700" />
          <div>
            <p className="text-[10px] font-black uppercase tracking-widest text-blue-700">
              Pagamento em parcela única
            </p>
            <p className="mt-1 text-xs font-semibold leading-relaxed text-blue-900">
              O parcelamento está desativado para cursos EAD. O checkout
              sempre solicita uma única cobrança pelo valor integral do curso.
            </p>
          </div>
        </div>
      </div>}

      <div className="rounded-3xl border border-emerald-100 bg-emerald-50 p-5">
        <div className="flex items-start gap-3">
          <Link2 size={18} className="mt-0.5 shrink-0 text-emerald-700" />
          <div className="min-w-0">
            <p className="text-[10px] font-black uppercase tracking-widest text-emerald-800">
              Checkout individual do aluno
            </p>
            <p className="mt-1 text-xs font-semibold leading-relaxed text-emerald-800">
              {homologacao
                ? "A prévia simula o BolePix e envia cartão somente para o sandbox do Mercado Pago."
                : "Cada compra gera uma cobrança individual vinculada à matrícula, conforme as formas liberadas em Integrações Bancárias."}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
