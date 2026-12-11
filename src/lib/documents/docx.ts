import {
  AlignmentType, BorderStyle, Document, Packer, PageBreak, PageOrientation, Paragraph, Table, TableCell, TableRow, TextRun, WidthType,
} from 'docx';
import { cell, type Align, type Block, type Doc } from './model';

const ALIGN = {
  left: AlignmentType.LEFT,
  center: AlignmentType.CENTER,
  right: AlignmentType.RIGHT,
  justify: AlignmentType.JUSTIFIED,
} as const;

const runs = (text: string, bold = false, size?: number) =>
  text.split('\n').map((line, i) => new TextRun({ text: line, bold, size, break: i ? 1 : 0 }));

const paragraph = (text: string, o: { align?: Align; bold?: boolean; indent?: boolean; size?: number } = {}) =>
  new Paragraph({
    alignment: ALIGN[o.align ?? 'left'],
    indent: o.indent ? { firstLine: 567 } : undefined,
    spacing: { after: 80 },
    children: runs(text, o.bold, o.size),
  });

function render(block: Block, contentWidth: number): Paragraph | Table {
  if (block.type === 'break') return new Paragraph({ children: [new PageBreak()] });
  if (block.type === 'h') {
    return new Paragraph({
      alignment: AlignmentType.CENTER,
      keepNext: true,
      spacing: { before: 160, after: 120 },
      children: runs(block.text, true, block.level === 1 ? 26 : 22),
    });
  }
  if (block.type === 'p') return paragraph(block.text, { ...block, size: block.small ? 18 : undefined });

  const widths = block.widths.map((w) => Math.round((contentWidth * w) / 100));
  const none = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
  const size = block.borderless ? undefined : block.widths.length > 5 ? 16 : 18;
  return new Table({
    width: { size: contentWidth, type: WidthType.DXA },
    columnWidths: widths,
    borders: block.borderless ? { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none } : undefined,
    rows: block.rows.map((row, r) => {
      let column = 0;
      return new TableRow({
        tableHeader: r < (block.header ?? 0),
        children: row.map((raw) => {
          const c = cell(raw);
          const span = c.span ?? 1;
          const width = widths.slice(column, column + span).reduce((a, b) => a + b, 0);
          column += span;
          return new TableCell({
            columnSpan: span,
            width: { size: width, type: WidthType.DXA },
            margins: { top: 40, bottom: 40, left: 70, right: 70 },
            children: [new Paragraph({ alignment: ALIGN[c.align ?? 'left'], children: runs(c.text, c.bold, size) })],
          });
        }),
      });
    }),
  });
}

export function toDocx(doc: Doc): Promise<Buffer> {
  // A4 в двадцатых долях пункта; поля: слева 20 мм, остальные 15 мм.
  const [w, h] = [11906, 16838];
  const margin = { top: 850, bottom: 850, left: 1134, right: 850 };
  const contentWidth = (doc.landscape ? h : w) - margin.left - margin.right;
  const file = new Document({
    title: doc.title,
    styles: { default: { document: { run: { font: 'Times New Roman', size: 22 } } } },
    sections: [
      {
        properties: { page: { size: { width: w, height: h, orientation: doc.landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT }, margin } },
        children: doc.blocks.map((b) => render(b, contentWidth)),
      },
    ],
  });
  return Packer.toBuffer(file);
}
