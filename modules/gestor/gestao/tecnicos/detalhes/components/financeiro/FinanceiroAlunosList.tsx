import { isolateFinancialCycleRows } from './financial-row-isolation';
import { FinanceiroMatriculaSourceFilter } from './FinanceiroMatriculaSources';
import { matchesFinancialOrigin, type FinancialOriginFilter } from '../../../../../../shared/financeiro/matricula/selectors';
import { usesCanonicalCycleAfterCorrection } from './bounded-correction';
import FinanceiroBoundedCorrectionDialog from './FinanceiroBoundedCorrectionDialog';
import React, { useMemo, useRef, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import ToastNotification, { useToast } from '../../../../../parceiros/components/shared/ToastNotification';
import FinancialReportExportButton from '../../../../../financeiro/components/FinancialReportPreview';
import type { Turma } from '../../../../gestao.types';
import TechnicalDataError from '../TechnicalDataError';
import AlunoFinanceiroExtrato from './extrato/AlunoFinanceiroExtrato';
import FinanceiroAlunoOverrideDialog from './FinanceiroAlunoOverrideDialog';
import FinanceiroAtivacaoLegacyDialog, {
  type FinanceiroAtivacaoLegacyAction,
} from './FinanceiroAtivacaoLegacyDialog';
import FinanceiroCicloManualDialog from './FinanceiroCicloManualDialog';
import FinanceiroCicloManualSettlement from './FinanceiroCicloManualSettlement';
import { useCicloManualEnrollmentSettlement } from './hooks/useCicloManualEnrollmentSettlement';
import type { CicloManualMatriculaLocal } from './matricula-tecnica-ciclo-manual.types';
import FinanceiroAlunosTable, {
  formatStudentDocument,
} from './FinanceiroAlunosTable';
import { getFinanceiroSituationLabel as situationLabel } from './FinanceiroCicloManualStatus';
import type {
  MatriculaTecnicaAtivacaoModo,
  MatriculaTecnicaFinanceiroRow,
  MatriculaTecnicaFinanceiroWorkspace,
  MatriculaTecnicaRegra,
} from './matricula-tecnica-financeiro.types';
import type { CicloFinanceiroTecnicoManualPreview, CicloFinanceiroTecnicoManualRevisao } from './matricula-tecnica-ciclo-manual.types';
import {
  createFinanceiroRequestId,
  useAtivarFinanceiroMatriculaTecnica,
  useAtivarFinanceiroMatriculasTecnicasLote,
} from './hooks/useMatriculaTecnicaFinanceiro';
import {
  useGerarCicloFinanceiroTecnicoManual,
  useRetomarEmissaoCicloFinanceiroTecnicoManual,
} from './hooks/useMatriculaTecnicaCicloManual';
import { useAutomaticProescCycleReview } from './hooks/useAutomaticProescCycleReview';
import {
  isFinanceiroDateRejected,
  isRegraFinanceiraConflict,
} from './matricula-tecnica-financeiro.service';
import {
  getCicloFinanceiroTecnicoManualRecoveryGuidance,
  isCicloFinanceiroTecnicoManualIssuanceError,
} from './matricula-tecnica-ciclo-manual.service';

interface FinanceiroAlunosListProps {
  turma: Pick<Turma, 'id' | 'poloId' | 'codigo' | 'nome' | 'cursoNome' | 'poloNome'>;
  canSettleEnrollment?: boolean;
  canAccessRenegotiations?: boolean;
  initialMatriculaId?: string;
  valuesVisible?: boolean;
  regra: MatriculaTecnicaRegra;
  resumo: Pick<MatriculaTecnicaFinanceiroWorkspace['resumo'], 'total' | 'recebido' | 'inadimplencia'>;
  alunos: MatriculaTecnicaFinanceiroRow[];
  diagnosticosMatriculas?: MatriculaTecnicaFinanceiroWorkspace['diagnosticosMatriculas'];
  isLoading: boolean;
  isError: boolean;
  isFetching: boolean;
  onRetry: () => void;
}

const formatMoney = (value: string | null | undefined) => {
  if (value === null || value === undefined || value.trim() === '') return '—';
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return '—';
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(parsed);
};

const FinanceiroAlunosList: React.FC<FinanceiroAlunosListProps> = ({
  turma,
  canSettleEnrollment = false,
  canAccessRenegotiations = false,
  initialMatriculaId,
  valuesVisible = false,
  regra,
  resumo,
  alunos: receivedAlunos,
  diagnosticosMatriculas = [],
  isLoading,
  isError,
  isFetching,
  onRetry,
}) => {
  const { toasts, removeToast, toast } = useToast();
  const alunos = useMemo(() => isolateFinancialCycleRows(receivedAlunos), [receivedAlunos]);
  const [originFilter, setOriginFilter] = useState<FinancialOriginFilter>('TODAS');
  const settlement = useCicloManualEnrollmentSettlement({ turmaId: turma.id, poloId: turma.poloId, canSettle: canSettleEnrollment, toast });
  const [searchTerm, setSearchTerm] = useState('');
  const [focusedMatriculaId, setFocusedMatriculaId] = useState(initialMatriculaId);
  const [selectedMatriculaId, setSelectedMatriculaId] = useState<string | null>(null);
  const [selectedPending, setSelectedPending] = useState<string[]>([]);
  const [pendingAction, setPendingAction] = useState<FinanceiroAtivacaoLegacyAction | null>(null);
  const [ativarEm, setAtivarEm] = useState('');
  const [actionMenuId, setActionMenuId] = useState<string | null>(null);
  const [overrideMatriculaId, setOverrideMatriculaId] = useState<string | null>(null);
  const [manualCycleMatriculaId, setManualCycleMatriculaId] = useState<string | null>(null);
  const requestIds = useRef(new Map<string, string>());
  const individualMutation = useAtivarFinanceiroMatriculaTecnica();
  const batchMutation = useAtivarFinanceiroMatriculasTecnicasLote();
  const manualCycleMutation = useGerarCicloFinanceiroTecnicoManual();
  const resumeCycleMutation = useRetomarEmissaoCicloFinanceiroTecnicoManual();
  const automaticReview = useAutomaticProescCycleReview(turma.id,
    !isLoading && !isError && alunos.some((row) => row.cicloManual.conferenciaProesc?.necessaria));
  const pending = individualMutation.isPending
    || batchMutation.isPending
    || manualCycleMutation.isPending
    || resumeCycleMutation.isPending || settlement.pending;

  const closeActionDialog = () => {
    setPendingAction(null);
    setAtivarEm('');
  };
  const filteredAlunos = useMemo(() => {
    if (focusedMatriculaId) return alunos.filter((row) => row.matriculaId === focusedMatriculaId);
    const search = searchTerm.trim().toLocaleLowerCase('pt-BR');
    const scoped = alunos.filter((row) => matchesFinancialOrigin(row.cicloManual, originFilter));
    if (!search) return scoped;
    const searchDigits = search.replace(/\D/g, '');
    return scoped.filter((row) => row.alunoNome.toLocaleLowerCase('pt-BR').includes(search)
      || row.matriculaExibicao.toLocaleLowerCase('pt-BR').includes(search)
      || (searchDigits.length > 0 && row.alunoCpf.replace(/\D/g, '').includes(searchDigits)));
  }, [alunos, searchTerm, focusedMatriculaId, originFilter]);
  const pendingRows = alunos.filter((row) => (
    row.financeiro.status === 'PENDENTE'
    && !row.cicloManual.diagnosticoFinanceiro
    && !(row.cicloManual.habilitado && row.cicloManual.modo === 'MANUAL')
  ));
  const pendingIds = new Set(pendingRows.map((row) => row.matriculaId));
  const eligibleSelected = selectedPending.filter((id) => pendingIds.has(id));
  const currentOverrideRow = overrideMatriculaId
    ? alunos.find((row) => row.matriculaId === overrideMatriculaId) || null
    : null;
  const currentManualCycleRow = manualCycleMatriculaId
    ? alunos.find((row) => row.matriculaId === manualCycleMatriculaId) || null
    : null;

  const exportRows = filteredAlunos.map((row) => ({
    id: row.matriculaId,
    cells: [
      <div key="aluno"><p className="font-black text-[#001a33]">{row.alunoNome}</p><p className="mt-0.5 text-[8px] font-bold text-slate-500">CPF: {formatStudentDocument(row.alunoCpf)} · Matrícula: {row.matriculaExibicao}</p><p className="mt-0.5 text-[8px] font-bold uppercase text-slate-500">{situationLabel(row)}</p></div>,
      <div key="valores"><p className="font-black text-emerald-700">Mat. {formatMoney(row.valorMatriculaEfetivo)}</p><p className="mt-0.5 font-bold text-slate-500">Mens. {formatMoney(row.valorMensalidadeEfetivo)}</p></div>,
      <span key="progresso" className="font-black text-[#001a33]">{row.parcelasPagas}/{row.totalParcelas}</span>,
      <span key="status" className="font-black uppercase text-slate-600">Matrícula {row.statusAcademico} · Cobrança {situationLabel(row)}</span>,
    ],
  }));

  const getRequestId = (key: string) => {
    const current = requestIds.current.get(key);
    if (current) return current;
    const requestId = createFinanceiroRequestId();
    requestIds.current.set(key, requestId);
    return requestId;
  };

  const activate = async (
    matriculaIds: string[],
    modo: MatriculaTecnicaAtivacaoModo,
    scheduledAt?: string,
  ) => {
    const rows = matriculaIds
      .map((id) => alunos.find((row) => row.matriculaId === id))
      .filter((row): row is MatriculaTecnicaFinanceiroRow => Boolean(
        row && row.financeiro.status === 'PENDENTE' && row.regraEfetiva,
      ))
      .sort((left, right) => left.matriculaId.localeCompare(right.matriculaId));
    if (rows.length === 0) {
      closeActionDialog();
      toast.info('Situação já atualizada', 'Nenhuma das matrículas selecionadas continua pendente.');
      return;
    }
    const identityKey = rows.map((row) => [
      row.matriculaId,
      row.override?.identidade.fingerprint || '',
      row.regraEfetiva?.identidade.efetivaFingerprint || '',
    ].join(':')).join(',');
    const key = `${modo}:${identityKey}:${scheduledAt || ''}:${regra.identidade.turmaFingerprint}`;
    const requestId = getRequestId(key);
    try {
      if (rows.length === 1) {
        const row = rows[0];
        await individualMutation.mutateAsync({
          turmaId: turma.id,
          matriculaId: row.matriculaId,
          modo,
          requestId,
          expectedTurmaRevisao: regra.identidade.turmaRevisao,
          expectedTurmaFingerprint: regra.identidade.turmaFingerprint,
          expectedOverrideRevisao: row.override?.identidade.revisao ?? 0,
          expectedOverrideFingerprint: row.override?.identidade.fingerprint ?? '',
          expectedEfetivaFingerprint: row.regraEfetiva?.identidade.efetivaFingerprint || '',
          ativarEm: scheduledAt || null,
        });
      } else {
        await batchMutation.mutateAsync({
          turmaId: turma.id,
          matriculaIds: rows.map((row) => row.matriculaId),
          modo,
          requestId,
          expectedTurmaRevisao: regra.identidade.turmaRevisao,
          expectedTurmaFingerprint: regra.identidade.turmaFingerprint,
          expectedRegras: rows.map((row) => ({
            matriculaId: row.matriculaId,
            overrideRevisao: row.override?.identidade.revisao ?? 0,
            overrideFingerprint: row.override?.identidade.fingerprint ?? '',
            efetivaFingerprint: row.regraEfetiva?.identidade.efetivaFingerprint || '',
          })),
          ativarEm: scheduledAt || null,
        });
      }
      requestIds.current.delete(key);
      setSelectedPending((current) => current.filter((id) => !rows.some((row) => row.matriculaId === id)));
      closeActionDialog();
      toast.success(
        modo === 'AGORA' ? 'Cobranças confirmadas' : 'Geração agendada',
        rows.length === 1
          ? 'O servidor atualizou a situação financeira do aluno.'
          : `O servidor processou o lote atômico de ${rows.length} matrículas.`,
      );
    } catch (error) {
      if (isRegraFinanceiraConflict(error)) {
        closeActionDialog();
        onRetry();
        toast.warning('Regra financeira alterada', 'Revise os novos valores da turma ou do aluno e confirme novamente.');
        return;
      }
      if (isFinanceiroDateRejected(error)) {
        toast.warning('Data não aceita pelo servidor', 'Informe uma data futura válida e confirme novamente.');
        return;
      }
      toast.error('Financeiro não atualizado', `${error instanceof Error ? error.message : 'O servidor não confirmou a operação.'} O retry reutilizará o mesmo identificador.`);
    }
  };

  const generateManualCycle = async (
    row: MatriculaTecnicaFinanceiroRow,
    preview: CicloFinanceiroTecnicoManualPreview,
    primeiroVencimento: string | null,
    revisao: CicloFinanceiroTecnicoManualRevisao | null,
    abrirRecebimento: boolean,
  ) => {
    const key = [
      'ciclo-manual',
      row.matriculaId,
      preview.cicloNumero,
      primeiroVencimento || 'turma',
      preview.regraEfetivaFingerprint,
      preview.politicaFingerprint,
      preview.cronogramaFingerprint,
    ].join(':');
    const requestId = getRequestId(key);
    try {
      const result = await manualCycleMutation.mutateAsync({
        turmaId: turma.id,
        matriculaId: row.matriculaId,
        cicloNumero: preview.cicloNumero,
        primeiroVencimento,
        revisao,
        requestId,
        expectedRegraFingerprint: preview.regraEfetivaFingerprint,
        expectedPoliticaFingerprint: preview.politicaFingerprint,
        expectedCronogramaFingerprint: preview.cronogramaFingerprint,
        conferirProesc: row.cicloManual.conferenciaProesc?.necessaria === true,
      });
      requestIds.current.delete(key);
      setManualCycleMatriculaId(null);
      const local = result.ciclo.recebiveis.find((item) => item.destinoCobranca === 'LOCAL');
      if (abrirRecebimento && local) settlement.open(row, local as CicloManualMatriculaLocal);
      toast.success(
        `${result.ciclo.numero}º ciclo gerado e emitido`,
        `${result.ciclo.quantidadeItens} registros financeiros e ${result.ciclo.emitidosBanese} títulos BolePix Banese disponíveis.${result.ciclo.quantidadeLocal ? ' A matrícula sem boleto aguarda recebimento separado.' : ''}`,
      );
    } catch (error) {
      if (isCicloFinanceiroTecnicoManualIssuanceError(error) && error.progress) {
        setManualCycleMatriculaId(null);
        toast.warning(
          'Emissão interrompida',
          `${error.message} ${error.progress.emitidosBanese}/${error.progress.quantidadeBancaria ?? error.progress.quantidadeItens} títulos emitidos. ${getCicloFinanceiroTecnicoManualRecoveryGuidance(error)}`,
        );
        return;
      }
      if (isRegraFinanceiraConflict(error)) {
        setManualCycleMatriculaId(null);
        onRetry();
        toast.warning('Prévia desatualizada', 'A regra ou o cronograma mudou. Abra novamente e confirme a nova prévia.');
        return;
      }
      if (isFinanceiroDateRejected(error)) {
        toast.warning(
          'Vencimento não aceito',
          preview.cicloNumero === 2
            ? 'Informe uma data individual futura válida para o 2º ciclo e confirme novamente.'
            : 'Revise a data individual ou use as datas configuradas na turma.',
        );
        return;
      }
      toast.error(
        'Resultado da emissão não confirmado',
        `${error instanceof Error ? error.message : 'O servidor não confirmou a operação.'} Consulte o progresso ou o extrato antes de qualquer retomada. Não gere novamente.`,
      );
      setManualCycleMatriculaId(null);
    }
  };

  const resumeManualCycle = (row: MatriculaTecnicaFinanceiroRow, cycle?: number) => {
    if (row.cicloManual.correcaoEmissao && !usesCanonicalCycleAfterCorrection(row.cicloManual.correcaoEmissao)) { setManualCycleMatriculaId(row.matriculaId); return; }
    resumeCycleMutation.mutate({
      turmaId: turma.id,
      matriculaId: row.matriculaId,
      cicloNumero: cycle ?? row.cicloManual.cicloGerado!.numero,
    }, {
      onSuccess: (result) => toast.success(
        'Emissão retomada',
        `${result.ciclo.emitidosBanese}/${result.ciclo.quantidadeBancaria ?? result.ciclo.quantidadeItens} títulos BolePix emitidos e disponíveis em Financeiro.`,
      ),
      onError: (error) => toast.error(
        'Emissão não concluída',
        `${error instanceof Error ? error.message : 'O banco não confirmou todos os títulos.'} O progresso foi preservado. ${getCicloFinanceiroTecnicoManualRecoveryGuidance(error)}`,
      ),
    });
  };

  if (isLoading) {
    return <div className="flex items-center justify-center rounded-[2rem] border border-slate-100 bg-white py-10 shadow-sm"><Loader2 className="animate-spin text-[#001a33]" size={24} /><span className="ml-2 text-sm font-bold text-slate-500">Carregando listagem financeira...</span></div>;
  }
  if (selectedMatriculaId) {
    return <AlunoFinanceiroExtrato matriculaId={selectedMatriculaId} turmaId={turma.id}
      canSettle={canSettleEnrollment} canAccessRenegotiations={canAccessRenegotiations}
      onBack={() => setSelectedMatriculaId(null)} />;
  }
  if (isError && !manualCycleMutation.isPending) {
    return <TechnicalDataError title="Situação financeira dos alunos não carregada" message="A lista foi bloqueada para não confundir uma falha de consulta com ausência de cobrança." retrying={isFetching} onRetry={onRetry} />;
  }

  return (
    <>
      {isError && <p role="alert" className="mb-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">A lista da turma não pôde ser atualizada. O acompanhamento abaixo consulta somente a operação em andamento; não envie uma nova emissão.</p>}
      {diagnosticosMatriculas.length > 0 && <p role="alert" className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
        {diagnosticosMatriculas.length} matrícula(s) com dados incompletos ficaram indisponíveis para operação. As demais permanecem acessíveis; o resumo mantém os totais do servidor.
        <button type="button" onClick={onRetry} className="ml-2 font-bold underline">Atualizar dados</button>
      </p>}
      <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_18px_45px_-36px_rgba(15,23,42,0.45)]">
        <div className="flex flex-col justify-between gap-3 border-b border-slate-200/80 bg-white px-4 py-3.5 lg:flex-row lg:items-center">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-extrabold tracking-tight text-[#001a33]">Financeiro dos alunos</h3>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                {filteredAlunos.length} {filteredAlunos.length === 1 ? 'aluno' : 'alunos'}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500">Mensalidades, cobrança e documentos em uma visão única.</p>
          </div>
          <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto">
            {eligibleSelected.length > 0 ? (
              <div className="flex items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50/70 p-1" role="group" aria-label="Ações para alunos selecionados">
                <span className="px-1.5 text-[9px] font-black uppercase tracking-wide text-emerald-800">{eligibleSelected.length} selecionados</span>
                <button type="button" disabled={pending} onClick={() => setPendingAction({ matriculaIds: eligibleSelected, label: `${eligibleSelected.length} matrículas`, modo: 'AGORA' })} className="rounded-lg bg-emerald-700 px-2.5 py-2 text-[9px] font-black uppercase text-white hover:bg-emerald-800 disabled:opacity-40">Gerar lote</button>
                <button type="button" disabled={pending} onClick={() => setPendingAction({ matriculaIds: eligibleSelected, label: `${eligibleSelected.length} matrículas`, modo: 'AGENDADA' })} className="rounded-lg px-2.5 py-2 text-[9px] font-black uppercase text-blue-700 hover:bg-white disabled:opacity-40">Agendar</button>
              </div>
            ) : null}
            <div className="relative min-w-52 flex-1 lg:w-60">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
              <input value={searchTerm} onChange={(event) => {
                setFocusedMatriculaId(undefined);
                setSearchTerm(event.target.value);
              }} placeholder="Nome, CPF ou matrícula" aria-label="Buscar aluno por nome, CPF ou matrícula" className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-9 pr-3 text-xs text-slate-700 outline-none transition focus:border-blue-400 focus:bg-white focus:ring-2 focus:ring-blue-100" />
            </div>
            <FinanceiroMatriculaSourceFilter value={originFilter} onChange={setOriginFilter} />
            <FinancialReportExportButton
              buttonLabel="Exportar"
              buttonClassName="border-0 bg-slate-100 text-slate-600 hover:bg-slate-200"
              title="Situação Financeira dos Alunos"
              subtitle="Acompanhamento das mensalidades e da conciliação financeira dos alunos vinculados à turma."
              rightTitle="Relatório Financeiro da Turma"
              rightType="Situação dos Alunos"
              recordLabel="aluno(s)"
              fileName={`situacao-financeira-${turma.codigo || turma.nome}`}
              poloId={turma.poloId}
              tone="blue"
              columns={[{ label: 'Aluno / CPF / Matrícula' }, { label: 'Valores' }, { label: 'Pagas / total', align: 'center' }, { label: 'Status', align: 'center' }]}
              rows={exportRows}
              filters={[{ label: 'Turma', value: `${turma.nome}${turma.codigo ? ` (${turma.codigo})` : ''}` }, { label: 'Curso', value: turma.cursoNome }, { label: 'Unidade / Polo', value: turma.poloNome || 'Unidade selecionada' }]}
              summaryCards={[{ label: 'Plano lançado', value: formatMoney(resumo.total), tone: 'blue' }, { label: 'Recebido', value: formatMoney(resumo.recebido), tone: 'emerald' }, { label: 'Inadimplência', value: formatMoney(resumo.inadimplencia), tone: Number(resumo.inadimplencia) > 0 ? 'rose' : 'slate' }]}
              footerNote={focusedMatriculaId ? 'Relatório do aluno recebido por transferência.' : searchTerm ? `Relatório filtrado pela busca: "${searchTerm}".` : 'Relação completa dos alunos exibidos na situação financeira da turma.'}
            />
          </div>
        </div>

        {focusedMatriculaId ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-100 bg-blue-50 px-4 py-2 text-xs text-blue-900">
            <span>Financeiro do aluno recebido por transferência. Revise o ciclo antes de emitir.</span>
            <button type="button" disabled={pending} onClick={() => setFocusedMatriculaId(undefined)} className="font-bold underline disabled:opacity-50">Mostrar todos os alunos</button>
          </div>
        ) : null}
        {automaticReview.isFetching ? (
          <div className="flex items-center gap-2 border-b border-blue-100 bg-blue-50 px-4 py-2 text-xs font-bold text-blue-800" role="status">
            <Loader2 className="animate-spin" size={16} /> Conferindo automaticamente os ciclos dos alunos...
          </div>
        ) : null}
        {automaticReview.isError ? (
          <p className="border-b border-amber-100 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-800" role="alert">
            A conferência automática não foi concluída. A emissão aguarda confirmação do Proesc.
          </p>
        ) : null}
        <FinanceiroAlunosTable
          turma={turma}
          rows={filteredAlunos}
          valuesVisible={valuesVisible}
          eligibleSelected={eligibleSelected}
          pending={pending}
          reviewingProesc={automaticReview.isFetching}
          actionMenuId={actionMenuId}
          onActionMenuChange={setActionMenuId}
          onSelectionChange={(row, checked) => setSelectedPending((current) => (
            checked
              ? [...new Set([...current, row.matriculaId])]
              : current.filter((id) => id !== row.matriculaId)
          ))}
          onOpenStatement={setSelectedMatriculaId}
          onOpenOverride={setOverrideMatriculaId}
          onOpenManualCycle={setManualCycleMatriculaId}
          onActivateNow={(row) => {
            setActionMenuId(null);
            setPendingAction({ matriculaIds: [row.matriculaId], label: row.alunoNome, modo: 'AGORA' });
          }}
          onSchedule={(row) => {
            setActionMenuId(null);
            setPendingAction({ matriculaIds: [row.matriculaId], label: row.alunoNome, modo: 'AGENDADA' });
          }}
          onResumeCycle={resumeManualCycle}
          onSettleEnrollment={canSettleEnrollment ? settlement.open : undefined}
          onCarnetFeedback={(tone, title, message) => {
            if (tone === 'info') toast.info(title, message);
            else toast.error(title, message);
          }}
        />
      </section>

      {pendingAction ? (
        <FinanceiroAtivacaoLegacyDialog
          action={pendingAction}
          alunos={alunos}
          ativarEm={ativarEm}
          pending={pending}
          onAtivarEmChange={setAtivarEm}
          onClose={closeActionDialog}
          onConfirm={() => {
            void activate(
              pendingAction.matriculaIds,
              pendingAction.modo,
              pendingAction.modo === 'AGENDADA' ? new Date(ativarEm).toISOString() : undefined,
            );
          }}
        />
      ) : null}

      {currentManualCycleRow?.cicloManual.correcaoEmissao && !usesCanonicalCycleAfterCorrection(currentManualCycleRow.cicloManual.correcaoEmissao) ? (
        <FinanceiroBoundedCorrectionDialog key={currentManualCycleRow.matriculaId}
          correction={currentManualCycleRow.cicloManual.correcaoEmissao}
          onClose={() => setManualCycleMatriculaId(null)}
          onConfirm={async (preview) => { await resumeCycleMutation.mutateAsync({
            turmaId: turma.id, matriculaId: preview.matriculaId, cicloNumero: 1,
            correctionOperationId: preview.operationId,
          }); }} />
      ) : currentManualCycleRow ? (
        <FinanceiroCicloManualDialog
          key={currentManualCycleRow.matriculaId}
          row={currentManualCycleRow}
          turmaId={turma.id}
          pending={manualCycleMutation.isPending}
          issuanceRequestId={manualCycleMutation.variables?.requestId}
          issuanceStartedAt={manualCycleMutation.submittedAt}
          canSettleEnrollment={canSettleEnrollment}
          onClose={() => setManualCycleMatriculaId(null)}
          onConfirm={(preview, primeiroVencimento, revisao, abrirRecebimento) => (
            generateManualCycle(currentManualCycleRow, preview, primeiroVencimento, revisao, abrirRecebimento)
          )}
        />
      ) : null}

      {currentOverrideRow ? <FinanceiroAlunoOverrideDialog row={currentOverrideRow} regraTurma={regra} turmaId={turma.id} onClose={() => setOverrideMatriculaId(null)} /> : null}
      <FinanceiroCicloManualSettlement controller={settlement} />
      <ToastNotification toasts={toasts} onRemove={removeToast} />
    </>
  );
};

export default FinanceiroAlunosList;
