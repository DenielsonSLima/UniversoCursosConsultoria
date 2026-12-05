import React, { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Award, UserPlus } from 'lucide-react';
import type { Turma } from '../../../gestao.types';
import { TurmaPlanoFinanceiroUnicoAlunos } from '../../../presencial-financeiro-unico';
import { academicLifecycleKeys } from '../../../tecnicos/detalhes/academic-lifecycle.keys';
import type { AcademicStudent } from '../../../tecnicos/detalhes/academic-lifecycle.service';
import LivreConclusaoEvidenciaForm from '../participantes/LivreConclusaoEvidenciaForm';
import { livreConclusaoEvidenciaService } from '../participantes/livre-conclusao-evidencia.service';
import LivreParticipantesForm from '../participantes/LivreParticipantesForm';
import { livreParticipantesService } from '../participantes/livre-participantes.service';

export default function TurmaAlunos({ turma, canManageFinanceiro, gestorContextId }: {
  turma: Turma;
  canManageFinanceiro: boolean;
  gestorContextId: string;
}) {
  const [showRegistration, setShowRegistration] = useState(false);
  const [alunoConclusao, setAlunoConclusao] = useState<AcademicStudent | null>(null);
  const buttonRef = useRef<React.ComponentRef<'button'>>(null);
  const contexto = useQuery({
    queryKey: [...academicLifecycleKeys.turma(turma.id), 'participantes-administrativos', gestorContextId],
    queryFn: () => livreParticipantesService.contexto(turma.id),
    staleTime: 30_000,
    retry: 1,
  });
  const administrativeContext = contexto.data?.canManage ? contexto.data : null;
  const conclusao = useQuery({
    queryKey: [...academicLifecycleKeys.turma(turma.id), 'conclusao-por-evidencia', gestorContextId],
    queryFn: () => livreConclusaoEvidenciaService.consultar(turma.id),
    enabled: Boolean(administrativeContext),
    staleTime: 30_000,
    retry: 1,
  });
  const criterioConclusao = conclusao.data?.habilitada ? conclusao.data.criterio : null;

  const closeRegistration = () => {
    setShowRegistration(false);
    buttonRef.current?.focus();
  };

  return (
    <TurmaPlanoFinanceiroUnicoAlunos
      turma={turma}
      canManageFinanceiro={canManageFinanceiro}
      enrollmentAction={administrativeContext ? (
        <button type="button" ref={buttonRef} aria-expanded={showRegistration}
          onClick={() => setShowRegistration(true)} disabled={Boolean(alunoConclusao)}
          className="inline-flex min-h-[44px] items-center gap-2 self-start rounded-lg bg-[#153d68] px-4 text-[13px] font-semibold text-white hover:bg-[#214f80] disabled:opacity-50 sm:min-h-[38px]">
          <UserPlus size={16} aria-hidden="true" />
          Adicionar participantes
        </button>
      ) : undefined}
      beforeStudents={(
        <>
          {administrativeContext && showRegistration && (
            <LivreParticipantesForm turmaId={turma.id} turmaNome={turma.nome}
              vagasDisponiveis={administrativeContext.vagasDisponiveis} onClose={closeRegistration} />
          )}
          {administrativeContext && criterioConclusao && alunoConclusao && (
            <LivreConclusaoEvidenciaForm turmaId={turma.id} aluno={alunoConclusao}
              criterio={criterioConclusao} onClose={() => setAlunoConclusao(null)} />
          )}
        </>
      )}
      renderStudentAction={administrativeContext && criterioConclusao && !showRegistration ? (student) => (
        student.status === 'ATIVO' ? (
          <button type="button" disabled={Boolean(alunoConclusao)} onClick={() => setAlunoConclusao(student)}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-50 px-3 py-2 text-xs font-medium text-blue-800 hover:bg-blue-100 disabled:opacity-50">
            <Award size={15} aria-hidden="true" />
            Concluir com evidência
          </button>
        ) : null
      ) : undefined}
    />
  );
}
