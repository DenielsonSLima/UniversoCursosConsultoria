import React from 'react';
import FinancialUnderlineTabs from '../../components/FinancialUnderlineTabs';
import type {
  RenegociacaoCandidateFilters,
  RenegociacaoFilterOptions,
  RenegociacaoLifecycleStatus,
  RenegociacaoView,
} from '../renegociacoes.types';
import RenegociacaoFilterPicker from './RenegociacaoFilterPicker';
import { RenegociacaoSearch } from './RenegociacaoPanels';

interface RenegociacaoFiltersProps {
  view: RenegociacaoView;
  ongoingStatus: Exclude<RenegociacaoLifecycleStatus, 'CANCELED'>;
  search: string;
  filters: RenegociacaoCandidateFilters;
  filterOptions?: RenegociacaoFilterOptions;
  loading: boolean;
  error: boolean;
  onStatus: (status: Exclude<RenegociacaoLifecycleStatus, 'CANCELED'>) => void;
  onSearch: (value: string) => void;
  onFilters: (filters: RenegociacaoCandidateFilters) => void;
  onRetry: () => void;
}

const RenegociacaoFilters: React.FC<RenegociacaoFiltersProps> = ({
  view, ongoingStatus, search, filters, filterOptions, loading, error,
  onStatus, onSearch, onFilters, onRetry,
}) => (
  <div className="space-y-3 rounded-2xl border border-slate-100 bg-white p-3 shadow-sm">
    {view === 'EM_ANDAMENTO' ? (
      <FinancialUnderlineTabs
        compact
        items={[
          { id: 'PROPOSED' as const, label: 'Propostas' },
          { id: 'DRAFT' as const, label: 'Rascunhos' },
          { id: 'ACTIVATING' as const, label: 'Em ativação' },
          { id: 'ACTIVE' as const, label: 'Ativos' },
          { id: 'REVIEW_REQUIRED' as const, label: 'Para revisar' },
        ]}
        value={ongoingStatus}
        onChange={onStatus}
        ariaLabel="Situação das propostas"
      />
    ) : null}
    <div className={`grid gap-3 ${view === 'A_NEGOCIAR' ? 'items-end lg:grid-cols-[minmax(16rem,2fr)_minmax(12rem,1fr)_minmax(14rem,1fr)]' : ''}`}>
      <RenegociacaoSearch
        value={search}
        onChange={onSearch}
        placeholder={view === 'A_NEGOCIAR' ? 'Buscar aluno, matrícula ou turma...' : 'Buscar proposta por aluno ou turma...'}
      />
      {view === 'A_NEGOCIAR' ? (
        <>
          <RenegociacaoFilterPicker
            label="Tipo de curso"
            value={filters.courseType}
            options={[{ id: '', label: 'Todos os tipos' }, ...(filterOptions?.courseTypes || [])]}
            loading={loading}
            error={error}
            onRetry={onRetry}
            onChange={(courseType) => onFilters({ courseType: courseType as RenegociacaoCandidateFilters['courseType'], turmaId: '' })}
          />
          <RenegociacaoFilterPicker
            label="Turma"
            value={filters.turmaId}
            options={[
              { id: '', label: 'Todas as turmas' },
              ...(filterOptions?.turmas || []).filter((turma) => !filters.courseType || turma.courseType === filters.courseType),
            ]}
            loading={loading}
            error={error}
            onRetry={onRetry}
            onChange={(turmaId) => onFilters({ ...filters, turmaId })}
          />
        </>
      ) : null}
    </div>
  </div>
);

export default RenegociacaoFilters;
