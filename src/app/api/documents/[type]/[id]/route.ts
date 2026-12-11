import { toDocx } from '@/lib/documents/docx';
import { buildDocument } from '@/lib/documents/load';
import { AppError } from '@/lib/services/context';
import { currentCtx } from '@/lib/session';

export async function GET(_: Request, { params }: { params: Promise<{ type: string; id: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return new Response('Требуется вход', { status: 401 });
  const { type, id } = await params;
  const number = Number(id);
  if (!Number.isInteger(number)) return new Response('Не найдено', { status: 404 });
  try {
    const doc = await buildDocument(ctx, type, number);
    return new Response(new Uint8Array(await toDocx(doc)), {
      headers: {
        'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'content-disposition': `attachment; filename="document.docx"; filename*=UTF-8''${encodeURIComponent(doc.filename)}`,
        'cache-control': 'private, no-store',
      },
    });
  } catch (e) {
    if (e instanceof AppError) return new Response('Не найдено', { status: 404 });
    throw e;
  }
}
