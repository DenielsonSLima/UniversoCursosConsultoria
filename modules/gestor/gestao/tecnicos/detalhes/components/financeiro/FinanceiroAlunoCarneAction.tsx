import { useEffect, useRef, useState } from 'react';
import { Loader2, NotebookTabs } from 'lucide-react';
import CarnesDocumentPreviewModal from '../../../../../secretaria/carnes-alunos/components/CarnesDocumentPreviewModal';
import { carnesAlunosService } from '../../../../../secretaria/carnes-alunos/carnes-alunos.service';
import {
  EnrollmentDocumentUnavailableError,
  enrollmentDocumentChoices,
  selectEnrollmentDocumentGroup,
} from '../../../../../secretaria/carnes-alunos/carnes-alunos.diagnostics';
import type {
  BaneseDocumentGroup,
  BaneseDocumentProgress,
  PreparedBaneseDocument,
} from '../../../../../secretaria/carnes-alunos/carnes-alunos.types';
import type { MatriculaTecnicaFinanceiroRow } from './matricula-tecnica-financeiro.types';

export type FinanceiroAlunoCarneFeedback = (
  tone: 'info' | 'error',
  title: string,
  message: string,
) => void;

interface FinanceiroAlunoCarneActionProps {
  row: MatriculaTecnicaFinanceiroRow;
  poloId: string;
  turmaId: string;
  disabled: boolean;
  onFeedback: FinanceiroAlunoCarneFeedback;
}

const FinanceiroAlunoCarneAction = ({
  row,
  poloId,
  turmaId,
  disabled,
  onFeedback,
}: FinanceiroAlunoCarneActionProps) => {
  const [choices, setChoices] = useState<BaneseDocumentGroup[]>([]);
  const [pending, setPending] = useState(false);
  const [progress, setProgress] = useState<BaneseDocumentProgress | null>(null);
  const [document, setDocument] = useState<PreparedBaneseDocument | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(false);
  const generatedCycle = row.cicloManual.cicloGerado;
  const issuedInProesc = generatedCycle?.origemEmissao === 'PROESC'
    && (generatedCycle.abrangencia === 'CONTRATO_COMPLETO' || generatedCycle.abrangencia === 'SEGUNDO_CICLO');
  const incompleteIssuance = Boolean(!issuedInProesc && generatedCycle && (
    generatedCycle.emitidosBanese !== (generatedCycle.quantidadeBancaria ?? generatedCycle.quantidadeItens)
    || generatedCycle.pendentesEmissao > 0
    || generatedCycle.emRevisao > 0
  ));
  const blocked = disabled || pending || incompleteIssuance || issuedInProesc;
  const title = issuedInProesc
    ? 'Títulos emitidos no Proesc. Consulte o extrato financeiro.'
    : incompleteIssuance
    ? 'Conclua ou retome a emissão antes de montar o carnê.'
    : pending
      ? `Montando carnê${progress?.total ? ` (${progress.current}/${progress.total})` : '...'}`
      : 'Gerar carnê ou boletos dos títulos Banese disponíveis';

  useEffect(() => () => abortRef.current?.abort(), []);

  const prepareCarnet = async (selected?: BaneseDocumentGroup) => {
    if (blocked || inFlightRef.current) return;
    inFlightRef.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    setPending(true);
    setProgress(null);
    try {
      const catalog = await carnesAlunosService.listGroups({
        poloId,
        classId: turmaId,
        enrollmentId: row.matriculaId,
        page: 1,
        pageSize: 2,
      }, controller.signal);
      if (controller.signal.aborted) return;
      const available = enrollmentDocumentChoices(catalog, row.matriculaId);
      if (available.length && !selected) {
        setChoices(available);
        return;
      }
      const group = selected
        ? available.find(candidate => candidate.id === selected.id && candidate.cycleNumber === selected.cycleNumber)
        : selectEnrollmentDocumentGroup(catalog, row.matriculaId);
      setChoices([]);
      if (!group) throw new Error('Os títulos disponíveis mudaram. Escolha o ciclo novamente.');
      if (group.documentType !== 'carnet' && group.installmentCount > 2) {
        throw new Error('A quantidade de boletos disponíveis precisa ser conferida.');
      }
      const prepared = await carnesAlunosService.prepareDocument(
        [group],
        setProgress,
        controller.signal,
      );
      if (!controller.signal.aborted) setDocument(prepared);
    } catch (failure) {
      if (!controller.signal.aborted) {
        onFeedback(
          failure instanceof EnrollmentDocumentUnavailableError
            ? 'info'
            : 'error',
          'Documentos não preparados',
          failure instanceof Error ? failure.message : 'Não foi possível montar o carnê Banese.',
        );
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        inFlightRef.current = false;
      }
      if (!controller.signal.aborted) {
        setPending(false);
        setProgress(null);
      }
    }
  };

  return (
    <>
      {choices.length ? (
        <div role="group" aria-label="Boletos disponíveis por ciclo" className="flex flex-wrap items-center gap-1">
          {choices.map(group => (
            <button type="button" key={group.id} disabled={blocked}
              onClick={event => { event.stopPropagation(); void prepareCarnet(group); }}
              className="rounded-lg border border-emerald-200 px-2 py-1.5 text-xs font-medium text-emerald-800 disabled:opacity-50">
              {group.cycleNumber}º ciclo · {group.installmentCount} {group.installmentCount === 1 ? 'boleto' : 'boletos'}
            </button>
          ))}
          <button type="button" className="px-2 py-1.5 text-xs text-slate-600" disabled={pending}
            onClick={event => { event.stopPropagation(); setChoices([]); }}>Voltar</button>
        </div>
      ) : <button
        type="button"
        disabled={blocked}
        aria-label={`Gerar carnê de ${row.alunoNome}`}
        aria-busy={pending}
        title={title}
        onClick={(event) => {
          event.stopPropagation();
          void prepareCarnet();
        }}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-[9px] font-black uppercase tracking-wide text-emerald-700 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-45"
      >
        {pending
          ? <Loader2 className="animate-spin" size={15} />
          : <NotebookTabs size={15} />}
        <span>{pending ? 'Montando' : 'Carnê'}</span>
      </button>}
      {document ? (
        <CarnesDocumentPreviewModal
          document={document}
          onClose={() => setDocument(null)}
        />
      ) : null}
    </>
  );
};

export default FinanceiroAlunoCarneAction;
