/** PDF из того же описания документа, что и Word с печатной страницей. */
import { dirname, join, resolve, sep } from 'node:path';
import pdfmake from 'pdfmake';
import { cell, type Block, type Doc } from './model';

const FONTS = join(process.cwd(), 'node_modules', 'pdfmake', 'fonts', 'Roboto');
pdfmake.setFonts({
  Roboto: {
    normal: join(FONTS, 'Roboto-Regular.ttf'),
    bold: join(FONTS, 'Roboto-Medium.ttf'),
    italics: join(FONTS, 'Roboto-Italic.ttf'),
    bolditalics: join(FONTS, 'Roboto-MediumItalic.ttf'),
  },
});
// Документ содержит пользовательский текст: ничего из сети и никаких файлов, кроме своих шрифтов.
pdfmake.setUrlAccessPolicy(() => false);
pdfmake.setLocalAccessPolicy((path: string) => resolve(path).startsWith(dirname(FONTS) + sep));

const A4 = { width: 595.28, height: 841.89 };
// Слева 20 мм, остальные поля 15 мм.
const MARGINS: [number, number, number, number] = [56.7, 42.5, 42.5, 42.5];

/** В шрифте нет знака тенге. */
const clean = (text: string) => text.replaceAll('₸', 'тг');

function render(block: Block, contentWidth: number): Record<string, unknown> {
  if (block.type === 'h') {
    return {
      text: clean(block.text), alignment: 'center', bold: true,
      fontSize: block.level === 1 ? 12 : 10.5, margin: [0, 8, 0, 6], headlineLevel: block.level,
    };
  }
  if (block.type === 'p') {
    return {
      text: clean(block.text), alignment: block.align ?? 'left', bold: block.bold ?? false,
      fontSize: block.small ? 8.5 : undefined, leadingIndent: block.indent ? 28 : 0, margin: [0, 0, 0, 3],
    };
  }
  if (block.type === 'break') return { text: '' };

  const padding = 8.5; // поля ячейки и линия
  const widths = block.widths.map((w) => (contentWidth * w) / 100 - padding);
  const fontSize = block.borderless ? undefined : block.widths.length > 5 ? 8 : 9;
  const body = block.rows.map((row, r) =>
    row.flatMap((raw) => {
      const c = cell(raw);
      const span = c.span ?? 1;
      const own = { text: clean(c.text), colSpan: span, alignment: c.align ?? 'left', bold: c.bold || r < (block.header ?? 0), fontSize };
      // pdfmake требует пустые ячейки на месте объединённых.
      return [own, ...Array.from({ length: span - 1 }, () => ({}))];
    }),
  );
  return {
    table: { widths, headerRows: block.header ?? 0, body, dontBreakRows: !block.borderless },
    layout: block.borderless ? 'noBorders' : undefined,
    margin: [0, 2, 0, 8],
  };
}

export function toPdf(doc: Doc): Promise<Buffer> {
  const contentWidth = (doc.landscape ? A4.height : A4.width) - MARGINS[0] - MARGINS[2];
  const content: Record<string, unknown>[] = [];
  let breakNext = false;
  for (const block of doc.blocks) {
    if (block.type === 'break') {
      breakNext = true;
      continue;
    }
    const node = render(block, contentWidth);
    if (breakNext) node.pageBreak = 'before';
    breakNext = false;
    content.push(node);
  }

  return pdfmake
    .createPdf({
      pageSize: 'A4',
      pageOrientation: doc.landscape ? 'landscape' : 'portrait',
      pageMargins: MARGINS,
      info: { title: doc.title },
      defaultStyle: { font: 'Roboto', fontSize: 10, lineHeight: 1.1 },
      footer: (page: number, pages: number) => ({ text: `${page} / ${pages}`, alignment: 'center', fontSize: 8, margin: [0, 14, 0, 0] }),
      // Заголовок не остаётся один внизу страницы.
      pageBreakBefore: (node: { headlineLevel?: number }, nodes: { getFollowingNodesOnPage: () => unknown[] }) =>
        !!node.headlineLevel && nodes.getFollowingNodesOnPage().length === 0,
      content,
    })
    .getBuffer();
}
