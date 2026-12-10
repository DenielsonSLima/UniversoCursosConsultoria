import { useQuery } from '@tanstack/react-query';
import { AlertCircle, Loader2 } from 'lucide-react';
import { formatCpf } from '../../../../../../lib/documentFormatters';
import type { Turma } from '../../../gestao.types';
import { formatCivilDate } from '../../../gestao-date.utils';
import { academicLifecycleKeys } from '../../../tecnicos/detalhes/academic-lifecycle.keys';
import { academicLifecycleService } from '../../../tecnicos/detalhes/academic-lifecycle.service';
import { getLivreEvento, type LivreEvento } from './livre-evento.service';

interface TurmaLivreEventoProps {
  turma: Turma;
  section: 'resumo' | 'alunos' | 'grade';
}

const formatHours = (hours: number) => `${hours.toLocaleString('pt-BR')} h`;

const participantStatuses: Record<string, string> = {
  ATIVO: 'Registrado',
  CANCELADO: 'Cancelado',
  CONCLUIDO: 'Concluído',
  DESISTENTE: 'Desistente',
  PENDENTE: 'Pendente',
  REPROVADO: 'Reprovado',
  TRANCADO: 'Trancado',
  TRANSFERIDO: 'Transferido',
};

function EventLoading({ label }: { label: string }) {
  return (
    <p className="flex items-center justify-center gap-2 px-4 py-10 text-sm text-slate-600" role="status">
      <Loader2 size={18} className="animate-spin text-blue-600" aria-hidden="true" />
      {label}
    </p>
  );
}

function EventError({ label }: { label: string }) {
  return (
    <p className="flex items-center gap-2 rounded-xl border border-rose-100 bg-rose-50 p-4 text-sm text-rose-800" role="alert">
      <AlertCircle size={16} className="shrink-0" aria-hidden="true" />
      {label}
    </p>
  );
}

function TurmaLivreEventoParticipantes({ turmaId }: { turmaId: string }) {
  const query = useQuery({
    queryKey: academicLifecycleKeys.alunos(turmaId),
    queryFn: () => academicLifecycleService.getStudents(turmaId),
    staleTime: 15_000,
    retry: 1,
  });

  if (query.isPending) return <EventLoading label="Carregando participantes…" />;
  if (query.isError) return <EventError label="Não foi possível consultar os participantes do evento." />;

  if (!query.data.length) {
    return <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">Nenhum participante registrado.</p>;
  }

  return (
    <section aria-label="Participantes do evento" className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full min-w-[24rem] table-fixed border-collapse text-left text-[13px]">
        <thead className="bg-slate-50 text-xs text-slate-600">
          <tr>
            <th scope="col" className="px-3 py-2.5 font-semibold sm:w-1/2 sm:px-4">Participante</th>
            <th scope="col" className="w-32 px-3 py-2.5 font-semibold sm:w-auto sm:px-4">CPF</th>
            <th scope="col" className="w-28 px-3 py-2.5 font-semibold sm:w-40 sm:px-4">Situação</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {query.data.map((student) => (
            <tr key={student.matricula_id}>
              <th scope="row" className="break-words px-3 py-2.5 font-medium text-slate-800 sm:px-4">{student.nome}</th>
              <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-slate-600 sm:px-4">{formatCpf(student.cpf) || '—'}</td>
              <td className="break-words px-3 py-2.5 text-slate-600 sm:px-4">
                {participantStatuses[student.status] || student.status.replace(/_/g, ' ')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function TurmaLivreEventoResumo({ turma, evento }: { turma: Turma; evento: LivreEvento }) {
  return (
    <section aria-label="Resumo do evento" className="space-y-3">
      <p className="text-[13px] text-slate-600">Conclusão registrada por evidência administrativa.</p>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Período realizado', value: `${formatCivilDate(turma.dataInicio)} a ${formatCivilDate(turma.dataPrevisaoTermino)}` },
          { label: 'Carga horária', value: formatHours(evento.cargaHoraria) },
          { label: 'Participantes confirmados', value: evento.participantes },
          {
            label: 'Certificados emitidos',
            value: evento.certificadosEmitidos,
            detail: `${evento.certificadosAtivos.toLocaleString('pt-BR')} ${evento.certificadosAtivos === 1 ? 'ativo' : 'ativos'}`,
          },
        ].map(({ label, value, detail }) => (
          <div key={label} className="rounded-xl border border-slate-200 bg-white p-4">
            <dt className="text-xs text-slate-600">{label}</dt>
            <dd className="mt-1 text-sm font-semibold text-slate-800">{value}</dd>
            {detail && <dd className="mt-1 text-xs text-slate-600">{detail}</dd>}
          </div>
        ))}
      </dl>
    </section>
  );
}

function TurmaLivreEventoProgramacao({ evento }: { evento: LivreEvento }) {
  return (
    <section aria-label="Programação do evento" className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <table className="w-full table-fixed border-collapse text-left text-[13px]">
        <thead className="bg-slate-50 text-xs text-slate-600">
          <tr>
            <th scope="col" className="w-16 px-2 py-2.5 font-semibold sm:w-24 sm:px-4">Encontro</th>
            <th scope="col" className="px-2 py-2.5 font-semibold sm:px-4">Conteúdo/atividade</th>
            <th scope="col" className="w-20 px-2 py-2.5 text-right font-semibold sm:w-32 sm:px-4">Carga horária</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {evento.programacao.map((item) => (
            <tr key={item.encontro}>
              <td className="px-2 py-2.5 text-slate-600 sm:px-4">{item.encontro}</td>
              <th scope="row" className="break-words px-2 py-2.5 font-medium text-slate-800 sm:px-4">{item.titulo}</th>
              <td className="px-2 py-2.5 text-right text-slate-700 sm:px-4">{formatHours(item.cargaHoraria)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t border-slate-200 bg-slate-50 font-semibold text-slate-800">
          <tr>
            <th scope="row" colSpan={2} className="px-2 py-2.5 sm:px-4">Total</th>
            <td className="px-2 py-2.5 text-right sm:px-4">{formatHours(evento.cargaHoraria)}</td>
          </tr>
        </tfoot>
      </table>
    </section>
  );
}

function TurmaLivreEventoInformacoes({ turma, section }: {
  turma: Turma;
  section: 'resumo' | 'grade';
}) {
  const query = useQuery({
    queryKey: academicLifecycleKeys.eventoExtensao(turma.id),
    queryFn: () => getLivreEvento(turma.id),
    staleTime: 30_000,
    retry: 1,
  });

  if (query.isPending) return <EventLoading label="Carregando dados do evento…" />;
  if (query.isError) return <EventError label="Não foi possível consultar os dados do evento." />;

  return section === 'grade'
    ? <TurmaLivreEventoProgramacao evento={query.data} />
    : <TurmaLivreEventoResumo turma={turma} evento={query.data} />;
}

export default function TurmaLivreEvento({ turma, section }: TurmaLivreEventoProps) {
  return section === 'alunos'
    ? <TurmaLivreEventoParticipantes turmaId={turma.id} />
    : <TurmaLivreEventoInformacoes turma={turma} section={section} />;
}
