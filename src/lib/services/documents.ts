import { randomBytes } from 'node:crypto';
import { loadAct } from './acts';
import { loadContract } from './contracts';
import { audit, fail, require_, tx, type Ctx, type Tx } from './context';
import { sha256 } from './signing';
import { storage } from '../storage';

export type Scope = 'PARTY' | 'LOT' | 'APPLICATION' | 'CONTRACT' | 'ACT';
export const SCOPE_LABEL: Record<Scope, string> = {
  PARTY: 'Организация',
  LOT: 'Лот',
  APPLICATION: 'Заявка',
  CONTRACT: 'Договор',
  ACT: 'Акт',
};

export const MAX_FILE_BYTES = 10 * 1024 * 1024;

const TYPES: Record<string, { mime: string; magic: number[] }> = {
  pdf: { mime: 'application/pdf', magic: [0x25, 0x50, 0x44, 0x46] },
  png: { mime: 'image/png', magic: [0x89, 0x50, 0x4e, 0x47] },
  jpg: { mime: 'image/jpeg', magic: [0xff, 0xd8, 0xff] },
  jpeg: { mime: 'image/jpeg', magic: [0xff, 0xd8, 0xff] },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', magic: [0x50, 0x4b, 0x03, 0x04] },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', magic: [0x50, 0x4b, 0x03, 0x04] },
};
export const ACCEPT = Object.keys(TYPES).map((e) => `.${e}`).join(',');

/**
 * Имя файла в читаемом виде. Некоторые браузеры присылают русские имена закодированными
 * («%D0%A2…») или в неверной кодировке («Ð¢…»); длинное имя укорачивается с конца,
 * расширение сохраняется.
 */
export function normalizeFilename(raw: string): string {
  let name = raw.normalize('NFC');
  if (/%[0-9A-Fa-f]{2}/.test(name)) {
    try {
      const decoded = decodeURIComponent(name);
      if (decoded && !/[\u0000-\u001f]/.test(decoded)) name = decoded;
    } catch {
      // не похоже на кодированное имя — оставляем как есть
    }
  } else if (/[ÐÑ][\u0080-\u00BF]/.test(name) && [...name].every((c) => c.charCodeAt(0) <= 0xff)) {
    const decoded = Buffer.from(name, 'latin1').toString('utf8');
    if (!decoded.includes('\uFFFD')) name = decoded;
  }
  name = name.replace(/[\\/\u0000-\u001f\u007f]/g, '_').trim();
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 && name.length - dot <= 8 ? name.slice(dot) : '';
  const base = [...(ext ? name.slice(0, dot) : name)].slice(0, 120).join('').trim();
  return (base || 'файл') + ext;
}

/** Тип файла определяется по расширению и проверяется по первым байтам. */
export function checkFile(filename: string, bytes: Buffer): { name: string; mime: string } {
  const name = normalizeFilename(filename);
  const type = TYPES[name.split('.').pop()?.toLowerCase() ?? ''];
  if (!type) fail('Разрешены файлы PDF, JPG, PNG, DOCX, XLSX.');
  if (!bytes.length || bytes.length > MAX_FILE_BYTES) fail('Размер файла: до 10 МБ.');
  if (!type.magic.every((b, i) => bytes[i] === b)) fail('Содержимое файла не соответствует расширению.');
  return { name, mime: type.mime };
}

interface Access {
  /** Можно ли загружать и удалять. */
  write: 'CUSTOMER' | 'EXECUTOR' | 'ANY' | null;
  /** Роль текущей организации по отношению к объекту. */
  as: 'CUSTOMER' | 'EXECUTOR' | 'SUPERVISOR' | 'ANY';
  /** Удалять можно, пока объект не зафиксирован. */
  deletable: boolean;
  customerId: number | null;
  kind: string | null;
  contractId?: number;
  lotId?: number;
}

/** Единая проверка доступа к документам любого объекта. Бросает, если объект не виден. */
export async function access(t: Tx | Ctx['sql'], ctx: Ctx, scope: Scope, id: number): Promise<Access> {
  const base = { customerId: null, kind: null };
  if (scope === 'PARTY') {
    if (id !== ctx.partyId) fail('Нет доступа.');
    return { ...base, write: 'ANY', as: 'ANY', deletable: true };
  }
  if (scope === 'LOT') {
    const [lot] = await t<{ customerId: number; status: string; kind: string }[]>`SELECT customer_id, status, kind FROM lots WHERE id = ${id}`;
    const own = lot?.customerId === ctx.partyId;
    if (!lot) fail('Лот не найден.');
    if (!own && lot.status !== 'PUBLISHED') {
      // Спецификация нужна участникам: подавшим заявку и сторонам договора, включая надзор.
      const [related] = await t`
        SELECT 1 FROM applications WHERE lot_id = ${id} AND executor_id = ${ctx.partyId}
        UNION SELECT 1 FROM contracts WHERE lot_id = ${id} AND status <> 'DRAFT'
          AND ${ctx.partyId} IN (executor_id, tech_supervisor_id, author_supervisor_id)`;
      if (!related) fail('Нет доступа.');
    }
    const open = lot.status === 'DRAFT' || lot.status === 'PUBLISHED';
    return { write: own && open ? 'CUSTOMER' : null, as: own ? 'CUSTOMER' : 'EXECUTOR', deletable: lot.status === 'DRAFT', customerId: lot.customerId, kind: lot.kind, lotId: id };
  }
  if (scope === 'APPLICATION') {
    const [a] = await t<{ executorId: number; customerId: number; offersDeadline: Date; status: string; kind: string; lotId: number }[]>`
      SELECT a.executor_id, l.customer_id, l.offers_deadline, l.status, l.kind, l.id AS lot_id
      FROM applications a JOIN lots l ON l.id = a.lot_id WHERE a.id = ${id}`;
    if (!a) fail('Заявка не найдена.');
    const mine = a.executorId === ctx.partyId;
    const open = a.status === 'PUBLISHED' && a.offersDeadline > ctx.now();
    // Заказчик видит документы заявок только после окончания приёма.
    if (!mine && !(a.customerId === ctx.partyId && a.offersDeadline <= ctx.now())) fail('Нет доступа.');
    return { write: mine && open ? 'EXECUTOR' : null, as: mine ? 'EXECUTOR' : 'CUSTOMER', deletable: open, customerId: a.customerId, kind: a.kind, lotId: a.lotId };
  }
  if (scope === 'CONTRACT') {
    const { contract, side } = await loadContract(t, ctx, id);
    const closed = contract.status === 'COMPLETED' || contract.status === 'TERMINATED';
    const as = side === 'CUSTOMER' || side === 'EXECUTOR' ? side : 'SUPERVISOR';
    return { write: closed ? null : 'ANY', as, deletable: contract.status === 'DRAFT', customerId: contract.customerId, kind: contract.kind, contractId: id };
  }
  const { act, contract, side } = await loadAct(t, ctx, id);
  const as = side === 'CUSTOMER' || side === 'EXECUTOR' ? side : 'SUPERVISOR';
  const open = ['DRAFT', 'SENT', 'EXTENDED'].includes(act.status);
  return { write: open ? 'ANY' : null, as, deletable: act.status === 'DRAFT', customerId: contract.customerId, kind: contract.kind, contractId: contract.id };
}

export interface Attachment {
  id: number;
  typeId: number | null;
  typeTitle: string | null;
  filename: string;
  size: number;
  sha256: string;
  partyId: number;
  partyName: string;
  createdAt: Date;
}

export interface DocumentType {
  id: number;
  ownerId: number | null;
  title: string;
  scope: Scope;
  kind: string | null;
  required: boolean;
  uploader: 'ANY' | 'CUSTOMER' | 'EXECUTOR';
  active: boolean;
}

export async function documentPanel(ctx: Ctx, scope: Scope, id: number) {
  const a = await access(ctx.sql, ctx, scope, id);
  const files = await ctx.sql<Attachment[]>`
    SELECT f.id, f.type_id, d.title AS type_title, f.filename, f.size, f.sha256, f.party_id, p.name AS party_name, f.created_at
    FROM attachments f JOIN parties p ON p.id = f.party_id LEFT JOIN document_types d ON d.id = f.type_id
    WHERE f.scope = ${scope} AND f.entity_id = ${id} ORDER BY f.created_at, f.id`;
  const types = await ctx.sql<DocumentType[]>`
    SELECT * FROM document_types
    WHERE scope = ${scope} AND active
      AND (owner_id IS NULL OR owner_id = ${a.customerId})
      AND (kind IS NULL OR kind = ${a.kind})
    ORDER BY required DESC, id`;
  const uploadable = a.write ? types.filter((t) => t.uploader === 'ANY' || a.as === 'ANY' || t.uploader === a.as) : [];
  return { files, types, uploadable, canUpload: a.write !== null, canDelete: a.deletable && a.write !== null };
}

export async function upload(ctx: Ctx, scope: Scope, id: number, typeId: number | null, filename: string, bytes: Buffer) {
  require_(ctx, 'document.upload');
  if (!(scope in SCOPE_LABEL)) fail('Неверный раздел документа.');
  const file = checkFile(filename, bytes);
  const a = await access(ctx.sql, ctx, scope, id);
  if (!a.write) fail('Добавлять документы сюда уже нельзя.');
  if (typeId) {
    const [type] = await ctx.sql<DocumentType[]>`SELECT * FROM document_types WHERE id = ${typeId} AND scope = ${scope} AND active
      AND (owner_id IS NULL OR owner_id = ${a.customerId}) AND (kind IS NULL OR kind = ${a.kind})`;
    if (!type) fail('Неверный тип документа.');
    if (type.uploader !== 'ANY' && a.as !== 'ANY' && type.uploader !== a.as) fail('Этот документ загружает другая сторона.');
  }
  const key = randomBytes(24).toString('hex');
  await storage().put(key, bytes);
  await tx(ctx, async (t) => {
    await t`INSERT INTO attachments (scope, entity_id, type_id, filename, mime, size, sha256, storage_key, party_id, user_id)
      VALUES (${scope}, ${id}, ${typeId}, ${file.name}, ${file.mime}, ${bytes.length}, ${sha256(bytes)}, ${key}, ${ctx.partyId}, ${ctx.userId})`;
    await audit(t, ctx, `Загружен документ «${file.name}»`, { contractId: a.contractId, lotId: a.lotId });
  });
}

/** Указать тип уже загруженному файлу, если при загрузке выбрали «Другой документ». */
export async function setAttachmentType(ctx: Ctx, attachmentId: number, typeId: number) {
  require_(ctx, 'document.upload');
  const [f] = await ctx.sql<{ scope: Scope; entityId: number; filename: string; partyId: number }[]>`
    SELECT scope, entity_id, filename, party_id FROM attachments WHERE id = ${attachmentId}`;
  if (!f || f.partyId !== ctx.partyId) fail('Файл не найден.');
  const a = await access(ctx.sql, ctx, f.scope, f.entityId);
  if (!a.write) fail('Менять тип этого документа уже нельзя.');
  const [type] = await ctx.sql<DocumentType[]>`SELECT * FROM document_types WHERE id = ${typeId} AND scope = ${f.scope} AND active
    AND (owner_id IS NULL OR owner_id = ${a.customerId}) AND (kind IS NULL OR kind = ${a.kind})`;
  if (!type) fail('Неверный тип документа.');
  if (type.uploader !== 'ANY' && a.as !== 'ANY' && type.uploader !== a.as) fail('Этот документ загружает другая сторона.');
  await tx(ctx, async (t) => {
    await t`UPDATE attachments SET type_id = ${typeId} WHERE id = ${attachmentId}`;
    await audit(t, ctx, `Документу «${f.filename}» указан тип «${type.title}»`, { contractId: a.contractId, lotId: a.lotId });
  });
}

export async function download(ctx: Ctx, attachmentId: number) {
  const [f] = await ctx.sql<{ scope: Scope; entityId: number; filename: string; mime: string; storageKey: string; sha256: string }[]>`
    SELECT scope, entity_id, filename, mime, storage_key, sha256 FROM attachments WHERE id = ${attachmentId}`;
  if (!f) fail('Файл не найден.');
  await access(ctx.sql, ctx, f.scope, f.entityId);
  const bytes = await storage().get(f.storageKey);
  if (sha256(bytes) !== f.sha256) fail('Файл повреждён: контрольная сумма не совпадает.');
  return { filename: f.filename, mime: f.mime, bytes };
}

export async function removeAttachment(ctx: Ctx, attachmentId: number) {
  require_(ctx, 'document.upload');
  const [f] = await ctx.sql<{ scope: Scope; entityId: number; filename: string; storageKey: string; partyId: number }[]>`
    SELECT scope, entity_id, filename, storage_key, party_id FROM attachments WHERE id = ${attachmentId}`;
  if (!f) fail('Файл не найден.');
  const a = await access(ctx.sql, ctx, f.scope, f.entityId);
  if (f.partyId !== ctx.partyId || !a.deletable || !a.write) fail('Этот файл уже нельзя удалить.');
  await tx(ctx, async (t) => {
    await t`DELETE FROM attachments WHERE id = ${attachmentId}`;
    await audit(t, ctx, `Удалён документ «${f.filename}»`, { contractId: a.contractId, lotId: a.lotId });
  });
  await storage().remove(f.storageKey);
}

export const listOwnTypes = (ctx: Ctx) =>
  ctx.sql<DocumentType[]>`SELECT * FROM document_types WHERE owner_id IS NULL OR owner_id = ${ctx.partyId} ORDER BY scope, id`;

/** Заказчик добавляет свои требования к документам. */
export async function addDocumentType(
  ctx: Ctx,
  d: { title: string; scope: Scope; kind: string | null; required: boolean; uploader: 'ANY' | 'CUSTOMER' | 'EXECUTOR' },
) {
  require_(ctx, 'org.manage');
  if (d.title.trim().length < 3) fail('Укажите название документа.');
  if (!(d.scope in SCOPE_LABEL)) fail('Неверный раздел.');
  await tx(ctx, async (t) => {
    const [customer] = await t`SELECT 1 FROM customers WHERE party_id = ${ctx.partyId}`;
    if (!customer && d.scope !== 'PARTY') fail('Требования к лотам, договорам и актам задаёт заказчик.');
    await t`INSERT INTO document_types (owner_id, title, scope, kind, required, uploader)
      VALUES (${ctx.partyId}, ${d.title.trim()}, ${d.scope}, ${d.kind}, ${d.required}, ${d.uploader})
      ON CONFLICT (owner_id, title, scope) DO UPDATE SET active = true, required = EXCLUDED.required, kind = EXCLUDED.kind, uploader = EXCLUDED.uploader`;
    await audit(t, ctx, `Добавлен тип документа «${d.title.trim()}»`);
  });
}

export async function disableDocumentType(ctx: Ctx, typeId: number) {
  require_(ctx, 'org.manage');
  const res = await ctx.sql`UPDATE document_types SET active = false WHERE id = ${typeId} AND owner_id = ${ctx.partyId}`;
  if (!res.count) fail('Системный тип документа отключить нельзя.');
}
