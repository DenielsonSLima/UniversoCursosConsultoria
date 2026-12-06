export const certificate = (id, modalidade, status, cpf = null) => ({
  id, modalidade, status,
  matricula_id: `enrollment-${id}`, aluno_id: `student-${id}`,
  turma_id: 'class-fixture', curso_id: 'course-fixture', polo_id: null,
  data_inscricao: '2026-09-01', data_conclusao: '2026-10-08', nota_final: 9,
  certificado_numero: null, pagina_livro: null, livro_registro: null,
  validacao_sistec: null, codigo_validacao: status === 'FINALIZADO' ? `CODE-${id}` : null,
  emitido_em: status === 'FINALIZADO' ? '2026-10-08T12:00:00Z' : null,
  aluno: { nome: `Aluno sintético ${id}`, cpf_cnpj: cpf },
  turma: { nome: 'Turma sintética', codigo: 'TESTE' },
  curso: { nome: 'Curso sintético', carga_horaria: 40 },
  polo: null,
});

const rows = [
  certificate('tecnico', 'TECNICO', 'PENDENTE'),
  certificate('ead-finalizado', 'EAD', 'FINALIZADO', '01234567890'),
  certificate('ead-pendente', 'EAD', 'PENDENTE', '098.765.432-10'),
  certificate('livre', 'LIVRE', 'PENDENTE'),
  {
    ...certificate('livre-finalizado', 'LIVRE', 'FINALIZADO'),
    metadados: { livreCurriculum: {
      version: 1, courseId: 'course-fixture', fingerprint: 'programa-sintetico', totalHours: 40,
      rows: Array.from({ length: 10 }, (_, i) => ({ encontro: i + 1, titulo: 'Atividade ' + (i + 1), cargaHoraria: 4 })),
    } },
  },
];

export const mockModules = {
  './certificados.queries': `
    const rows = ${JSON.stringify(rows)};
    const response = (data) => ({data, isLoading:false, isError:false, refetch:async()=>({data})});
    export const useCertificadosQuery = (filters) => response(rows.filter(
      row => row.modalidade === filters.modalidade && row.status === filters.status).map(row => ({
        ...row, curso:{...row.curso, ead_config:{certificacao:{modeloDocumento:window.testConfiguredModelId}}}
      })));
    export const useCertificadoTurmasQuery = () => response([]);
    export const useCertificadoTemplatesQuery = () => response([
      {tipoCurso:'Educação a Distância (EAD)', testModel:'modelo-ead-configurado'}]);
    export const useFinalizarCertificadoMutation = () => ({isPending:false,
      mutateAsync:async(value)=>{ window.testIssuances.push(value); }});
  `,
  './usePersistedEadCertificateTemplates': `
    export const usePersistedEadCertificateTemplates = () => ({refetch:async()=>{
      window.testTemplateFetches = (window.testTemplateFetches || 0) + 1;
      if (window.testDelayTemplateFetch) await new Promise(resolve => { window.testResolveTemplateFetch = resolve; });
      if (window.testTemplateError) return {isError:true,error:new Error('Falha de consulta sintética')};
      return {data:window.testPersistedModels || [
        {id:'ead-persisted',tipoCurso:'Educação a Distância (EAD)',testModel:'modelo-ead-configurado'},
        {id:'certificado_livre',tipoCurso:'Cursos Livres',testModel:'modelo-livre-configurado'}
      ],isError:false};
    }});
  `,
  './useEadCertificatePdf': `
    import React from 'react';
    export const useEadCertificatePdf = (_certificate,model,enabled) => ({
      source:null,blob:null,url:enabled ? 'blob:fixture/'+encodeURIComponent(model?.testModel || '') : '',
      loading:false,ready:enabled,error:'',retry:()=>{},
      print:()=>{if(enabled)window.testPrints++;},
      download:()=>{if(enabled)window.testDownloads++;},
    });
    export const EadCertificatePdfView = ({url, fillAvailableSpace}) => url && fillAvailableSpace
      ? <iframe data-ead-certificate-pdf-preview title="Prévia do certificado de curso livre em PDF"
          className="min-h-0 w-full flex-1 border-0" srcDoc="<p>PDF sintético de Curso Livre</p>" />
      : url ? <div
      data-testid="certificate-document" data-model={decodeURIComponent(url.split('/').at(-1))}
      data-pdf-viewer="true" style={{width:'100%',minHeight:420}}>PDF sintético de navegação</div> : null;
  `,
  '@tanstack/react-query': `
    export const useQuery = () => ({isPending:false,
      isError:window.testValidationUnavailable === true,
      data:window.testValidationUnavailable ? null : {validationPublic:true},
      refetch:async()=>({})});
  `,
  '../shared/secretaria-documentos.service': 'export const getSecretariaContext = () => ({});',
  '../../../shared/document-validation/document-validation.service':
    'export const documentValidationService = {getSnapshot:async()=>({validationPublic:true})};',
  '../../../shared/qrcode/qr-code-assets': 'export const waitForQrCodeAssets = async () => {};',
  '../secretaria-search': `
    export const normalizeSecretariaSearch = value => (value || '').trim().toLowerCase();
    export const secretariaSearchIncludes = (value, search) => (value || '').toLowerCase().includes(search);
  `,
  './components/CertificadoPreview': `
    import React from 'react';
    export default ({certificado, modelo, pdfMode}) => <div data-testid="certificate-document"
      data-certificate-pdf-page={pdfMode ? 'true' : undefined} data-pdf-mode={String(Boolean(pdfMode))}
      style={pdfMode ? {width:'297mm',height:'210mm',boxSizing:'border-box'} : undefined}
      data-model={modelo?.testModel}>{certificado.aluno.nome}</div>;
  `,
};

// Only geometry used by the viewer is needed for this containing-block test.
// The real Page and portal retain their own Tailwind class names.
export const fixtureHtml = `<!doctype html><html><head><meta charset="utf-8">
<style>
  *,*::before,*::after{box-sizing:border-box}
  body{margin:0;font:14px sans-serif;background:#e2e8f0}
  #transformed-panel{transform:translateZ(0);margin:90px 110px;width:650px;height:600px;overflow:hidden}
  .fixed{position:fixed}.inset-0{inset:0}.w-screen{width:100vw}
  [class*="h-[100dvh]"]{height:100dvh}[class*="z-[2147483000]"]{z-index:2147483000}
  .z-50{z-index:50}.overflow-y-auto{overflow-y:auto}
  [class*="bg-slate-950/"]{background:rgba(2,6,23,.85);color:white}
  [class*="bg-white"]{background:white;color:#334155}.p-6{padding:24px}
  .p-4{padding:16px}.p-7{padding:28px}.p-3{padding:12px}
  .flex{display:flex}.justify-end{justify-content:flex-end}.gap-2{gap:8px}
  .h-full{height:100%}.min-h-0{min-height:0}.flex-col{flex-direction:column}.flex-1{flex:1 1 0%}
  .shrink-0{flex-shrink:0}.flex-wrap{flex-wrap:wrap}.w-full{width:100%}.border-0{border:0}
  .mx-auto{margin-left:auto;margin-right:auto}.max-w-6xl{max-width:1152px}
  button{min-height:32px;cursor:pointer}button:disabled{opacity:.4;cursor:default}
  input{display:block;margin:8px;padding:10px}table{min-width:980px}td{padding:12px}
  [data-testid="certificate-document"]{background:white;color:#001a33;padding:80px;text-align:center}
</style></head><body><div id="transformed-panel"><div id="root"></div></div>
<script>window.testIssuances=[];window.testPrints=0;window.testDownloads=0;window.print=()=>window.testPrints++;</script>
<script type="module" src="/bundle.js"></script></body></html>`;
