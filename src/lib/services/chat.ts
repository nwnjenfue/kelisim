/**
 * Чаты по договорам и обращения в техподдержку.
 *
 * Доступ:
 * - чат договора видят только заказчик и исполнитель этого договора;
 * - обращение видят организация, которая его создала, и техподдержка;
 * - техподдержка читает чат договора только после того, как одна из сторон
 *   сама подключила её из этого чата, и писать туда не может.
 */
import { randomBytes } from 'node:crypto';
import { findSticker, stickerUrl, type StickerKind } from '../domain/stickers';
import { ROLES, type Role } from '../domain/roles';
import { storage } from '../storage';
import { audit, fail, tx, type Ctx, type Tx } from './context';
import { normalizeFilename } from './documents';

export const MAX_CHAT_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_CHAT_FILES = 10;
export const MAX_MESSAGE_LENGTH = 10_000;

export interface ChatFile { id: number; filename: string; mime: string; size: number }
export interface ChatMedia { kind: StickerKind; url: string; alt: string }
export interface ChatMessage {
  id: number;
  body: string;
  system: boolean;
  mine: boolean;
  senderName: string;
  senderSide: string;
  senderRole: string;
  createdAt: string;
  files: ChatFile[];
  media: ChatMedia[];
}
export interface Conversation {
  id: number;
  kind: 'CONTRACT' | 'SUPPORT';
  subject: string;
  counterpart: string;
  lastMessage: string;
  lastAt: string | null;
  unread: number;
  pinned: boolean;
  /** Обращение: чат договора, из которого оно создано. */
  sourceId: number | null;
}
export interface ChatContract { id: number; number: string; subject: string; counterpart: string }
export interface StickerChoice { kind: string; key: string }

interface Found {
  id: number;
  kind: 'CONTRACT' | 'SUPPORT';
  contractId: number | null;
  canWrite: boolean;
}

const isSupport = (ctx: Ctx) => ctx.role === 'SUPPORT';

/** Единая проверка доступа. Бросает, если диалог не виден. */
async function access(t: Tx, ctx: Ctx, id: number): Promise<Found> {
  if (!Number.isInteger(id) || id <= 0) fail('Диалог не найден.');
  const [c] = await t<{ id: number; kind: 'CONTRACT' | 'SUPPORT'; contractId: number | null; party: boolean; granted: boolean; own: boolean }[]>`
    SELECT c.id, c.kind, c.contract_id,
      COALESCE(${ctx.partyId} IN (k.customer_id, k.executor_id), false) AS party,
      EXISTS (SELECT 1 FROM support_chat_access a WHERE a.conversation_id = c.id) AS granted,
      EXISTS (SELECT 1 FROM conversation_participants p WHERE p.conversation_id = c.id AND p.party_id = ${ctx.partyId}) AS own
    FROM conversations c LEFT JOIN contracts k ON k.id = c.contract_id
    WHERE c.id = ${id}`;
  if (c) {
    if (c.kind === 'SUPPORT' && (isSupport(ctx) || c.own)) return { id: c.id, kind: c.kind, contractId: null, canWrite: true };
    if (c.kind === 'CONTRACT' && !isSupport(ctx) && c.party) return { id: c.id, kind: c.kind, contractId: c.contractId, canWrite: true };
    if (c.kind === 'CONTRACT' && isSupport(ctx) && c.granted) return { id: c.id, kind: c.kind, contractId: c.contractId, canWrite: false };
  }
  return fail('Диалог не найден или доступ запрещён.');
}

export async function listConversations(ctx: Ctx, kind: 'CONTRACT' | 'SUPPORT'): Promise<Conversation[]> {
  const support = isSupport(ctx);
  return ctx.sql<Conversation[]>`
    SELECT c.id, c.kind,
      COALESCE(l.title, c.subject) AS subject,
      CASE
        WHEN c.kind = 'CONTRACT' AND ${support} THEN customer.name || ' · ' || executor.name
        WHEN c.kind = 'CONTRACT' AND k.customer_id = ${ctx.partyId} THEN executor.name
        WHEN c.kind = 'CONTRACT' THEN customer.name
        WHEN ${support} THEN (SELECT p.name FROM conversation_participants cp JOIN parties p ON p.id = cp.party_id WHERE cp.conversation_id = c.id LIMIT 1)
        ELSE 'Техническая поддержка'
      END AS counterpart,
      COALESCE(last.preview, '') AS last_message,
      last.created_at AS last_at,
      (SELECT count(*)::int FROM messages m WHERE m.conversation_id = c.id AND m.sender_id <> ${ctx.userId}
         AND m.id > COALESCE((SELECT r.last_read_id FROM conversation_reads r WHERE r.conversation_id = c.id AND r.user_id = ${ctx.userId}), 0)) AS unread,
      EXISTS (SELECT 1 FROM conversation_pins pin WHERE pin.conversation_id = c.id AND pin.user_id = ${ctx.userId}) AS pinned,
      (SELECT a.conversation_id FROM support_chat_access a WHERE a.support_conversation_id = c.id) AS source_id
    FROM conversations c
    LEFT JOIN contracts k ON k.id = c.contract_id
    LEFT JOIN lots l ON l.id = k.lot_id
    LEFT JOIN parties customer ON customer.id = k.customer_id
    LEFT JOIN parties executor ON executor.id = k.executor_id
    LEFT JOIN LATERAL (
      SELECT m.created_at,
        CASE
          WHEN m.body <> '' THEN left(m.body, 120)
          WHEN EXISTS (SELECT 1 FROM message_attachments f WHERE f.message_id = m.id) THEN 'Вложение'
          ELSE 'Стикер'
        END AS preview
      FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1
    ) last ON true
    WHERE c.kind = ${kind} AND CASE
      WHEN c.kind = 'SUPPORT' THEN ${support} OR EXISTS (SELECT 1 FROM conversation_participants p WHERE p.conversation_id = c.id AND p.party_id = ${ctx.partyId})
      ELSE NOT ${support} AND ${ctx.partyId} IN (k.customer_id, k.executor_id)
    END
    ORDER BY pinned DESC, last.created_at DESC NULLS LAST, c.id DESC`;
}

/** Договоры, по которым текущая организация может открыть чат. */
export async function chatContracts(ctx: Ctx): Promise<ChatContract[]> {
  if (isSupport(ctx)) return [];
  return ctx.sql<ChatContract[]>`
    SELECT k.id, k.number, l.title AS subject,
      CASE WHEN k.customer_id = ${ctx.partyId} THEN executor.name ELSE customer.name END AS counterpart
    FROM contracts k
    JOIN lots l ON l.id = k.lot_id
    JOIN parties customer ON customer.id = k.customer_id
    JOIN parties executor ON executor.id = k.executor_id
    WHERE ${ctx.partyId} IN (k.customer_id, k.executor_id)
      AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.kind = 'CONTRACT' AND c.contract_id = k.id)
    ORDER BY k.id DESC`;
}

export async function openContractChat(ctx: Ctx, contractId: number): Promise<number> {
  if (!Number.isInteger(contractId)) fail('Договор не найден.');
  return tx(ctx, async (t) => {
    const [contract] = await t<{ title: string }[]>`
      SELECT l.title FROM contracts k JOIN lots l ON l.id = k.lot_id
      WHERE k.id = ${contractId} AND ${ctx.partyId} IN (k.customer_id, k.executor_id)`;
    if (!contract || isSupport(ctx)) fail('Договор не найден или недоступен.');
    await t`INSERT INTO conversations (kind, contract_id, subject, created_by)
      VALUES ('CONTRACT', ${contractId}, ${contract.title}, ${ctx.userId}) ON CONFLICT (kind, contract_id) DO NOTHING`;
    const [c] = await t<{ id: number }[]>`SELECT id FROM conversations WHERE kind = 'CONTRACT' AND contract_id = ${contractId}`;
    return c.id;
  });
}

/** Новые сообщения помечаются прочитанными тем, кто их открыл. */
export async function readMessages(ctx: Ctx, id: number): Promise<{ messages: ChatMessage[]; canWrite: boolean }> {
  const found = await access(ctx.sql, ctx, id);
  const rows = await ctx.sql<(Omit<ChatMessage, 'senderSide' | 'senderRole'> & { role: Role | null; side: string })[]>`
    SELECT m.id, m.body, m.system, m.sender_id = ${ctx.userId} AS mine, u.full_name AS sender_name, m.created_at, membership.role,
      CASE
        WHEN c.kind = 'CONTRACT' AND m.sender_party_id = k.customer_id THEN 'Заказчик'
        WHEN c.kind = 'CONTRACT' THEN 'Исполнитель'
        WHEN membership.role = 'SUPPORT' THEN 'Техподдержка'
        ELSE 'Заявитель'
      END AS side,
      COALESCE((SELECT json_agg(json_build_object('id', f.id, 'filename', f.filename, 'mime', f.mime, 'size', f.size) ORDER BY f.id)
        FROM message_attachments f WHERE f.message_id = m.id), '[]') AS files,
      COALESCE((SELECT json_agg(json_build_object('kind', x.kind, 'url', x.url, 'alt', x.alt) ORDER BY x.id)
        FROM message_media x WHERE x.message_id = m.id AND x.url LIKE 'data:image/svg+xml%'), '[]') AS media
    FROM messages m
    JOIN users u ON u.id = m.sender_id
    JOIN conversations c ON c.id = m.conversation_id
    LEFT JOIN contracts k ON k.id = c.contract_id
    LEFT JOIN memberships membership ON membership.user_id = m.sender_id AND membership.party_id = m.sender_party_id
    WHERE m.conversation_id = ${id} ORDER BY m.id`;
  const last = rows.at(-1)?.id;
  if (last) {
    await ctx.sql`INSERT INTO conversation_reads (conversation_id, user_id, last_read_id) VALUES (${id}, ${ctx.userId}, ${last})
      ON CONFLICT (conversation_id, user_id) DO UPDATE SET last_read_id = GREATEST(conversation_reads.last_read_id, EXCLUDED.last_read_id)`;
  }
  return {
    canWrite: found.canWrite,
    messages: rows.map(({ role, side, ...m }) => ({ ...m, senderSide: side, senderRole: role ? ROLES[role] : '' })),
  };
}

export async function togglePin(ctx: Ctx, id: number): Promise<boolean> {
  await access(ctx.sql, ctx, id);
  const removed = await ctx.sql`DELETE FROM conversation_pins WHERE conversation_id = ${id} AND user_id = ${ctx.userId}`;
  if (removed.count) return false;
  await ctx.sql`INSERT INTO conversation_pins (conversation_id, user_id) VALUES (${id}, ${ctx.userId}) ON CONFLICT DO NOTHING`;
  return true;
}

// Тип файла определяется по расширению на сервере: тому, что прислал браузер, не доверяем.
const PNG = [0x89, 0x50, 0x4e, 0x47];
const JPG = [0xff, 0xd8, 0xff];
const ZIP = [0x50, 0x4b, 0x03, 0x04];
const FILE_TYPES: Record<string, { mime: string; magic?: number[] }> = {
  jpg: { mime: 'image/jpeg', magic: JPG }, jpeg: { mime: 'image/jpeg', magic: JPG }, png: { mime: 'image/png', magic: PNG },
  gif: { mime: 'image/gif', magic: [0x47, 0x49, 0x46, 0x38] }, webp: { mime: 'image/webp', magic: [0x52, 0x49, 0x46, 0x46] },
  heic: { mime: 'image/heic' }, heif: { mime: 'image/heif' },
  mp4: { mime: 'video/mp4' }, mov: { mime: 'video/quicktime' }, webm: { mime: 'video/webm' },
  pdf: { mime: 'application/pdf', magic: [0x25, 0x50, 0x44, 0x46] }, txt: { mime: 'text/plain; charset=utf-8' },
  zip: { mime: 'application/zip', magic: ZIP },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', magic: ZIP },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', magic: ZIP },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', magic: ZIP },
  doc: { mime: 'application/msword' }, xls: { mime: 'application/vnd.ms-excel' }, ppt: { mime: 'application/vnd.ms-powerpoint' },
};

export interface Outgoing {
  body: string;
  files?: { name: string; bytes: Buffer }[];
  stickers?: StickerChoice[];
}

function prepare(message: Outgoing) {
  const body = message.body.trim();
  const files = (message.files ?? []).filter((f) => f.bytes.length);
  const stickers = message.stickers ?? [];
  if (!body && !files.length && !stickers.length) fail('Напишите сообщение, прикрепите файл или выберите стикер.');
  if (body.length > MAX_MESSAGE_LENGTH) fail('Сообщение слишком длинное.');
  if (files.length > MAX_CHAT_FILES || stickers.length > MAX_CHAT_FILES) fail(`Не больше ${MAX_CHAT_FILES} вложений за раз.`);
  return {
    body,
    files: files.map((f) => {
      const name = normalizeFilename(f.name);
      const type = FILE_TYPES[name.split('.').pop()?.toLowerCase() ?? ''];
      if (!type) fail(`Файл «${name}» такого типа прикрепить нельзя. Можно: фото, видео, PDF, Word, Excel, PowerPoint, ZIP, TXT.`);
      if (f.bytes.length > MAX_CHAT_FILE_BYTES) fail('Размер одного вложения — до 25 МБ.');
      if (type.magic && !type.magic.every((b, i) => f.bytes[i] === b)) fail(`Содержимое файла «${name}» не соответствует расширению.`);
      return { name, mime: type.mime, bytes: f.bytes };
    }),
    stickers: stickers.map((choice) => {
      const sticker = findSticker(choice.kind, choice.key);
      if (!sticker) fail('Такого стикера нет.');
      const kind = choice.kind as StickerKind;
      return { kind, url: stickerUrl(sticker, kind), alt: sticker.label };
    }),
  };
}

async function insertMessage(t: Tx, ctx: Ctx, conversationId: number, m: ReturnType<typeof prepare>, saved: string[]) {
  const [row] = await t<{ id: number }[]>`
    INSERT INTO messages (conversation_id, sender_id, sender_party_id, body, created_at)
    VALUES (${conversationId}, ${ctx.userId}, ${ctx.partyId}, ${m.body}, ${ctx.now()}) RETURNING id`;
  for (const file of m.files) {
    const key = randomBytes(24).toString('hex');
    await storage().put(key, file.bytes);
    saved.push(key);
    await t`INSERT INTO message_attachments (message_id, filename, mime, size, storage_key)
      VALUES (${row.id}, ${file.name}, ${file.mime}, ${file.bytes.length}, ${key})`;
  }
  for (const s of m.stickers) {
    await t`INSERT INTO message_media (message_id, provider, kind, url, preview_url, width, height, alt)
      VALUES (${row.id}, 'OPENMOJI', ${s.kind}, ${s.url}, ${s.url}, 200, 200, ${s.alt})`;
  }
}

/** Выполняет запись одной транзакцией и убирает уже сохранённые файлы, если она не прошла. */
async function write<T>(ctx: Ctx, fn: (t: Tx, saved: string[]) => Promise<T>): Promise<T> {
  const saved: string[] = [];
  try {
    return await tx(ctx, (t) => fn(t, saved));
  } catch (e) {
    await Promise.all(saved.map((key) => storage().remove(key)));
    throw e;
  }
}

export async function sendMessage(ctx: Ctx, conversationId: number, message: Outgoing): Promise<void> {
  const prepared = prepare(message);
  await write(ctx, async (t, saved) => {
    const found = await access(t, ctx, conversationId);
    if (!found.canWrite) fail('В этот чат можно только смотреть.');
    await insertMessage(t, ctx, conversationId, prepared, saved);
  });
}

/**
 * Обращение в техподдержку. С `sourceId` оно создаётся из чата договора и открывает
 * поддержке этот чат для чтения; обе стороны видят об этом запись в самом чате.
 */
export async function createTicket(ctx: Ctx, ticket: Outgoing & { subject: string; sourceId?: number }): Promise<number> {
  if (isSupport(ctx)) fail('Оператор поддержки отвечает в существующих обращениях.');
  const subject = ticket.subject.trim().slice(0, 200);
  if (!subject) fail('Укажите тему обращения.');
  const prepared = prepare(ticket);
  if (!prepared.body) fail('Опишите проблему.');

  return write(ctx, async (t, saved) => {
    let contractId: number | undefined;
    if (ticket.sourceId !== undefined) {
      const source = await access(t, ctx, ticket.sourceId);
      if (source.kind !== 'CONTRACT') fail('Техподдержку можно подключить только из чата по договору.');
      contractId = source.contractId ?? undefined;
      await t`SELECT id FROM conversations WHERE id = ${source.id} FOR UPDATE`;
      const [existing] = await t<{ id: number }[]>`
        SELECT a.support_conversation_id AS id FROM support_chat_access a
        JOIN conversation_participants p ON p.conversation_id = a.support_conversation_id
        WHERE a.conversation_id = ${source.id} AND p.party_id = ${ctx.partyId} LIMIT 1`;
      if (existing) {
        await insertMessage(t, ctx, existing.id, prepared, saved);
        return existing.id;
      }
    }

    const [c] = await t<{ id: number }[]>`
      INSERT INTO conversations (kind, subject, created_by) VALUES ('SUPPORT', ${subject}, ${ctx.userId}) RETURNING id`;
    await t`INSERT INTO conversation_participants (conversation_id, user_id, party_id) VALUES (${c.id}, ${ctx.userId}, ${ctx.partyId})`;
    await insertMessage(t, ctx, c.id, prepared, saved);

    if (ticket.sourceId !== undefined) {
      await t`INSERT INTO support_chat_access (conversation_id, support_conversation_id, requested_by)
        VALUES (${ticket.sourceId}, ${c.id}, ${ctx.userId})`;
      await t`INSERT INTO messages (conversation_id, sender_id, sender_party_id, body, system, created_at)
        VALUES (${ticket.sourceId}, ${ctx.userId}, ${ctx.partyId}, ${`${ctx.userName}: подключена техподдержка. Оператор может читать переписку в этом чате.`}, true, ${ctx.now()})`;
      await audit(t, ctx, 'В чат по договору подключена техподдержка', { contractId });
    }
    return c.id;
  });
}

export async function downloadMessageFile(ctx: Ctx, fileId: number) {
  if (!Number.isInteger(fileId)) fail('Вложение не найдено.');
  const [file] = await ctx.sql<{ filename: string; mime: string; storageKey: string; conversationId: number }[]>`
    SELECT f.filename, f.mime, f.storage_key, m.conversation_id
    FROM message_attachments f JOIN messages m ON m.id = f.message_id WHERE f.id = ${fileId}`;
  if (!file) fail('Вложение не найдено.');
  await access(ctx.sql, ctx, file.conversationId);
  return { filename: file.filename, mime: file.mime, bytes: await storage().get(file.storageKey) };
}
