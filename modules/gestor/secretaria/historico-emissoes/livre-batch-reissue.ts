import type {
  IssuedDocumentValidation,
  PreparedDocumentReissue,
  ReissueDocumentInput,
} from '../../../shared/document-validation/document-validation.types';
import { assertPdfBlobReady } from '../shared/pdf-blob-print';
import type { EmissionLog, PreviewResources } from './historico-emissoes.types';
import { applyPreparedReissue, assertEmissionAlignedWithIssue } from './reissue-flow';

export type ReissueDependencies = {
  poloId: string;
  signal: AbortSignal;
  getRequest: (item: EmissionLog) => ReissueDocumentInput;
  prepare: (request: ReissueDocumentInput) => Promise<PreparedDocumentReissue>;
  loadEmission: (code: string) => Promise<EmissionLog>;
  loadPreview: (emission: EmissionLog) => Promise<PreviewResources>;
  buildPdf: (emission: EmissionLog, preview: PreviewResources) => Promise<Blob>;
  confirm: (request: ReissueDocumentInput) => Promise<IssuedDocumentValidation>;
  onSuccess: (item: EmissionLog, blob: Blob) => void;
  onFailure: (item: EmissionLog, error: unknown) => void;
  onProgress: (processed: number) => void;
};

export const createLivreBatchRequest = (
  item: EmissionLog, userId: string | null | undefined, idempotencyKey: string,
): ReissueDocumentInput => ({
  type: 'certificado_livre',
  enrollmentId: item.matricula_id,
  referencePeriod: item.periodo_referencia || undefined,
  sourceReference: item.referencia_externa || undefined,
  issuedBy: userId,
  idempotencyKey,
});

export const canReissueLivreInBatch = (emission: EmissionLog, poloId: string) =>
  emission.documento === 'certificado_livre' && emission.status === 'ATIVO'
  && emission.polo_id === poloId && Boolean(emission.codigo?.trim() && emission.matricula_id);

const normalizedCode = (code: string) => code.trim().toUpperCase();
const sameExpiry = (left: string | null, right: string | null) =>
  left === right || Boolean(left && right && new Date(left).getTime() === new Date(right).getTime());

export async function loadLivreBatchSelection(
  loadPage: (page: number, pageSize: number) => Promise<{ emissions: EmissionLog[]; total: number }>,
  poloId: string,
  signal: AbortSignal,
): Promise<EmissionLog[]> {
  signal.throwIfAborted();
  const pageSize = 100;
  const firstPage = await loadPage(1, pageSize);
  const items = new Map<string, EmissionLog>();
  const collect = (page: typeof firstPage) => {
    if (page.total !== firstPage.total) throw new Error('O resultado mudou durante a seleção. Selecione novamente.');
    page.emissions.forEach(item => items.set(item.id, item));
  };
  signal.throwIfAborted();
  collect(firstPage);
  for (let page = 2; page <= Math.ceil(firstPage.total / pageSize); page += 1) {
    const nextPage = await loadPage(page, pageSize);
    signal.throwIfAborted();
    collect(nextPage);
  }
  if (items.size !== firstPage.total) throw new Error('O resultado mudou durante a seleção. Selecione novamente.');
  return [...items.values()].filter(item => canReissueLivreInBatch(item, poloId));
}

export async function runLivreReissues(items: readonly EmissionLog[], deps: ReissueDependencies) {
  const { signal } = deps;
  const { PDFDocument } = await import('pdf-lib');
  for (const [index, selected] of items.entries()) {
    if (signal.aborted) return;
    try {
      if (!canReissueLivreInBatch(selected, deps.poloId)) {
        throw new Error('A emissão selecionada está indisponível neste polo.');
      }
      const request = deps.getRequest(selected);
      const prepared = await deps.prepare(request);
      signal.throwIfAborted();
      if (prepared.type !== 'certificado_livre' || normalizedCode(prepared.code) !== normalizedCode(selected.codigo)) {
        throw new Error('O certificado selecionado mudou. Consulte o registro atual no Histórico.');
      }

      const current = await deps.loadEmission(prepared.code);
      signal.throwIfAborted();
      if (!canReissueLivreInBatch(current, deps.poloId) || current.id !== selected.id
        || current.aluno_id !== selected.aluno_id || current.matricula_id !== selected.matricula_id
        || normalizedCode(current.codigo) !== normalizedCode(selected.codigo)) {
        throw new Error('A emissão atual diverge do certificado selecionado.');
      }
      const emission = applyPreparedReissue(current, prepared);
      const preview = await deps.loadPreview(emission);
      signal.throwIfAborted();
      const blob = await deps.buildPdf(emission, preview);
      assertPdfBlobReady(blob);
      const pdf = await PDFDocument.load(await blob.arrayBuffer());
      if (!pdf.getPageCount()) throw new Error('O certificado ficou sem páginas.');

      signal.throwIfAborted();
      const issued = await deps.confirm(request);
      assertEmissionAlignedWithIssue(emission, issued);
      if (issued.validationPublic !== prepared.validationPublic || !sameExpiry(issued.expiresAt, prepared.expiresAt)) {
        throw new Error('A validade da segunda via divergiu do PDF preparado.');
      }
      if (!signal.aborted) deps.onSuccess(selected, blob);
    } catch (error) {
      if (signal.aborted) return;
      deps.onFailure(selected, error);
    }
    if (signal.aborted) return;
    deps.onProgress(index + 1);
  }
}

export async function mergeLivreReissuePdfs(blobs: readonly Blob[]): Promise<Blob> {
  if (!blobs.length) throw new Error('Nenhum certificado foi preparado para o PDF do lote.');
  if (blobs.length === 1) return blobs[0];
  const { PDFDocument } = await import('pdf-lib');
  const combined = await PDFDocument.create();
  combined.setTitle('Segundas vias de certificados de Curso Livre');
  for (const blob of blobs) {
    const source = await PDFDocument.load(await blob.arrayBuffer());
    const pages = await combined.copyPages(source, source.getPageIndices());
    pages.forEach(page => combined.addPage(page));
  }
  const bytes = await combined.save();
  return new Blob([new Uint8Array(bytes).buffer], { type: 'application/pdf' });
}
