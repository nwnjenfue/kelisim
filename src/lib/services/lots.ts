import { isValidDate, kzDate } from '../domain/calendar';
import { lineAmount, sum, tenge } from '../domain/money';
import { CONTRACT_KINDS, PROCUREMENT_METHODS, RULES, VAT_RATE_PERCENT, type ContractKind, type ProcurementMethod } from '../domain/rules';
import { assertTransition, type ApplicationStatus, type LotStatus } from '../domain/status';
import { audit, fail, require_, today, tx, type Ctx, type Tx } from './context';
import { getParty } from './parties';

export interface Lot {
  id: number;
  customerId: number;
  customerName: string;
  title: string;
  description: string;
  kind: ContractKind;
  method: ProcurementMethod;
  place: string;
  amount: bigint;
  advancePercent: number;
  offersDeadline: Date;
  executionDeadline: string;
  status: LotStatus;
  winnerApplicationId: number | null;
  protocolNumber: string;
  protocolDate: string | null;
  awardReason: string;
}

export interface Position {
  id: number;
  name: string;
  unit: string;
  qty: bigint;
  price: bigint;
}

export interface Application {
  id: number;
  lotId: number;
  executorId: number;
  executorName: string;
  executorBin: string;
  amount: bigint | null;
  comment: string;
  status: ApplicationStatus;
  submittedAt: Date;
}

export interface NewLot {
  title: string;
  description: string;
  kind: ContractKind;
  method: ProcurementMethod;
  place: string;
  advancePercent: number;
  offersDeadline: Date;
  executionDeadline: string;
  positions: { name: string; unit: string; qty: bigint; price: bigint }[];
}

export async function createLot(ctx: Ctx, d: NewLot): Promise<number> {
  require_(ctx, 'lot.manage');
  const party = await getParty(ctx.sql, ctx.partyId);
  if (!party.isCustomer) fail('Лоты создаёт только заказчик.');
  if (!(d.kind in CONTRACT_KINDS) || !(d.method in PROCUREMENT_METHODS)) fail('Неверный вид или способ закупки.');
  if (!d.title.trim() || !d.place.trim()) fail('Заполните наименование и место выполнения.');
  if (!d.positions.length) fail('Добавьте хотя бы одну позицию.');
  if (!Number.isInteger(d.advancePercent) || d.advancePercent < 0 || d.advancePercent > 100) fail('Аванс: целое число от 0 до 100.');
  if (Number.isNaN(d.offersDeadline.getTime()) || d.offersDeadline <= ctx.now()) fail('Окончание приёма заявок должно быть в будущем.');
  if (!isValidDate(d.executionDeadline) || d.executionDeadline <= kzDate(d.offersDeadline)) fail('Срок выполнения должен быть позже окончания приёма заявок.');
  for (const p of d.positions) {
    if (!p.name.trim() || !p.unit.trim() || p.qty <= 0n || p.price <= 0n) fail('В позициях заполните наименование, единицу, количество и цену.');
  }
  const amount = sum(d.positions.map((p) => lineAmount(p.qty, p.price)));

  return tx(ctx, async (t) => {
    const [lot] = await t<{ id: number }[]>`
      INSERT INTO lots (customer_id, title, description, kind, method, place, amount, advance_percent, offers_deadline, execution_deadline)
      VALUES (${ctx.partyId}, ${d.title.trim()}, ${d.description}, ${d.kind}, ${d.method}, ${d.place.trim()},
              ${amount}, ${d.advancePercent}, ${d.offersDeadline}, ${d.executionDeadline})
      RETURNING id`;
    for (const p of d.positions) {
      await t`INSERT INTO lot_positions (lot_id, name, unit, qty, price)
        VALUES (${lot.id}, ${p.name.trim()}, ${p.unit.trim()}, ${p.qty}, ${p.price})`;
    }
    await audit(t, ctx, `Лот создан на сумму ${tenge(amount)}`, { lotId: lot.id });
    return lot.id;
  });
}

async function ownLot(t: Tx, ctx: Ctx, id: number): Promise<Lot> {
  const [lot] = await t<Lot[]>`SELECT * FROM lots WHERE id = ${id} FOR UPDATE`;
  if (!lot || lot.customerId !== ctx.partyId) fail('Лот не найден.');
  return lot;
}

export async function publishLot(ctx: Ctx, lotId: number): Promise<void> {
  require_(ctx, 'lot.manage');
  await tx(ctx, async (t) => {
    const lot = await ownLot(t, ctx, lotId);
    assertTransition('lot', lot.status, 'PUBLISHED');
    if (lot.offersDeadline <= ctx.now()) fail('Срок приёма заявок уже прошёл.');
    const missing = await t<{ title: string }[]>`
      SELECT d.title FROM document_types d
      WHERE d.scope = 'LOT' AND d.required AND d.active
        AND (d.owner_id IS NULL OR d.owner_id = ${lot.customerId}) AND (d.kind IS NULL OR d.kind = ${lot.kind})
        AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.scope = 'LOT' AND a.entity_id = ${lotId} AND a.type_id = d.id)`;
    if (missing.length) fail(`Приложите обязательные документы: ${missing.map((m) => m.title).join('; ')}.`);
    await t`UPDATE lots SET status = 'PUBLISHED' WHERE id = ${lotId}`;
    await audit(t, ctx, 'Лот опубликован', { lotId });
  });
}

export async function cancelLot(ctx: Ctx, lotId: number): Promise<void> {
  require_(ctx, 'lot.manage');
  await tx(ctx, async (t) => {
    const lot = await ownLot(t, ctx, lotId);
    assertTransition('lot', lot.status, 'CANCELLED');
    await t`UPDATE lots SET status = 'CANCELLED' WHERE id = ${lotId}`;
    await audit(t, ctx, 'Лот отменён', { lotId });
  });
}

export async function submitApplication(
  ctx: Ctx,
  lotId: number,
  prices: Map<number, bigint>,
  comment: string,
): Promise<void> {
  require_(ctx, 'application.manage');
  const party = await getParty(ctx.sql, ctx.partyId);
  if (!party.isExecutor) fail('Заявку подаёт только исполнитель.');
  await tx(ctx, async (t) => {
    const [lot] = await t<Lot[]>`SELECT * FROM lots WHERE id = ${lotId} FOR UPDATE`;
    if (!lot || lot.status !== 'PUBLISHED') fail('Приём заявок по лоту не открыт.');
    if (lot.customerId === ctx.partyId) fail('Нельзя подать заявку на свой лот.');
    if (lot.offersDeadline <= ctx.now()) fail('Срок приёма заявок истёк.');
    const positions = await t<Position[]>`SELECT * FROM lot_positions WHERE lot_id = ${lotId}`;
    const amount = sum(
      positions.map((p) => {
        const price = prices.get(p.id);
        if (!price || price <= 0n) fail(`Укажите цену за единицу: ${p.name}.`);
        return lineAmount(p.qty, price);
      }),
    );
    if (amount > lot.amount) fail(`Ценовое предложение ${tenge(amount)} превышает выделенную сумму ${tenge(lot.amount)}.`);
    const [app] = await t<{ id: number }[]>`
      INSERT INTO applications (lot_id, executor_id, amount, comment, submitted_at)
      VALUES (${lotId}, ${ctx.partyId}, ${amount}, ${comment}, ${ctx.now()})
      ON CONFLICT (lot_id, executor_id)
      DO UPDATE SET amount = EXCLUDED.amount, comment = EXCLUDED.comment, status = 'SUBMITTED', submitted_at = EXCLUDED.submitted_at
      RETURNING id`;
    await t`DELETE FROM application_prices WHERE application_id = ${app.id}`;
    for (const p of positions) {
      await t`INSERT INTO application_prices (application_id, position_id, price) VALUES (${app.id}, ${p.id}, ${prices.get(p.id)!})`;
    }
    // Цена в журнал не пишется: предложения закрыты до окончания приёма.
    await audit(t, ctx, 'Подана заявка', { lotId });
  });
}

export async function withdrawApplication(ctx: Ctx, lotId: number): Promise<void> {
  require_(ctx, 'application.manage');
  await tx(ctx, async (t) => {
    const [lot] = await t<Lot[]>`SELECT * FROM lots WHERE id = ${lotId} FOR UPDATE`;
    if (!lot || lot.status !== 'PUBLISHED' || lot.offersDeadline <= ctx.now()) fail('Отозвать заявку можно только до окончания приёма.');
    const res = await t`UPDATE applications SET status = 'WITHDRAWN'
      WHERE lot_id = ${lotId} AND executor_id = ${ctx.partyId} AND status = 'SUBMITTED'`;
    if (!res.count) fail('Поданной заявки нет.');
    await audit(t, ctx, 'Заявка отозвана', { lotId });
  });
}

/**
 * Определение победителя и автоматическое формирование проекта договора.
 * Запрос ценовых предложений: наименьшая цена, при равенстве — поданная раньше.
 * Остальные способы: заказчик фиксирует результат протокола с обоснованием.
 */
export async function awardLot(
  ctx: Ctx,
  lotId: number,
  d: { applicationId?: number; protocolNumber: string; reason: string },
): Promise<number> {
  require_(ctx, 'lot.manage');
  if (!d.protocolNumber.trim()) fail('Укажите номер протокола об итогах.');
  return tx(ctx, async (t) => {
    const lot = await ownLot(t, ctx, lotId);
    assertTransition('lot', lot.status, 'AWARDED');
    if (lot.offersDeadline > ctx.now()) fail('Итоги подводятся после окончания приёма заявок.');
    const apps = await t<{ id: number; executorId: number; amount: bigint }[]>`
      SELECT id, executor_id, amount FROM applications
      WHERE lot_id = ${lotId} AND status = 'SUBMITTED' ORDER BY amount, submitted_at, id`;
    if (!apps.length) fail('Заявок нет. Отмените лот.');

    let winner = apps[0];
    if (lot.method !== 'PRICE_REQUEST') {
      winner = apps.find((a) => a.id === d.applicationId) ?? fail('Выберите победителя по протоколу.');
      if (!d.reason.trim()) fail('Укажите обоснование выбора по протоколу.');
    }

    await t`UPDATE applications SET status = CASE WHEN id = ${winner.id} THEN 'WON' ELSE 'LOST' END
      WHERE lot_id = ${lotId} AND status = 'SUBMITTED'`;
    await t`UPDATE lots SET status = 'AWARDED', winner_application_id = ${winner.id},
      protocol_number = ${d.protocolNumber.trim()}, protocol_date = ${today(ctx)}, award_reason = ${d.reason.trim()}
      WHERE id = ${lotId}`;

    const executor = await getParty(t, winner.executorId);
    const customer = await getParty(t, ctx.partyId);
    const year = today(ctx).slice(0, 4);
    const [{ n }] = await t<{ n: number }[]>`SELECT count(*)::int + 1 AS n FROM contracts WHERE customer_id = ${ctx.partyId}`;
    const validUntil = `${lot.executionDeadline.slice(0, 4)}-12-31`;
    const [contract] = await t<{ id: number }[]>`
      INSERT INTO contracts (number, contract_date, lot_id, kind, method, customer_id, executor_id, subject, place, total,
        vat_rate, advance_percent, retention_percent, execution_deadline, valid_until, needs_registration)
      VALUES (${`${customer.binIin.slice(-4)}/${year}/${n}`}, ${today(ctx)}, ${lotId}, ${lot.kind}, ${lot.method},
        ${ctx.partyId}, ${winner.executorId}, ${lot.title}, ${lot.place}, ${winner.amount},
        ${executor.vatPayer ? VAT_RATE_PERCENT : 0}, ${lot.advancePercent},
        ${lot.kind === 'SMR' ? RULES.smrRetentionPercent : 0}, ${lot.executionDeadline}, ${validUntil}, false)
      RETURNING id`;
    await t`INSERT INTO contract_items (contract_id, name, unit, qty, price)
      SELECT ${contract.id}, p.name, p.unit, p.qty, ap.price
      FROM lot_positions p JOIN application_prices ap ON ap.position_id = p.id AND ap.application_id = ${winner.id}
      WHERE p.lot_id = ${lotId} ORDER BY p.id`;
    await audit(t, ctx, `Победитель: ${executor.name}. Сформирован проект договора`, { lotId, contractId: contract.id });
    return contract.id;
  });
}

export async function listLots(ctx: Ctx) {
  return ctx.sql<(Lot & { applications: number; myStatus: ApplicationStatus | null })[]>`
    SELECT l.*, p.name AS customer_name,
      (SELECT count(*)::int FROM applications a WHERE a.lot_id = l.id AND a.status <> 'WITHDRAWN') AS applications,
      (SELECT a.status FROM applications a WHERE a.lot_id = l.id AND a.executor_id = ${ctx.partyId}) AS my_status
    FROM lots l JOIN parties p ON p.id = l.customer_id
    WHERE l.customer_id = ${ctx.partyId} OR l.status = 'PUBLISHED'
       OR EXISTS (SELECT 1 FROM applications a WHERE a.lot_id = l.id AND a.executor_id = ${ctx.partyId})
    ORDER BY l.created_at DESC, l.id DESC`;
}

export async function getLot(ctx: Ctx, id: number) {
  const [lot] = await ctx.sql<Lot[]>`
    SELECT l.*, p.name AS customer_name FROM lots l JOIN parties p ON p.id = l.customer_id WHERE l.id = ${id}`;
  if (!lot) fail('Лот не найден.');
  const own = lot.customerId === ctx.partyId;
  const apps = await ctx.sql<Application[]>`
    SELECT a.*, p.name AS executor_name, p.bin_iin AS executor_bin
    FROM applications a JOIN parties p ON p.id = a.executor_id
    WHERE a.lot_id = ${id} ORDER BY a.submitted_at`;
  const mine = apps.find((a) => a.executorId === ctx.partyId) ?? null;
  if (!own && lot.status !== 'PUBLISHED' && !mine) fail('Лот не найден.');

  // Заказчик видит участников и цены только после окончания приёма заявок.
  const opened = lot.offersDeadline <= ctx.now();
  const visible = own && opened ? apps.filter((a) => a.status !== 'WITHDRAWN').sort((a, b) => (a.amount! < b.amount! ? -1 : 1)) : [];
  const [positions, myPrices, [contract]] = await Promise.all([
    ctx.sql<Position[]>`SELECT * FROM lot_positions WHERE lot_id = ${id} ORDER BY id`,
    mine
      ? ctx.sql<{ positionId: number; price: bigint }[]>`SELECT position_id, price FROM application_prices WHERE application_id = ${mine.id}`
      : Promise.resolve([] as { positionId: number; price: bigint }[]),
    ctx.sql<{ id: number }[]>`SELECT id FROM contracts WHERE lot_id = ${id} AND (customer_id = ${ctx.partyId} OR executor_id = ${ctx.partyId})`,
  ]);
  return {
    lot,
    positions,
    own,
    opened,
    applications: visible,
    applicationCount: apps.filter((a) => a.status !== 'WITHDRAWN').length,
    mine,
    myPrices: new Map(myPrices.map((p) => [p.positionId, p.price])),
    contractId: contract?.id ?? null,
  };
}
