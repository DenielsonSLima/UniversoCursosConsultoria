import { useEffect, useId, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import ToastNotification, { useToast } from '../../components/ToastNotification';
import { getSecretariaErrorMessage } from '../shared/secretaria-error';
import { ProvasEadReleaseForm } from './ProvasEadReleaseForm';
import { useProvasEad } from './useProvasEad';

const dateTime = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'America/Maceio',
});

const actionClass = 'min-h-11 rounded-lg border border-[#dbe3ed] bg-white px-3 text-[13px] font-medium text-[#122b42] hover:border-blue-300 disabled:opacity-50 sm:min-h-[38px]';

interface Props {
  poloId: string;
  contextId: string;
}

export default function SecretariaProvasEadPage({ poloId, contextId }: Props) {
  const tabId = useId();
  const [showHistory, setShowHistory] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState({ search: '', page: 1 });
  const [selected, setSelected] = useState<string | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const { toasts, removeToast, toast } = useToast();
  const { list, history, release } = useProvasEad(contextId, poloId, filter.search, filter.page, showHistory);
  const current = showHistory ? history : list;
  const searchLabel = showHistory ? 'Buscar aluno, curso, turma ou responsável' : 'Buscar aluno, curso ou turma';

  useEffect(() => {
    const nextSearch = search.trim();
    const timer = window.setTimeout(() => {
      setFilter(current => current.search === nextSearch ? current : { search: nextSearch, page: 1 });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const page = current.data?.page ?? filter.page;
  const total = current.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (current.data?.pageSize ?? 1)));
  const changePage = (nextPage: number) => {
    setSelected(null);
    setFilter(current => ({ ...current, page: nextPage }));
  };

  const switchView = (next: boolean) => {
    if (release.isPending || next === showHistory) return;
    setSelected(null);
    setSearch('');
    setFilter({ search: '', page: 1 });
    setShowHistory(next);
  };

  return (
    <section aria-label="Provas EAD" className="space-y-3">
      <div role="tablist" aria-label="Liberação de provas EAD" className="flex gap-4 border-b border-[#dbe3ed]">
        {['Aguardando prazo', 'Histórico de liberações'].map((label, index) => {
          const active = showHistory === (index === 1);
          return (
            <button key={label} type="button" role="tab" id={`${tabId}-tab-${index}`}
              aria-selected={active} aria-controls={`${tabId}-panel`} tabIndex={active ? 0 : -1}
              disabled={release.isPending}
              className={`min-h-11 border-b-2 px-1 py-2 text-[13px] font-medium sm:min-h-[38px] ${active
                ? 'border-blue-700 text-blue-700' : 'border-transparent text-[#526579] hover:text-blue-700'}`}
              onClick={() => switchView(index === 1)}
              onKeyDown={event => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                event.preventDefault();
                const next = event.key === 'Home' ? false : event.key === 'End' ? true : !showHistory;
                switchView(next);
                document.getElementById(`${tabId}-tab-${Number(next)}`)?.focus();
              }}>
              {label}
            </button>
          );
        })}
      </div>
      <div role="tabpanel" id={`${tabId}-panel`} aria-labelledby={`${tabId}-tab-${Number(showHistory)}`} className="space-y-3">
        <label className="flex min-h-11 w-full max-w-md items-center gap-2 rounded-lg border border-[#dbe3ed] bg-white px-3 text-[#607286] focus-within:outline focus-within:outline-2 focus-within:outline-blue-600 sm:min-h-[38px]">
          <Search size={15} aria-hidden="true" className="shrink-0" />
          <span className="sr-only">{searchLabel}</span>
          <input
            ref={searchInput}
            type="search"
            maxLength={80}
            value={search}
            placeholder={showHistory ? 'Aluno, curso, turma ou gestor' : searchLabel}
            onChange={event => { setSelected(null); setSearch(event.target.value); }}
            className="min-w-0 flex-1 bg-transparent text-base text-[#122b42] outline-none sm:text-[13px]"
          />
        </label>
        {current.isPending && <p role="status" className="text-xs text-[#607286]">{showHistory ? 'Consultando histórico…' : 'Consultando provas…'}</p>}
        {current.error && <p role="alert" className="text-xs text-red-700">
          {getSecretariaErrorMessage(current.error, 'Não foi possível consultar as provas EAD.')}
        </p>}
        {!current.error && current.data?.items.length === 0 && <p className="rounded-xl border border-[#e3e9ee] bg-white px-4 py-5 text-[13px] text-[#607286]">
          {filter.search ? 'Nenhum resultado para esta busca.' : showHistory
            ? 'Nenhuma liberação antecipada registrada neste polo.'
            : 'Nenhuma prova aguardando o prazo de sete dias neste polo.'}
        </p>}
        {showHistory && !current.error && Boolean(history.data?.items.length) && (
          <ul aria-label="Liberações antecipadas" className="divide-y divide-[#e3e9ee] rounded-xl border border-[#e3e9ee] bg-white">
            {history.data?.items.map(item => (
              <li key={item.matriculaId} className="space-y-2 break-words px-4 py-3 text-[13px] text-[#122b42]">
                <div className="grid gap-2 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] md:gap-4">
                  <div className="min-w-0">
                    <p className="font-semibold">{item.alunoNome}</p>
                    <p className="text-xs text-[#607286]">{item.cursoNome} · {item.turmaNome}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-[#607286]">Liberado por</p>
                    <p className="font-medium">{item.liberadoPor ?? 'Conta indisponível'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-[#607286]">Data e hora</p>
                    <time dateTime={item.liberadoEm}>{dateTime.format(new Date(item.liberadoEm))}</time>
                  </div>
                </div>
                <div>
                  <p className="text-xs text-[#607286]">Justificativa</p>
                  <p className="whitespace-pre-wrap">{item.justificativa}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
        {!showHistory && !current.error && Boolean(list.data?.items.length) && (
          <ul className="divide-y divide-[#e3e9ee] overflow-hidden rounded-xl border border-[#e3e9ee] bg-white">
            {list.data?.items.map(item => (
              <li key={item.matriculaId}>
                <div className="grid gap-3 px-4 py-3 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto] lg:items-center">
                  <div className="min-w-0 break-words">
                    <p className="text-[13px] font-semibold text-[#122b42]">{item.alunoNome}</p>
                    <p className="text-xs text-[#607286]">{item.cursoNome} · {item.turmaNome}</p>
                  </div>
                  <dl className="grid grid-cols-2 gap-2 text-xs text-[#607286]">
                    <div><dt>Início do estudo</dt><dd className="font-medium text-[#122b42]">
                      <time dateTime={item.iniciadoEm}>{dateTime.format(new Date(item.iniciadoEm))}</time>
                    </dd></div>
                    <div><dt>Liberação automática</dt><dd className="font-medium text-[#122b42]">
                      <time dateTime={item.liberaEm}>{dateTime.format(new Date(item.liberaEm))}</time>
                    </dd></div>
                  </dl>
                  <button type="button" className={`${actionClass} justify-self-start lg:justify-self-end`}
                    aria-label={`Liberar prova antes do prazo para ${item.alunoNome}`}
                    aria-expanded={selected === item.matriculaId}
                    disabled={release.isPending}
                    onClick={event => {
                      trigger.current = event.currentTarget;
                      release.reset();
                      setSelected(item.matriculaId);
                    }}>
                    Liberar antes do prazo
                  </button>
                </div>
                {selected === item.matriculaId && (
                  <ProvasEadReleaseForm
                    alunoNome={item.alunoNome}
                    pending={release.isPending}
                    error={release.error ? getSecretariaErrorMessage(release.error) : undefined}
                    onCancel={() => {
                      setSelected(null);
                      release.reset();
                      trigger.current?.focus();
                    }}
                    onSubmit={reason => release.mutate({ matriculaId: item.matriculaId, reason }, {
                      onSuccess: () => {
                        setSelected(null);
                        searchInput.current?.focus();
                        toast.success('Prazo da prova antecipado.');
                      },
                    })}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        {!current.error && (pages > 1 || page > 1) && (
          <nav aria-label="Paginação de provas EAD" className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#607286]">
            <span>Página {page} de {pages} · {total} {showHistory ? 'liberações' : 'matrículas'}</span>
            <div className="flex gap-2">
              <button type="button" className={actionClass} disabled={page <= 1 || current.isFetching}
                onClick={() => changePage(Math.min(page - 1, pages))}>Anterior</button>
              <button type="button" className={actionClass} disabled={page >= pages || current.isFetching}
                onClick={() => changePage(page + 1)}>Próxima</button>
            </div>
          </nav>
        )}
      </div>
      <ToastNotification toasts={toasts} onRemove={removeToast} />
    </section>
  );
}
