import InstitutionalSelect from '../../../shared/components/InstitutionalSelect';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatCpfCnpj } from '../../../../lib/documentFormatters';
import {
  Award, BookOpen, CheckCircle2, Eye, Filter, GraduationCap,
  Download, Loader2, MonitorPlay, Printer, Search, Settings2, X, Zap,
} from 'lucide-react';
import { getSecretariaContext } from '../shared/secretaria-documentos.service';
import CertificadoPreview from './components/CertificadoPreview';
import { hasLivreCertificateCurriculum, selectLivreCertificateModel } from './components/livre-certificate-curriculum';
import { getEadScheduledPeriod } from './components/certificado-preview.utils';
import EadCertificatePreviewPortal from './components/EadCertificatePreviewPortal';
import { EadCertificatePdfView, useEadCertificatePdf } from './useEadCertificatePdf';
import {
  MISSING_EAD_CERTIFICATE_MODEL, selectEadCertificateModel,
} from './ead-certificate-model';
import { usePersistedEadCertificateTemplates } from './usePersistedEadCertificateTemplates';
import {
  useCertificadosQuery,
  useCertificadoTemplatesQuery,
  useCertificadoTurmasQuery,
  useFinalizarCertificadoMutation,
} from './certificados.queries';
import { CertificadoAcademico, CertificadoModalidade, CertificadoStatus } from './certificados.types';
import { documentValidationService } from '../../../shared/document-validation/document-validation.service';
import { waitForQrCodeAssets } from '../../../shared/qrcode/qr-code-assets';
import {
  normalizeSecretariaSearch,
  secretariaSearchIncludes,
} from '../secretaria-search';

const MODALIDADES = [
  { id: 'TECNICO', label: 'Cursos Técnicos', icon: GraduationCap },
  { id: 'LIVRE', label: 'Cursos Livres', icon: Zap },
  { id: 'EAD', label: 'EAD / Online', icon: MonitorPlay },
  { id: 'ESPECIALIZACAO', label: 'Especialização', icon: BookOpen },
] as const;

const templateType: Record<CertificadoModalidade, string> = {
  TECNICO: 'Cursos Técnicos',
  LIVRE: 'Cursos Livres',
  EAD: 'Educação a Distância (EAD)',
  ESPECIALIZACAO: 'Cursos Especialização',
};

const formatDate = (date?: string | null) =>
  date ? new Date(date.includes('T') ? date : `${date}T12:00:00`).toLocaleDateString('pt-BR') : '—';

const SecretariaCertificadosPage: React.FC = () => {
  const context = getSecretariaContext();
  const certificatePrintRef = useRef<HTMLDivElement>(null);
  const [modalidade, setModalidade] = useState<CertificadoModalidade>('TECNICO');
  const isEad = modalidade === 'EAD';
  const [status, setStatus] = useState<CertificadoStatus>('PENDENTE');
  const [search, setSearch] = useState('');
  const [turmaId, setTurmaId] = useState('todos');
  const [groupBy, setGroupBy] = useState<'nenhum' | 'polo' | 'turma'>('turma');
  const [selected, setSelected] = useState<CertificadoAcademico | null>(null);
  const [preview, setPreview] = useState<CertificadoAcademico | null>(null);
  const previewRequestRef = useRef(0);
  const [persistedPreviewTemplates, setPersistedPreviewTemplates] = useState<{
    status: 'loading' | 'ready' | 'error'; models: any[];
  }>({ status: 'loading', models: [] });
  const [form, setForm] = useState({
    certificadoNumero: '', paginaLivro: '', livroRegistro: '', validacaoSistec: '',
    ensinoMedioEstabelecimento: '', ensinoMedioLocalidadeUf: '', ensinoMedioAnoConclusao: '',
  });

  const poloId = context.poloId || undefined;
  const certificadosQuery = useCertificadosQuery({ modalidade, status, turmaId, poloId });
  const turmasQuery = useCertificadoTurmasQuery(modalidade, poloId);
  const templatesQuery = useCertificadoTemplatesQuery();
  const persistedTemplatesQuery = usePersistedEadCertificateTemplates('secretaria-preview', false);
  const validationSnapshotQuery = useQuery({
    queryKey: ['certificate-validation-snapshot', preview?.codigo_validacao || 'nenhum'],
    queryFn: () => documentValidationService.getSnapshot(preview!.codigo_validacao!),
    enabled: Boolean(preview?.codigo_validacao),
    staleTime: 60_000,
  });
  const finalizarMutation = useFinalizarCertificadoMutation();
  const items = certificadosQuery.data || [];
  const turmas = turmasQuery.data || [];
  const templates = templatesQuery.data || [];
  const loading = certificadosQuery.isLoading || turmasQuery.isLoading || templatesQuery.isLoading;
  const hasLoadError = certificadosQuery.isError || turmasQuery.isError || templatesQuery.isError;

  const reload = async () => {
    await Promise.all([
      certificadosQuery.refetch(),
      turmasQuery.refetch(),
      templatesQuery.refetch(),
    ]);
  };

  const openPreview = async (item: CertificadoAcademico) => {
    const request = ++previewRequestRef.current;
    setPreview(item);
    if (item.modalidade !== 'EAD' && !hasLivreCertificateCurriculum(item)) return;
    setPersistedPreviewTemplates({ status: 'loading', models: [] });
    try {
      const result = await persistedTemplatesQuery.refetch();
      if (request !== previewRequestRef.current) return;
      if (result.isError) throw result.error;
      setPersistedPreviewTemplates({ status: 'ready', models: result.data || [] });
    } catch (error) {
      if (request !== previewRequestRef.current) return;
      console.error('[SecretariaCertificadosPage] Modelo persistido indisponível:', error);
      setPersistedPreviewTemplates({ status: 'error', models: [] });
    }
  };

  const closePreview = () => {
    previewRequestRef.current += 1;
    setPreview(null);
  };

  const handlePrintCertificate = async () => {
    if (!certificatePrintRef.current) return;
    try {
      await waitForQrCodeAssets(certificatePrintRef.current);
      window.print();
    } catch (error) {
      console.error('[SecretariaCertificadosPage] QR Code indisponível:', error);
      window.alert(
        error instanceof Error
          ? error.message
          : 'Não foi possível preparar o QR Code para impressão.',
      );
    }
  };

  useEffect(() => {
    setTurmaId('todos');
    setStatus(modalidade === 'EAD' ? 'FINALIZADO' : 'PENDENTE');
    setSelected(null);
    setPreview(null);
  }, [modalidade]);

  const grouped = useMemo<Record<string, CertificadoAcademico[]>>(() => {
    const normalizedSearch = normalizeSecretariaSearch(search);
    const filtered = normalizedSearch
      ? items.filter(item => (
          secretariaSearchIncludes(item.aluno?.nome, normalizedSearch)
          || secretariaSearchIncludes(item.aluno?.cpf_cnpj, normalizedSearch)
          || secretariaSearchIncludes(item.codigo_validacao, normalizedSearch)
        ))
      : items;
    return filtered.reduce<Record<string, CertificadoAcademico[]>>((acc, item) => {
      const key = groupBy === 'polo'
        ? item.polo?.nome || 'Sem polo'
        : groupBy === 'turma'
          ? `${item.turma.nome} · ${item.turma.codigo}`
          : 'Certificados';
      (acc[key] ||= []).push(item);
      return acc;
    }, {});
  }, [groupBy, items, search]);
  const groupedEntries = Object.entries(grouped) as Array<[string, CertificadoAcademico[]]>;

  const openIssue = (item: CertificadoAcademico) => {
    if (item.modalidade === 'EAD') return;
    setSelected(item);
    setForm({
      certificadoNumero: item.certificado_numero || '',
      paginaLivro: item.pagina_livro || '',
      livroRegistro: item.livro_registro || '',
      validacaoSistec: item.validacao_sistec || '',
      ensinoMedioEstabelecimento: item.ensino_medio_estabelecimento || '',
      ensinoMedioLocalidadeUf: item.ensino_medio_localidade_uf || '',
      ensinoMedioAnoConclusao: item.ensino_medio_ano_conclusao || '',
    });
  };

  const handleIssue = async () => {
    if (!selected || selected.modalidade === 'EAD') return;
    if (
      selected.modalidade === 'TECNICO'
      && [form.certificadoNumero, form.paginaLivro, form.livroRegistro]
        .some(value => !value.trim())
    ) {
      alert('Preencha número do certificado, página e livro.');
      return;
    }
    try {
      await finalizarMutation.mutateAsync({ id: selected.id, input: form });
      setSelected(null);
    } catch (error: any) {
      alert(`Erro ao emitir certificado: ${error.message}`);
    }
  };

  const previewModalidade = preview?.modalidade || modalidade;
  const isEadPreview = preview?.modalidade === 'EAD';
  const isLivreVectorPreview = hasLivreCertificateCurriculum(preview);
  const usesCertificatePdf = isEadPreview || isLivreVectorPreview;
  const modelo = isEadPreview
    ? selectEadCertificateModel(persistedPreviewTemplates.models, preview.curso)
    : isLivreVectorPreview
      ? selectLivreCertificateModel(persistedPreviewTemplates.models)
      : templates.find(item => item.tipoCurso === templateType[previewModalidade]);
  const modelPending = usesCertificatePdf && persistedPreviewTemplates.status === 'loading';
  const modelError = !usesCertificatePdf || modelPending ? ''
    : persistedPreviewTemplates.status === 'error'
      ? 'Não foi possível atualizar o modelo do certificado. Tente novamente.'
      : modelo ? '' : isEadPreview ? MISSING_EAD_CERTIFICATE_MODEL : 'Modelo de Cursos Livres indisponível.';
  const previewHasValidationCode = Boolean(preview?.codigo_validacao?.trim());
  const validationSnapshotPending = previewHasValidationCode
    && validationSnapshotQuery.isPending;
  const validationSnapshotUnavailable = Boolean(preview) && (
    !previewHasValidationCode
    || validationSnapshotQuery.isError
    || (!validationSnapshotQuery.isPending && !validationSnapshotQuery.data)
  );

  const certificatePdf = useEadCertificatePdf(preview, modelo, Boolean(usesCertificatePdf
    && !modelPending && !modelError && !validationSnapshotPending && !validationSnapshotUnavailable),
    validationSnapshotQuery.data?.validationPublic === true);

  const previewContent = (
    preview?.status === 'FINALIZADO' && (
        <div className={isLivreVectorPreview
          ? 'flex h-full min-h-0 flex-col bg-slate-950'
          : 'fixed inset-0 z-50 overflow-y-auto bg-slate-950/75 p-6 backdrop-blur-sm'}>
          <div className={isLivreVectorPreview ? 'flex min-h-0 flex-1 flex-col' : 'mx-auto max-w-6xl'}>
            <div data-ead-certificate-preview-actions className={isLivreVectorPreview
              ? 'flex shrink-0 flex-wrap justify-end gap-2 border-b border-slate-800 px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] sm:px-5'
              : 'mb-4 flex justify-end gap-2'}>
              <button
                onClick={() => usesCertificatePdf ? certificatePdf.print() : void handlePrintCertificate()}
                disabled={modelPending || Boolean(modelError) || validationSnapshotPending || validationSnapshotUnavailable || (usesCertificatePdf && (!certificatePdf.ready || certificatePdf.printing))}
                className="flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-xs font-black uppercase text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                {modelPending || validationSnapshotPending || (usesCertificatePdf && certificatePdf.loading)
                  ? <Loader2 className="animate-spin" size={15} />
                  : <Printer size={15} />}
                Imprimir
              </button>
              {usesCertificatePdf && <button type="button" onClick={certificatePdf.download} disabled={!certificatePdf.ready}
                className="flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-xs font-black uppercase text-blue-700 disabled:opacity-40">
                <Download size={15} /> Baixar PDF
              </button>}
              <button onClick={closePreview} aria-label="Fechar prévia do certificado" className="rounded-xl bg-white p-3 text-slate-600"><X size={18}/></button>
            </div>
            <div className={isLivreVectorPreview ? 'flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain' : undefined}>
              {modelPending || validationSnapshotPending ? (
                <div className="flex min-h-80 items-center justify-center gap-3 rounded-3xl bg-white text-xs font-black uppercase tracking-widest text-slate-500">
                  <Loader2 className="animate-spin text-blue-600" size={26} />
                  {modelPending ? 'Atualizando o modelo do certificado...' : 'Conferindo a emissão original...'}
                </div>
              ) : modelError ? (
                <div role="alert" className="flex min-h-80 flex-col items-center justify-center rounded-3xl border border-red-200 bg-red-50 p-8 text-center">
                  <h4 className="font-black uppercase text-red-800">Modelo do certificado indisponível</h4>
                  <p className="mt-2 max-w-lg text-sm font-semibold text-red-700">{modelError}</p>
                  <button type="button" onClick={() => void openPreview(preview)} className="mt-5 rounded-xl bg-red-700 px-5 py-3 text-[10px] font-black uppercase tracking-wider text-white">Tentar novamente</button>
                </div>
              ) : validationSnapshotUnavailable ? (
                <div className="flex min-h-80 flex-col items-center justify-center rounded-3xl border border-red-200 bg-red-50 p-8 text-center">
                  <h4 className="font-black uppercase text-red-800">Emissão não confirmada</h4>
                  <p className="mt-2 max-w-lg text-sm font-semibold text-red-700">
                    Não foi possível confirmar o QR e a validade registrados neste certificado. A impressão foi bloqueada para evitar uma segunda via divergente.
                  </p>
                  {previewHasValidationCode && (
                    <button
                      type="button"
                      onClick={() => void validationSnapshotQuery.refetch()}
                      className="mt-5 rounded-xl bg-red-700 px-5 py-3 text-[10px] font-black uppercase tracking-wider text-white"
                    >
                      Tentar novamente
                    </button>
                  )}
                </div>
              ) : (
                <div ref={certificatePrintRef} className={isLivreVectorPreview ? 'flex min-h-0 flex-1 flex-col' : undefined}>
                  {usesCertificatePdf ? <>{certificatePdf.source}<EadCertificatePdfView {...certificatePdf} fillAvailableSpace={isLivreVectorPreview} /></> : <CertificadoPreview
                    certificado={preview}
                    modelo={modelo}
                    showValidationQrCode={validationSnapshotQuery.data?.validationPublic === true}
                  />}
                </div>
              )}
            </div>
          </div>
        </div>
      )
  );

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="rounded-[2rem] bg-[#001a33] p-7 text-white shadow-xl">
        <div className="flex items-center gap-3">
          <div className="rounded-2xl bg-white/10 p-3"><Award size={26} /></div>
          <div>
            <h3 className="text-2xl font-black uppercase tracking-tight">Central de Certificados</h3>
            <p className="text-sm font-medium text-blue-200">Conclusões, registros, validação e segunda via em um só fluxo.</p>
          </div>
        </div>
      </div>

      <div data-secretaria-modes className="flex flex-wrap gap-2 rounded-2xl border border-slate-200 bg-white p-1.5">
        {MODALIDADES.map(tab => {
          const Icon = tab.icon;
          return (
            <button key={tab.id} aria-pressed={modalidade === tab.id} onClick={() => setModalidade(tab.id)}
              className={`flex items-center gap-2 rounded-xl px-4 py-3 text-xs font-black uppercase tracking-wider transition-all ${modalidade === tab.id ? 'bg-[#001a33] text-white shadow-md' : 'text-slate-500 hover:bg-slate-50'}`}>
              <Icon size={15} /> {tab.label}
            </button>
          );
        })}
      </div>

      {modalidade === 'EAD' && (
        <p className="rounded-2xl border border-blue-100 bg-blue-50 px-5 py-4 text-sm font-semibold text-blue-800">
          Certificados EAD são liberados automaticamente após a conclusão aprovada do curso.
          {' '}Os registros pendentes continuam disponíveis para acompanhamento.
        </p>
      )}

      <div data-secretaria-modes className="flex gap-2">
        {(['PENDENTE', 'FINALIZADO'] as CertificadoStatus[]).map(value => (
          <button key={value} aria-pressed={status === value} onClick={() => setStatus(value)}
            className={`rounded-xl px-5 py-2.5 text-xs font-black uppercase tracking-wider ${status === value ? 'bg-blue-600 text-white' : 'border border-slate-200 bg-white text-slate-500'}`}>
            {value === 'PENDENTE' ? 'Pendentes' : 'Finalizados'}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-4 md:grid-cols-[1fr_auto_auto_auto]">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Buscar aluno ou CPF..." className="w-full rounded-xl border border-slate-200 bg-slate-50 py-3 pl-10 pr-3 text-sm font-semibold outline-none focus:border-blue-500" />
        </div>
        <InstitutionalSelect ariaLabel="Turma dos certificados" value={turmaId} onValueChange={setTurmaId}
          options={[{ value: 'todos', label: 'Todas as turmas' }, ...turmas.map((turma) => ({ value: turma.id, label: turma.nome }))]} className="md:min-w-[180px]" />
        <InstitutionalSelect ariaLabel="Agrupamento dos certificados" value={groupBy} onValueChange={(value) => setGroupBy(value as typeof groupBy)}
          options={[{ value: 'turma', label: 'Agrupar por turma' }, { value: 'polo', label: 'Agrupar por polo' }, { value: 'nenhum', label: 'Sem agrupamento' }]} className="md:min-w-[180px]" />
        <button onClick={() => void reload()} className="flex items-center justify-center gap-2 rounded-xl bg-[#001a33] px-5 py-3 text-xs font-black uppercase text-white">
          <Filter size={14} /> Filtrar
        </button>
      </div>

      {loading ? (
        <div className="py-20 text-center"><Loader2 className="mx-auto animate-spin text-blue-600" size={34} /></div>
      ) : hasLoadError ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-sm font-bold text-red-700">
          <span>Não foi possível carregar os certificados. Tente novamente.</span>
          <button onClick={() => void reload()} className="rounded-xl bg-red-700 px-4 py-2 text-[10px] font-black uppercase text-white">
            Tentar novamente
          </button>
        </div>
      ) : Object.keys(grouped).length === 0 ? (
        <div className="rounded-3xl border border-dashed border-slate-300 bg-white py-20 text-center text-sm font-bold text-slate-400">Nenhum certificado encontrado.</div>
      ) : groupedEntries.map(([group, rows]) => (
        <section key={group} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-5 py-3">
            <h4 className="font-black uppercase tracking-wider text-[#001a33]">{group}</h4>
            <span className="rounded-full bg-blue-100 px-2.5 py-1 text-[10px] font-black text-blue-700">{rows.length}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left">
              <thead className="text-[9px] font-black uppercase tracking-wider text-slate-400">
                <tr>
                  <th scope="col" className="p-4">Aluno</th>
                  <th scope="col">{isEad ? 'Matrícula' : 'Inscrição'}</th>
                  <th scope="col">{isEad ? 'Fim previsto' : 'Conclusão'}</th>
                  <th scope="col">Nota</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="p-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(item => {
                  const period = isEad ? getEadScheduledPeriod(item.data_inscricao) : null;
                  return (
                    <tr key={item.id} className="text-xs text-slate-600 hover:bg-slate-50/60">
                      <td className="p-4">
                        <b className="block text-[#001a33]">{item.aluno.nome}</b>
                        <span>{formatCpfCnpj(item.aluno.cpf_cnpj)}</span>
                      </td>
                      <td>{isEad ? period?.enrollmentDate ?? '—' : formatDate(item.data_inscricao)}</td>
                      <td>{isEad ? period?.scheduledEndDate ?? '—' : formatDate(item.data_conclusao)}</td>
                      <td className="font-black">{item.nota_final !== null ? item.nota_final.toFixed(1) : '—'}</td>
                      <td><span className={`rounded-full px-2 py-1 text-[9px] font-black ${item.status === 'FINALIZADO' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>{item.status}</span></td>
                      <td className="p-4 text-right">
                        <div className="inline-flex gap-2">
                          {item.status === 'PENDENTE' && item.modalidade !== 'EAD' && <button onClick={() => openIssue(item)} className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-[10px] font-black uppercase text-white"><Settings2 size={13} /> Preparar</button>}
                          {item.status === 'PENDENTE' && item.modalidade === 'EAD' && <span className="px-3 py-2 text-[10px] font-bold text-slate-500">Aguardando liberação automática</span>}
                          {item.status === 'FINALIZADO' && <button onClick={() => void openPreview(item)} className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:text-blue-600" title="Pré-visualizar"><Eye size={15} /></button>}
                          {item.status === 'FINALIZADO' && <button onClick={() => void openPreview(item)} className="flex items-center gap-1.5 rounded-lg bg-[#001a33] px-3 py-2 text-[10px] font-black uppercase text-white"><Printer size={13} /> 2ª Via</button>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      {selected && selected.modalidade !== 'EAD' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-[2rem] bg-white p-7 shadow-2xl">
            <div className="mb-6 flex justify-between"><div><h4 className="text-xl font-black uppercase text-[#001a33]">Preparar Certificado</h4><p className="text-sm text-slate-500">{selected.aluno.nome} · {selected.curso.nome}</p></div><button onClick={() => setSelected(null)}><X /></button></div>
            <div className="space-y-5">
              {selected.modalidade === 'TECNICO' && (
                <div><h5 className="mb-3 text-xs font-black uppercase tracking-wider text-blue-700">Ensino Médio</h5><div className="grid gap-3 md:grid-cols-2">
                  <input value={form.ensinoMedioEstabelecimento} onChange={e => setForm({...form, ensinoMedioEstabelecimento:e.target.value})} placeholder="Estabelecimento" className="rounded-xl border p-3 text-sm" />
                  <input value={form.ensinoMedioLocalidadeUf} onChange={e => setForm({...form, ensinoMedioLocalidadeUf:e.target.value})} placeholder="Localidade / UF" className="rounded-xl border p-3 text-sm" />
                  <input value={form.ensinoMedioAnoConclusao} onChange={e => setForm({...form, ensinoMedioAnoConclusao:e.target.value})} placeholder="Ano de conclusão" className="rounded-xl border p-3 text-sm" />
                </div></div>
              )}
              {selected.modalidade === 'TECNICO' && (
                <div><h5 className="mb-3 text-xs font-black uppercase tracking-wider text-blue-700">Registro do verso</h5><div className="grid gap-3 md:grid-cols-2">
                  <input value={form.certificadoNumero} onChange={e => setForm({...form, certificadoNumero:e.target.value})} placeholder="Certificado expedido Nº" className="rounded-xl border p-3 text-sm" />
                  <input value={form.paginaLivro} onChange={e => setForm({...form, paginaLivro:e.target.value})} placeholder="Página" className="rounded-xl border p-3 text-sm" />
                  <input value={form.livroRegistro} onChange={e => setForm({...form, livroRegistro:e.target.value})} placeholder="Livro" className="rounded-xl border p-3 text-sm" />
                  {selected.modalidade === 'TECNICO' && <input value={form.validacaoSistec} onChange={e => setForm({...form, validacaoSistec:e.target.value})} placeholder="Validação do SISTEC" className="rounded-xl border p-3 text-sm" />}
                </div></div>
              )}
            </div>
            <div className="mt-7 flex justify-end gap-2"><button onClick={() => setSelected(null)} className="rounded-xl border px-5 py-3 text-xs font-black uppercase">Cancelar</button><button onClick={() => void handleIssue()} disabled={finalizarMutation.isPending} className="flex items-center gap-2 rounded-xl bg-blue-600 px-6 py-3 text-xs font-black uppercase text-white disabled:opacity-50">{finalizarMutation.isPending ? <Loader2 className="animate-spin" size={15}/> : <CheckCircle2 size={15}/>} Emitir certificado</button></div>
          </div>
        </div>
      )}

      {previewContent && usesCertificatePdf ? (
        <EadCertificatePreviewPortal
          onClose={closePreview}
          label={isLivreVectorPreview ? 'Certificado de Curso Livre' : 'Certificado EAD'}
        >
          {previewContent}
        </EadCertificatePreviewPortal>
      ) : previewContent}
    </div>
  );
};

export default SecretariaCertificadosPage;
