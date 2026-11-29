
import React, { useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { 
  Building2, 
  Users, 
  Stamp, 
  Landmark, 
  Wallet, 
  Wallet2,
  FileText, 
  FileSignature,
  CreditCard, 
  Server,
  ArrowLeft,
  Tags,
  MessageCircle,
  FileCode2,
  GraduationCap,
  Megaphone,
  Lock,
  Activity,
  HardDrive,
  Handshake,
  PackageOpen,
  Smartphone,
  BellRing,
  Printer,
  ChevronRight
} from 'lucide-react';
import './configuracoes-workspace.css';
import './configuracoes-panels.css';
import './configuracoes-dialogs.css';

// Cada submódulo é carregado somente ao abrir sua seção.
const EmpresasConfig = React.lazy(() => import('./empresas/EmpresasConfig'));
const UsuariosConfig = React.lazy(() => import('./usuarios/UsuariosConfig'));
const MarcaDaguaConfig = React.lazy(() => import('./marca-dagua/MarcaDaguaConfig'));
const ContasBancariasConfig = React.lazy(() => import('./contas-bancarias/ContasBancariasConfig'));
const SaldoInicialConfig = React.lazy(() => import('./saldo-inicial/SaldoInicialConfig'));
const IntegracaoBancariaConfig = React.lazy(() => import('./integracao-bancaria/IntegracaoBancariaConfig'));
const ApiStatusConfig = React.lazy(() => import('./api-status/ApiStatusConfig'));
const CategoriasConfig = React.lazy(() => import('./categorias/CategoriasConfig'));
const TiposParceriaConfig = React.lazy(() => import('./tipos-parceria/TiposParceriaConfig'));
const MensageriaConfig = React.lazy(() => import('./mensageria/MensageriaConfig'));
const TemplatesMensagensConfig = React.lazy(() => import('./templates-mensagens/TemplatesMensagensConfig'));
const PolosConfig = React.lazy(() => import('./polos/PolosConfig'));
const AcademicosConfig = React.lazy(() => import('./academicos/AcademicosConfig'));
const AssinaturasConfig = React.lazy(() => import('./assinaturas/AssinaturasConfig'));
const AssinaturaEletronicaConfig = React.lazy(() => import('./assinatura-eletronica/AssinaturaEletronicaConfig'));
const CategoriasFinanceirasConfig = React.lazy(() => import('./categorias-financeiras/CategoriasFinanceirasConfig'));
const SitePublicoConfig = React.lazy(() => import('./site-publico/SitePublicoConfig'));
const LogsEventosConfig = React.lazy(() => import('./logs-eventos/LogsEventosConfig'));
const PerfisAcessoConfig = React.lazy(() => import('./perfis-acesso/PerfisAcessoConfig'));
const ConsultaApiBaneseConfig = React.lazy(() => import('./consulta-api-banese/ConsultaApiBaneseConfig'));
const ArmazenamentoConfig = React.lazy(() => import('./armazenamento/ArmazenamentoConfig'));
const DispositivosAppConfig = React.lazy(() => import('./dispositivos-app/DispositivosAppConfig'));
const PushNotificationsConfig = React.lazy(() => import('./push-notifications/PushNotificationsConfig'));
const TiposProdutosConfig = React.lazy(() => import('./tipos-produtos/TiposProdutosConfig'));
const ProescConfig = React.lazy(() => import('./proesc/ProescConfig'));
const ConsultaApiProescConfig = React.lazy(() => import('./consulta-api-proesc/ConsultaApiProescConfig'));
const ImpressorasConfig = React.lazy(() => import('./impressoras/ImpressorasConfig'));
const NfsePortalContribuinteConfig = React.lazy(() => import('./nfse-portal-contribuinte/NfsePortalContribuinteConfig'));
import {
  banesePollingQueryKey,
  consultaApiBaneseService,
} from './consulta-api-banese/consulta-api-banese.service';

interface ConfiguracoesPageProps {
  poloId?: string | null;
  canManageProductTypes?: boolean;
  isMatriz?: boolean;
  contextKey?: string;
  authUserId?: string;
  canAccessNfse?: boolean;
  isNfseAccessChecking?: boolean;
}

const ConfiguracoesPage: React.FC<ConfiguracoesPageProps> = ({
  poloId,
  canManageProductTypes = false,
  isMatriz = false,
  contextKey = '',
  authUserId = '',
  canAccessNfse = false,
  isNfseAccessChecking = false,
}) => {
  const [activeSection, setActiveSection] = useState<string | null>(null);
  const sectionTopRef = useRef<HTMLDivElement>(null);
  const banesePollingQuery = useQuery({
    queryKey: banesePollingQueryKey,
    queryFn: consultaApiBaneseService.getDashboard,
    staleTime: 30_000,
    retry: false,
  });
  const hasNfseContext = isMatriz && Boolean(authUserId && contextKey);
  const isCatalogLoading = banesePollingQuery.isPending || (hasNfseContext && isNfseAccessChecking);

  const menuItems = [
    { id: 'empresas', title: 'Dados da Empresa', desc: 'CNPJ, Endereço e Logo', icon: <Building2 size={24} />, color: 'bg-blue-500' },
    { id: 'polos', title: 'Polos e Filiais', desc: 'Gestão das unidades', icon: <Building2 size={24} />, color: 'bg-sky-500' },
    ...(canAccessNfse && hasNfseContext ? [{ id: 'nfse-portal-contribuinte', title: 'NFS-e Portal Contribuinte', desc: 'Acesso fiscal da matriz e filiais', icon: <FileText size={24} />, color: 'bg-blue-700' }] : []),
    { id: 'academicos', title: 'Matrícula e Validação', desc: 'Configurações de registros, carteirinhas e certificados', icon: <GraduationCap size={24} />, color: 'bg-purple-500' },
    { id: 'site-publico', title: 'Site Público', desc: 'Faixa de avisos e turmas abertas', icon: <Megaphone size={24} />, color: 'bg-blue-700' },
    { id: 'categorias', title: 'Categorias de Cadastros', desc: 'Segmentos de alunos, professores, PF e PJ', icon: <Tags size={24} />, color: 'bg-orange-500' },
    { id: 'tipos-parceria', title: 'Tipos de Parceria', desc: 'Convênios e vínculos de pessoas jurídicas', icon: <Handshake size={24} />, color: 'bg-blue-700' },
    ...(canManageProductTypes ? [{ id: 'tipos-produtos', title: 'Tipos de produtos', desc: 'Catálogo usado no cadastro de patrimônio', icon: <PackageOpen size={24} />, color: 'bg-cyan-700' }] : []),
    { id: 'categorias-financeiras', title: 'Categorias Financeiras', desc: 'Adicionar, ativar e inativar', icon: <Wallet2 size={24} />, color: 'bg-rose-600' },
    { id: 'impressoras', title: 'Impressoras', desc: 'Estações, impressão no PDV e modelo do recibo', icon: <Printer size={24} />, color: 'bg-blue-800' },
    { id: 'usuarios', title: 'Usuários e Permissões', desc: 'Gestão de acesso ao sistema', icon: <Users size={24} />, color: 'bg-indigo-500' },
    { id: 'dispositivos-app', title: 'Dispositivos do App', desc: 'Instalações, sessões e notificações por polo', icon: <Smartphone size={24} />, color: 'bg-blue-600' },
    { id: 'push-notifications', title: 'Políticas de Push', desc: 'Categorias, privacidade e horários de envio', icon: <BellRing size={24} />, color: 'bg-violet-600' },
    { id: 'perfis-acesso', title: 'Perfis de Acesso', desc: 'Gerenciar permissões por perfil', icon: <Lock size={24} />, color: 'bg-rose-500' },
    { id: 'marca-dagua', title: 'Marca D\'água', desc: 'Personalização de documentos', icon: <Stamp size={24} />, color: 'bg-cyan-500' },
    { id: 'assinaturas', title: 'Central de Assinaturas', desc: 'Diretoria, Secretaria e Coordenação', icon: <Stamp size={24} />, color: 'bg-pink-600' },
    { id: 'assinatura-eletronica', title: 'Assinatura Eletrônica', desc: 'Política e modelo do comprovante', icon: <FileSignature size={24} />, color: 'bg-blue-700' },
    { id: 'contas', title: 'Contas Bancárias', desc: 'Contas para recebimento', icon: <Landmark size={24} />, color: 'bg-emerald-500' },
    { id: 'saldo', title: 'Saldo Inicial', desc: 'Ajuste de caixa inicial', icon: <Wallet size={24} />, color: 'bg-teal-500' },
    { id: 'logs', title: 'Logs e Eventos', desc: 'Auditoria do sistema', icon: <FileText size={24} />, color: 'bg-slate-500' },
    { id: 'armazenamento', title: 'Armazenamento', desc: 'Cota, arquivos e dados do sistema', icon: <HardDrive size={24} />, color: 'bg-blue-600' },
    { id: 'mensageria', title: 'WhatsApp API', desc: 'Meta Cloud API e webhooks', icon: <MessageCircle size={24} />, color: 'bg-green-500' },
    { id: 'templates-mensagens', title: 'Templates', desc: 'Textos de notificação', icon: <FileCode2 size={24} />, color: 'bg-blue-400' },
    { id: 'integracao-bancaria', title: 'Integração Bancária', desc: 'Rotas de pagamento', icon: <CreditCard size={24} />, color: 'bg-rose-500' },
    { id: 'proesc', title: 'Proesc', desc: 'Token de acesso e histórico por turma', icon: <Server size={24} />, color: 'bg-cyan-700' },
    { id: 'consulta-api-proesc', title: 'Consulta API Proesc', desc: 'Execuções, consultas, baixas e erros', icon: <Activity size={24} />, color: 'bg-cyan-700' },
    ...(banesePollingQuery.data?.available ? [{
      id: 'consulta-api-banese',
      title: 'Consulta API Banese',
      desc: 'Confirmações, prioridade EAD e saúde operacional',
      icon: <Activity size={24} />,
      color: 'bg-emerald-700',
    }] : []),
    { id: 'api', title: 'Status da API', desc: 'Monitoramento de serviços', icon: <Server size={24} />, color: 'bg-violet-500' },
  ];

  const renderSection = () => {
    switch (activeSection) {
      case 'empresas': return <EmpresasConfig />;
      case 'polos': return <PolosConfig />;
      case 'nfse-portal-contribuinte': return canAccessNfse ? <NfsePortalContribuinteConfig key={`${authUserId}:${contextKey}:${poloId || ''}`} isMatriz={isMatriz} poloId={poloId} contextKey={contextKey} authUserId={authUserId} canAccessNfse={canAccessNfse} /> : <p role="status">{isNfseAccessChecking ? 'Verificando acesso à NFS-e…' : 'Acesso NFS-e indisponível para este usuário.'}</p>;
      case 'academicos': return <AcademicosConfig />;
      case 'site-publico': return <SitePublicoConfig />;
      case 'categorias': return <CategoriasConfig />;
      case 'tipos-parceria': return <TiposParceriaConfig />;
      case 'tipos-produtos': return canManageProductTypes ? <TiposProdutosConfig poloId={poloId} /> : null;
      case 'categorias-financeiras': return <CategoriasFinanceirasConfig />;
      case 'impressoras': return <React.Suspense fallback={<p role="status">Carregando impressoras…</p>}><ImpressorasConfig key={poloId || 'sem-polo'} poloId={poloId} /></React.Suspense>;
      case 'usuarios': return <UsuariosConfig />;
      case 'dispositivos-app': return <DispositivosAppConfig />;
      case 'push-notifications': return <PushNotificationsConfig />;
      case 'perfis-acesso': return <PerfisAcessoConfig />;
      case 'marca-dagua': return <MarcaDaguaConfig />;
      case 'assinaturas': return <AssinaturasConfig />;
      case 'assinatura-eletronica': return <AssinaturaEletronicaConfig />;
      case 'contas': return <ContasBancariasConfig />;
      case 'saldo': return <SaldoInicialConfig />;
      case 'logs': return <LogsEventosConfig />;
      case 'armazenamento': return <ArmazenamentoConfig />;
      case 'mensageria': return <MensageriaConfig />;
      case 'templates-mensagens': return <TemplatesMensagensConfig />;
      case 'integracao-bancaria': return <IntegracaoBancariaConfig />;
      case 'proesc': return <React.Suspense fallback={<p role="status">Carregando Proesc…</p>}><ProescConfig /></React.Suspense>;
      case 'consulta-api-banese': return <ConsultaApiBaneseConfig />;
      case 'consulta-api-proesc': return <React.Suspense fallback={<p role="status">Carregando consulta Proesc…</p>}><ConsultaApiProescConfig /></React.Suspense>;
      case 'api': return <ApiStatusConfig />;
      default: return null;
    }
  };

  useLayoutEffect(() => {
    if (!activeSection) return;
    sectionTopRef.current?.scrollIntoView({ block: 'start', behavior: 'auto' });
  }, [activeSection]);

  if (activeSection) {
    return (
      <div ref={sectionTopRef} className="configuracoes-workspace config-section-shell">
        <button 
          type="button"
          onClick={() => setActiveSection(null)} 
          className="config-back-button"
        >
          <span className="config-back-icon" aria-hidden="true"><ArrowLeft size={16} /></span>
          <span>Voltar para Configurações</span>
        </button>
        <div className="config-section-content">
          <React.Suspense fallback={<p role="status" className="text-xs text-slate-500">Carregando configuração…</p>}>
            {renderSection()}
          </React.Suspense>
        </div>
      </div>
    );
  }

  return (
    <div className="configuracoes-workspace">
      <header className="config-page-heading">
        <h2>Configurações</h2>
        <p>Gerencie todos os parâmetros do sistema Universo.</p>
      </header>

      {isCatalogLoading ? (
        <p role="status" className="py-4 text-xs text-slate-500">Carregando opções de Configurações…</p>
      ) : (
        <div className="config-catalog">
          {menuItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveSection(item.id)}
              className="config-catalog-item"
            >
              <span className={`config-item-icon ${item.color}`} aria-hidden="true">
                {item.icon}
              </span>
              <div className="config-item-copy">
                <h3>{item.title}</h3>
                <p>{item.desc}</p>
              </div>
              <ChevronRight className="config-item-chevron" size={14} aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export default ConfiguracoesPage;
