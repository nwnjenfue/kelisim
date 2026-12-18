import { downloadMessageFile } from '@/lib/services/chat';
import { AppError } from '@/lib/services/context';
import { currentCtx } from '@/lib/session';

/** Показывать прямо в чате можно только картинки, сигнатура которых проверена при загрузке. */
const INLINE = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return new Response('Требуется вход', { status: 401 });
  try {
    const file = await downloadMessageFile(ctx, Number((await params).id));
    const preview = new URL(request.url).searchParams.get('preview') === '1' && INLINE.has(file.mime);
    return new Response(new Uint8Array(file.bytes), {
      headers: {
        'content-type': preview ? file.mime : 'application/octet-stream',
        'content-disposition': `${preview ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
        'x-content-type-options': 'nosniff',
        'cache-control': 'private, no-store',
      },
    });
  } catch (e) {
    if (e instanceof AppError) return new Response('Не найдено', { status: 404 });
    throw e;
  }
}
