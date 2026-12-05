import React, { useEffect, useId, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2, X } from 'lucide-react';
import InstitutionalSelect from '../../../../../shared/components/InstitutionalSelect';
import { gestaoQueryKeys } from '../../../gestao.query-keys';
import { useAlunosDisponiveisPlanoFinanceiroUnico } from '../../../presencial-financeiro-unico/hooks/useAlunosDisponiveisPlanoFinanceiroUnico';
import { academicLifecycleKeys } from '../../../tecnicos/detalhes/academic-lifecycle.keys';
import { livreParticipantesService } from './livre-participantes.service';
import {
  LIMITE_PARTICIPANTES,
  type LinhaParticipanteLivre,
  type ResultadoParticipanteLivre,
} from './livre-participantes.types';
import { lerListaParticipantes, ocultarCpf } from './livre-participantes.utils';
import LivreParticipantesResultado from './LivreParticipantesResultado';

const primary = 'inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#153d68] px-4 text-[13px] font-semibold text-white hover:bg-[#214f80] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[38px]';
const secondary = 'inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-[13px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 sm:min-h-[38px]';
const input = 'mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600 sm:min-h-[38px] sm:text-[13px]';
const modos = [
  { valor: 'cadastrado', rotulo: 'Aluno cadastrado' },
  { valor: 'simplificado', rotulo: 'Cadastro simplificado' },
  { valor: 'lista', rotulo: 'Colar lista' },
] as const;

interface Revisao {
  linhas: LinhaParticipanteLivre[];
  itens: ResultadoParticipanteLivre[];
  requestId: string;
}

export default function LivreParticipantesForm({ turmaId, turmaNome, vagasDisponiveis, onClose }: {
  turmaId: string;
  turmaNome: string;
  vagasDisponiveis: number;
  onClose: () => void;
}) {
  const heading = useId();
  const headingRef = useRef<React.ComponentRef<'h4'>>(null);
  const lock = useRef(false);
  const queryClient = useQueryClient();
  const [modo, setModo] = useState<(typeof modos)[number]['valor']>('cadastrado');
  const [busca, setBusca] = useState('');
  const [aluno, setAluno] = useState<{ id: string; nome: string } | null>(null);
  const [nome, setNome] = useState('');
  const [cpf, setCpf] = useState('');
  const [texto, setTexto] = useState('');
  const [erro, setErro] = useState('');
  const [processando, setProcessando] = useState<'previa' | 'confirmacao' | null>(null);
  const [revisao, setRevisao] = useState<Revisao | null>(null);
  const [confirmacaoIniciada, setConfirmacaoIniciada] = useState(false);
  const [resultado, setResultado] = useState<ResultadoParticipanteLivre[] | null>(null);
  const candidatos = useAlunosDisponiveisPlanoFinanceiroUnico(
    turmaId, modo === 'cadastrado' && !revisao, busca,
  );
  const resultadosBusca = busca.trim().length >= 2 ? candidatos.filteredAvailableStudents : [];
  const elegiveis = revisao?.itens.filter(item => item.status === 'NOVO' || item.status === 'VINCULAVEL').length || 0;

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const mostrarPrevia = async (event: React.FormEvent) => {
    event.preventDefault();
    if (lock.current) return;
    setErro('');
    let linhas: LinhaParticipanteLivre[];
    if (modo === 'lista') {
      const lista = lerListaParticipantes(texto);
      if (lista.erro) {
        setErro(lista.erro);
        return;
      }
      linhas = lista.linhas;
    } else if (modo === 'cadastrado') {
      if (!aluno) {
        setErro('Selecione o aluno na lista da busca.');
        return;
      }
      linhas = [{ participante: { aluno_id: aluno.id }, nomeExibicao: aluno.nome }];
    } else {
      if (!nome.trim() || !cpf.trim()) {
        setErro('Preencha o nome completo e o CPF.');
        return;
      }
      linhas = [{ participante: { nome: nome.trim(), cpf: cpf.trim() }, nomeExibicao: nome.trim() }];
    }

    lock.current = true;
    setProcessando('previa');
    try {
      const itens = await livreParticipantesService.prever(
        turmaId, linhas.map(item => item.participante),
      );
      setRevisao({ linhas, itens, requestId: crypto.randomUUID() });
    } catch {
      setErro('Não foi possível conferir a lista. Tente visualizar a prévia novamente.');
    } finally {
      lock.current = false;
      setProcessando(null);
    }
  };

  const confirmar = async () => {
    if (!revisao || !elegiveis || resultado || lock.current) return;
    lock.current = true;
    setProcessando('confirmacao');
    setConfirmacaoIniciada(true);
    setErro('');
    try {
      const items = await livreParticipantesService.confirmar(
        turmaId, revisao.linhas.map(linha => linha.participante), revisao.requestId,
      );
      setResultado(items);
      void queryClient.invalidateQueries({ queryKey: academicLifecycleKeys.turma(turmaId) });
      void queryClient.invalidateQueries({ queryKey: gestaoQueryKeys.classesByModality('LIVRE') });
    } catch {
      setErro('O servidor não confirmou o resultado. Confirme novamente para recuperar o resultado da mesma operação.');
    } finally {
      lock.current = false;
      setProcessando(null);
    }
  };

  const reabrirEdicao = () => {
    if (lock.current || confirmacaoIniciada) return;
    setRevisao(null);
    setResultado(null);
    setErro('');
  };

  return (
    <section aria-labelledby={heading} className="mb-4 rounded-xl border border-slate-200 bg-white text-[13px] text-slate-700">
      <header className="flex items-start justify-between gap-3 border-b border-slate-100 p-4">
        <div>
          <h4 ref={headingRef} tabIndex={-1} id={heading} className="text-lg font-semibold text-[#001a33]">
            Adicionar participantes
          </h4>
          <p className="mt-1 text-xs text-slate-600">{turmaNome} · matrícula administrativa sem cobrança</p>
          <p className="mt-1 text-xs text-slate-600">Vagas disponíveis: {vagasDisponiveis}</p>
        </div>
        <button type="button" aria-label="Fechar cadastro de participantes" onClick={onClose} disabled={Boolean(processando)}
          className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-50">
          <X size={18} aria-hidden="true" />
        </button>
      </header>

      {revisao ? (
        <div className="space-y-4 p-4">
          <LivreParticipantesResultado linhas={revisao.linhas} itens={resultado || revisao.itens} confirmado={Boolean(resultado)} />
          {erro && <p role="alert" className="text-sm text-rose-700">{erro}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            {resultado ? (
              <button type="button" className={secondary} onClick={onClose}>Concluir</button>
            ) : (
              <>
                <button type="button" className={secondary} disabled={confirmacaoIniciada || Boolean(processando)}
                  onClick={reabrirEdicao}>Editar participantes</button>
                <button type="button" className={primary} onClick={() => void confirmar()} disabled={!elegiveis || Boolean(processando)}>
                  {processando === 'confirmacao' && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}
                  Confirmar {elegiveis === 1 ? '1 matrícula' : elegiveis + ' matrículas'}
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
        <form className="space-y-4 p-4" onSubmit={mostrarPrevia}>
          <fieldset className="flex flex-wrap gap-2" disabled={Boolean(processando)}>
            <legend className="sr-only">Forma de adicionar participantes</legend>
            {modos.map(opcao => (
              <button type="button" key={opcao.valor} aria-pressed={modo === opcao.valor}
                onClick={() => { setModo(opcao.valor); setErro(''); }}
                className={secondary + (modo === opcao.valor ? ' !border-blue-600 !text-blue-800' : '')}>
                {opcao.rotulo}
              </button>
            ))}
          </fieldset>

          <fieldset disabled={Boolean(processando)} className="min-w-0">
            {modo === 'cadastrado' && (
              <div className="max-w-xl space-y-1">
                <InstitutionalSelect
                  ariaLabel="Aluno cadastrado"
                  placeholder="Buscar por nome, CPF ou telefone"
                  value={aluno?.id || ''}
                  required
                  allowClear
                  showOptionDescriptions
                  options={resultadosBusca.map(item => {
                    const cpfMascarado = ocultarCpf(item.cpf_cnpj);
                    return { value: item.id, label: item.nome, description: cpfMascarado ? 'CPF ' + cpfMascarado : undefined };
                  })}
                  loading={candidatos.isFetching || candidatos.isSearchSettling}
                  error={candidatos.isError ? 'A busca de alunos está temporariamente indisponível.' : undefined}
                  remoteSearch={{ onSearchChange: setBusca, selectedLabel: aluno?.nome, minLength: 2 }}
                  onValueChange={id => {
                    const escolhido = resultadosBusca.find(item => item.id === id);
                    setAluno(escolhido ? { id: escolhido.id, nome: escolhido.nome } : null);
                  }}
                />
              </div>
            )}

            {modo === 'simplificado' && (
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px]">
                <label className="text-xs font-medium">
                  Nome completo
                  <input type="text" required maxLength={180} value={nome} onChange={event => setNome(event.target.value)} className={input} />
                </label>
                <label className="text-xs font-medium">
                  CPF
                  <input type="text" inputMode="numeric" required maxLength={14} value={cpf} onChange={event => setCpf(event.target.value)} className={input} />
                </label>
              </div>
            )}

            {modo === 'lista' && (
              <label className="block text-xs">
                <span className="font-medium">Nome completo e CPF</span>
                <span className="mt-1 block leading-relaxed text-slate-600">
                  Cole até {LIMITE_PARTICIPANTES} linhas com duas colunas da planilha ou use Nome completo;CPF.
                </span>
                <textarea required rows={6} maxLength={25_000} value={texto} onChange={event => setTexto(event.target.value)}
                  className={input + ' py-2'} />
              </label>
            )}
          </fieldset>

          {(modo === 'simplificado' || modo === 'lista') && (
            <p className="text-xs text-slate-600">O CPF permite localizar o cadastro existente. Para novos alunos, o acesso ao portal fica pendente.</p>
          )}
          {erro && <p role="alert" className="text-sm text-rose-700">{erro}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={secondary} onClick={onClose} disabled={Boolean(processando)}>Cancelar</button>
            <button type="submit" className={primary} disabled={Boolean(processando)}>
              {processando === 'previa' && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}
              Conferir participantes
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
