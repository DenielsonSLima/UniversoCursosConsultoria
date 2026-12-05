import { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Download, Eye } from 'lucide-react';
import type { ContratoAlunoGuardianPending } from '../types/contratos-aluno.types';

interface ContratosAlunoGuardianPendingResultProps {
  pending: ContratoAlunoGuardianPending[];
  issuedCount: number;
  onPreview: () => void;
  onDownloadError: (error: unknown) => void;
}

const ContratosAlunoGuardianPendingResult = ({
  pending,
  issuedCount,
  onPreview,
  onDownloadError,
}: ContratosAlunoGuardianPendingResultProps) => {
  const headingId = useId();
  const resultRef = useRef<HTMLElement>(null);
  const downloadRef = useRef<AbortController | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);

  useEffect(() => {
    resultRef.current?.focus();
    return () => downloadRef.current?.abort();
  }, [pending]);

  const download = async () => {
    if (downloadRef.current) return;
    const controller = new AbortController();
    downloadRef.current = controller;
    setIsDownloading(true);
    try {
      const { downloadContratosAlunoPendenciasFile } = await import('../contratos-aluno-pendencias.pdf');
      if (!controller.signal.aborted) await downloadContratosAlunoPendenciasFile(pending, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) onDownloadError(error);
    } finally {
      downloadRef.current = null;
      setIsDownloading(false);
    }
  };

  return (
    <section ref={resultRef} tabIndex={-1} aria-labelledby={headingId} className="mt-4 rounded-3xl border border-amber-200 bg-amber-50/60 p-5 shadow-sm">
      <div className="flex items-start gap-3">
        <AlertTriangle aria-hidden="true" size={22} className="mt-0.5 shrink-0 text-amber-700" />
        <div>
          <h3 id={headingId} className="text-base font-black text-[#001a33]">
            Resultado da emissão
          </h3>
          <p className="mt-1 text-sm font-semibold text-slate-700">
            {issuedCount} {issuedCount === 1 ? 'contrato emitido' : 'contratos emitidos'} · {pending.length}{' '}
            {pending.length === 1 ? 'matrícula pendente' : 'matrículas pendentes'}
          </p>
          <p className="mt-1 text-sm text-slate-600">
            Preencha o nome e o CPF em Dados do aluno → Responsável legal e financeiro. Depois, use a emissão individual para cada matrícula pendente.
          </p>
        </div>
      </div>
      <ul className="mt-4 max-h-64 divide-y divide-amber-100 overflow-y-auto rounded-2xl border border-amber-100 bg-white">
        {pending.map((item) => (
          <li key={item.matriculaId} className="px-4 py-2.5">
            <p className="text-sm font-bold text-[#001a33]">{item.alunoNome}</p>
            <p className="mt-0.5 break-words text-xs text-slate-600">
              {[item.matriculaCodigo, item.turma, item.curso].filter(Boolean).join(' · ')}
            </p>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => { void download(); }}
          disabled={isDownloading}
          className="inline-flex items-center gap-2 rounded-xl bg-[#001a33] px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-60"
        >
          <Download aria-hidden="true" size={16} />
          {isDownloading ? 'Gerando lista…' : 'Baixar lista de pendências'}
        </button>
        {issuedCount > 0 && (
          <button
            type="button"
            onClick={onPreview}
            className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-white px-4 py-2.5 text-sm font-bold text-blue-700 hover:bg-blue-50"
          >
            <Eye aria-hidden="true" size={16} />
            Visualizar contratos emitidos
          </button>
        )}
      </div>
    </section>
  );
};

export default ContratosAlunoGuardianPendingResult;
