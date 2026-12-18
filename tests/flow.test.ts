/** Сквозной процесс на настоящей базе: лот → заявка → договор → работы → АВР → оплата. */
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Clock, makeOrg, PDF, seedCalendar, testSign, type Org } from '../scripts/lib/scenario';
import { createSql, type Sql } from '../src/lib/db/client';
import { parseMoney, parseQty, sum } from '../src/lib/domain/money';
import { toDocx } from '../src/lib/documents/docx';
import { fillTemplate } from '../src/lib/documents/contract';
import { fillTemplateKz } from '../src/lib/documents/contract-kz';
import { toPdf } from '../src/lib/documents/pdf';
import { moneyInWordsKz } from '../src/lib/domain/words';
import { buildDocument, contractData } from '../src/lib/documents/load';
import { assertSigner, readVerification } from '../src/lib/eds/verify';
import { createAct, extendReview, listActs, rejectAct, setInvoice, setPenalty, suggestedPenalty, loadAct } from '../src/lib/services/acts';
import { createAmendment, listAmendments } from '../src/lib/services/amendments';
import type { Ctx } from '../src/lib/services/context';
import { addSubcontract, commissionObject, confirmSecurity, listContracts, loadContract, provideSecurity, returnSecurity, terminateContract, updateDraft } from '../src/lib/services/contracts';
import { listTasks } from '../src/lib/services/deadlines';
import { download, documentPanel, normalizeFilename, setAttachmentType, upload } from '../src/lib/services/documents';
import { awardLot, createLot, getLot, publishLot, submitApplication } from '../src/lib/services/lots';
import { registry } from '../src/lib/services/parties';
import { listPayments, recordPayment } from '../src/lib/services/payments';
import { sign, signingPayload } from '../src/lib/services/signing';
import { addProgress, listProgress, reviewProgress } from '../src/lib/services/works';

let sql: Sql;

/** Минимум условий, без которых в тексте договора остались бы пустые места. */
const fillTerms = async (ctx: Ctx, id: number) => {
  const { contract } = await loadContract(ctx.sql, ctx, id);
  await updateDraft(ctx, id, {
    number: contract.number, validUntil: contract.validUntil, needsRegistration: false, warrantyMonths: 12, retentionPercent: 0,
    techBin: '', authorBin: '', budgetCode: '001/100/159', defectDays: 10, suspensionDays: 30, designer: '',
  });
};
const clock = new Clock(Date.parse('2026-09-01T06:00:00Z'));
let customer: Org, builder: Org, rival: Org, supervisor: Org, outsider: Org;
let inspector: Ctx;
let lotId: number, contractId: number;
let items: { id: number }[];

beforeAll(async () => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !url.endsWith('goszakup_test')) throw new Error('Нужен TEST_DATABASE_URL на базу goszakup_test (npm run db:setup).');
  sql = createSql(url);
  await sql.unsafe('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await sql.unsafe(readFileSync('src/lib/db/schema.sql', 'utf8'));
  await seedCalendar(sql);
  customer = await makeOrg(sql, clock, { name: 'ГУ «Тест-заказчик»', director: 'Директор Заказчика', customer: true });
  builder = await makeOrg(sql, clock, { name: 'ТОО «Тест-подрядчик»', director: 'Директор Подрядчика', executor: true, vat: true });
  rival = await makeOrg(sql, clock, { name: 'ТОО «Тест-конкурент»', director: 'Директор Конкурента', executor: true });
  supervisor = await makeOrg(sql, clock, { name: 'ТОО «Тест-надзор»', director: 'Директор Надзора', executor: true });
  outsider = await makeOrg(sql, clock, { name: 'ТОО «Посторонний»', director: 'Посторонний Человек', executor: true, customer: true });
  inspector = await supervisor.member('SUPERVISOR', 'Инспектор Надзора');
});

afterAll(async () => {
  await sql?.end();
});

const typeId = async (title: string) => (await sql<{ id: number }[]>`SELECT id FROM document_types WHERE title = ${title} LIMIT 1`)[0].id;
const attachReport = async (actId: number) =>
  upload(builder.director, 'ACT', actId, await typeId('Отчёт о внутристрановой ценности (приложение 53)'), 'vc.pdf', PDF);

function docxText(buffer: Buffer): string {
  // Достаём word/document.xml из zip без сторонних библиотек.
  let end = buffer.length - 22;
  while (buffer.readUInt32LE(end) !== 0x06054b50) end--;
  let offset = buffer.readUInt32LE(end + 16);
  for (;;) {
    const nameLen = buffer.readUInt16LE(offset + 28);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLen).toString();
    const size = buffer.readUInt32LE(offset + 20);
    const local = buffer.readUInt32LE(offset + 42);
    if (name === 'word/document.xml') {
      const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
      const raw = buffer.subarray(start, start + size);
      return (buffer.readUInt16LE(offset + 10) ? inflateRawSync(raw) : raw).toString('utf8').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '');
    }
    offset += 46 + nameLen + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
  }
}

describe('лот и заявки', () => {
  it('без обязательной технической спецификации лот не публикуется', async () => {
    lotId = await createLot(customer.director, {
      title: 'Ремонт кровли', description: 'Кровля и фасад', kind: 'SMR', method: 'PRICE_REQUEST', place: 'г. Астана', advancePercent: 30,
      offersDeadline: new Date(clock.now().getTime() + 5 * 86_400_000), executionDeadline: clock.plus(60),
      positions: [
        { name: 'Кровля', unit: 'м²', qty: parseQty('100'), price: parseMoney('10000') },
        { name: 'Фасад', unit: 'м²', qty: parseQty('33,333'), price: parseMoney('3000,07') },
      ],
    });
    await expect(publishLot(customer.director, lotId)).rejects.toThrow(/Техническая спецификация/);
    await upload(customer.director, 'LOT', lotId, await typeId('Техническая спецификация'), 'spec.pdf', PDF);
    await publishLot(customer.director, lotId);
  });

  it('предложение выше выделенной суммы отклоняется', async () => {
    const { positions } = await getLot(builder.director, lotId);
    await expect(submitApplication(builder.director, lotId, new Map(positions.map((p) => [p.id, p.price * 2n])), '')).rejects.toThrow(/превышает/);
  });

  it('заявки подаются, а цены закрыты до окончания приёма', async () => {
    const { positions } = await getLot(builder.director, lotId);
    await submitApplication(rival.director, lotId, new Map(positions.map((p) => [p.id, p.price])), '');
    await submitApplication(builder.director, lotId, new Map(positions.map((p) => [p.id, (p.price * 95n) / 100n])), '');
    const seen = await getLot(customer.director, lotId);
    expect(seen.applications).toHaveLength(0);
    expect(seen.applicationCount).toBe(2);
    await expect(awardLot(customer.director, lotId, { protocolNumber: '1', reason: '' })).rejects.toThrow(/после окончания/);
    const mine = await getLot(rival.director, lotId);
    expect(mine.applications).toHaveLength(0);
  });

  it('победитель — наименьшая цена; формируется проект договора', async () => {
    clock.forward(6);
    contractId = await awardLot(customer.director, lotId, { protocolNumber: 'П-1', reason: '' });
    const { contract } = await loadContract(sql, customer.director, contractId);
    expect(contract.executorId).toBe(builder.partyId);
    expect(contract.vatRate).toBe(16);
    expect(contract.retentionPercent).toBe(5);
  });
});

describe('договор', () => {
  it('проект не виден исполнителю и посторонним', async () => {
    await expect(loadContract(sql, builder.director, contractId)).rejects.toThrow(/не найден/);
    await expect(loadContract(sql, outsider.director, contractId)).rejects.toThrow(/не найден/);
    expect(await listContracts(outsider.director)).toHaveLength(0);
  });

  it('СМР нельзя подписать без технадзора', async () => {
    await expect(testSign(customer.director, 'contract', contractId)).rejects.toThrow(/технический надзор/);
  });

  it('подписывают заказчик, затем исполнитель; назначается обеспечение', async () => {
    await updateDraft(customer.director, contractId, {
      number: 'Т-1', validUntil: '2026-12-31', needsRegistration: false, warrantyMonths: 12, retentionPercent: 5,
      techBin: supervisor.bin, authorBin: '', budgetCode: '001/100/159', defectDays: 10, suspensionDays: 30, designer: 'ТОО «Проект»',
    });
    const manager = await customer.member('MANAGER', 'Менеджер Заказчика');
    await expect(testSign(manager, 'contract', contractId)).rejects.toThrow(/нет прав/);
    await expect(testSign(builder.director, 'contract', contractId)).rejects.toThrow(/не найден/);
    await testSign(customer.director, 'contract', contractId);
    await testSign(builder.director, 'contract', contractId);
    const { contract } = await loadContract(sql, builder.director, contractId);
    expect(contract.status).toBe('ACTIVE');
    const securities = await sql<{ kind: string; amount: bigint }[]>`SELECT kind, amount FROM securities WHERE contract_id = ${contractId} ORDER BY kind`;
    expect(securities.map((s) => s.kind)).toEqual(['ADVANCE', 'PERFORMANCE']);
  });

  it('текст договора заполнен без пустых полей', async () => {
    const data = await contractData(customer.director, contractId);
    const filled = fillTemplate(data);
    expect(filled.unfilled).toEqual([]);
    const text = filled.lines.join('\n');
    expect(text).not.toMatch(/[<>]/);
    expect(text).not.toContain('() теңге');
    expect(text).not.toContain('равную теңге');
    expect(text).toContain('Тест-подрядчик');
    expect(text).toContain('Директор Директор Подрядчика'); // должность и ФИО разделены
    expect(text.match(/^по специфике/gm)).toHaveLength(1);
    const word = docxText(await toDocx(await buildDocument(builder.director, 'contract', contractId)));
    expect(word).toContain('Реквизиты Сторон');
    // Обе подписи отмечены в самом документе.
    expect(word.match(/ТЕСТОВАЯ ПОДПИСЬ/g)).toHaveLength(2);
  });

  it('аванс назначается после подтверждения обеспечения', async () => {
    for (const s of await sql<{ id: number }[]>`SELECT id FROM securities WHERE contract_id = ${contractId}`) {
      await expect(confirmSecurity(customer.director, s.id)).rejects.toThrow();
      await provideSecurity(builder.director, s.id, 'BANK_GUARANTEE', 'БГ-1');
      await confirmSecurity(customer.director, s.id);
    }
    const [advance] = await listPayments(customer.director, contractId);
    expect(advance.kind).toBe('ADVANCE');
    await expect(recordPayment(builder.director, advance.id, { amount: 1n, paidOn: clock.date(), docNumber: 'x' })).rejects.toThrow(/заказчик/);
    await recordPayment(customer.director, advance.id, { amount: advance.amount, paidOn: clock.date(), docNumber: 'ПП-1' });
  });

  it('субподряд ограничен 30 %', async () => {
    const { contract } = await loadContract(sql, builder.director, contractId);
    await expect(
      addSubcontract(builder.director, contractId, { name: 'Суб', binIin: rival.bin, amount: contract.total / 2n, scope: 'всё' }),
    ).rejects.toThrow(/30/);
  });
});

describe('работы и акты', () => {
  let firstAct: number;
  let secondAct: number;

  const accept = async () => {
    for (const p of await listProgress(inspector, contractId)) {
      if (p.status === 'SUBMITTED') await reviewProgress(inspector, p.id, true, '');
    }
  };
  const work = (i: number, qty: string) =>
    addProgress(builder.director, contractId, { itemId: items[i].id, stageId: null, qty: parseQty(qty), workDate: clock.date(), note: '' });
  const makeAct = (quantities: [number, string][]) =>
    createAct(builder.director, contractId, {
      periodFrom: '2026-09-07', periodTo: clock.date(), externalNumber: '',
      quantities: new Map(quantities.map(([i, q]) => [items[i].id, parseQty(q)])),
    });
  const send = async (actId: number) => {
    await testSign(inspector, 'act', actId);
    await testSign(builder.director, 'act', actId);
  };

  it('объём нельзя завысить, а в акт идёт только принятый надзором', async () => {
    items = await sql<{ id: number }[]>`SELECT id FROM contract_items WHERE contract_id = ${contractId} ORDER BY id`;
    clock.forward(10);
    await expect(work(0, '101')).rejects.toThrow(/превышает остаток/);
    await work(0, '60');
    await expect(makeAct([[0, '60']])).rejects.toThrow(/не больше/);
    await accept();
    firstAct = await makeAct([[0, '60']]);
  });

  it('акт не отправить без обязательного отчёта и подписи надзора', async () => {
    await expect(testSign(builder.director, 'act', firstAct)).rejects.toThrow(/внутристрановой ценности/);
    await attachReport(firstAct);
    await expect(testSign(builder.director, 'act', firstAct)).rejects.toThrow(/Технический надзор/);
  });

  it('надзор получает задачу подтвердить акт, а исполнитель ждёт', async () => {
    const task = async (ctx: Ctx) => (await listTasks(ctx)).find((t) => t.href === `/acts/${firstAct}`)!;
    expect(await task(inspector)).toMatchObject({ title: 'Подтвердить акт надзором', mine: true });
    expect(await task(builder.director)).toMatchObject({ title: 'Подтвердить акт надзором', mine: false });
  });

  it('черновик не виден заказчику; после отправки — срок 3 рабочих дня', async () => {
    await expect(loadAct(sql, customer.director, firstAct)).rejects.toThrow(/не найден/);
    await send(firstAct);
    const { act } = await loadAct(sql, customer.director, firstAct);
    expect(act.status).toBe('SENT');
    expect(act.reviewDeadline).toBe('2026-09-22'); // отправлен в четверг 17.09
  });

  it('отказ только мотивированный; продление — до 10 рабочих дней', async () => {
    await expect(rejectAct(customer.director, firstAct, 'нет')).rejects.toThrow(/мотивированным/);
    await extendReview(customer.director, firstAct, 'Нужен контрольный обмер');
    const { act } = await loadAct(sql, customer.director, firstAct);
    expect(act.reviewDeadline).toBe('2026-10-01');
    await rejectAct(customer.director, firstAct, 'Объём кровли не подтверждается обмером на объекте');
  });

  it('отклонённый объём возвращается и включается в новый акт', async () => {
    secondAct = await makeAct([[0, '60']]);
    await attachReport(secondAct);
    await send(secondAct);
  });

  it('подписание фиксирует расчёт и назначает оплату', async () => {
    const stale = await signingPayload(customer.director, 'act', secondAct);
    await sign(customer.director, 'act', secondAct, { method: 'TEST', hash: stale.hash });
    const { act, contract } = await loadAct(sql, customer.director, secondAct);
    expect(act.status).toBe('SIGNED');
    expect(act.advanceOffset + act.retention + act.payable).toBe(act.amount);
    expect(act.retention).toBe((act.amount * 5n + 50n) / 100n);
    expect(act.advanceOffset).toBeGreaterThan(0n);
    const payment = (await listPayments(customer.director, contract.id)).find((p) => p.actNumber === act.number)!;
    expect(payment.dueDate).toBe('2026-10-19'); // 17.10 — суббота, перенос на понедельник
  });

  it('подписанный акт и журнал неизменяемы даже напрямую в базе', async () => {
    await expect(sql`UPDATE acts SET amount = 1 WHERE id = ${secondAct}`).rejects.toThrow(/нельзя изменить/);
    await expect(sql`DELETE FROM acts WHERE id = ${secondAct}`).rejects.toThrow();
    await expect(sql`UPDATE act_lines SET qty = 1 WHERE act_id = ${secondAct}`).rejects.toThrow(/нельзя изменить/);
    await expect(sql`DELETE FROM audit_log`).rejects.toThrow(/неизменяема/);
    await setInvoice(builder.director, secondAct, 'ЭСФ-1', clock.date());
  });

  it('просрочка даёт расчётную неустойку, которую удерживает заказчик', async () => {
    clock.forward(60);
    await work(0, '40');
    await work(1, '33,333');
    await accept();
    const last = await makeAct([[0, '40'], [1, '33,333']]);
    await attachReport(last);
    await send(last);
    const { act, contract } = await loadAct(sql, customer.director, last);
    const penalty = await suggestedPenalty(sql, contract, act, clock.date());
    expect(penalty.days).toBeGreaterThan(0);
    expect(penalty.amount).toBeGreaterThan(0n);
    await expect(setPenalty(customer.director, last, penalty.amount + 1n)).rejects.toThrow(/не может превышать/);
    await setPenalty(customer.director, last, penalty.amount);
    await testSign(customer.director, 'act', last);
  });

  it('сумма актов совпадает с договором до тиына; стройка исполнена после приёмки объекта', async () => {
    const acts = (await listActs(customer.director, contractId)).filter((a) => a.status === 'SIGNED');
    const { contract } = await loadContract(sql, customer.director, contractId);
    expect(sum(acts.map((a) => a.amount))).toBe(contract.total);
    expect(contract.status).toBe('ACTIVE');
    await commissionObject(customer.director, contractId, clock.date());
    // ст. 17 п. 9: пока не оплачено, договор не исполнен.
    expect((await loadContract(sql, customer.director, contractId)).contract.status).toBe('ACTIVE');
    const open = (await listPayments(customer.director, contractId)).filter((p) => p.left > 0n);
    expect(open.length).toBeGreaterThan(1);
    // Обеспечение возвращается уже после приёмки работ, не дожидаясь оплаты.
    const [security] = await sql<{ id: number }[]>`SELECT id FROM securities WHERE contract_id = ${contractId} LIMIT 1`;
    await returnSecurity(customer.director, security.id);
    for (const p of open) {
      expect((await loadContract(sql, customer.director, contractId)).contract.status).toBe('ACTIVE');
      await recordPayment(customer.director, p.id, { amount: p.left, paidOn: clock.date(), docNumber: 'ПП-9' });
    }
    expect((await loadContract(sql, customer.director, contractId)).contract.status).toBe('COMPLETED');
    const payments = await listPayments(customer.director, contractId);
    const retention = payments.find((p) => p.kind === 'RETENTION')!;
    expect(retention.amount).toBe(sum(acts.map((a) => a.retention)));
    const advance = payments.find((p) => p.kind === 'ADVANCE')!.amount;
    expect(sum(acts.map((a) => a.advanceOffset))).toBe(advance);
    // Аванс + акты + удержание + неустойка = сумма договора.
    expect(sum(payments.map((p) => p.amount)) + sum(acts.map((a) => a.penalty))).toBe(contract.total);
  });

  it('акт по форме 2-В формируется в Word', async () => {
    const text = docxText(await toDocx(await buildDocument(customer.director, 'act', secondAct)));
    expect(text).toContain('Акт выполненных работ № 2');
    expect(text).toContain('технического надзора');
    expect(text).toContain('ТЕСТОВАЯ ПОДПИСЬ');
  });
});

describe('изменения договора и доступ', () => {
  let other: number;

  beforeAll(async () => {
    const id = await createLot(customer.director, {
      title: 'Обслуживание', description: '', kind: 'SERVICES', method: 'TENDER', place: 'г. Астана', advancePercent: 0,
      offersDeadline: new Date(clock.now().getTime() + 86_400_000), executionDeadline: clock.plus(40),
      positions: [{ name: 'Обслуживание', unit: 'мес', qty: parseQty('3'), price: parseMoney('100000') }],
    });
    await upload(customer.director, 'LOT', id, await typeId('Техническая спецификация'), 'spec.pdf', PDF);
    await publishLot(customer.director, id);
    const { positions } = await getLot(rival.director, id);
    await submitApplication(rival.director, id, new Map([[positions[0].id, positions[0].price]]), '');
    clock.forward(2);
    const { applications } = await getLot(customer.director, id);
    other = await awardLot(customer.director, id, { applicationId: applications[0].id, protocolNumber: 'П-2', reason: 'Соответствует критериям' });
    await expect(testSign(customer.director, 'contract', other)).rejects.toThrow(/пустые места.*бюджетный код/);
    await fillTerms(customer.director, other);
    await testSign(customer.director, 'contract', other);
    await testSign(rival.director, 'contract', other);
  });

  it('акт услуг формируется по приложению 51', async () => {
    const data = await contractData(customer.director, other);
    const filled = fillTemplate(data);
    expect(filled.unfilled).toEqual([]);
    expect(filled.lines.join('\n')).not.toMatch(/[<>]|\(\) теңге|равную теңге|теңге, теңге/);
  });

  it('основание определяет, что можно менять', async () => {
    const [item] = await sql<{ id: number; price: bigint }[]>`SELECT id, price FROM contract_items WHERE contract_id = ${other}`;
    const change = (ground: string, qty: string, price: bigint) =>
      createAmendment(customer.director, other, { ground, description: 'Изменение потребности заказчика', newDeadline: null, items: new Map([[item.id, { qty: parseQty(qty), price }]]) });
    await expect(change('3', '4', item.price + 100n)).rejects.toThrow(/цена за единицу не меняется/);
    await expect(change('15', '2', item.price)).rejects.toThrow(/не меняются/);
    await expect(change('99', '2', item.price)).rejects.toThrow(/статьи 18/);
    await change('3', '2', item.price);
    const [a] = await listAmendments(customer.director, other);
    await testSign(customer.director, 'amendment', a.id);
    await testSign(rival.director, 'amendment', a.id);
    const { contract } = await loadContract(sql, rival.director, other);
    expect(contract.total).toBe(parseMoney('200000'));
  });

  it('расторжение только по основанию закона', async () => {
    await expect(terminateContract(customer.director, other, '8', 'по соглашению сторон')).rejects.toThrow(/основание/);
    await terminateContract(customer.director, other, '2', 'Услуги не оказываются два месяца');
    expect((await loadContract(sql, customer.director, other)).contract.status).toBe('TERMINATED');
  });

  it('файлы чужого договора недоступны, подмена формата отклоняется', async () => {
    const panel = await documentPanel(builder.director, 'LOT', lotId);
    await expect(upload(customer.director, 'PARTY', customer.partyId, null, 'x.pdf', Buffer.from('<script>'))).rejects.toThrow(/не соответствует/);
    await expect(upload(customer.director, 'PARTY', customer.partyId, null, 'x.exe', PDF)).rejects.toThrow(/Разрешены/);
    expect(panel.files).toHaveLength(1);
    const [actFile] = await sql<{ id: number }[]>`SELECT id FROM attachments WHERE scope = 'ACT' LIMIT 1`;
    await expect(download(outsider.director, actFile.id)).rejects.toThrow(/не найден/);
    await expect(documentPanel(outsider.director, 'CONTRACT', contractId)).rejects.toThrow(/не найден/);
  });

  it('надзор видит спецификацию лота своего договора, посторонний — нет', async () => {
    await expect(documentPanel(inspector, 'LOT', lotId)).resolves.toMatchObject({ canUpload: false });
    await expect(documentPanel(outsider.director, 'LOT', lotId)).rejects.toThrow(/Нет доступа/);
  });

  it('русские имена файлов сохраняются читаемо, даже если браузер их закодировал', () => {
    const original = 'Техническая спецификация для дизайнеров.docx';
    expect(normalizeFilename(original)).toBe(original);
    expect(normalizeFilename(encodeURIComponent(original))).toBe(original);
    expect(normalizeFilename(Buffer.from(original, 'utf8').toString('latin1'))).toBe(original);
    expect(normalizeFilename('отчёт 100%.pdf')).toBe('отчёт 100%.pdf');
    expect(normalizeFilename('../../etc/passwd')).toBe('.._.._etc_passwd');
    const long = `${'Очень длинное название '.repeat(15)}.docx`;
    const short = normalizeFilename(encodeURIComponent(long));
    expect(short.endsWith('.docx')).toBe(true);
    expect(short.startsWith('Очень длинное')).toBe(true);
    expect(short.length).toBeLessThanOrEqual(130);
  });

  it('тип загруженного файла можно указать позже, но только в своём разделе', async () => {
    const id = await createLot(customer.director, {
      title: 'Тип позже', description: '', kind: 'WORKS', method: 'PRICE_REQUEST', place: 'г. Астана', advancePercent: 0,
      offersDeadline: new Date(clock.now().getTime() + 86_400_000), executionDeadline: clock.plus(30),
      positions: [{ name: 'Работа', unit: 'м²', qty: parseQty('1'), price: parseMoney('1000') }],
    });
    await upload(customer.director, 'LOT', id, null, 'спецификация.pdf', PDF);
    await expect(publishLot(customer.director, id)).rejects.toThrow(/Техническая спецификация/);
    const [file] = await sql<{ id: number }[]>`SELECT id FROM attachments WHERE scope = 'LOT' AND entity_id = ${id}`;
    await expect(setAttachmentType(outsider.director, file.id, await typeId('Техническая спецификация'))).rejects.toThrow(/не найден/);
    await setAttachmentType(customer.director, file.id, await typeId('Техническая спецификация'));
    await publishLot(customer.director, id);
  });

  it('реестры заказчиков и исполнителей раздельные', async () => {
    const customers = await registry(customer.director, 'customers', '');
    const executors = await registry(customer.director, 'executors', 'подрядчик');
    expect(customers.map((r) => r.name)).not.toContain('ТОО «Тест-подрядчик»');
    expect(executors.map((r) => r.name)).toEqual(['ТОО «Тест-подрядчик»']);
  });

  it('сроки собираются без ошибок для всех ролей', async () => {
    for (const ctx of [customer.director, builder.director, inspector, outsider.director]) {
      await expect(listTasks(ctx)).resolves.toBeInstanceOf(Array);
    }
  });
});

describe('защита подписи', () => {
  it('тестовая подпись запрещена вне режима разработки', async () => {
    const id = await createLot(customer.director, {
      title: 'Покраска', description: '', kind: 'WORKS', method: 'PRICE_REQUEST', place: 'г. Астана', advancePercent: 0,
      offersDeadline: new Date(clock.now().getTime() + 86_400_000), executionDeadline: clock.plus(30),
      positions: [{ name: 'Покраска', unit: 'м²', qty: parseQty('10'), price: parseMoney('1000') }],
    });
    await upload(customer.director, 'LOT', id, await typeId('Техническая спецификация'), 'spec.pdf', PDF);
    await publishLot(customer.director, id);
    const { positions } = await getLot(builder.director, id);
    await submitApplication(builder.director, id, new Map([[positions[0].id, positions[0].price]]), '');
    clock.forward(2);
    const draft = await awardLot(customer.director, id, { protocolNumber: 'П-3', reason: '' });
    await fillTerms(customer.director, draft);
    const { hash } = await signingPayload(customer.director, 'contract', draft);

    const previous = process.env.EDS_MODE;
    process.env.EDS_MODE = 'eds';
    try {
      await expect(sign(customer.director, 'contract', draft, { method: 'TEST', hash })).rejects.toThrow(/Тестовая подпись отключена/);
    } finally {
      process.env.EDS_MODE = previous;
    }
    // Подпись устаревшего содержимого не принимается.
    await expect(sign(customer.director, 'contract', draft, { method: 'TEST', hash: 'другой' })).rejects.toThrow(/Документ изменился/);
    expect((await loadContract(sql, customer.director, draft)).contract.status).toBe('DRAFT');
  });

  it('ответ NCANode: отозванный, непроверенный и недействительный сертификат отклоняются', () => {
    const cert = { valid: true, keyUsage: 'SIGN' as const, subject: { iin: 'IIN900000000001', bin: 'BIN900000000002', commonName: 'ТЕСТ' }, revocations: [{ revoked: false }] };
    const ok = { valid: true, signers: [{ certificates: [cert] }] };
    expect(readVerification(ok)).toMatchObject({ iin: '900000000001', bin: '900000000002' });
    expect(() => readVerification({ ...ok, valid: false })).toThrow(/недействительна/);
    expect(() => readVerification({ valid: true, signers: [{ certificates: [{ ...cert, revocations: [{ revoked: true }] }] }] })).toThrow(/отозван/);
    expect(() => readVerification({ valid: true, signers: [{ certificates: [{ ...cert, revocations: [] }] }] })).toThrow(/отозван/);
    expect(() => readVerification({ valid: true, signers: [] })).toThrow(/одна подпись/);
  });

  it('причина отказа проверки называется пользователю', () => {
    const failed = (subIndication: string) => () => readVerification({ valid: false, signers: [{ certificates: [], subIndication }] });
    expect(failed('CERT_REVOKED')).toThrow(/отозван/);
    expect(failed('REVOCATION_DATA_MISSING')).toThrow(/сервер НУЦ РК не ответил/);
  });

  it('сертификат должен соответствовать человеку, организации и полномочиям', () => {
    const cert = { iin: '900000000001', bin: '900000000019', keyUsage: 'SIGN' as const, keyUser: ['ORGANIZATION', 'CEO'] };
    const legal = { iin: '900000000001', partyKind: 'LEGAL' as const, partyBin: '900000000019', needsAuthority: true };
    expect(() => assertSigner(cert, legal)).not.toThrow();
    expect(() => assertSigner({ ...cert, iin: '900000000002' }, legal)).toThrow(/ИИН/);
    expect(() => assertSigner({ ...cert, bin: null }, legal)).toThrow(/юридического лица/);
    expect(() => assertSigner({ ...cert, keyUsage: 'AUTH' }, legal)).toThrow(/авторизации/);
    const employee = { ...cert, keyUser: ['ORGANIZATION', 'EMPLOYEE'] };
    expect(() => assertSigner(employee, legal)).toThrow(/первый руководитель/);
    expect(() => assertSigner(employee, { ...legal, needsAuthority: false })).not.toThrow(); // эксперт надзора
    expect(() => assertSigner(cert, { ...legal, partyKind: 'INDIVIDUAL', partyBin: legal.iin })).toThrow(/личным ключом/);
  });
});

describe('договор на двух языках и PDF', () => {
  it('сначала казахский текст, потом русский, без незаполненных мест', async () => {
    const [{ id }] = await sql<{ id: number }[]>`SELECT id FROM contracts ORDER BY id LIMIT 1`;
    const data = await contractData(customer.director, id);
    const kz = fillTemplateKz(data);
    expect(kz.unfilled).toEqual([]);
    expect(kz.lines.join('\n')).not.toMatch(/[<>]|_{3,}|\(\)/);

    const doc = await buildDocument(customer.director, 'contract', id);
    const text = doc.blocks.map((b) => (b.type === 'p' || b.type === 'h' ? b.text : '')).join('\n');
    expect(text.indexOf(kz.title)).toBeGreaterThanOrEqual(0);
    expect(text.indexOf(kz.title)).toBeLessThan(text.indexOf(fillTemplate(data).title));

    const pdf = await toPdf(doc);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(20_000);
  });

  it('сумма прописью по-казахски', () => {
    expect(moneyInWordsKz(parseMoney('44000000'))).toBe('қырық төрт миллион теңге 00 тиын');
    expect(moneyInWordsKz(parseMoney('1000000'))).toBe('бір миллион теңге 00 тиын');
    expect(moneyInWordsKz(parseMoney('100200,05'))).toBe('жүз мың екі жүз теңге 05 тиын');
  });
});
