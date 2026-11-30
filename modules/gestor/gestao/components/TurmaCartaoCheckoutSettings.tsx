import { createElement, useEffect, useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CreditCard, Loader2 } from 'lucide-react';
import { supabase } from '../../../../lib/supabase';
import InstitutionalSelect from '../../../shared/components/InstitutionalSelect';
import {
  classCardSettingsKey, getClassCardSettings, maxClassCardInstallments, saveClassCardSettings,
  type ClassCardConditions, type ClassCardSettings,
} from './turma-cartao-checkout.service';

const installmentOptions = Array.from({ length: maxClassCardInstallments }, (_, index) => ({
  value: String(index + 1),
  label: `${index + 1}x`,
}));

function InstallmentLimit({ label, installments, onChange }: {
  label: string;
  installments: number;
  onChange: (value: number) => void;
}) {
  const id = useId();
  return (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={id} className="block text-xs font-medium text-slate-700">{label}</label>
      <InstitutionalSelect id={id} ariaLabel={label} value={String(installments)}
        options={installmentOptions} onValueChange={(value) => onChange(Number(value))} className="w-full" />
    </div>
  );
}

export function TurmaCartaoCheckoutFields({ settings, value, disabled, onChange }: {
  settings: ClassCardSettings;
  value: ClassCardConditions;
  disabled?: boolean;
  onChange: (patch: Partial<ClassCardConditions>) => void;
}) {
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-3">
      <label className="flex items-center gap-2 text-[13px] font-medium text-slate-800">
        <input type="checkbox" checked={value.enabled} onChange={(event) => onChange({ enabled: event.currentTarget.checked })}
          className="size-4 shrink-0 accent-blue-700" />
        Oferecer cartão de crédito no checkout da turma
      </label>
      <fieldset disabled={!value.enabled} className="min-w-0 space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          {settings.hasEnrollmentCharge && <InstallmentLimit label="Limite de parcelas da matrícula"
            installments={value.maxInstallmentsMatricula} onChange={(maxInstallmentsMatricula) => onChange({ maxInstallmentsMatricula })} />}
          <InstallmentLimit label={settings.modality === 'TECNICO' ? 'Limite de parcelas da mensalidade' : 'Limite de parcelas por parcela do plano'}
            installments={value.maxInstallmentsMensalidade} onChange={(maxInstallmentsMensalidade) => onChange({ maxInstallmentsMensalidade })} />
        </div>
        <label className="flex items-center gap-2 text-[13px] font-medium text-slate-800">
          <input type="checkbox" checked={value.passInstallmentCost} onChange={(event) => onChange({ passInstallmentCost: event.currentTarget.checked })}
            className="size-4 shrink-0 accent-blue-700" />
          Repassar juros do parcelamento ao aluno
        </label>
      </fieldset>
      <p className="text-xs leading-relaxed text-slate-600">
        {value.passInstallmentCost
          ? 'O limite é o máximo que a turma permite. O Mercado Pago mostra as opções do cartão, os juros e o total antes de pagar.'
          : 'Com o repasse desligado, o checkout oferece 1x. Os limites ficam salvos para quando o repasse for ativado.'}
      </p>
      <p className="text-xs leading-relaxed text-slate-600">
        A disponibilidade é consultada por cobrança. Títulos com desconto de pontualidade, juros ou multa podem ficar indisponíveis para cartão.
      </p>
      {!settings.globalRouteEnabled && (
        <p className="text-xs leading-relaxed text-amber-800">A rota de cartão desta modalidade está desligada na Integração Bancária. As condições podem ser preparadas aqui.</p>
      )}
    </fieldset>
  );
}

type Draft = { value: ClassCardConditions; revision: number };

function sameConditions(a: ClassCardConditions, b: ClassCardConditions) {
  return a.enabled === b.enabled && a.maxInstallmentsMatricula === b.maxInstallmentsMatricula
    && a.maxInstallmentsMensalidade === b.maxInstallmentsMensalidade && a.passInstallmentCost === b.passInstallmentCost;
}

function ClassCardSettingsPanel({ turmaId }: { turmaId: string }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft | null>(null);
  const key = classCardSettingsKey(turmaId);
  const { data: settings, isPending, isError } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getClassCardSettings(turmaId, signal),
    retry: 1,
  });

  useEffect(() => {
    const invalidate = () => { void queryClient.invalidateQueries({ queryKey: classCardSettingsKey(turmaId), exact: true }); };
    const channel = supabase.channel(`turma_checkout_cartao_${turmaId}`)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'turmas_checkout_cartao_config', filter: `turma_id=eq.${turmaId}`,
      }, invalidate)
      .subscribe((status) => { if (status === 'SUBSCRIBED') invalidate(); });
    return () => { void supabase.removeChannel(channel); };
  }, [queryClient, turmaId]);

  const save = useMutation({
    mutationFn: (input: Draft) => saveClassCardSettings(turmaId, input.value, input.revision),
    onSuccess: async (result) => {
      await queryClient.cancelQueries({ queryKey: key, exact: true });
      queryClient.setQueryData<ClassCardSettings>(key, (current) => current && current.revision > result.revision ? current : result);
      setDraft(null);
      void queryClient.invalidateQueries({ queryKey: key, exact: true });
    },
    onError: (failure) => {
      if (failure && typeof failure === 'object' && 'code' in failure && failure.code === '40001') {
        void queryClient.invalidateQueries({ queryKey: key, exact: true });
      }
    },
  });

  const hasConflict = Boolean(draft && settings && draft.revision !== settings.revision);
  const isDirty = Boolean(draft && settings && !sameConditions(draft.value, settings));

  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <h4 className="flex items-center gap-2 text-[15px] font-semibold text-[#001a33]"><CreditCard size={17} aria-hidden="true" /> Cartão de crédito</h4>
      {isPending && <p role="status" className="flex items-center gap-2 text-[13px] text-slate-600"><Loader2 size={14} className="animate-spin" /> Consultando condições da turma…</p>}
      {isError && <p role="alert" className="text-[13px] text-rose-700">A configuração de cartão da turma está indisponível.</p>}
      {settings && <>
        <TurmaCartaoCheckoutFields settings={settings} value={draft?.value ?? settings} disabled={save.isPending || hasConflict || isError}
          onChange={(patch) => {
            save.reset();
            setDraft((current) => ({ value: { ...(current?.value ?? settings), ...patch }, revision: current?.revision ?? settings.revision }));
          }} />
        {hasConflict && <p role="alert" className="text-[13px] text-amber-800">Outro gestor alterou as condições de cartão. Descarte as escolhas locais para revisar a versão atual.</p>}
        {save.isError && !hasConflict && <p role="alert" className="text-[13px] text-rose-700">Não foi possível salvar as condições de cartão desta turma.</p>}
        {save.isSuccess && <p role="status" className="text-[13px] text-emerald-700">Condições de cartão salvas.</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => { if (draft) save.mutate(draft); }} disabled={!isDirty || hasConflict || isError || save.isPending}
            className="min-h-10 rounded-lg bg-[#001a33] px-3 text-[13px] font-medium text-white disabled:opacity-50">
            {save.isPending ? 'Salvando…' : 'Salvar condições de cartão'}
          </button>
          {draft && (hasConflict || isDirty) && <button type="button" disabled={save.isPending} onClick={() => { setDraft(null); save.reset(); }}
            className="min-h-10 rounded-lg border border-slate-200 px-3 text-[13px] font-medium text-slate-700">Descartar alterações</button>}
        </div>
      </>}
    </section>
  );
}

export default function TurmaCartaoCheckoutSettings({ turmaId }: { turmaId: string }) {
  return createElement(ClassCardSettingsPanel, { key: turmaId, turmaId });
}
