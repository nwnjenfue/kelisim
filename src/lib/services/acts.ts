import { availableQty, executorPenalty, settleAct, type Settlement } from '../domain/calc';
import { addWorkingDays, formatDate, isValidDate } from '../domain/calendar';
import { formatQty, lineAmount, sum, tenge } from '../domain/money';
import { RULES } from '../domain/rules';
import { assertTransition, type ActStatus } from '../domain/status';
import { itemsWithProgress, loadContract, type Contract } from './contracts';
import { audit, fail, loadCalendar, require_, today, tx, type Ctx, type Tx } from './context';

export interface Act {
  id: number;
  contractId: number;
  number: number;
  status: ActStatus;
  periodFrom: string;
  periodTo: string;
  amount: bigint;
  externalNumber: string;
  sentOn: string | null;
  reviewDeadline: string | null;
  signedOn: string | null;
  signedAt: Date | null;
  rejectedOn: string | null;
  rejectionReason: string | null;
  extensionReason: string | null;
  advanceOffset: bigint;
  retention: bigint;
  penalty: bigint;
  penaltyDays: number;
  payable: bigint;
  esfNumber: string;
  esfDate: string | null;
}

export interface ActLine {
  itemId: number;
  name: string;
  unit: string;
  qty: bigint;
  price: bigint;
  amount: bigint;
}

export async function loadAct(t: Tx | Ctx['sql'], ctx: Ctx, id: number, lock = false) {
  const [act] = lock
    ? await t<Act[]>`SELECT * FROM acts WHERE id = ${id} FOR UPDATE`
    : await t<Act[]>`SELECT * FROM acts WHERE id = ${id}`;
  if (!act) fail('Акт не найден.');
  const { contract, side } = await loadContract(t, ctx, act.contractId, lock);
  // Черновик акта заказчик не видит: он ещё не предъявлен.
  if (side === 'CUSTOMER' && (act.status === 'DRAFT' || (act.status === 'CANCELLED' && !act.sentOn))) fail('Акт не найден.');
  return { act, contract, side };
}

export const actLines = (t: Tx | Ctx['sql'], actId: number) =>
  t<ActLine[]>`SELECT l.item_id, i.name, i.unit, l.qty, l.price, l.amount
    FROM act_lines l JOIN contract_items i ON i.id = l.item_id WHERE l.act_id = ${actId} ORDER BY l.item_id`;

export async function createAct(
  ctx: Ctx,
  contractId: number,
  d: { periodFrom: string; periodTo: string; externalNumber: string; quantities: Map<number, bigint> },
): Promise<number> {
  require_(ctx, 'act.manage');
  if (!isValidDate(d.periodFrom) || !isValidDate(d.periodTo) || d.periodTo < d.periodFrom) fail('Проверьте период выполнения работ.');
  return tx(ctx, async (t) => {
    const { contract, side } = await loadContract(t, ctx, contractId, true);
    if (side !== 'EXECUTOR' || contract.status !== 'ACTIVE') fail('Акт составляет исполнитель по действующему договору.');
    if (d.periodFrom < contract.effectiveDate! || d.periodTo > today(ctx)) fail('Период акта должен быть между вступлением договора в силу и сегодняшним днём.');

    const items = await itemsWithProgress(t, contractId);
    const lines: { itemId: number; qty: bigint; price: bigint; amount: bigint }[] = [];
    for (const item of items) {
      const qty = d.quantities.get(item.id) ?? 0n;
      if (qty <= 0n) continue;
      const free = availableQty(item.qty, item.accepted, item.reserved);
      if (qty > free) fail(`${item.name}: можно включить не больше ${formatQty(free)} ${item.unit} (принятый и ещё не заактированный объём).`);
      const [{ done }] = await t<{ done: bigint }[]>`
        SELECT COALESCE(sum(l.amount), 0)::bigint AS done FROM act_lines l JOIN acts a ON a.id = l.act_id
        WHERE l.item_id = ${item.id} AND a.status IN ('DRAFT','SENT','EXTENDED','SIGNED')`;
      // Нарастающим итогом, чтобы сумма всех актов совпала с договором до тиына.
      lines.push({ itemId: item.id, qty, price: item.price, amount: lineAmount(item.reserved + qty, item.price) - done });
    }
    if (!lines.length) fail('Укажите объёмы хотя бы по одной позиции.');

    const amount = sum(lines.map((l) => l.amount));
    const [{ n }] = await t<{ n: number }[]>`SELECT COALESCE(max(number), 0)::int + 1 AS n FROM acts WHERE contract_id = ${contractId}`;
    const [act] = await t<{ id: number }[]>`
      INSERT INTO acts (contract_id, number, period_from, period_to, amount, external_number, created_by)
      VALUES (${contractId}, ${n}, ${d.periodFrom}, ${d.periodTo}, ${amount}, ${d.externalNumber.trim()}, ${ctx.userId})
      RETURNING id`;
    for (const l of lines) {
      await t`INSERT INTO act_lines (act_id, item_id, qty, price, amount) VALUES (${act.id}, ${l.itemId}, ${l.qty}, ${l.price}, ${l.amount})`;
    }
    await audit(t, ctx, `Составлен акт № ${n} на ${tenge(amount)}`, { contractId });
    return act.id;
  });
}

export async function cancelAct(ctx: Ctx, actId: number) {
  require_(ctx, 'act.manage');
  await tx(ctx, async (t) => {
    const { act, side } = await loadAct(t, ctx, actId, true);
    if (side !== 'EXECUTOR') fail('Черновик отменяет исполнитель.');
    assertTransition('act', act.status, 'CANCELLED');
    await t`UPDATE acts SET status = 'CANCELLED' WHERE id = ${actId}`;
    await audit(t, ctx, `Черновик акта № ${act.number} отменён`, { contractId: act.contractId });
  });
}

export async function missingActDocuments(t: Tx | Ctx['sql'], contract: Contract, actId: number): Promise<string[]> {
  const rows = await t<{ title: string }[]>`
    SELECT d.title FROM document_types d
    WHERE d.scope = 'ACT' AND d.required AND d.active
      AND (d.owner_id IS NULL OR d.owner_id = ${contract.customerId})
      AND (d.kind IS NULL OR d.kind = ${contract.kind})
      AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.scope = 'ACT' AND a.entity_id = ${actId} AND a.type_id = d.id)
    ORDER BY d.id`;
  return rows.map((r) => r.title);
}

/** Расчётная неустойка за просрочку на дату предъявления акта за вычетом уже удержанной. */
export async function suggestedPenalty(t: Tx | Ctx['sql'], contract: Contract, act: Act, asOf: string) {
  const previous = await t<{ sentOn: string; amount: bigint; penalty: bigint }[]>`
    SELECT sent_on, amount, penalty FROM acts WHERE contract_id = ${contract.id} AND status = 'SIGNED' AND id <> ${act.id}`;
  const total = executorPenalty({
    contractTotal: contract.total,
    deadline: contract.executionDeadline,
    asOf: act.sentOn ?? asOf,
    performed: [...previous.map((p) => ({ date: p.sentOn, amount: p.amount })), { date: act.sentOn ?? asOf, amount: act.amount }],
  });
  const withheld = sum(previous.map((p) => p.penalty));
  return { days: total.days, amount: total.amount > withheld ? total.amount - withheld : 0n, capped: total.capped };
}

/** Расчёт к перечислению по акту при заданной неустойке. */
export async function actSettlement(t: Tx | Ctx['sql'], contract: Contract, act: Act): Promise<Settlement> {
  const [prev] = await t<{ acted: bigint; offset: bigint; retention: bigint }[]>`
    SELECT COALESCE(sum(amount), 0)::bigint AS acted,
           COALESCE(sum(advance_offset), 0)::bigint AS "offset",
           COALESCE(sum(retention), 0)::bigint AS retention
    FROM acts WHERE contract_id = ${contract.id} AND status = 'SIGNED' AND id <> ${act.id}`;
  const [adv] = await t<{ paid: bigint }[]>`SELECT COALESCE(sum(paid), 0)::bigint AS paid FROM payments WHERE contract_id = ${contract.id} AND kind = 'ADVANCE'`;
  return settleAct({
    contractTotal: contract.total,
    advancePaid: adv.paid,
    retentionPercent: contract.retentionPercent,
    previouslyActed: prev.acted,
    previousAdvanceOffset: prev.offset,
    previousRetention: prev.retention,
    actAmount: act.amount,
    penalty: act.penalty,
  });
}

export async function setPenalty(ctx: Ctx, actId: number, penalty: bigint) {
  require_(ctx, 'act.review');
  await tx(ctx, async (t) => {
    const { act, contract, side } = await loadAct(t, ctx, actId, true);
    if (side !== 'CUSTOMER' || !['SENT', 'EXTENDED'].includes(act.status)) fail('Неустойку указывает заказчик при рассмотрении акта.');
    const max = await suggestedPenalty(t, contract, act, today(ctx));
    if (penalty > max.amount) fail(`Неустойка не может превышать расчётную: ${tenge(max.amount)}.`);
    await actSettlement(t, contract, { ...act, penalty });
    await t`UPDATE acts SET penalty = ${penalty}, penalty_days = ${penalty > 0n ? max.days : 0} WHERE id = ${actId}`;
    await audit(t, ctx, `По акту № ${act.number} указана неустойка ${tenge(penalty)}`, { contractId: contract.id });
  });
}

export async function extendReview(ctx: Ctx, actId: number, reason: string) {
  require_(ctx, 'act.review');
  if (reason.trim().length < 5) fail('Укажите причину дополнительного изучения.');
  await tx(ctx, async (t) => {
    const { act, side } = await loadAct(t, ctx, actId, true);
    if (side !== 'CUSTOMER') fail('Срок продлевает заказчик.');
    assertTransition('act', act.status, 'EXTENDED');
    // п. 587: уведомить о дополнительном изучении можно только в первые 3 рабочих дня.
    if (today(ctx) > act.reviewDeadline!) fail('Уведомить о дополнительном изучении можно только в первые 3 рабочих дня (п. 587 Правил).');
    const cal = await loadCalendar(t);
    const deadline = addWorkingDays(act.sentOn!, RULES.actExtendedWorkingDays, cal);
    await t`UPDATE acts SET status = 'EXTENDED', review_deadline = ${deadline}, extension_reason = ${reason.trim()} WHERE id = ${actId}`;
    await audit(t, ctx, `Акт № ${act.number}: дополнительное изучение до ${formatDate(deadline)}`, { contractId: act.contractId });
  });
}

export async function rejectAct(ctx: Ctx, actId: number, reason: string) {
  require_(ctx, 'act.review');
  if (reason.trim().length < 20) fail('Отказ должен быть мотивированным: опишите замечания подробно (не менее 20 символов).');
  await tx(ctx, async (t) => {
    const { act, side } = await loadAct(t, ctx, actId, true);
    if (side !== 'CUSTOMER') fail('Отказывает заказчик.');
    assertTransition('act', act.status, 'REJECTED');
    await t`UPDATE acts SET status = 'REJECTED', rejected_on = ${today(ctx)}, rejection_reason = ${reason.trim()}, penalty = 0, penalty_days = 0 WHERE id = ${actId}`;
    await audit(t, ctx, `Мотивированный отказ по акту № ${act.number}`, { contractId: act.contractId });
  });
}

export async function setInvoice(ctx: Ctx, actId: number, number: string, date: string) {
  require_(ctx, 'finance.manage');
  if (!number.trim() || !isValidDate(date)) fail('Укажите номер и дату электронного счёта-фактуры.');
  await tx(ctx, async (t) => {
    const { act, side } = await loadAct(t, ctx, actId, true);
    if (side !== 'EXECUTOR' || act.status !== 'SIGNED') fail('Счёт-фактуру указывает исполнитель по подписанному акту.');
    if (date < act.signedOn! || date > today(ctx)) fail('Дата счёта-фактуры должна быть не раньше подписания акта и не в будущем.');
    await t`UPDATE acts SET esf_number = ${number.trim()}, esf_date = ${date} WHERE id = ${actId}`;
    await audit(t, ctx, `По акту № ${act.number} указан ЭСФ ${number.trim()}`, { contractId: act.contractId });
  });
}

export function listActs(ctx: Ctx, contractId: number | null = null) {
  return ctx.sql<(Act & { contractNumber: string; subject: string; counterparty: string })[]>`
    SELECT a.*, k.number AS contract_number, k.subject,
      CASE WHEN k.customer_id = ${ctx.partyId} THEN e.name ELSE c.name END AS counterparty
    FROM acts a
    JOIN contracts k ON k.id = a.contract_id
    JOIN parties c ON c.id = k.customer_id
    JOIN parties e ON e.id = k.executor_id
    WHERE (
        k.executor_id = ${ctx.partyId}
        OR (k.customer_id = ${ctx.partyId} AND a.sent_on IS NOT NULL)
        OR ${ctx.partyId} IN (k.tech_supervisor_id, k.author_supervisor_id)
      )
      AND (${contractId}::int IS NULL OR a.contract_id = ${contractId})
    ORDER BY a.created_at DESC, a.id DESC`;
}
