import React from 'react';
import { sanitizedHtml } from '../../../../../lib/htmlSanitizer';
import type { LivreCertificateCurriculum } from '../certificados.types';
import { parseProgrammaticRows } from './certificado-preview.utils';

interface TableBlock {
  width?: number;
  color?: string;
  fontFamily?: string;
  fontSize?: number;
  textAlign?: React.CSSProperties['textAlign'];
  tableTitleVisible?: boolean;
}

interface CertificateProgrammaticTableProps {
  block: TableBlock;
  textColor?: string;
  tableText: string;
  tableHtml: string;
  livreCurriculum?: LivreCertificateCurriculum | null;
}

const formatHours = (hours: number) => `${hours.toLocaleString('pt-BR')}h`;

export default function CertificateProgrammaticTable({
  block, textColor, tableText, tableHtml, livreCurriculum,
}: CertificateProgrammaticTableProps) {
  const programmaticRows = livreCurriculum ? [] : parseProgrammaticRows(tableText);
  const rowCount = livreCurriculum?.rows.length ?? programmaticRows.length;
  const compactTable = rowCount > 6;
  const denseTable = rowCount > 10;
  const configuredFontSize = Number(block.fontSize || 11);
  const tableFontSize = livreCurriculum
    ? configuredFontSize
    : Math.min(configuredFontSize, denseTable ? 8 : compactTable ? 9 : 11);
  const tableCellClass = denseTable ? 'px-1.5 py-0.5' : compactTable ? 'px-1.5 py-1' : 'px-2 py-1.5';
  const tableTextStyle: React.CSSProperties = {
    color: block.color || textColor || '#1e293b',
    fontFamily: block.fontFamily || 'monospace',
    fontSize: tableFontSize,
    textAlign: block.textAlign || 'left',
  };

  return (
    <div
      data-livre-curriculum-table={livreCurriculum ? 'true' : undefined}
      style={{ width: block.width || 560, padding: denseTable ? 8 : compactTable ? 10 : 16 }}
      className="rounded-xl border border-slate-200 bg-white/90"
    >
      {block.tableTitleVisible !== false && (
        <h2 className="mb-3 border-b border-slate-800 pb-1.5 text-sm font-black uppercase tracking-tight text-slate-800">
          {livreCurriculum ? 'Conteúdo Programático' : 'Histórico Escolar'}
        </h2>
      )}
      {livreCurriculum ? (
        <LivreCurriculumTable
          curriculum={livreCurriculum}
          cellClass="px-1.5 py-0.5"
          textStyle={{ ...tableTextStyle, lineHeight: 1.25 }}
        />
      ) : programmaticRows.length > 0 ? (
        <table className="w-full border-collapse overflow-hidden rounded-lg text-left" style={tableTextStyle}>
          <thead>
            <tr className="bg-slate-100 text-slate-700">
              <th className={`border border-slate-200 font-black uppercase tracking-widest ${tableCellClass}`}>Componente</th>
              <th className={`w-20 border border-slate-200 font-black uppercase tracking-widest ${tableCellClass}`}>Carga</th>
              <th className={`w-24 border border-slate-200 font-black uppercase tracking-widest ${tableCellClass}`}>Nota / Status</th>
            </tr>
          </thead>
          <tbody>
            {programmaticRows.map((row, index) => (
              <tr key={`${row.nome}-${index}`} className={index % 2 === 0 ? 'bg-white/85' : 'bg-slate-50/85'}>
                <td className={`border border-slate-200 font-bold ${tableCellClass}`}>{row.nome}</td>
                <td className={`border border-slate-200 font-bold ${tableCellClass}`}>{row.carga}</td>
                <td className={`border border-slate-200 font-black ${tableCellClass}`}>
                  {/aprovado/i.test(row.status) ? (
                    <span className="inline-block rounded-full bg-[#001a33] px-2 py-0.5 text-[0.78em] font-black uppercase tracking-widest text-white">Aprovado</span>
                  ) : (
                    row.status.replace(/^Nota:\s*/i, 'Nota: ')
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div
          className="whitespace-pre-wrap leading-relaxed"
          style={tableTextStyle}
          dangerouslySetInnerHTML={sanitizedHtml(tableHtml)}
        />
      )}
    </div>
  );
}

function LivreCurriculumTable({ curriculum, cellClass, textStyle }: {
  curriculum: LivreCertificateCurriculum;
  cellClass: string;
  textStyle: React.CSSProperties;
}) {
  const cell = `border border-slate-200 ${cellClass}`;
  const header = `${cell} text-left font-black`;
  return (
    <table className="w-full table-fixed border-collapse" style={textStyle}>
      <thead>
        <tr className="bg-slate-100 text-slate-700">
          <th scope="col" className={`w-20 ${header}`}>Encontro</th>
          <th scope="col" className={header}>Conteúdo/atividade</th>
          <th scope="col" className={`w-28 ${header}`}>Carga horária</th>
        </tr>
      </thead>
      <tbody>
        {curriculum.rows.map((row, index) => (
          <tr key={row.encontro} className={index % 2 === 0 ? 'bg-white/85' : 'bg-slate-50/85'}>
            <td className={cell}>{row.encontro}</td>
            <td className={`${cell} break-words`}>{row.titulo}</td>
            <td className={cell}>{formatHours(row.cargaHoraria)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="bg-slate-100">
          <th scope="row" colSpan={2} className={header}>Total</th>
          <td className={`${cell} font-black`}>{formatHours(curriculum.totalHours)}</td>
        </tr>
      </tfoot>
    </table>
  );
}
