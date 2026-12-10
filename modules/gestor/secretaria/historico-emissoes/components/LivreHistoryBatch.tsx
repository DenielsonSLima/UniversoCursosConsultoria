import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Files, Loader2 } from 'lucide-react';
import { waitForDocumentAssets } from '../../../../shared/qrcode/document-assets';
import { getSecretariaErrorMessage } from '../../shared/secretaria-error';
import type { EmissionLog, PreviewResources } from '../historico-emissoes.types';
import {
  canReissueLivreInBatch,
  createLivreBatchRequest,
  loadLivreBatchSelection,
  mergeLivreReissuePdfs,
  runLivreReissues,
  type ReissueDependencies,
} from '../livre-batch-reissue';
import {
  getEmissionRenderKey,
  waitForCanonicalEmissionRender,
} from '../reissue-flow';
import {
  listPendingRacePdfs,
  materializeRacePdfs,
  storeRacePdf,
  VELHO_CHICO_RUN_POLO_ID,
  type RacePdfProgress,
} from '../velho-chico-run-pdfs';
import EmissionDocumentPages from './EmissionDocumentPages';
import EmissionsTable from './EmissionsTable';
import LivreBatchDialog from './LivreBatchDialog';

type Props = {
  tableProps: Omit<React.ComponentProps<typeof EmissionsTable>, 'batchSelection'>;
  poloId: string;
  userId?: string | null;
  ready: boolean;
  loadPage: Parameters<typeof loadLivreBatchSelection>[0];
  createPdf: (emission: EmissionLog, preview: PreviewResources, getContainer: () => HTMLDivElement) => Promise<Blob>;
  services: Pick<ReissueDependencies, 'prepare' | 'loadEmission' | 'loadPreview' | 'confirm'> & {
    createKey: () => string;
  };
  onHistoryChanged: () => void;
};

type RenderTarget = { emission: EmissionLog; preview: PreviewResources };
type Batch = {
  items: readonly EmissionLog[];
  completed: Map<string, Blob>;
  failed: Map<string, { name: string; message: string }>;
};

const buttonClass = 'rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
const studentName = (item: EmissionLog) => item.dados_emissao?.studentName || item.aluno?.nome || 'Estudante';

export default function LivreHistoryBatch({ tableProps, poloId, userId, ready, loadPage, createPdf, services, onHistoryChanged }: Props) {
  const [selected, setSelected] = useState<ReadonlyMap<string, EmissionLog>>(new Map());
  const [selectingAll, setSelectingAll] = useState(false);
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [renderTarget, setRenderTarget] = useState<RenderTarget | null>(null);
  const [batch, setBatch] = useState<Batch | null>(null);
  const [busy, setBusy] = useState(false);
  const [processed, setProcessed] = useState(0);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [racePendingCount, setRacePendingCount] = useState(0);
  const [raceProgress, setRaceProgress] = useState<RacePdfProgress | null>(null);
  const [racePublishing, setRacePublishing] = useState(false);
  const [raceError, setRaceError] = useState<string | null>(null);
  const renderRef = useRef<HTMLDivElement>(null);
  const active = useRef<AbortController | null>(null);
  const reissueKeys = useRef(new Map<string, string>());

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (poloId !== VELHO_CHICO_RUN_POLO_ID || !userId) return;
    const controller = new AbortController();
    void listPendingRacePdfs(controller.signal).then(items => {
      if (!controller.signal.aborted) setRacePendingCount(items.length);
    }).catch(() => {
      if (!controller.signal.aborted) setRacePendingCount(0);
    });
    return () => controller.abort();
  }, [poloId, userId]);

  const eligibleOnPage = tableProps.emissions.filter(item => canReissueLivreInBatch(item, poloId));
  const selectableIds = new Set(eligibleOnPage.map(item => item.id));
  const selectionDisabled = !ready || selectingAll || batch !== null || racePublishing;
  const toggleSelection = (items: readonly EmissionLog[]) => {
    if (selectionDisabled || active.current || !items.length) return;
    setSelectionError(null);
    setSelected(current => {
      const next = new Map(current);
      const clearThese = items.every(item => next.has(item.id));
      for (const item of items) {
        if (clearThese) next.delete(item.id);
        else next.set(item.id, item);
      }
      return next;
    });
  };

  const selectAll = async () => {
    if (selectionDisabled || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setSelectingAll(true);
    setSelectionError(null);
    try {
      const items = await loadLivreBatchSelection(loadPage, poloId, controller.signal);
      if (!controller.signal.aborted) setSelected(new Map(items.map(item => [item.id, item])));
    } catch (failure) {
      if (!controller.signal.aborted) setSelectionError(getSecretariaErrorMessage(failure));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setSelectingAll(false);
    }
  };

  const buildPdf = async (emission: EmissionLog, preview: PreviewResources) => {
    if (!preview.template || !preview.certificate) {
      throw new Error('O certificado finalizado e seu modelo oficial são obrigatórios.');
    }
    setRenderTarget({ emission, preview });
    try {
      const source = await waitForCanonicalEmissionRender(() => renderRef.current, getEmissionRenderKey(emission));
      await waitForDocumentAssets(source);
      return await createPdf(emission, preview, () => source);
    } finally {
      if (!active.current?.signal.aborted) setRenderTarget(null);
    }
  };

  const prepareRacePdfs = async () => {
    if (active.current || batch || !racePendingCount || poloId !== VELHO_CHICO_RUN_POLO_ID) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setRacePublishing(true);
    setRaceProgress(null);
    setRaceError(null);
    try {
      const items = await listPendingRacePdfs(signal);
      signal.throwIfAborted();
      setRacePendingCount(items.length);
      await materializeRacePdfs(items, {
        signal,
        loadEmission: services.loadEmission,
        loadPreview: services.loadPreview,
        buildPdf,
        upload: storeRacePdf,
        onProgress: setRaceProgress,
      });
      const pending = await listPendingRacePdfs(signal);
      if (!signal.aborted) setRacePendingCount(pending.length);
    } catch {
      if (!signal.aborted) setRaceError('Não foi possível concluir a preparação do lote. Você pode retomar os pendentes.');
    } finally {
      active.current = null;
      if (!signal.aborted) setRacePublishing(false);
    }
  };

  const run = async (job: Batch, pending: readonly EmissionLog[]) => {
    if (active.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setBatch(job);
    setBusy(true);
    setBlob(null);
    setError(null);
    setProcessed(job.items.length - pending.length);
    const initiallyProcessed = job.items.length - pending.length;
    try {
      await runLivreReissues(pending, {
        poloId,
        signal,
        getRequest: item => {
          let key = reissueKeys.current.get(item.id);
          if (!key) {
            key = services.createKey();
            reissueKeys.current.set(item.id, key);
          }
          return createLivreBatchRequest(item, userId, key);
        },
        prepare: services.prepare,
        loadEmission: services.loadEmission,
        loadPreview: services.loadPreview,
        buildPdf,
        confirm: services.confirm,
        onSuccess: (item, pdf) => {
          job.completed.set(item.id, pdf);
          job.failed.delete(item.id);
          reissueKeys.current.delete(item.id);
        },
        onFailure: (item, failure) => {
          if (typeof failure === 'object' && failure && 'code' in failure && failure.code === '40001') {
            reissueKeys.current.delete(item.id);
          }
          job.failed.set(item.id, { name: studentName(item), message: getSecretariaErrorMessage(failure) });
        },
        onProgress: count => setProcessed(initiallyProcessed + count),
      });
      signal.throwIfAborted();
      const documents = job.items.flatMap(item => {
        const pdf = job.completed.get(item.id);
        return pdf ? [pdf] : [];
      });
      if (documents.length) {
        const combined = await mergeLivreReissuePdfs(documents);
        if (!signal.aborted) setBlob(combined);
      }
    } catch (failure) {
      if (!signal.aborted) setError(getSecretariaErrorMessage(failure));
    } finally {
      active.current = null;
      if (!signal.aborted) {
        setBusy(false);
        if (pending.length) onHistoryChanged();
      }
    }
  };

  const start = () => {
    if (selectionDisabled || !selected.size || active.current) return;
    const items = [...selected.values()];
    void run({ items, completed: new Map(), failed: new Map() }, items);
  };

  const close = () => {
    if (active.current || !batch) return;
    setSelected(current => new Map([...current].filter(([id]) => !batch.completed.has(id))));
    setBatch(null);
    setBlob(null);
  };

  return (
    <div className="space-y-3">
      {poloId === VELHO_CHICO_RUN_POLO_ID && (racePendingCount > 0 || raceProgress || raceError) && (
        <section aria-label="Certificados da Velho Chico Run" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-800">Certificados da Velho Chico Run</p>
            <p className="text-xs text-slate-600" role="status">
              {racePublishing && !raceProgress ? 'Consultando certificados pendentes…'
                : racePublishing && raceProgress
                  ? `${raceProgress.prepared + raceProgress.alreadyStored + raceProgress.failed} de ${raceProgress.total} certificados processados.`
                  : `${racePendingCount} ${racePendingCount === 1 ? 'certificado pendente' : 'certificados pendentes'}.`}
            </p>
            {!racePublishing && raceProgress && raceProgress.total > 0 && (
              <p className="text-xs text-slate-600" role="status">
                {raceProgress.prepared} preparados · {raceProgress.alreadyStored} já disponíveis · {raceProgress.failed} com falha
              </p>
            )}
            {raceError && <p className="text-xs text-rose-800" role="alert">{raceError}</p>}
          </div>
          {racePendingCount > 0 && (
            <button type="button" className={buttonClass} disabled={selectionDisabled}
              onClick={() => void prepareRacePdfs()}>
              {racePublishing ? 'Preparando PDFs…' : 'Preparar PDFs da Velho Chico Run'}
            </button>
          )}
        </section>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5">
        <span className="text-xs font-semibold text-slate-700" aria-live="polite">
          {selected.size === 1 ? '1 certificado selecionado' : `${selected.size} certificados selecionados`}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {tableProps.totalRecords > tableProps.emissions.length && (
            <button type="button" disabled={selectionDisabled} onClick={() => void selectAll()} className={buttonClass}>
              {selectingAll ? 'Selecionando…' : 'Selecionar todos do filtro'}
            </button>
          )}
          {selected.size > 0 && (
            <button type="button" disabled={selectionDisabled} onClick={() => setSelected(new Map())} className={buttonClass}>
              Limpar seleção
            </button>
          )}
          <button
            type="button" onClick={start} disabled={selectionDisabled || !selected.size}
            className="inline-flex items-center gap-2 rounded-lg bg-[#001a33] px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
          >
            {selectingAll ? <Loader2 className="animate-spin" size={15} /> : <Files size={15} />}
            Emitir segundas vias em lote
          </button>
        </div>
      </div>
      {selectionError && <p role="alert" className="rounded-lg bg-rose-50 px-4 py-2 text-xs text-rose-800">{selectionError}</p>}
      <EmissionsTable
        {...tableProps}
        batchSelection={{
          selectedIds: new Set(selected.keys()),
          selectableIds,
          disabled: selectionDisabled,
          onToggle: item => toggleSelection([item]),
          onTogglePage: () => toggleSelection(eligibleOnPage),
        }}
      />
      {batch && (
        <LivreBatchDialog
          total={batch.items.length}
          processed={processed}
          confirmed={batch.completed.size}
          failures={[...batch.failed.values()]}
          busy={busy}
          blob={blob}
          error={error}
          onClose={close}
          onRetry={() => {
            const pending = batch.items.filter(item => !batch.completed.has(item.id));
            void run(batch, pending);
          }}
        />
      )}
      {renderTarget && createPortal((
        <div aria-hidden="true" className="pointer-events-none fixed -left-[20000px] top-0">
          <div
            ref={renderRef}
            key={getEmissionRenderKey(renderTarget.emission)}
            data-emission-render-key={getEmissionRenderKey(renderTarget.emission)}
          >
            <EmissionDocumentPages
              emission={renderTarget.emission}
              templateConfig={renderTarget.preview.template}
              certificatePreview={renderTarget.preview.certificate}
              watermark={renderTarget.preview.watermark}
              poloInfo={renderTarget.preview.polo}
              academicPreviewData={renderTarget.preview.academicData}
            />
          </div>
        </div>
      ), document.body)}
    </div>
  );
}
