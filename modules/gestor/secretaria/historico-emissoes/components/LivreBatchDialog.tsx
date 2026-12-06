import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Loader2, Printer, X } from 'lucide-react';
import { downloadPdfBlob } from '../../../../shared/pdf/download-pdf-blob';
import { assertPdfBlobReady, printPdfBlob } from '../../shared/pdf-blob-print';

interface LivreBatchDialogProps {
  total: number;
  processed: number;
  confirmed: number;
  failures: { name: string; message: string }[];
  busy: boolean;
  blob: Blob | null;
  error: string | null;
  onClose: () => void;
  onRetry: () => void;
}

const buttonClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 py-2 text-[13px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[38px]';
const secondary = buttonClass + ' border border-slate-200 bg-white text-slate-800 hover:bg-slate-50';
const primary = buttonClass + ' bg-[#153d68] text-white hover:bg-[#214f80]';

export function LivreBatchDialog({
  total, processed, confirmed, failures, busy, blob, error, onClose, onRetry,
}: LivreBatchDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<React.ComponentRef<'div'>>(null);
  const stateRef = useRef({ busy, onClose });
  stateRef.current = { busy, onClose };
  const printJob = useRef<AbortController | null>(null);
  const [printing, setPrinting] = useState(false);
  const [actionError, setActionError] = useState<{ blob: Blob; message: string } | null>(null);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.focus({ preventScroll: true });

    const handleKeyDown = (event: KeyboardEvent) => {
      const root = dialogRef.current;
      if (!root) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!stateRef.current.busy && !printJob.current) stateRef.current.onClose();
        return;
      }
      if (event.key !== 'Tab') return;

      const focusable = root.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]');
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (!first) {
        event.preventDefault();
        root.focus();
      } else if (event.shiftKey && (active === first || active === root || !root.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !root.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      printJob.current?.abort();
      printJob.current = null;
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, []);

  const locked = busy || printing;
  const localError = actionError?.blob === blob ? actionError?.message : null;
  const retryLabel = failures.length > 0 && !(error && confirmed > 0 && !blob)
    ? 'Tentar pendências' : 'Preparar PDF novamente';

  const handleDownload = () => {
    if (!blob || busy || printJob.current) return;
    setActionError(null);
    try {
      assertPdfBlobReady(blob);
      downloadPdfBlob(blob, 'segundas-vias-certificados-livres.pdf');
    } catch (failure) {
      setActionError({
        blob,
        message: failure instanceof Error ? failure.message : 'Não foi possível baixar o PDF.',
      });
    }
  };

  const handlePrint = async () => {
    if (!blob || busy || printJob.current) return;
    const job = new AbortController();
    printJob.current = job;
    setPrinting(true);
    setActionError(null);
    try {
      await printPdfBlob(blob, { title: 'Segundas vias de certificados livres', signal: job.signal });
    } catch (failure) {
      if (!job.signal.aborted) {
        setActionError({
          blob,
          message: failure instanceof Error ? failure.message : 'Não foi possível imprimir o PDF.',
        });
      }
    } finally {
      if (printJob.current === job) {
        printJob.current = null;
        setPrinting(false);
        dialogRef.current?.focus({ preventScroll: true });
      }
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-[2147483000] grid place-items-center overflow-hidden bg-slate-950/60 p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="flex max-h-[calc(100dvh_-_2rem)] w-full max-w-2xl min-w-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-[13px] text-slate-700 shadow-xl outline-none"
      >
        <header className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-200 px-4 py-3 sm:px-5">
          <h3 id={titleId} className="text-lg font-semibold text-[#001a33]">Segundas vias em lote</h3>
          <button
            type="button"
            onClick={onClose}
            disabled={locked}
            aria-label="Fechar segundas vias em lote"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700 disabled:opacity-50 sm:h-9 sm:w-9"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div
          className="min-h-0 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5"
          tabIndex={failures.length ? 0 : undefined}
          aria-label={failures.length ? 'Resultados e pendências' : undefined}
        >
          <div role="status" aria-live="polite" aria-atomic="true">
            <p className="flex items-center gap-2 font-semibold text-[#001a33]">
              {busy && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}
              {busy ? 'Processando segundas vias…' : blob ? 'PDF pronto' : 'Processamento encerrado'}
            </p>
            <p className="mt-1 text-xs text-slate-600">
              {processed} de {total} processados · {confirmed} confirmados · {failures.length} pendências
            </p>
          </div>
          <progress
            className="block h-2 w-full accent-blue-700"
            aria-label="Progresso das segundas vias"
            max={Math.max(total, 1)}
            value={processed}
          />
          {error && <p role="alert" className="break-words rounded-lg bg-rose-50 p-3 text-rose-800">{error}</p>}
          {localError && <p role="alert" className="break-words rounded-lg bg-rose-50 p-3 text-rose-800">{localError}</p>}
          {failures.length > 0 && (
            <section>
              <h4 className="mb-2 font-semibold text-[#001a33]">Pendências</h4>
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {failures.map(({ name, message }, index) => (
                  <li key={index} className="break-words px-3 py-2">
                    <p className="font-medium text-slate-900">{name}</p>
                    <p className="mt-0.5 text-xs text-slate-600">{message}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        {(blob || failures.length > 0 || error) && (
          <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-slate-200 px-4 py-3 sm:px-5">
            {(failures.length > 0 || error) && (
              <button type="button" onClick={onRetry} disabled={locked} className={secondary}>{retryLabel}</button>
            )}
            {blob && (
              <>
                <button type="button" onClick={() => void handlePrint()} disabled={locked} className={secondary}>
                  {printing ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Printer size={15} aria-hidden="true" />}
                  {printing ? 'Preparando impressão…' : 'Imprimir'}
                </button>
                <button type="button" onClick={handleDownload} disabled={locked} className={primary}>
                  <Download size={15} aria-hidden="true" /> Baixar PDF
                </button>
              </>
            )}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  );
}

export default LivreBatchDialog;
