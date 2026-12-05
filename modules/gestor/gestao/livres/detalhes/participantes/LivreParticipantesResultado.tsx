import React from 'react';
import type { LinhaParticipanteLivre, ResultadoParticipanteLivre, SituacaoParticipanteLivre } from './livre-participantes.types';

const labels: Record<SituacaoParticipanteLivre, string> = {
  NOVO: 'Novo cadastro',
  VINCULAVEL: 'Aluno cadastrado',
  EXISTENTE: 'Matrícula existente',
  PENDENCIA: 'Pendência',
  MATRICULADO: 'Matrícula registrada',
};

const statusStyle: Record<SituacaoParticipanteLivre, string> = {
  NOVO: 'bg-blue-50 text-blue-800',
  VINCULAVEL: 'bg-blue-50 text-blue-800',
  EXISTENTE: 'bg-slate-100 text-slate-700',
  PENDENCIA: 'bg-amber-50 text-amber-800',
  MATRICULADO: 'bg-emerald-50 text-emerald-800',
};

export default function LivreParticipantesResultado({ linhas, itens, confirmado }: {
  linhas: LinhaParticipanteLivre[];
  itens: ResultadoParticipanteLivre[];
  confirmado: boolean;
}) {
  const pendencias = itens.filter(item => item.status === 'PENDENCIA').length;
  const existentes = itens.filter(item => item.status === 'EXISTENTE').length;
  const validos = itens.length - pendencias - existentes;
  return (
    <div className="space-y-3">
      <div role="status">
        <h5 className="text-[15px] font-semibold text-[#001a33]">{confirmado ? 'Resultado das matrículas' : 'Prévia das matrículas'}</h5>
        <p className="mt-1 text-xs text-slate-600">
          {validos} {confirmado ? 'registradas' : 'a registrar'} · {existentes} existentes · {pendencias} pendências
        </p>
      </div>
      <ul className="max-h-[50vh] divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
        {itens.map(item => {
          const linha = linhas[item.index];
          return (
            <li key={item.index} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2.5">
              <div className="min-w-0 flex-1 break-words">
                <p className="font-medium text-slate-900">
                  {linha.linhaOrigem != null && <span className="mr-2 text-xs text-slate-600">Linha {linha.linhaOrigem}</span>}
                  {linha.nomeExibicao}
                </p>
                {item.mensagem && <p className="mt-0.5 text-xs text-slate-600">{item.mensagem}</p>}
              </div>
              <span className={'shrink-0 rounded-md px-2 py-1 text-xs font-medium ' + statusStyle[item.status]}>
                {labels[item.status]}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
