import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PrintButton } from '@/components/print-button';
import { cell, type Block } from '@/lib/documents/model';
import { buildDocument } from '@/lib/documents/load';
import { AppError } from '@/lib/services/context';
import { requireCtx } from '@/lib/session';

const ALIGN = { left: 'left', center: 'center', right: 'right', justify: 'justify' } as const;

function Render({ block }: { block: Block }) {
  if (block.type === 'break') return <div className="page-break" />;
  if (block.type === 'h') return block.level === 1 ? <h1>{block.text}</h1> : <h2>{block.text}</h2>;
  if (block.type === 'p') {
    return (
      <p style={{ textAlign: ALIGN[block.align ?? 'left'], fontWeight: block.bold ? 700 : 400, textIndent: block.indent ? '1.25cm' : 0, fontSize: block.small ? '9pt' : undefined }}>
        {block.text}
      </p>
    );
  }
  return (
    <table className={block.borderless ? 'plain' : block.widths.length > 5 ? 'dense' : undefined}>
      <colgroup>{block.widths.map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}</colgroup>
      <tbody>
        {block.rows.map((row, r) => (
          <tr key={r}>
            {row.map((raw, i) => {
              const c = cell(raw);
              return (
                <td key={i} colSpan={c.span} style={{ textAlign: ALIGN[c.align ?? 'left'], fontWeight: c.bold || r < (block.header ?? 0) ? 700 : 400 }}>
                  {c.text}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export const metadata: Metadata = { title: 'Печать документа' };

export default async function PrintPage({ params }: { params: Promise<{ type: string; id: string }> }) {
  const ctx = await requireCtx();
  const { type, id } = await params;
  if (!Number.isInteger(Number(id))) notFound();
  const doc = await buildDocument(ctx, type, Number(id)).catch((e) => {
    if (e instanceof AppError) notFound();
    throw e;
  });
  return (
    <>
      <style>{`
        @page { size: A4 ${doc.landscape ? 'landscape' : 'portrait'}; margin: 15mm 15mm 15mm 20mm; }
        body { background: #e9ebf3; color: #000; }
        .sheet { background: #fff; color: #000; margin: 1rem auto; padding: 15mm; max-width: ${doc.landscape ? '297mm' : '210mm'}; border-radius: 12px; font: 11pt/1.4 'Times New Roman', serif; overflow-x: auto; }
        .sheet h1 { text-align: center; font-weight: 700; font-size: 13pt; margin: 8pt 0; }
        .sheet h2 { text-align: center; font-weight: 700; font-size: 11pt; margin: 8pt 0 4pt; }
        .sheet p { margin: 0 0 4pt; white-space: pre-line; }
        .sheet table { width: 100%; border-collapse: collapse; margin: 4pt 0 8pt; }
        .sheet td { border: 1px solid #000; padding: 2pt 4pt; vertical-align: top; white-space: pre-line; overflow-wrap: anywhere; }
        .sheet table.dense { font-size: 9pt; }
        .sheet table.plain td { border: 0; }
        @media print { body { background: #fff; } .sheet { margin: 0; padding: 0; max-width: none; border-radius: 0; overflow: visible; } .no-print { display: none; } .page-break { break-after: page; } tr { break-inside: avoid; } }
      `}</style>
      <div className="no-print flex justify-center gap-2 pt-4">
        <PrintButton />
        <a className="btn btn-ghost" href={`/api/documents/${type}/${id}?format=pdf`}>Скачать PDF</a>
        <a className="btn btn-ghost" href={`/api/documents/${type}/${id}`}>Скачать Word</a>
      </div>
      <article className="sheet">
        {doc.blocks.map((b, i) => <Render key={i} block={b} />)}
      </article>
    </>
  );
}
