
// File: modules/gestor/secretaria/SecretariaPage.tsx

import React, { lazy, Suspense, useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FileText, ArrowLeft, Loader2 } from 'lucide-react';
import { canAccessGestorModule, canAccessTab } from '../access-control';
import SecretariaDashboard from './components/SecretariaDashboard';
import { secretariaDocumentoDefinitions } from './shared/secretaria-documentos.definitions';
import { secretariaCarteirinhasWorkspaceQueryOptions } from './carteirinhas/secretaria-carteirinhas.service';
import { SECRETARIA_ACCESS_OPTIONS } from './secretaria-access';
import { useEadCouponsAvailabilityState } from '../../ead/cupons/hooks/useEadCouponsAvailability';
import { hasEadCouponManagementAccess } from '../../ead/cupons/coupons-access';
import './secretaria-workspace.css';

const moduleLoaders = {
  'cupons-ead': () => import('./cupons-ead/CuponsEadPage'),
  'provas-ead': () => import('./provas-ead/SecretariaProvasEadPage'),
  alunos: () => import('./alunos/SecretariaAlunosPage'),
  boletim: () => import('./boletins/SecretariaBoletinsPage'),
  carteirinha: () => import('./carteirinhas/SecretariaCarteirinhasPage'),
  'carteirinha-preceptor': () => import('./carteirinhas-preceptor/SecretariaCarteirinhasPreceptorPage'),
  solicitacoes: () => import('./solicitacoes/SecretariaSolicitacoesPage'),
  'dependencias-academicas': () => import('./dependencias-academicas/DependenciasAcademicasPage'),
  'declaracao-matricula': () => import('./declaracao-matricula/SecretariaDeclaracaoMatriculaPage'),
  'declaracao-frequencia': () => import('./declaracao-frequencia/SecretariaDeclaracaoFrequenciaPage'),
  'declaracao-irpf': () => import('./declaracao-irpf/SecretariaDeclaracaoIrpfPage'),
  'contrato-aluno': () => import('./contratos-aluno/SecretariaContratosAlunoPage'),
  'historico-escolar': () => import('./historico-escolar/SecretariaHistoricoEscolarPage'),
  'cracha-estagio': () => import('./cracha-estagio/SecretariaCrachaEstagioPage'),
  'termo-estagio': () => import('./termo-estagio/SecretariaTermoEstagioPage'),
  'consulta-financeira': () => import('./consulta-financeira/SecretariaConsultaFinanceiraPage'),
  'carnes-alunos': () => import('./carnes-alunos/SecretariaCarnesAlunosPage'),
  'historico-emissoes': () => import('./historico-emissoes/SecretariaHistoricoEmissoesPage'),
  certificados: () => import('./certificados/SecretariaCertificadosPage'),
  'assinatura-eletronica': () => import('./assinaturas/SecretariaAssinaturasPage'),
  'atestado-conclusao': () => import('./atestado-conclusao/SecretariaAtestadoConclusaoPage'),
  'pasta-identificacao': () => import('./pasta-identificacao/SecretariaPastaIdentificacaoPage'),
  'ficha-matricula': () => import('./ficha-matricula/SecretariaFichaMatriculaPage'),
  transferencia: () => import('./transferencia/SecretariaTransferenciaPage'),
  documento: () => import('./shared/SecretariaDocumentoEmissionPage'),
} as const;

const SecretariaAlunosPage = lazy(moduleLoaders.alunos);
const SecretariaBoletinsPage = lazy(moduleLoaders.boletim);
const SecretariaCarteirinhasPage = lazy(moduleLoaders.carteirinha);
const SecretariaCarteirinhasPreceptorPage = lazy(moduleLoaders['carteirinha-preceptor']);
const SecretariaSolicitacoesPage = lazy(moduleLoaders.solicitacoes);
const DependenciasAcademicasPage = lazy(moduleLoaders['dependencias-academicas']);
const SecretariaDeclaracaoMatriculaPage = lazy(moduleLoaders['declaracao-matricula']);
const SecretariaDeclaracaoFrequenciaPage = lazy(moduleLoaders['declaracao-frequencia']);
const SecretariaDeclaracaoIrpfPage = lazy(moduleLoaders['declaracao-irpf']);
const SecretariaContratosAlunoPage = lazy(moduleLoaders['contrato-aluno']);
const SecretariaHistoricoEscolarPage = lazy(moduleLoaders['historico-escolar']);
const SecretariaCrachaEstagioPage = lazy(moduleLoaders['cracha-estagio']);
const SecretariaTermoEstagioPage = lazy(moduleLoaders['termo-estagio']);
const SecretariaConsultaFinanceiraPage = lazy(moduleLoaders['consulta-financeira']);
const SecretariaCarnesAlunosPage = lazy(moduleLoaders['carnes-alunos']);
const SecretariaHistoricoEmissoesPage = lazy(moduleLoaders['historico-emissoes']);
const SecretariaCertificadosPage = lazy(moduleLoaders.certificados);
const SecretariaAssinaturasPage = lazy(moduleLoaders['assinatura-eletronica']);
const SecretariaAtestadoConclusaoPage = lazy(moduleLoaders['atestado-conclusao']);
const SecretariaPastaIdentificacaoPage = lazy(moduleLoaders['pasta-identificacao']);
const SecretariaFichaMatriculaPage = lazy(moduleLoaders['ficha-matricula']);
const SecretariaTransferenciaPage = lazy(moduleLoaders.transferencia);
const SecretariaDocumentoEmissionPage = lazy(moduleLoaders.documento);
const CuponsEadPage = lazy(moduleLoaders['cupons-ead']);
const SecretariaProvasEadPage = lazy(moduleLoaders['provas-ead']);

const secretariaModuleHeaders: Record<string, { title: string; description: string }> = {
  'cupons-ead': {
    title: 'Cupons EAD',
    description: 'Benefícios, disponibilidade e histórico de utilização dos cursos EAD.',
  },
  'provas-ead': {
    title: 'Provas EAD',
    description: 'Acompanhe o prazo de sete dias e registre liberações antecipadas por matrícula.',
  },
  alunos: {
    title: 'Busca de Aluno 360',
    description: 'Dados acadêmicos, cadastrais e financeiros em uma única consulta.',
  },
  'declaracao-matricula': {
    title: 'Declaração de Matrícula',
    description: 'Comprovação individual, em lote ou personalizada por aluno.',
  },
  'declaracao-frequencia': {
    title: 'Declaração de Frequência',
    description: 'Frequência consolidada pelo serviço acadêmico.',
  },
  boletim: {
    title: 'Boletim Escolar',
    description: 'Notas e resultados dos cursos técnicos.',
  },
  'atestado-conclusao': {
    title: 'Atestado de Conclusão',
    description: 'Comprovação provisória para cursos técnicos concluídos.',
  },
  'declaracao-irpf': {
    title: 'Declaração de IRPF',
    description: 'Comprovante financeiro do ano-calendário.',
  },
  'contrato-aluno': {
    title: 'Contratos de Aluno',
    description: 'Emissão individual, em lote ou personalizada com o conteúdo canônico.',
  },
  'historico-escolar': {
    title: 'Histórico Escolar',
    description: 'Percurso curricular e resultados acadêmicos.',
  },
  carteirinha: {
    title: 'Carteirinha Estudantil',
    description: 'Identificação estudantil com QR Code.',
  },
  'carteirinha-preceptor': {
    title: 'Crachá de Preceptor',
    description: 'Identificação profissional para professores ativos do polo.',
  },
  'cracha-estagio': {
    title: 'Crachá de Estágio',
    description: 'Identificação para atividades supervisionadas.',
  },
  'cracha-periodo-eleitoral': {
    title: 'SES',
    description: 'Crachá por hospital, liberado após a entrada do aluno no estágio.',
  },
  'termo-estagio': {
    title: 'Termo de Estágio',
    description: 'Termo de compromisso e dados acadêmicos do estágio supervisionado.',
  },
  transferencia: {
    title: 'Transferência',
    description: 'Transferência externa e emissão de guia.',
  },
  solicitacoes: {
    title: 'Solicitações Acadêmicas',
    description: 'Análise e homologação de requerimentos.',
  },
  'dependencias-academicas': {
    title: 'Dependências Acadêmicas',
    description: 'Reoferta por disciplina, cobrança Banese e acompanhamento do diário de destino.',
  },
  certificados: {
    title: 'Certificados',
    description: 'Fila de concluintes, registros, SISTEC e emissão por modalidade.',
  },
  'assinatura-eletronica': {
    title: 'Assinaturas',
    description: 'Acompanhe pendências e consulte documentos assinados pela Secretaria.',
  },
  'historico-emissoes': {
    title: 'Histórico de Emissões',
    description: 'Auditoria dos documentos emitidos pela secretaria.',
  },
  'consulta-financeira': {
    title: 'Recebimentos',
    description: 'Recebimentos agrupados por aluno e curso, nos modos individual, lote e personalizado.',
  },
  'carnes-alunos': {
    title: 'Carnês dos Alunos',
    description: 'Emissão individual, em lote ou personalizada a partir dos títulos Banese existentes.',
  },
  'pasta-identificacao': {
    title: 'Pasta de Identificação',
    description: 'Capa A4 da pasta do aluno, individual, em lote ou personalizada.',
  },
  'ficha-matricula': {
    title: 'Ficha de Matrícula',
    description: 'Ficha completa com foto, dados acadêmicos, termo e assinaturas.',
  },
};

interface SecretariaPageProps {
  poloId?: string | null;
  gestorContextId: string;
  gestorPermissions?: any;
  isMatriz?: boolean;
}

const SecretariaPage: React.FC<SecretariaPageProps> = ({
  poloId,
  gestorContextId,
  gestorPermissions,
  isMatriz = false,
}) => {
  const pageRef = useRef<HTMLDivElement>(null);
  const [activeModule, setActiveModule] = useState<string>('dashboard');
  const queryClient = useQueryClient();
  const hasCouponManagementAccess = Boolean(poloId) && hasEadCouponManagementAccess(gestorPermissions, isMatriz);
  const { available: couponsAvailable, isChecking: isCheckingCoupons } = useEadCouponsAvailabilityState(
    gestorContextId,
    hasCouponManagementAccess,
    { gcTime: 30_000 },
  );
  const canManageCoupons = hasCouponManagementAccess && couponsAvailable;
  const canManageEadExams = Boolean(poloId && gestorPermissions
    && canAccessGestorModule(gestorPermissions, 'secretaria')
    && canAccessTab(gestorPermissions, 'secretaria', 'provas-ead'));

  useLayoutEffect(() => {
    let scrollParent = pageRef.current?.parentElement || null;

    while (scrollParent) {
      const { overflowY } = window.getComputedStyle(scrollParent);
      if (overflowY === 'auto' || overflowY === 'scroll') {
        scrollParent.scrollTo({ top: 0, left: 0, behavior: 'auto' });
        return;
      }
      scrollParent = scrollParent.parentElement;
    }

    document.scrollingElement?.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [activeModule]);

  const preloadModule = (moduleId: string) => {
    if (moduleId === 'cracha-periodo-eleitoral') {
      void moduleLoaders.documento();
      return;
    }

    const loader = moduleLoaders[moduleId as keyof typeof moduleLoaders];
    if (loader) void loader();

    if (moduleId === 'carteirinha' && poloId) {
      void queryClient.prefetchQuery(secretariaCarteirinhasWorkspaceQueryOptions(poloId));
    }
  };

  const allowedTabsList = useMemo(() => {
    if (!gestorPermissions) return null;
    const operations = SECRETARIA_ACCESS_OPTIONS
      .map(option => option.id)
      .filter(id => id === 'provas-ead' ? canManageEadExams : canAccessTab(gestorPermissions, 'secretaria', id));
    return canManageCoupons ? [...operations, 'cupons-ead'] : operations;
  }, [gestorPermissions, canManageCoupons, canManageEadExams]);

  useEffect(() => {
    if (activeModule !== 'dashboard' && allowedTabsList && !allowedTabsList.includes(activeModule)) {
      setActiveModule('dashboard');
    }
  }, [activeModule, allowedTabsList]);

  const isDashboard = activeModule === 'dashboard';
  const currentHeader = isDashboard
    ? {
        title: 'Secretaria Digital',
        description: 'Selecione uma operação abaixo.',
      }
    : secretariaModuleHeaders[activeModule] || {
        title: activeModule.replaceAll('-', ' '),
        description: 'Operação administrativa da secretaria.',
      };

  const renderContent = () => {
    switch (activeModule) {
      case 'cupons-ead':
        return <CuponsEadPage poloId={poloId} canManage={canManageCoupons} contextId={gestorContextId} showHeading={false} />;
      case 'provas-ead':
        return canManageEadExams && poloId
          ? <SecretariaProvasEadPage key={`${gestorContextId}:${poloId}`} poloId={poloId} contextId={gestorContextId} />
          : null;
      case 'alunos':
        return <SecretariaAlunosPage poloId={poloId} />;
      case 'declaracao-matricula':
        return <SecretariaDeclaracaoMatriculaPage />;
      case 'declaracao-frequencia':
        return <SecretariaDeclaracaoFrequenciaPage />;
      case 'declaracao-irpf':
        return <SecretariaDeclaracaoIrpfPage />;
      case 'contrato-aluno':
        return <SecretariaContratosAlunoPage poloId={poloId} />;
      case 'historico-escolar':
        return <SecretariaHistoricoEscolarPage />;
      case 'cracha-estagio':
        return <SecretariaCrachaEstagioPage />;
      case 'cracha-periodo-eleitoral':
        return <SecretariaDocumentoEmissionPage definition={secretariaDocumentoDefinitions.crachaPeriodoEleitoral} />;
      case 'termo-estagio':
        return <SecretariaTermoEstagioPage />;
      case 'consulta-financeira':
        return <SecretariaConsultaFinanceiraPage />;
      case 'carnes-alunos':
        return <SecretariaCarnesAlunosPage poloId={poloId} />;
      case 'pasta-identificacao':
        return <SecretariaPastaIdentificacaoPage />;
      case 'ficha-matricula':
        return <SecretariaFichaMatriculaPage />;
      case 'transferencia':
        return <SecretariaTransferenciaPage poloId={poloId} gestorPermissions={gestorPermissions} />;
      case 'boletim':
        return <SecretariaBoletinsPage />;
      case 'atestado-conclusao':
        return <SecretariaAtestadoConclusaoPage />;
      case 'carteirinha':
        return <SecretariaCarteirinhasPage poloId={poloId} />;
      case 'carteirinha-preceptor':
        return <SecretariaCarteirinhasPreceptorPage poloId={poloId} />;
      case 'solicitacoes':
        return <SecretariaSolicitacoesPage />;
      case 'dependencias-academicas':
        return <DependenciasAcademicasPage poloId={poloId} />;
      case 'historico-emissoes':
        return <SecretariaHistoricoEmissoesPage />;
      case 'certificados':
        return <SecretariaCertificadosPage />;
      case 'assinatura-eletronica':
        return <SecretariaAssinaturasPage contextId={gestorContextId} poloId={poloId} />;
      default:
        return isCheckingCoupons ? (
          <p role="status" className="py-4 text-xs text-slate-500">Carregando operações da Secretaria…</p>
        ) : (
          <SecretariaDashboard
            onNavigate={setActiveModule}
            onPreload={preloadModule}
            allowedTabs={allowedTabsList || undefined}
            showEadCoupons={canManageCoupons}
          />
        );
    }
  };


  return (
    <div ref={pageRef} id={isDashboard ? undefined : 'secretaria-workspace'} className={`secretaria-readable ${isDashboard ? 'pb-5' : 'secretaria-workspace animate-fadeIn pb-6'}`}>
      {/* Header Geral da Secretaria */}
      <div className="mb-5 flex items-center gap-3">
        {!isDashboard && (
          <button 
            type="button"
            aria-label="Voltar para Secretaria Digital"
            onClick={() => setActiveModule('dashboard')}
            className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition-colors hover:border-blue-200 hover:text-blue-600"
          >
            <ArrowLeft size={18} />
          </button>
        )}
        
        <div className="min-w-0">
          <div className={`mb-1 flex items-center gap-2 ${isDashboard ? 'text-[#607286]' : 'text-blue-600'}`}>
            <FileText size={14} aria-hidden="true" />
            <span className={isDashboard ? 'text-[11px] font-semibold uppercase tracking-[0.12em]' : 'text-xs font-medium'}>
              {isDashboard ? 'Módulo Administrativo' : 'Secretaria Digital'}
            </span>
          </div>
          <h2 className="mt-1.5 text-[25px] font-medium leading-tight tracking-[-0.04em] text-[#122b42]">
            {currentHeader.title}
          </h2>
          <p className="mt-1.5 text-[12px] font-normal leading-relaxed text-[#607286]">{currentHeader.description}</p>
        </div>
      </div>

      <div className={isDashboard ? '' : 'min-w-0'}>
        <Suspense fallback={(
          <div className="flex min-h-[240px] items-center justify-center gap-3 text-xs font-medium text-slate-500">
            <Loader2 className="animate-spin text-blue-600" size={22} /> Preparando módulo da secretaria...
          </div>
        )}>
          {renderContent()}
        </Suspense>
      </div>
    </div>
  );
};

export default SecretariaPage;
