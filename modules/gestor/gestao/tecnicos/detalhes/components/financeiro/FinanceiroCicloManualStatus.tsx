import { hasCycleChoice } from '../../../../../../shared/financeiro/matricula/selectors';
import { cycleDecisionReasons } from '../../../../../../shared/financeiro/matricula/labels';
import FinanceiroMatriculaSources from './FinanceiroMatriculaSources';
import FinanceiroLocalWaiverHistory from './FinanceiroLocalWaiverHistory';
import FinanceiroBoundedCorrectionStatus from './FinanceiroBoundedCorrectionStatus';
import { correctionLabels, usesCanonicalCycleAfterCorrection } from './bounded-correction';
import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Landmark,
  LockKeyhole,
  ReceiptText,
  ShieldCheck,
} from 'lucide-react';
import type { MatriculaTecnicaFinanceiroRow } from './matricula-tecnica-financeiro.types';
import type { MatriculaTecnicaCicloManual } from './matricula-tecnica-ciclo-manual.types';

type GeneratedCycle = NonNullable<MatriculaTecnicaCicloManual['cicloGerado']>;

interface FinanceiroCicloManualStatusProps {
  cicloManual: MatriculaTecnicaCicloManual;
  statusAcademico?: string;
  disabled: boolean;
  reviewingProesc?: boolean;
  onGenerate: () => void;
  onResume: (cycle?: number) => void;
}

const cycleLabel = (cycle: number | null | undefined) => (
  Number.isInteger(cycle) && Number(cycle) > 0 ? `${cycle}º ciclo` : 'Ciclo'
);

const isFullyIssued = (generated: GeneratedCycle) => (
  generated.quantidadeItens > 0
  && generated.emitidosBanese === (generated.quantidadeBancaria ?? generated.quantidadeItens)
  && generated.pendentesEmissao === 0
  && generated.emRevisao === 0
);

const isIssuedInProesc = (generated: GeneratedCycle | null) => (
  generated?.origemEmissao === 'PROESC'
  && (generated.abrangencia === 'CONTRATO_COMPLETO' || generated.abrangencia === 'SEGUNDO_CICLO')
);

export const getFinanceiroSituationLabel = (row: MatriculaTecnicaFinanceiroRow) => {
  if (row.cicloManual.diagnosticoFinanceiro) return 'Dados financeiros desta matrícula em revisão';
  if (row.cicloManual.decisaoGestor) return row.cicloManual.cicloGerado?.pendentesEmissao
    ? 'Operação existente com emissão incompleta' : 'Emissão por decisão do gestor';
  if (row.cicloManual.correcaoEmissao && row.cicloManual.estado !== 'PROTEGIDO_EXISTENTE' && !usesCanonicalCycleAfterCorrection(row.cicloManual.correcaoEmissao)) return correctionLabels[row.cicloManual.correcaoEmissao.status];
  if (row.cicloManual.habilitado && row.cicloManual.modo === 'MANUAL') {
    const generated = row.cicloManual.cicloGerado;
    const generatedCycle = generated?.numero;
    const fullyIssued = generated ? isFullyIssued(generated) : false;
    if (row.cicloManual.estado === 'PROTEGIDO_EXISTENTE') {
      if (isIssuedInProesc(generated)) return `${generatedCycle}º ciclo já emitido no Proesc`;
      if (row.cicloManual.bloqueio?.codigo === 'HISTORICO_FINANCEIRO_EXISTENTE'
        && !fullyIssued) {
        return 'Histórico financeiro existente';
      }
      return `${generatedCycle || 2}º ciclo gerado e emitido`;
    }
    if (row.cicloManual.estado === 'JA_GERADO') {
      return `${generatedCycle || row.cicloManual.cicloMaximo || 2}º ciclo ${
        fullyIssued ? 'gerado e emitido' : 'com emissão incompleta'
      }`;
    }
    if (row.cicloManual.estado === 'ELEGIVEL') {
      return `Elegível para gerar e emitir ${row.cicloManual.proximoCicloNumero}º ciclo`;
    }
    if (row.cicloManual.estado === 'BLOQUEADO') {
      return `${row.cicloManual.proximoCicloNumero || ''}º ciclo bloqueado`.trim();
    }
    if (row.cicloManual.estado === 'CICLOS_CONCLUIDOS') return 'Sem novas cobranças';
    return 'Geração manual indisponível';
  }
  if (row.financeiro.status === 'NAO_CONFIGURADO') return 'Não configurado';
  if (row.financeiro.status === 'PENDENTE') return 'Pendente';
  if (row.financeiro.status === 'AGENDADA') return 'Agendada';
  if (row.financeiro.status === 'ATIVADA') return 'Ativada';
  return row.situacaoFinanceira === 'INADIMPLENTE'
    ? 'Gerada · Inadimplente'
    : 'Gerada';
};

const GeneratedCycleStatus = ({ generated, disabled, allowResume = true, onResume }: {
  generated: GeneratedCycle;
  disabled: boolean;
  allowResume?: boolean;
  onResume: () => void;
}) => {
  const fullyIssued = isFullyIssued(generated);
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1" role="status">
      <span className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[9px] font-black uppercase ${
        fullyIssued ? 'bg-emerald-100 text-emerald-800' : 'bg-cyan-100 text-cyan-800'
      }`}>
        {fullyIssued ? <CheckCircle2 size={12} /> : <ReceiptText size={12} />}
        {cycleLabel(generated.numero)} {fullyIssued ? 'já gerado e emitido' : 'com emissão incompleta'}
      </span>
      <p className="text-[9px] font-bold leading-4 text-slate-500">
        {generated.emitidosBanese}/{generated.quantidadeBancaria ?? generated.quantidadeItens} títulos emitidos
        {generated.quantidadeLocal ? ` · ${generated.quantidadeLocal} registro sem boleto` : ''}
        {generated.pendentesEmissao > 0 ? ` · ${generated.pendentesEmissao} pendentes` : ''}
        {generated.emRevisao > 0 ? ` · ${generated.emRevisao} em revisão` : ''}
      </p>
      {generated.emRevisao > 0 ? (
        <p className="flex basis-full items-center gap-1 text-[9px] font-bold text-amber-700">
          <AlertTriangle size={12} />
          Revisão manual necessária; emissão automática bloqueada para evitar duplicidade.
        </p>
      ) : null}
      {generated.pendentesEmissao > 0 && allowResume ? (
        <button
          type="button"
          disabled={disabled}
          onClick={onResume}
          className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-[9px] font-black uppercase text-blue-700 transition-colors hover:bg-blue-100 disabled:opacity-50"
        >
          <Landmark size={12} /> Retomar emissão
        </button>
      ) : null}
    </div>
  );
};

export const MatriculaAcademicaBadge = ({ status }: { status: string }) => {
  const normalized = status.trim().toUpperCase();
  const blocked = ['TRANCADO', 'CANCELADO', 'TRANSFERIDO', 'CONCLUIDO'].includes(normalized);
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9px] font-black uppercase ${
      blocked ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-600'
    }`}>
      {blocked ? <LockKeyhole size={11} /> : <ShieldCheck size={11} />}
      Matrícula {normalized || 'NÃO INFORMADA'}
    </span>
  );
};

const FinanceiroCicloManualStatus = ({
  cicloManual,
  statusAcademico,
  disabled,
  onGenerate,
  onResume,
  reviewingProesc,
}: FinanceiroCicloManualStatusProps) => {
  const generated = cicloManual.cicloGerado;
  const generatedLabel = cycleLabel(generated?.numero);

  if (!cicloManual.habilitado || cicloManual.modo !== 'MANUAL') return null;

  if (cicloManual.estado === 'PROTEGIDO_EXISTENTE' && !cicloManual.decisaoGestor) {
    const individualHistory = cicloManual.bloqueio?.codigo === 'HISTORICO_FINANCEIRO_EXISTENTE'
      && !isIssuedInProesc(generated)
      && (!generated || !isFullyIssued(generated));
    const protectionMessage = individualHistory
      ? cicloManual.bloqueio!.mensagem
      : isIssuedInProesc(generated)
      ? generated?.abrangencia === 'SEGUNDO_CICLO'
        ? 'Segundo ciclo protegido contra novas cobranças.'
        : 'Contrato completo protegido contra novas cobranças.'
      : 'Protegido contra novas cobranças.';
    return (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1" role="status">
        <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-1 text-[9px] font-black uppercase text-emerald-800">
          <ShieldCheck size={12} /> {individualHistory
            ? 'Histórico financeiro existente'
            : `${generatedLabel} ${isIssuedInProesc(generated) ? 'já emitido no Proesc' : 'já gerado e emitido'}`}
        </span>
        <p className="text-[9px] font-bold leading-4 text-slate-500">{protectionMessage}</p>
      </div>
    );
  }

  const academicBlocked = cicloManual.bloqueio?.codigo === 'STATUS_ACADEMICO'
    || (statusAcademico !== undefined && !['PENDENTE', 'ATIVO'].includes(statusAcademico.trim().toUpperCase()));
  if (cicloManual.correcaoEmissao && !usesCanonicalCycleAfterCorrection(cicloManual.correcaoEmissao)) return <FinanceiroBoundedCorrectionStatus correction={cicloManual.correcaoEmissao} disabled={disabled || academicBlocked} onReview={onResume} />;

  if (academicBlocked) {
    return (
      <div className="flex max-w-80 flex-wrap items-center gap-x-2 gap-y-1" role="status">
        {generated ? <GeneratedCycleStatus generated={generated} disabled={disabled} allowResume={false} onResume={onResume} /> : null}
        <p className="text-[9px] font-semibold leading-4 text-rose-700">
          <LockKeyhole size={12} className="mr-1 inline" />
          {cicloManual.bloqueio?.codigo === 'STATUS_ACADEMICO'
            ? cicloManual.bloqueio.mensagem
            : 'A situação acadêmica não permite emitir cobranças. Os títulos existentes permanecem disponíveis para consulta.'}
        </p>
      </div>
    );
  }

  if (cicloManual.decisaoGestor) {
    const resumable = generated && cicloManual.decisaoGestor.opcoes.some((o) =>
      o.cicloNumero === generated.numero && o.acao === 'RETOMAR');
    return <div className="space-y-2">
      {generated && (resumable || (isFullyIssued(generated) && generated.origemEmissao !== 'PROESC')
        ? <GeneratedCycleStatus generated={generated} disabled={disabled} onResume={() => onResume(generated.numero)} />
        : <p className="text-xs font-semibold text-slate-600">{cycleLabel(generated.numero)}: histórico existente preservado para consulta.</p>)}
      {cicloManual.decisaoGestor.opcoes.filter((o) => o.acao === 'RETOMAR' && o.cicloNumero !== generated?.numero).map((o) =>
        <button key={o.cicloNumero} type="button" disabled={disabled} onClick={() => onResume(o.cicloNumero)}
          className="mr-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-[9px] font-black uppercase text-blue-700 disabled:opacity-50">Retomar emissão do {o.cicloNumero}º ciclo</button>)}
      {hasCycleChoice(cicloManual) && <button type="button" disabled={disabled} onClick={onGenerate}
        className="rounded-lg bg-emerald-700 px-3 py-2 text-[9px] font-black uppercase text-white disabled:opacity-50">Escolher ciclo / não emitir</button>}
      {!hasCycleChoice(cicloManual) && <p className="text-[10px] text-slate-600">{[...new Set(cicloManual.decisaoGestor.opcoes
        .map((o) => o.motivo && (cycleDecisionReasons[o.motivo] ?? o.motivo)))].filter(Boolean).join(' · ')}</p>}
    </div>;
  }

  if (generated && !isFullyIssued(generated)) {
    return <GeneratedCycleStatus generated={generated} disabled={disabled} onResume={onResume} />;
  }

  if (cicloManual.estado === 'JA_GERADO' && generated) {
    return (
      <GeneratedCycleStatus
        generated={generated}
        disabled={disabled}
        onResume={onResume}
      />
    );
  }

  if (cicloManual.estado === 'ELEGIVEL' && cicloManual.podeGerar) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {generated ? <GeneratedCycleStatus generated={generated} disabled={disabled} onResume={() => onResume(generated.numero)} /> : null}
        <div className={`flex flex-wrap items-center gap-1.5 ${generated ? 'border-l border-slate-200 pl-2' : ''}`}>
          <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-1 text-[9px] font-black uppercase text-emerald-800">
            <CheckCircle2 size={12} /> {cycleLabel(cicloManual.proximoCicloNumero)} elegível
          </span>
          <button
            type="button"
            disabled={disabled || reviewingProesc}
            onClick={onGenerate}
            className="inline-flex h-7 items-center rounded-lg bg-emerald-700 px-2.5 text-[9px] font-black uppercase text-white transition-colors hover:bg-emerald-800 disabled:opacity-50"
          >
            Gerar e emitir {cycleLabel(cicloManual.proximoCicloNumero)}
          </button>
        </div>
      </div>
    );
  }

  if (cicloManual.estado === 'BLOQUEADO') {
    return (
      <div className="flex max-w-80 flex-wrap items-center gap-2" role="status">
        {generated ? <GeneratedCycleStatus generated={generated} disabled={disabled} onResume={() => onResume(generated.numero)} /> : null}
        <div className={generated ? 'border-l border-slate-200 pl-2' : ''}>
          <span className="inline-flex items-center gap-1 rounded bg-rose-100 px-2 py-1 text-[9px] font-black uppercase text-rose-800">
            <LockKeyhole size={12} /> {cycleLabel(cicloManual.proximoCicloNumero)} bloqueado
          </span>
          <p className="mt-1 text-[9px] font-semibold leading-4 text-rose-700">
            {cicloManual.bloqueio?.mensagem || 'O servidor não liberou a geração deste ciclo.'}
          </p>
        </div>
      </div>
    );
  }

  if (cicloManual.estado === 'CICLOS_CONCLUIDOS') {
    return (
      <div className="flex flex-wrap items-center gap-2" role="status">
        {generated ? <GeneratedCycleStatus generated={generated} disabled={disabled} onResume={() => onResume(generated.numero)} /> : null}
        <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-1 text-[9px] font-black uppercase text-slate-600">
          <CheckCircle2 size={12} /> Sem novas cobranças
        </span>
      </div>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-1 text-[9px] font-black uppercase text-amber-800" role="status">
      <AlertTriangle size={12} /> Geração manual indisponível
    </span>
  );
};

const FinanceiroCicloManualStatusWithHistory = (props: FinanceiroCicloManualStatusProps) => <>
  <FinanceiroCicloManualStatus {...props} />
  {props.cicloManual.financeiroMatricula && <FinanceiroMatriculaSources context={props.cicloManual.financeiroMatricula} />}
  <FinanceiroLocalWaiverHistory cicloManual={props.cicloManual} />
</>;

export default FinanceiroCicloManualStatusWithHistory;
