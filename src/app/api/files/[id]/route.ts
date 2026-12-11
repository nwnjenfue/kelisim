import { AppError } from '@/lib/services/context';
import { download } from '@/lib/services/documents';
import { currentCtx } from '@/lib/session';

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return new Response('Требуется вход', { status: 401 });
  const id = Number((await params).id);
  if (!Number.isInteger(id)) return new Response('Не найдено', { status: 404 });
  try {
    const file = await download(ctx, id);
    return new Response(new Uint8Array(file.bytes), {
      headers: {
        'content-type': file.mime,
        // Всегда скачивание: загруженный файл не исполняется в контексте сайта.
        'content-disposition': `attachment; filename="file"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
        'x-content-type-options': 'nosniff',
        'cache-control': 'private, no-store',
      },
    });
  } catch (e) {
    if (e instanceof AppError) return new Response('Не найдено', { status: 404 });
    throw e;
  }
}
