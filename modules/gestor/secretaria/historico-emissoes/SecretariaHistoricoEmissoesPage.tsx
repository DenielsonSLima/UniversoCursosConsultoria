import React, { useEffect, useRef, useState } from 'react';
import { getSecretariaContext } from '../shared/secretaria-documentos.service';
import {
  createDocumentReissueKey,
  documentValidationService,
} from '../../../shared/document-validation/document-validation.service';
import ToastNotification, { useToast } from '../../components/ToastNotification';
import EmissionsToolbar from './components/EmissionsToolbar';
import EmissionsTable from './components/EmissionsTable';
import LivreHistoryBatch from './components/LivreHistoryBatch';
import ReprintModal from './components/ReprintModal';
import { isOfficialVectorDocument } from './historico-emissoes.constants';
import { historicoEmissoesService } from './historico-emissoes.service';
import {
  downloadEmissionPdf,
  saveEmissionPdfBlob,
} from './preview-utils';
import { createBrowserEmissionDocumentsPdf as createEmissionDocumentsPdf } from './emission-browser-pdf';
import type {
  AcademicPreviewData,
  EmissionLog,
  PreviewResources,
} from './historico-emissoes.types';
import type { CertificadoAcademico } from '../certificados/certificados.types';
import { waitForDocumentAssets } from '../../../shared/qrcode/document-assets';
import {
  applyPreparedReissue,
  assertEmissionAlignedWithIssue,
  getEmissionRenderKey,
  waitForCanonicalEmissionRender,
} from './reissue-flow';
import { printPdfBlob } from '../shared/pdf-blob-print';
import { createContractHistoryPdf, type VectorPreviewPdf } from './contract-history-pdf';
import { isEadCertificateEmission, prepareEadHistoryPdf } from './ead-history-pdf';
import { useReissueSession } from './useReissueSession';
import { prepareHistoryVectorPreview } from './history-vector-preview';
import { useEmissionsListing } from './useEmissionsListing';

const isContractDocument = (documento: string) => documento === 'contrato_aluno';
const usesCertificatePdf = (emission: EmissionLog | null) => (
  isEadCertificateEmission(emission)
  || (emission?.documento === 'certificado_livre' && emission.dados_emissao?.livreCurriculum != null)
);
const getEmissionPreviewKey = (emission: EmissionLog) => (
  `${emission.documento}:${emission.codigo || emission.id}`
);


const SecretariaHistoricoEmissoesPage: React.FC = () => {
  const context = getSecretariaContext();
  const { toasts, removeToast, toast } = useToast();
  const printContentRef = useRef<HTMLDivElement>(null);
  const reissueSession = useReissueSession(context.userId);
  const vectorPreviewPdfRef = useRef<VectorPreviewPdf | null>(null);
  const previewLoadTokenRef = useRef(0);

  const listing = useEmissionsListing(context.poloId, (error) => {
    toast.error('Erro ao carregar histórico', error.message);
  });
  const { setReloadVersion } = listing;

  const [selectedEmission, setSelectedEmission] = useState<EmissionLog | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [isReissuing, setIsReissuing] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [templateConfig, setTemplateConfig] = useState<any>(null);
  const [certificatePreview, setCertificatePreview] = useState<CertificadoAcademico | null>(null);
  const [watermark, setWatermark] = useState<any>(null);
  const [poloInfo, setPoloInfo] = useState<any>(null);
  const [academicPreviewData, setAcademicPreviewData] = useState<AcademicPreviewData | null>(null);
  const [vectorPreviewPdf, setVectorPreviewPdf] = useState<VectorPreviewPdf | null>(null);

  const replaceVectorPreviewPdf = (blob: Blob | null, emissionKey = '') => {
    if (vectorPreviewPdfRef.current) {
      URL.revokeObjectURL(vectorPreviewPdfRef.current.url);
    }
    const next = blob
      ? { blob, url: URL.createObjectURL(blob), emissionKey }
      : null;
    vectorPreviewPdfRef.current = next;
    setVectorPreviewPdf(next);
  };

  useEffect(() => () => {
    previewLoadTokenRef.current += 1;
    if (vectorPreviewPdfRef.current) {
      URL.revokeObjectURL(vectorPreviewPdfRef.current.url);
      vectorPreviewPdfRef.current = null;
    }
  }, []);

  const clearPreview = () => {
    if (reissueSession.operation.current) return;
    previewLoadTokenRef.current += 1;
    setIsPreviewOpen(false);
    setIsLoadingPreview(false);
    setSelectedEmission(null);
    setTemplateConfig(null);
    setCertificatePreview(null);
    setAcademicPreviewData(null);
    setPreviewError(null);
    setWatermark(null);
    setPoloInfo(null);
    replaceVectorPreviewPdf(null);
  };

  const applyPreview = (resources: PreviewResources) => {
    setTemplateConfig(resources.template);
    setCertificatePreview(resources.certificate);
    setAcademicPreviewData(resources.academicData);
    setWatermark(resources.watermark);
    setPoloInfo(resources.polo);
  };

  const handleOpenPreview = async (emission: EmissionLog) => {
    const loadToken = previewLoadTokenRef.current + 1;
    previewLoadTokenRef.current = loadToken;
    const emissionKey = getEmissionPreviewKey(emission);
    setSelectedEmission(emission);
    setIsPreviewOpen(true);
    setIsLoadingPreview(true);
    setTemplateConfig(null);
    setCertificatePreview(null);
    setAcademicPreviewData(null);
    setPreviewError(null);
    replaceVectorPreviewPdf(null);
    try {
      const resources = isContractDocument(emission.documento)
        ? {
            template: null,
            certificate: null,
            academicData: null,
            watermark: null,
            polo: null,
          }
        : await historicoEmissoesService.loadPreview(emission, context.poloId);
      if (previewLoadTokenRef.current !== loadToken) return;
      applyPreview(resources);
      if (usesCertificatePdf(emission)) {
        const pdf = await prepareEadHistoryPdf(emission, resources, () => printContentRef.current, null);
        if (previewLoadTokenRef.current !== loadToken) return;
        replaceVectorPreviewPdf(pdf.blob, pdf.emissionKey);
      } else if (isContractDocument(emission.documento)) {
        const pdf = await createContractHistoryPdf(emission);
        if (previewLoadTokenRef.current !== loadToken) return;
        replaceVectorPreviewPdf(pdf.blob, emissionKey);
      } else if (isOfficialVectorDocument(emission.documento)) {
        const pdf = await prepareHistoryVectorPreview(emission, resources, null, createEmissionDocumentsPdf);
        if (previewLoadTokenRef.current !== loadToken) return;
        replaceVectorPreviewPdf(pdf.blob, pdf.emissionKey);
      }
    } catch (error) {
      if (previewLoadTokenRef.current !== loadToken) return;
      console.error('Erro ao carregar templates para segunda via:', error);
      setPreviewError(error instanceof Error ? error.message : 'Não foi possível carregar o documento.');
      toast.error('Erro ao carregar modelo', 'Não foi possível abrir o modelo oficial deste documento.');
    } finally {
      if (previewLoadTokenRef.current === loadToken) {
        setIsLoadingPreview(false);
      }
    }
  };

  const prepareReissueOutput = async (emission: EmissionLog) => {
    setIsLoadingPreview(true);
    setPreviewError(null);
    try {
      const prepared = await documentValidationService.prepareReissue(
        reissueSession.getRequest(emission),
      );
      const canonicalEmission =
        await historicoEmissoesService.loadEmissionByCode(prepared.code);
      const preparedEmission = applyPreparedReissue(canonicalEmission, prepared);
      const resources = isContractDocument(preparedEmission.documento)
        ? {
            template: null,
            certificate: null,
            academicData: null,
            watermark: null,
            polo: null,
          }
        : await historicoEmissoesService.loadPreviewFresh(
            preparedEmission,
            context.poloId,
          );

      setSelectedEmission(preparedEmission);
      applyPreview(resources);
      if (usesCertificatePdf(preparedEmission)) {
        const pdf = await prepareEadHistoryPdf(
          preparedEmission, resources, () => printContentRef.current, vectorPreviewPdfRef.current,
        );
        if (vectorPreviewPdfRef.current?.blob !== pdf.blob) replaceVectorPreviewPdf(pdf.blob, pdf.emissionKey);
        setIsLoadingPreview(false);
        return { canonicalEmission: preparedEmission, container: null, pdfBlob: pdf.blob };
      }
      if (isContractDocument(preparedEmission.documento)) {
        const preparedEmissionKey = getEmissionPreviewKey(preparedEmission);
        const previewBlob = vectorPreviewPdfRef.current?.emissionKey === preparedEmissionKey
          ? vectorPreviewPdfRef.current.blob
          : null;
        const pdfBlob = previewBlob
          || (await createContractHistoryPdf(preparedEmission)).blob;
        if (!previewBlob) replaceVectorPreviewPdf(pdfBlob, preparedEmissionKey);
        setIsLoadingPreview(false);
        return {
          canonicalEmission: preparedEmission,
          container: null,
          pdfBlob,
        };
      }
      if (isOfficialVectorDocument(preparedEmission.documento)) {
        const pdf = await prepareHistoryVectorPreview(
          preparedEmission, resources, vectorPreviewPdfRef.current, createEmissionDocumentsPdf,
        );
        if (vectorPreviewPdfRef.current?.blob !== pdf.blob) replaceVectorPreviewPdf(pdf.blob, pdf.emissionKey);
        setIsLoadingPreview(false);
        return {
          canonicalEmission: preparedEmission,
          container: null,
          pdfBlob: pdf.blob,
        };
      }

      setIsLoadingPreview(false);
      const container = await waitForCanonicalEmissionRender(
        () => printContentRef.current,
        getEmissionRenderKey(preparedEmission),
      );
      await waitForDocumentAssets(container);
      const pdfBlob = await downloadEmissionPdf(
        container,
        canonicalEmission,
        '2-via',
        undefined,
        undefined,
        false,
      );
      if (!pdfBlob) {
        throw new Error('A captura de segurança da segunda via não foi concluída.');
      }
      return { canonicalEmission: preparedEmission, container, pdfBlob };
    } catch (error) {
      if (
        usesCertificatePdf(emission)
        || isContractDocument(emission.documento)
        || isOfficialVectorDocument(emission.documento)
      ) {
        replaceVectorPreviewPdf(null);
      }
      setIsLoadingPreview(false);
      setPreviewError(
        error instanceof Error
          ? error.message
          : 'Não foi possível preparar a segunda via sem alterar o registro.',
      );
      throw error;
    }
  };

  const confirmCanonicalReissue = async (emission: EmissionLog) => {
    const issued = await documentValidationService.reissue(
      reissueSession.getRequest(emission),
    );
    assertEmissionAlignedWithIssue(emission, issued);
    setReloadVersion((version) => version + 1);
    return issued;
  };

  const handlePrint = async () => {
    const isVectorPdf = Boolean(
      selectedEmission && (
        usesCertificatePdf(selectedEmission)
        || isContractDocument(selectedEmission.documento)
        || isOfficialVectorDocument(selectedEmission.documento)
      )
    );
    if (
      !selectedEmission
      || (!isVectorPdf && !printContentRef.current)
      || previewError
      || !reissueSession.begin()
    ) return;
    setIsReissuing(true);
    try {
      const { canonicalEmission, pdfBlob } = await prepareReissueOutput(selectedEmission);
      await confirmCanonicalReissue(canonicalEmission);
      if (isVectorPdf) {
        await printPdfBlob(pdfBlob, { title: `${canonicalEmission.documento} - segunda via` });
      } else {
        window.print();
      }
      reissueSession.finish();
    } catch (error) {
      reissueSession.discardStale(error);
      console.error('Erro ao preparar segunda via:', error);
      toast.error(
        'Erro ao preparar impressão',
        error instanceof Error
          ? error.message
          : 'Não foi possível preparar a segunda via para impressão.',
      );
    } finally {
      setIsReissuing(false);
      reissueSession.end();
    }
  };

  const handleDownload = async () => {
    const isVectorPdf = Boolean(
      selectedEmission && (
        usesCertificatePdf(selectedEmission)
        || isContractDocument(selectedEmission.documento)
        || isOfficialVectorDocument(selectedEmission.documento)
      )
    );
    if (
      !selectedEmission
      || (!isVectorPdf && !printContentRef.current)
      || previewError
      || !reissueSession.begin()
    ) return;
    setIsDownloading(true);
    try {
      const { canonicalEmission, pdfBlob } =
        await prepareReissueOutput(selectedEmission);
      await confirmCanonicalReissue(canonicalEmission);
      saveEmissionPdfBlob(pdfBlob, canonicalEmission);
      reissueSession.finish();
    } catch (error) {
      reissueSession.discardStale(error);
      console.error('Erro ao gerar PDF da segunda via:', error);
      toast.error('Erro ao Processar', 'Erro ao processar o PDF.');
    } finally {
      setIsDownloading(false);
      reissueSession.end();
    }
  };

  return (
    <div className="space-y-6 text-xs font-sans animate-fadeIn">
      <EmissionsToolbar {...listing.toolbarProps} />
      {listing.error && <p role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-800">{listing.error}</p>}
      {listing.toolbarProps.activeTab === 'certificado_livre' ? (
        <div key={JSON.stringify([context.userId, listing.batchScope])}>
          <LivreHistoryBatch
            tableProps={{ ...listing.tableProps, onOpenPreview: handleOpenPreview }}
            poloId={context.poloId}
            userId={context.userId}
            ready={listing.batchReady}
            loadPage={listing.loadBatchPage}
            createPdf={async (emission, preview, getContainer) => {
              const { blob } = await prepareEadHistoryPdf(emission, preview, getContainer, null);
              return blob;
            }}
            services={{
              createKey: createDocumentReissueKey,
              prepare: documentValidationService.prepareReissue,
              loadEmission: historicoEmissoesService.loadEmissionByCode,
              loadPreview: emission => historicoEmissoesService.loadPreview(emission, context.poloId),
              confirm: documentValidationService.reissue,
            }}
            onHistoryChanged={() => setReloadVersion(version => version + 1)}
          />
        </div>
      ) : (
        <EmissionsTable {...listing.tableProps} onOpenPreview={handleOpenPreview} />
      )}
      {isPreviewOpen && selectedEmission && (
        <ReprintModal
          emission={selectedEmission}
          templateConfig={templateConfig}
          certificatePreview={certificatePreview}
          watermark={watermark}
          poloInfo={poloInfo}
          academicPreviewData={academicPreviewData}
          pdfUrl={(
            usesCertificatePdf(selectedEmission)
            || isContractDocument(selectedEmission.documento)
            || isOfficialVectorDocument(selectedEmission.documento)
          )
            ? vectorPreviewPdf?.url || null
            : null}
          error={previewError}
          isLoading={isLoadingPreview}
          isDownloading={isDownloading}
          isReissuing={isReissuing}
          fullscreenViewer
          certificatePdfSource={usesCertificatePdf(selectedEmission)}
          printContentRef={printContentRef}
          onIdentityUpdated={async (updated) => {
            setReloadVersion((version) => version + 1);
            await handleOpenPreview(updated);
          }}
          onClose={clearPreview}
          onDownload={handleDownload}
          onPrint={handlePrint}
        />
      )}
      <ToastNotification toasts={toasts} onRemove={removeToast} />
    </div>
  );
};

export default SecretariaHistoricoEmissoesPage;
