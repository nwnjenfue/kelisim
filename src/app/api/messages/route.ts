import { NextResponse } from 'next/server';
import {
  chatContracts, createTicket, listConversations, MAX_CHAT_FILE_BYTES, openContractChat,
  readMessages, sendMessage, togglePin, type StickerChoice,
} from '@/lib/services/chat';
import { AppError } from '@/lib/services/context';
import { currentCtx } from '@/lib/session';

const MAX_REQUEST_BYTES = 3 * MAX_CHAT_FILE_BYTES;
const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { 'cache-control': 'private, no-store' } });

function failure(e: unknown) {
  if (e instanceof AppError) return json({ error: e.message }, 400);
  console.error(e);
  return json({ error: 'Не получилось. Попробуйте ещё раз.' }, 500);
}

export async function GET(request: Request) {
  const ctx = await currentCtx();
  if (!ctx) return json({ error: 'Требуется вход' }, 401);
  const query = new URL(request.url).searchParams;
  try {
    const conversationId = query.get('conversationId');
    if (conversationId) return json(await readMessages(ctx, Number(conversationId)));
    const kind = query.get('kind') === 'SUPPORT' ? 'SUPPORT' : 'CONTRACT';
    return json({
      conversations: await listConversations(ctx, kind),
      contracts: kind === 'CONTRACT' ? await chatContracts(ctx) : [],
    });
  } catch (e) {
    return failure(e);
  }
}

function parseStickers(value: string): StickerChoice[] {
  if (!value) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new AppError('Некорректный стикер.');
  }
  if (!Array.isArray(parsed)) throw new AppError('Некорректный стикер.');
  return parsed.map((x) => ({ kind: String(x?.kind), key: String(x?.key) }));
}

export async function POST(request: Request) {
  const ctx = await currentCtx();
  if (!ctx) return json({ error: 'Требуется вход' }, 401);
  if (Number(request.headers.get('content-length') ?? 0) > MAX_REQUEST_BYTES) {
    return json({ error: 'Слишком большой объём вложений. Отправьте файлы по частям.' }, 413);
  }
  try {
    const form = await request.formData();
    const text = (name: string) => String(form.get(name) ?? '');
    const action = text('action') || 'message';
    const conversationId = Number(form.get('conversationId'));

    if (action === 'pin') return json({ pinned: await togglePin(ctx, conversationId) });
    if (action === 'contract') return json({ conversationId: await openContractChat(ctx, Number(form.get('contractId'))) });

    const message = {
      body: text('body'),
      files: await Promise.all(
        form.getAll('files').filter((v): v is File => v instanceof File).map(async (f) => ({ name: f.name, bytes: Buffer.from(await f.arrayBuffer()) })),
      ),
      stickers: parseStickers(text('stickers')),
    };
    if (action === 'ticket') {
      const sourceId = form.get('sourceId') ? Number(form.get('sourceId')) : undefined;
      return json({ conversationId: await createTicket(ctx, { ...message, subject: text('subject'), sourceId }) });
    }
    await sendMessage(ctx, conversationId, message);
    return json({ conversationId });
  } catch (e) {
    return failure(e);
  }
}
