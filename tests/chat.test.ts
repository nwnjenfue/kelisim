/** Чаты и техподдержка: прежде всего — кто что видит. */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Clock, makeOrg, PDF, seedCalendar, type Org } from '../scripts/lib/scenario';
import { createSql, type Sql } from '../src/lib/db/client';
import { parseMoney, parseQty } from '../src/lib/domain/money';
import {
  chatContracts, createTicket, downloadMessageFile, listConversations, openContractChat, readMessages, sendMessage, togglePin,
} from '../src/lib/services/chat';
import type { Ctx } from '../src/lib/services/context';
import { upload } from '../src/lib/services/documents';
import { awardLot, createLot, getLot, publishLot, submitApplication } from '../src/lib/services/lots';
import { saveMember } from '../src/lib/services/parties';

let sql: Sql;
const clock = new Clock(Date.parse('2026-09-01T06:00:00Z'));
let customer: Org, builder: Org, outsider: Org;
let operator: Ctx;
let contractId: number;
let chatId: number;

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

beforeAll(async () => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !url.endsWith('goszakup_test')) throw new Error('Нужен TEST_DATABASE_URL на базу goszakup_test (npm run db:setup).');
  sql = createSql(url);
  await sql.unsafe('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await sql.unsafe(readFileSync('src/lib/db/schema.sql', 'utf8'));
  await seedCalendar(sql);
  customer = await makeOrg(sql, clock, { name: 'ГУ «Чат-заказчик»', director: 'Заказчик Чата', customer: true });
  builder = await makeOrg(sql, clock, { name: 'ТОО «Чат-исполнитель»', director: 'Исполнитель Чата', executor: true });
  outsider = await makeOrg(sql, clock, { name: 'ТОО «Посторонний»', director: 'Посторонний Человек', executor: true, customer: true });

  // Организацию поддержки и оператора заводят так же, как scripts/create-support.ts: напрямую в базе.
  const [party] = await sql<{ id: number }[]>`INSERT INTO parties (kind, bin_iin, name) VALUES ('LEGAL', '999999999999', 'Техническая поддержка') RETURNING id`;
  const [user] = await sql<{ id: number }[]>`INSERT INTO users (iin, full_name) VALUES ('999999999998', 'Оператор') RETURNING id`;
  await sql`INSERT INTO memberships (user_id, party_id, role) VALUES (${user.id}, ${party.id}, 'SUPPORT')`;
  operator = { sql, userId: user.id, partyId: party.id, role: 'SUPPORT', userName: 'Оператор', iin: '999999999998', authMethod: 'TEST', now: clock.now };

  const lotId = await createLot(customer.director, {
    title: 'Ремонт кабинета', description: 'Ремонт', kind: 'SMR', method: 'PRICE_REQUEST', place: 'г. Астана', advancePercent: 0,
    offersDeadline: new Date(clock.now().getTime() + 5 * 86_400_000), executionDeadline: clock.plus(60),
    positions: [{ name: 'Ремонт', unit: 'усл.', qty: parseQty('1'), price: parseMoney('1000000') }],
  });
  await upload(customer.director, 'LOT', lotId, (await sql<{ id: number }[]>`SELECT id FROM document_types WHERE title = 'Техническая спецификация' LIMIT 1`)[0].id, 'spec.pdf', PDF);
  await publishLot(customer.director, lotId);
  const { positions } = await getLot(builder.director, lotId);
  await submitApplication(builder.director, lotId, new Map(positions.map((x) => [x.id, x.price])), '');
  clock.forward(6);
  contractId = await awardLot(customer.director, lotId, { protocolNumber: 'П-1', reason: '' });
});

afterAll(async () => {
  await sql?.end();
});

describe('чат по договору', () => {
  it('открывают только стороны договора', async () => {
    expect((await chatContracts(customer.director)).map((c) => c.id)).toEqual([contractId]);
    await expect(openContractChat(outsider.director, contractId)).rejects.toThrow(/недоступен/);
    await expect(openContractChat(operator, contractId)).rejects.toThrow(/недоступен/);
    chatId = await openContractChat(customer.director, contractId);
    expect(await openContractChat(builder.director, contractId)).toBe(chatId);
    expect(await chatContracts(builder.director)).toEqual([]);
  });

  it('считает непрочитанные и сбрасывает счётчик после чтения', async () => {
    await sendMessage(customer.director, chatId, { body: 'Здравствуйте' });
    expect((await listConversations(builder.director, 'CONTRACT'))[0]).toMatchObject({ unread: 1, lastMessage: 'Здравствуйте', counterpart: 'ГУ «Чат-заказчик»' });
    expect((await listConversations(customer.director, 'CONTRACT'))[0].unread).toBe(0);
    const { messages, canWrite } = await readMessages(builder.director, chatId);
    expect(canWrite).toBe(true);
    expect(messages[0]).toMatchObject({ body: 'Здравствуйте', mine: false, senderSide: 'Заказчик' });
    expect((await listConversations(builder.director, 'CONTRACT'))[0].unread).toBe(0);
  });

  it('посторонний и техподдержка без приглашения ничего не видят', async () => {
    for (const ctx of [outsider.director, operator]) {
      await expect(readMessages(ctx, chatId)).rejects.toThrow(/доступ запрещён/);
      await expect(sendMessage(ctx, chatId, { body: 'x' })).rejects.toThrow(/доступ запрещён/);
      await expect(togglePin(ctx, chatId)).rejects.toThrow(/доступ запрещён/);
      expect(await listConversations(ctx, 'CONTRACT')).toEqual([]);
    }
  });

  it('проверяет вложения по содержимому и не отдаёт их чужим', async () => {
    await expect(sendMessage(customer.director, chatId, { body: '', files: [{ name: 'virus.svg', bytes: png }] })).rejects.toThrow(/такого типа/);
    await expect(sendMessage(customer.director, chatId, { body: '', files: [{ name: 'photo.png', bytes: PDF }] })).rejects.toThrow(/не соответствует/);
    await expect(sendMessage(customer.director, chatId, { body: '   ' })).rejects.toThrow(/Напишите/);
    await expect(sendMessage(customer.director, chatId, { body: '', stickers: [{ kind: 'STICKER', key: 'нет' }] })).rejects.toThrow(/нет/);
    await sendMessage(customer.director, chatId, { body: '', files: [{ name: 'фото.png', bytes: png }], stickers: [{ kind: 'GIF', key: 'hello' }] });
    const last = (await readMessages(builder.director, chatId)).messages.at(-1)!;
    expect(last.media[0].url).toMatch(/^data:image\/svg\+xml/);
    expect(last.files[0]).toMatchObject({ filename: 'фото.png', mime: 'image/png' });
    expect((await downloadMessageFile(builder.director, last.files[0].id)).bytes.equals(png)).toBe(true);
    await expect(downloadMessageFile(outsider.director, last.files[0].id)).rejects.toThrow(/доступ запрещён/);
    await expect(downloadMessageFile(operator, last.files[0].id)).rejects.toThrow(/доступ запрещён/);
  });
});

describe('техподдержка', () => {
  let customerTicket: number;
  let builderTicket: number;

  it('из чата договора открывает поддержке этот чат только для чтения', async () => {
    await expect(createTicket(outsider.director, { subject: 'Чужой чат', body: 'x', sourceId: chatId })).rejects.toThrow(/доступ запрещён/);
    customerTicket = await createTicket(customer.director, { subject: 'Нет ответа', body: 'Помогите', sourceId: chatId });
    const [ticket] = await listConversations(operator, 'SUPPORT');
    expect(ticket).toMatchObject({ id: customerTicket, sourceId: chatId, counterpart: 'ГУ «Чат-заказчик»' });
    const seen = await readMessages(operator, chatId);
    expect(seen.canWrite).toBe(false);
    await expect(sendMessage(operator, chatId, { body: 'x' })).rejects.toThrow(/только смотреть/);
    // Вторая сторона видит запись о подключении прямо в чате.
    expect((await readMessages(builder.director, chatId)).messages.at(-1)).toMatchObject({ system: true });
  });

  it('вторая сторона создаёт своё обращение, и чужие не видны', async () => {
    builderTicket = await createTicket(builder.director, { subject: 'Тоже вопрос', body: 'Помогите и нам', sourceId: chatId });
    expect(builderTicket).not.toBe(customerTicket);
    await expect(readMessages(builder.director, customerTicket)).rejects.toThrow(/доступ запрещён/);
    await expect(readMessages(outsider.director, builderTicket)).rejects.toThrow(/доступ запрещён/);
    expect((await listConversations(customer.director, 'SUPPORT')).map((c) => c.id)).toEqual([customerTicket]);
    expect(await listConversations(operator, 'SUPPORT')).toHaveLength(2);
  });

  it('повторное обращение из того же чата дописывается в прежнее', async () => {
    expect(await createTicket(customer.director, { subject: 'Ещё раз', body: 'Дополнение', sourceId: chatId })).toBe(customerTicket);
    await sendMessage(operator, customerTicket, { body: 'Разбираемся' });
    const thread = (await readMessages(customer.director, customerTicket)).messages;
    expect(thread.map((m) => m.body)).toEqual(['Помогите', 'Дополнение', 'Разбираемся']);
    expect(thread.at(-1)!.senderSide).toBe('Техподдержка');
  });

  it('роль техподдержки нельзя выдать из настроек организации', async () => {
    await expect(saveMember(customer.director, { iin: customer.director.iin.replace(/^./, '8'), fullName: 'Самозванец', role: 'SUPPORT', active: true })).rejects.toThrow();
    const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM memberships WHERE role = 'SUPPORT'`;
    expect(n).toBe(1);
  });
});
