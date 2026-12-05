import React, { useEffect, useId, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { gestaoQueryKeys } from '../../../gestao.query-keys';
import { academicLifecycleKeys } from '../../../tecnicos/detalhes/academic-lifecycle.keys';
import type { AcademicStudent } from '../../../tecnicos/detalhes/academic-lifecycle.service';
import { livreConclusaoEvidenciaService } from './livre-conclusao-evidencia.service';

const primary = 'inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#153d68] px-4 text-[13px] font-semibold text-white hover:bg-[#214f80] disabled:opacity-50 sm:min-h-[38px]';
const secondary = 'inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-[13px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 sm:min-h-[38px]';

export default function LivreConclusaoEvidenciaForm({ aluno, turmaId, criterio, onClose }: {
  aluno: AcademicStudent;
  turmaId: string;
  criterio: string;
  onClose: () => void;
}) {
  const heading = useId();
  const headingRef = useRef<React.ComponentRef<'h4'>>(null);
  const envio = useRef<{ id: string; referencia: string } | null>(null);
  const lock = useRef(false);
  const queryClient = useQueryClient();
  const [referencia, setReferencia] = useState('');
  const [erro, setErro] = useState('');
  const [gravando, setGravando] = useState(false);
  const [codigo, setCodigo] = useState('');

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (lock.current || codigo) return;
    const valor = referencia.trim();
    if (!valor) {
      setErro('Informe a referência da evidência do participante.');
      return;
    }

    envio.current ??= { id: crypto.randomUUID(), referencia: valor };
    lock.current = true;
    setGravando(true);
    setErro('');
    try {
      const result = await livreConclusaoEvidenciaService.concluir(
        aluno.matricula_id, envio.current.referencia, envio.current.id,
      );
      setCodigo(result.codigo_validacao);
      void queryClient.invalidateQueries({ queryKey: academicLifecycleKeys.turma(turmaId) });
      void queryClient.invalidateQueries({ queryKey: gestaoQueryKeys.classesByModality('LIVRE') });
      void queryClient.invalidateQueries({ queryKey: ['certificados-academicos', 'list'] });
    } catch {
      setErro('A conclusão não foi confirmada. Você pode repetir a mesma operação ou conferir os dados da matrícula.');
    } finally {
      lock.current = false;
      setGravando(false);
    }
  };

  return (
    <section aria-labelledby={heading} className="mb-4 rounded-xl border border-slate-200 bg-white p-4 text-[13px] text-slate-700">
      <h4 id={heading} tabIndex={-1} ref={headingRef} className="text-lg font-semibold text-[#001a33]">Concluir com evidência</h4>
      <p className="mt-1 break-words font-medium text-slate-800">{aluno.nome}</p>
      {codigo ? (
        <div className="mt-4 space-y-3">
          <div role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-800">
            <p>Conclusão registrada e certificado emitido.</p>
            <p className="mt-1 break-words">Código de validação <strong>{codigo}</strong></p>
            <p className="mt-1">Acesse Secretaria → Certificados → Cursos Livres para baixar o documento.</p>
          </div>
          <div className="flex justify-end">
            <button type="button" onClick={onClose} className={secondary}>Fechar</button>
          </div>
        </div>
      ) : (
        <form className="mt-3 space-y-3" onSubmit={submit}>
          <p className="break-words rounded-lg bg-slate-50 p-3">{criterio}</p>
          <label className="block space-y-1 text-xs font-medium">
            <span>Referência da evidência</span>
            <input type="text" required maxLength={240} value={referencia} readOnly={Boolean(envio.current)}
              onChange={event => setReferencia(event.target.value)}
              className="block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-base text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600 sm:min-h-[38px] sm:text-[13px]" />
            <span className="block font-normal text-slate-600">Use o identificador do documento ou registro arquivado, sem incluir dados pessoais.</span>
          </label>
          {erro && <p role="alert" className="text-sm text-rose-700">{erro}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={onClose} disabled={gravando} className={secondary}>Cancelar</button>
            <button type="submit" disabled={gravando} className={primary}>
              {gravando && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}
              Registrar conclusão e emitir certificado
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
