import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { waitForDocumentAssets } from '../../../../shared/qrcode/document-assets';
import type { AssinaturasData } from '../../../configuracoes/assinaturas/assinaturas.service';
import type { CertificadoAcademico, LivreCertificateCurriculum } from '../certificados.types';
import CertificadoPreview from '../components/CertificadoPreview';
import { getLivreCertificateCurriculum } from '../components/livre-certificate-curriculum';
import { buildEadCertificatePdf } from '../ead-certificate-pdf';
import { loadEadCertificateFontFaces } from '../ead-certificate-pdf-fonts';

export interface RaceCertificateRenderInput {
  certificate: CertificadoAcademico;
  template: Record<string, unknown>;
  signatures: AssinaturasData;
  validationPublic: boolean;
  code: string;
  livreCurriculum: LivreCertificateCurriculum;
}

const rendererWindow = window as Window & {
  renderRaceCertificate?: (input: RaceCertificateRenderInput) => Promise<string>;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value));

const readPdfBase64 = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => {
    const value = reader.result;
    const prefix = 'data:application/pdf;base64,';
    if (typeof value !== 'string' || !value.startsWith(prefix) || value.length <= prefix.length) {
      reject(new Error('O compositor não retornou um PDF válido.'));
      return;
    }
    resolve(value.slice(prefix.length));
  };
  reader.onerror = () => reject(new Error('Não foi possível ler o PDF composto.'));
  reader.readAsDataURL(blob);
});

let rendering = false;

rendererWindow.renderRaceCertificate = async ({ certificate, template, signatures, validationPublic, code, livreCurriculum }) => {
  if (certificate?.modalidade !== 'LIVRE' || certificate.status !== 'FINALIZADO'
    || typeof code !== 'string' || !code.trim() || code !== certificate.codigo_validacao
    || !isRecord(template) || !isRecord(signatures) || typeof validationPublic !== 'boolean'
    || !getLivreCertificateCurriculum(livreCurriculum, certificate.curso_id)) {
    throw new Error('O documento não corresponde a uma emissão de Curso Livre completa.');
  }
  const host = document.getElementById('root');
  if (!host || rendering) throw new Error('O contexto de renderização do certificado está indisponível.');

  const root = createRoot(host);
  rendering = true;
  try {
    await loadEadCertificateFontFaces('Inter');
    flushSync(() => root.render(
      <CertificadoPreview certificado={certificate} modelo={template} signatures={signatures}
        livreCurriculumSnapshot={livreCurriculum} validationCode={code}
        showValidationQrCode={validationPublic} pdfMode />,
    ));
    await waitForDocumentAssets(host, 12_000);
    const pdf = await buildEadCertificatePdf(host, 'Certificado de Curso Livre');
    return await readPdfBase64(pdf);
  } finally {
    root.unmount();
    rendering = false;
  }
};
