// Демонстрационные данные. Все организации и люди вымышленные.
// Запуск: npm run db:seed (только на пустой базе).
import { createSql } from '../src/lib/db/client';
import { parseMoney, parseQty } from '../src/lib/domain/money';
import { createAct, listActs, setInvoice } from '../src/lib/services/acts';
import { confirmSecurity, provideSecurity, updateDraft } from '../src/lib/services/contracts';
import { upload } from '../src/lib/services/documents';
import { awardLot, createLot, publishLot, submitApplication, getLot, type NewLot } from '../src/lib/services/lots';
import { listPayments, recordPayment } from '../src/lib/services/payments';
import { addProgress, addStage, finishStage, listProgress, listStages, reviewProgress } from '../src/lib/services/works';
import type { Ctx } from '../src/lib/services/context';
import { Clock, makeOrg, PDF, seedCalendar, testSign, type Org } from './lib/scenario';

if (process.env.NODE_ENV === 'production') throw new Error('Демо-данные запрещены в production.');
process.env.EDS_MODE = 'test';

const sql = createSql(process.env.DATABASE_URL!);
const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM parties`;
if (n) {
  console.log('В базе уже есть организации, демо-данные не добавлены. Чтобы начать заново: npm run db:reset && npm run db:seed');
  await sql.end();
  process.exit(0);
}
await seedCalendar(sql);

const clock = new Clock(Date.now() - 70 * 86_400_000);
const customer = await makeOrg(sql, clock, { name: 'ГУ «Демо-управление образования»', director: 'Сериков Арман Демоевич', customer: true });
const builder = await makeOrg(sql, clock, { name: 'ТОО «Демо Строй»', director: 'Ахметова Динара Демоевна', executor: true, vat: true });
const service = await makeOrg(sql, clock, { name: 'ТОО «Демо Сервис»', director: 'Ким Виктор Демоевич', executor: true });
const supervisor = await makeOrg(sql, clock, { name: 'ТОО «Демо Технадзор»', director: 'Омаров Ержан Демоевич', executor: true });

const foreman = await builder.member('FOREMAN', 'Жумабеков Нурлан (прораб)');
await builder.member('MANAGER', 'Петрова Анна (руководитель проекта)');
const accountant = await builder.member('ACCOUNTANT', 'Исаева Гульнара (бухгалтер)');
await customer.member('ACCEPTOR', 'Байжанов Тимур (приёмка)');
const inspector = await supervisor.member('SUPERVISOR', 'Омарова Салтанат (технадзор)');

async function lot(owner: Ctx, data: Omit<NewLot, 'offersDeadline' | 'executionDeadline'>, offersIn: number, executionIn: number) {
  const id = await createLot(owner, {
    ...data,
    offersDeadline: new Date(clock.now().getTime() + offersIn * 86_400_000),
    executionDeadline: clock.plus(executionIn),
  });
  await upload(owner, 'LOT', id, await typeId('Техническая спецификация', 'LOT'), 'tech-spec.pdf', PDF);
  await publishLot(owner, id);
  return id;
}

async function typeId(title: string, scope: string) {
  const [t] = await sql<{ id: number }[]>`SELECT id FROM document_types WHERE title = ${title} AND scope = ${scope}`;
  return t.id;
}

async function apply(org: Org, lotId: number, discount: bigint) {
  const { positions } = await getLot(org.director, lotId);
  await submitApplication(org.director, lotId, new Map(positions.map((p) => [p.id, (p.price * (100n - discount)) / 100n])), '');
}

const pos = (name: string, unit: string, qty: string, price: string) => ({ name, unit, qty: parseQty(qty), price: parseMoney(price) });

// 1. Строительный договор в работе: акт оплачен, второй на подписи.
const smr = await lot(customer.director, {
  title: 'Текущий ремонт кровли и фасада школы', description: 'Замена кровельного покрытия, ремонт и покраска фасада.\nМатериалы и работы по смете.',
  kind: 'SMR', method: 'PRICE_REQUEST', place: 'г. Астана, ул. Школьная, 5', advancePercent: 30,
  positions: [pos('Демонтаж и устройство кровли', 'м²', '1200', '14500'), pos('Ремонт и окраска фасада', 'м²', '2400', '6800')],
}, 5, 150);
await apply(builder, smr, 3n);
await apply(service, smr, 1n);
clock.forward(6);
const smrContract = await awardLot(customer.director, smr, { protocolNumber: 'П-101', reason: '' });
await updateDraft(customer.director, smrContract, {
  number: 'ШК-2026/14', validUntil: `${clock.plus(150).slice(0, 4)}-12-31`, needsRegistration: false, warrantyMonths: 24, retentionPercent: 5,
  techBin: supervisor.bin, authorBin: '', budgetCode: '261/011/159', defectDays: 10, suspensionDays: 30, designer: 'ТОО «Демо Проект»',
});
await testSign(customer.director, 'contract', smrContract);
await testSign(builder.director, 'contract', smrContract);
clock.forward(2);
for (const s of await sql<{ id: number }[]>`SELECT id FROM securities WHERE contract_id = ${smrContract}`) {
  await provideSecurity(builder.director, s.id, 'BANK_GUARANTEE', `БГ-${s.id}/26`);
  await confirmSecurity(customer.director, s.id);
}
const advance = (await listPayments(customer.director, smrContract))[0];
await recordPayment(customer.director, advance.id, { amount: advance.amount, paidOn: clock.date(), docNumber: 'ПП-311' });
await addStage(builder.director, smrContract, { name: 'Кровля', startDate: clock.date(), endDate: clock.plus(45) });
await addStage(builder.director, smrContract, { name: 'Фасад', startDate: clock.plus(30), endDate: clock.plus(120) });

const items = await sql<{ id: number }[]>`SELECT id FROM contract_items WHERE contract_id = ${smrContract} ORDER BY id`;
async function work(itemIndex: number, qty: string, note: string) {
  await addProgress(foreman, smrContract, { itemId: items[itemIndex].id, stageId: null, qty: parseQty(qty), workDate: clock.date(), note });
}
async function inspect() {
  for (const p of await listProgress(inspector, smrContract)) {
    if (p.status === 'SUBMITTED') await reviewProgress(inspector, p.id, true, '');
  }
}
async function act(from: string) {
  const id = await createAct(builder.director, smrContract, {
    periodFrom: from, periodTo: clock.date(), externalNumber: '',
    quantities: new Map((await sql<{ id: number; free: bigint }[]>`
      SELECT i.id, (COALESCE((SELECT sum(qty) FROM progress p WHERE p.item_id = i.id AND p.status = 'ACCEPTED'), 0)
        - COALESCE((SELECT sum(l.qty) FROM act_lines l JOIN acts a ON a.id = l.act_id WHERE l.item_id = i.id AND a.status IN ('DRAFT','SENT','EXTENDED','SIGNED')), 0))::bigint AS free
      FROM contract_items i WHERE i.contract_id = ${smrContract}`).map((r) => [r.id, r.free])),
  });
  await upload(builder.director, 'ACT', id, await typeId('Отчёт о внутристрановой ценности (приложение 53)', 'ACT'), 'vc-report.pdf', PDF);
  await testSign(inspector, 'act', id);
  await testSign(builder.director, 'act', id);
  return id;
}

const start = clock.date();
clock.forward(20);
await work(0, '700', 'Северный и восточный скаты');
await inspect();
const first = await act(start);
clock.forward(1);
await testSign(customer.director, 'act', first);
await setInvoice(accountant, first, 'ESF-000451', clock.date());
clock.forward(12);
const payment = (await listPayments(customer.director, smrContract)).find((p) => p.kind === 'ACT')!;
await recordPayment(customer.director, payment.id, { amount: payment.amount, paidOn: clock.date(), docNumber: 'ПП-398' });

clock.forward(26);
await work(0, '500', 'Кровля завершена');
await work(1, '900', 'Южный фасад');
await inspect();
const roof = (await listStages(builder.director, smrContract)).find((s) => s.name === 'Кровля')!;
await finishStage(builder.director, roof.id);
await act(start);
await work(1, '200', 'Западный фасад, ожидает проверки надзора');

// 2. Проект договора ждёт подписи заказчика.
const works = await lot(customer.director, {
  title: 'Благоустройство территории школы', description: 'Укладка брусчатки, озеленение.', kind: 'WORKS', method: 'PRICE_REQUEST',
  place: 'г. Астана, ул. Школьная, 5', advancePercent: 0,
  positions: [pos('Укладка брусчатки', 'м²', '600', '9200'), pos('Посадка деревьев', 'шт', '80', '7500')],
}, 1, 60);
await apply(service, works, 4n);
clock.forward(2);
await awardLot(customer.director, works, { protocolNumber: 'П-117', reason: '' });

// Часы переводим в настоящее: дальше — открытые лоты.
clock.forward((Date.now() - clock.now().getTime()) / 86_400_000);

const open = await lot(customer.director, {
  title: 'Техническое обслуживание пожарной сигнализации', description: 'Ежемесячное обслуживание в течение года.', kind: 'SERVICES', method: 'PRICE_REQUEST',
  place: 'г. Астана, 3 объекта', advancePercent: 0, positions: [pos('Обслуживание сигнализации', 'мес', '12', '85000')],
}, 7, 120);
await apply(service, open, 2n);

const left = (await listActs(customer.director)).filter((a) => a.status === 'SENT').length;
console.log(`Демо-данные добавлены. Актов на подписи у заказчика: ${left}.`);
await sql.end();
