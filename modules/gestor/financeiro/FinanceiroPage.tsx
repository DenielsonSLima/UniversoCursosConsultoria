// File: modules/gestor/financeiro/FinanceiroPage.tsx

import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  FileText,
  Handshake,
  Landmark,
  Layers,
  Lock,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { FinanceiroTabId } from '../access-control';

import FinancialUnderlineTabs from './components/FinancialUnderlineTabs';
import { canOpenFinancialSection } from './financeiro-sections';
import { useFinancialSection } from './hooks/useFinancialSection';
import { useBaneseFinancialReviews } from './conciliacao-bancaria/hooks/useBaneseFinancialReviews';
import './financeiro-workspace.css';
import './financial-data.css';
import './financial-dialogs.css';

const FinanceiroResumoTab = lazy(() => import('./resumo/FinanceiroResumoTab'));
const ReceberTab = lazy(() => import('./receber/ReceberTab'));
const DespesasTab = lazy(() => import('./despesas/DespesasTab'));
const EmprestimosTab = lazy(() => import('./emprestimos/EmprestimosTab'));
const ConveniosTab = lazy(() => import('./convenios/ConveniosTab'));
const TransferenciasTab = lazy(() => import('./transferencias/TransferenciasTab'));
const ConciliacaoBancariaTab = lazy(() => import('./conciliacao-bancaria/ConciliacaoBancariaTab'));
const OutrosDebitosTab = lazy(() => import('./outros-debitos/OutrosDebitosTab'));
const OutrosCreditosTab = lazy(() => import('./outros-creditos/OutrosCreditosTab'));
const RenegociacoesTab = lazy(() => import('./renegociacoes/RenegociacoesTab'));

type FinancialTab = FinanceiroTabId;

interface FinanceiroPageProps {
  poloId?: string | null;
  poloName?: string;
  isMatriz: boolean;
  allowedTabs?: FinancialTab[];
  cacheIdentity: string;
}

const FinanceiroPage: React.FC<FinanceiroPageProps> = ({ poloId, poloName, isMatriz, allowedTabs, cacheIdentity }) => {
  const [activeTab, setActiveTab] = useFinancialSection();
  const [openReviews, setOpenReviews] = useState(false);
  const reviewScope = cacheIdentity && poloId && poloId !== 'todos' &&
      allowedTabs?.includes('receber') && allowedTabs.includes('conciliacao-bancaria')
    ? { poloId, cacheIdentity } : undefined;
  const reviewSummary = useBaneseFinancialReviews(reviewScope);
  const pendingCount = reviewScope && !reviewSummary.isError ? reviewSummary.data?.total_count : undefined;

  const tabs = useMemo(() => [
    { id: 'resumo' as const, label: 'Resumo', icon: <Layers size={14} /> },
    { id: 'receber' as const, label: 'A Receber', icon: <TrendingUp size={14} /> },
    { id: 'despesas' as const, label: 'A Pagar', icon: <TrendingDown size={14} /> },
    { id: 'renegociacoes' as const, label: 'Renegociações', icon: <Handshake size={14} /> },
    { id: 'emprestimos' as const, label: 'Empréstimos', icon: <Landmark size={14} /> },
    { id: 'convenios' as const, label: 'Convênios', icon: <Handshake size={14} /> },
    { id: 'transferencias' as const, label: 'Transferências', icon: <ArrowRightLeft size={14} /> },
    { id: 'outros-debitos' as const, label: 'Outros Débitos', icon: <TrendingDown size={14} className="rotate-90" /> },
    { id: 'outros-creditos' as const, label: 'Outros Créditos', icon: <TrendingUp size={14} className="-rotate-90" /> },
    { id: 'conciliacao-bancaria' as const, label: 'Conciliação', icon: <FileText size={14} />, badge: pendingCount || undefined },
  ], [pendingCount]);
  const visibleTabs = useMemo(() => {
    if (!allowedTabs) return tabs;
    return tabs.filter(tab => canOpenFinancialSection(tab.id, allowedTabs));
  }, [allowedTabs, tabs]);
  const visibleTabIds = useMemo(() => visibleTabs.map((tab) => tab.id).filter((id): id is FinancialTab => id !== 'renegociacoes'), [visibleTabs]);
  const effectiveActiveTab = visibleTabs.some(tab => tab.id === activeTab)
    ? activeTab
    : visibleTabs[0]?.id || 'resumo';

  useEffect(() => {
    if (effectiveActiveTab !== 'conciliacao-bancaria') setOpenReviews(false);
    if (activeTab !== effectiveActiveTab) {
      setActiveTab(effectiveActiveTab, true);
    }
  }, [activeTab, effectiveActiveTab, setActiveTab]);

  const renderActiveTab = () => {
    switch (effectiveActiveTab) {
      case 'resumo':
        return (
          <FinanceiroResumoTab
            poloId={poloId}
            poloName={poloName}
            availableTabs={visibleTabIds}
            onNavigate={setActiveTab}
          />
        );
      case 'receber':
        return <ReceberTab poloId={poloId} isMatriz={isMatriz} />;
      case 'renegociacoes':
        return (
          <Suspense fallback={<p role="status" className="p-6 text-sm text-slate-500">Carregando renegociações…</p>}>
            <RenegociacoesTab key={poloId || 'sem-polo'} poloId={poloId} isMatriz={isMatriz} onNavigateToReceivables={() => setActiveTab('receber')} />
          </Suspense>
        );
      case 'despesas':
        return <DespesasTab poloId={poloId} />;
      case 'emprestimos':
        return <EmprestimosTab poloId={poloId} isMatriz={isMatriz} />;
      case 'convenios':
        return <ConveniosTab poloId={poloId} />;
      case 'transferencias':
        return <TransferenciasTab poloId={poloId} />;
      case 'conciliacao-bancaria':
        return <ConciliacaoBancariaTab poloId={poloId} reviewScope={reviewScope}
          initialReviews={openReviews} pendingCount={pendingCount} />;
      case 'outros-debitos':
        return <OutrosDebitosTab poloId={poloId} />;
      case 'outros-creditos':
        return <OutrosCreditosTab poloId={poloId} />;
      default:
        return null;
    }
  };

  if (visibleTabs.length === 0) {
    return (
      <div className="financeiro-workspace pb-6">
        <div className="financeiro-access-state rounded-xl border border-rose-100 bg-white p-6 text-center">
          <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
            <Lock size={20} />
          </div>
          <h2 className="text-lg font-medium tracking-tight text-[#001a33]">Acesso negado</h2>
          <p className="mx-auto mt-2 max-w-xl text-xs text-slate-500">
            Seu usuário não possui permissão para nenhuma aba financeira.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="financeiro-workspace pb-6">
      {/* ABA DE NAVEGAÇÃO PRINCIPAL */}
      <div className="financeiro-primary-navigation">
        <FinancialUnderlineTabs
          items={visibleTabs}
          value={effectiveActiveTab}
          onChange={setActiveTab}
          ariaLabel="Seções do módulo financeiro"
          idPrefix="financeiro"
          mobileMode="scroll"
          showHorizontalScrollbar
          compact
        />
      </div>

      {reviewScope && (Boolean(pendingCount) || reviewSummary.isError) && effectiveActiveTab !== 'conciliacao-bancaria' && (
        <aside className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-[13px] text-amber-950">
          <ShieldAlert size={16} aria-hidden="true" />
          <p role="status" className="min-w-0 flex-1 basis-48">
            {reviewSummary.isError ? 'Não foi possível conferir as pendências do Banese neste polo.'
              : pendingCount === 1 ? '1 título precisa de revisão na conciliação Banese.'
                : `${pendingCount} títulos precisam de revisão na conciliação Banese.`}
          </p>
          <button type="button" className="min-h-11 rounded-lg px-2 font-medium underline underline-offset-2 sm:min-h-9"
            onClick={() => { setOpenReviews(true); setActiveTab('conciliacao-bancaria'); }}>
            Ver pendências
          </button>
        </aside>
      )}

      {/* CONTEÚDO PRINCIPAL DAS ABAS */}
      <div
        id={`financeiro-${effectiveActiveTab}-panel`}
        role="tabpanel"
        aria-labelledby={`financeiro-${effectiveActiveTab}-tab`}
        tabIndex={0}
        data-financial-section={effectiveActiveTab}
        className="financeiro-tab-panel min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        <Suspense fallback={<p role="status" className="p-6 text-sm text-slate-500">Carregando seção financeira…</p>}>
          {renderActiveTab()}
        </Suspense>
      </div>
    </div>
  );
};

export default FinanceiroPage;
