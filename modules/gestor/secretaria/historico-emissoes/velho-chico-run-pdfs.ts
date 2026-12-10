import { supabase } from '../../../../lib/supabase';
import { assertPdfBlobReady } from '../shared/pdf-blob-print';
import { assertCertificateAlignedWithEmission, normalizeDocumentValidationCode } from './certificate-emission-contract';
import type { EmissionLog, PreviewResources } from './historico-emissoes.types';

export const VELHO_CHICO_RUN_POLO_ID = 'ff20c5e3-c816-4ee6-b9e9-e731135c9a07';
const VELHO_CHICO_RUN_TURMA_ID = '9fbba3d0-1e2b-4df9-a4de-4cf85502a00b';
const BUCKET = 'velho-chico-run-certificates';

type PendingPdf = { code: string; object_name: string };
export type RacePdfProgress = { total: number; prepared: number; alreadyStored: number; failed: number };

type MaterializationDependencies = {
  signal: AbortSignal;
  loadEmission: (code: string) => Promise<EmissionLog>;
  loadPreview: (emission: EmissionLog) => Promise<PreviewResources>;
  buildPdf: (emission: EmissionLog, preview: PreviewResources) => Promise<Blob>;
  upload: (objectName: string, blob: Blob) => Promise<'stored' | 'existing'>;
  onProgress: (progress: RacePdfProgress) => void;
};

const isPendingPdf = (entry: unknown): entry is PendingPdf => {
  if (!entry || typeof entry !== 'object') return false;
  const { code, object_name: objectName } = entry as Partial<PendingPdf>;
  return typeof code === 'string' && /^[A-Z0-9-]+$/.test(code)
    && typeof objectName === 'string' && /^[a-z0-9/_-]+\.pdf$/i.test(objectName);
};

export const listPendingRacePdfs = async (signal: AbortSignal): Promise<PendingPdf[]> => {
  const { data, error } = await supabase.rpc('list_velho_chico_run_certificates_to_publish').abortSignal(signal);
  if (error) throw error;
  if (!Array.isArray(data) || !data.every(isPendingPdf)) {
    throw new Error('A lista de certificados pendentes do evento está indisponível.');
  }
  return data;
};

export const storeRacePdf: MaterializationDependencies['upload'] = async (objectName, blob) => {
  const { error } = await supabase.storage.from(BUCKET).upload(objectName, blob, {
    contentType: 'application/pdf',
    cacheControl: '0',
    upsert: false,
  });
  if (error?.status === 409 || error?.statusCode === 'Duplicate' || error?.statusCode === 'ResourceAlreadyExists') {
    return 'existing';
  }
  if (error) throw error;
  return 'stored';
};

export async function materializeRacePdfs(items: readonly PendingPdf[], deps: MaterializationDependencies) {
  const { signal } = deps;
  const progress: RacePdfProgress = { total: items.length, prepared: 0, alreadyStored: 0, failed: 0 };
  deps.onProgress({ ...progress });

  for (const item of items) {
    signal.throwIfAborted();
    try {
      const emission = await deps.loadEmission(item.code);
      signal.throwIfAborted();
      if (normalizeDocumentValidationCode(emission.codigo) !== item.code
        || emission.documento !== 'certificado_livre' || emission.status !== 'ATIVO'
        || emission.polo_id !== VELHO_CHICO_RUN_POLO_ID || emission.dados_emissao?.livreCurriculum == null) {
        throw new Error('O documento não corresponde ao certificado ativo do evento.');
      }

      const preview = await deps.loadPreview(emission);
      signal.throwIfAborted();
      const { certificate, template } = preview;
      if (!template || !certificate || certificate.status !== 'FINALIZADO'
        || certificate.modalidade !== 'LIVRE' || certificate.turma_id !== VELHO_CHICO_RUN_TURMA_ID
        || certificate.polo_id !== VELHO_CHICO_RUN_POLO_ID || certificate.matricula_id !== emission.matricula_id
        || certificate.aluno_id !== emission.aluno_id) {
        throw new Error('Os dados oficiais do certificado do evento estão indisponíveis.');
      }
      assertCertificateAlignedWithEmission(certificate, emission);

      const blob = await deps.buildPdf(emission, preview);
      assertPdfBlobReady(blob);
      signal.throwIfAborted();
      const result = await deps.upload(item.object_name, blob);
      if (result === 'existing') progress.alreadyStored += 1;
      else progress.prepared += 1;
    } catch {
      signal.throwIfAborted();
      progress.failed += 1;
    }
    signal.throwIfAborted();
    deps.onProgress({ ...progress });
  }
}
