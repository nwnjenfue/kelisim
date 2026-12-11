import { securityAmounts } from '../domain/calc';
import { addWorkingDays, isValidDate } from '../domain/calendar';
import { lineAmount, sum, tenge } from '../domain/money';
import { AMENDMENT_GROUNDS, RULES, TERMINATION_GROUNDS } from '../domain/rules';
import { completeIfDone, itemsWithProgress, loadContract, terminateInTx, type Contract } from './contracts';
import { audit, fail, loadCalendar, require_, today, tx, type Ctx, type Tx } from './context';

/** Расторжение по соглашению сторон (ст. 18 п. 4 пп. 8) оформляется так же, двумя подписями. */
export const TERMINATION_BY_AGREEMENT = 'T8';

export function groundLabel(ground: string): string {
  return ground === TERMINATION_BY_AGREEMENT
    ? `Расторжение: ${TERMINATION_GROUNDS['8']}`
    : AMENDMENT_GROUNDS[ground]?.label ?? ground;
}

export interface Change {
  itemId: number;
  name: string;
  unit: string;
  oldQty: string;
  newQty: string;
  oldPrice: string;
  newPrice: string;
}

export interface Amendment {
  id: number;
  contractId: number;
  number: number;
  ground: string;
  description: string;
  newDeadline: string | null;
  oldDeadline: string;
  oldTotal: bigint;
  newTotal: bigint;
  changes: Change[];
  status: 'AWAITING_CUSTOMER' | 'AWAITING_EXECUTOR' | 'APPLIED' | 'CANCELLED';
  appliedOn: string | null;
}

export const listAmendments = (ctx: Ctx, contractId: number) =>
  ctx.sql<Amendment[]>`SELECT * FROM amendments WHERE contract_id = ${contractId} ORDER BY number`;

export async function loadAmendment(t: Tx | Ctx['sql'], ctx: Ctx, id: number) {
  const [amendment] = await t<Amendment[]>`SELECT * FROM amendments WHERE id = ${id}`;
  if (!amendment) fail('Соглашение не найдено.');
  const { contract, side } = await loadContract(t, ctx, amendment.contractId);
  return { amendment, contract, side };
}

export async function createAmendment(
  ctx: Ctx,
  contractId: number,
  d: { ground: string; description: string; newDeadline: string | null; items: Map<number, { qty: bigint; price: bigint }> },
): Promise<void> {
  require_(ctx, 'contract.manage');
  const isTermination = d.ground === TERMINATION_BY_AGREEMENT;
  const rule = AMENDMENT_GROUNDS[d.ground];
  if (!rule && !isTermination) fail('Выберите основание из статьи 18 Закона.');
  if (d.description.trim().length < 10) fail('Опишите изменения и обоснование (не короче 10 символов).');

  await tx(ctx, async (t) => {
    const { contract, side } = await loadContract(t, ctx, contractId, true);
    if (side !== 'CUSTOMER' || contract.status !== 'ACTIVE') fail('Соглашение готовит заказчик по действующему договору.');
    const [open] = await t`SELECT 1 FROM amendments WHERE contract_id = ${contractId} AND status IN ('AWAITING_CUSTOMER','AWAITING_EXECUTOR')`;
    if (open) fail('Сначала завершите или отмените предыдущее соглашение.');

    const changes: Change[] = [];
    let total = contract.total;
    let deadline: string | null = null;

    if (!isTermination) {
      const items = await itemsWithProgress(t, contractId);
      const amounts = items.map((i) => {
        const next = d.items.get(i.id) ?? { qty: i.qty, price: i.price };
        if (next.qty !== i.qty || next.price !== i.price) {
          if (rule.amount === 'none') fail('По этому основанию объёмы и цены не меняются.');
          if (next.price <= 0n || next.qty < 0n) fail('Проверьте количество и цену.');
          const used = i.reserved > i.accepted + i.pending ? i.reserved : i.accepted + i.pending;
          if (next.qty < used) fail(`${i.name}: нельзя уменьшить объём ниже уже выполненного.`);
          if (next.price !== i.price && i.reserved > 0n) fail(`${i.name}: цену нельзя менять, по позиции уже есть акты.`);
          if (d.ground === '3' && next.price !== i.price) fail('По основанию 3 цена за единицу не меняется.');
          if (d.ground === '1' && (next.qty !== i.qty || next.price > i.price)) fail('По основанию 1 можно только уменьшить цену.');
          changes.push({
            itemId: i.id, name: i.name, unit: i.unit,
            oldQty: i.qty.toString(), newQty: next.qty.toString(),
            oldPrice: i.price.toString(), newPrice: next.price.toString(),
          });
        }
        return lineAmount(next.qty, next.price);
      });
      total = sum(amounts);
      if (rule.amount === 'down' && total >= contract.total) fail('По этому основанию сумма договора должна уменьшиться.');
      if (rule.amount === 'any' && !changes.length) fail('Измените объёмы или цены.');
      if (total <= 0n) fail('Сумма договора должна быть больше нуля.');
      if (rule.deadline) {
        if (!d.newDeadline || !isValidDate(d.newDeadline) || d.newDeadline === contract.executionDeadline || d.newDeadline <= contract.effectiveDate!) {
          fail('Укажите новый срок выполнения.');
        }
        deadline = d.newDeadline;
      }
    }

    const [{ n }] = await t<{ n: number }[]>`SELECT COALESCE(max(number), 0)::int + 1 AS n FROM amendments WHERE contract_id = ${contractId}`;
    await t`INSERT INTO amendments (contract_id, number, ground, description, new_deadline, old_deadline, old_total, new_total, changes)
      VALUES (${contractId}, ${n}, ${d.ground}, ${d.description.trim()}, ${deadline}, ${contract.executionDeadline},
              ${contract.total}, ${total}, ${t.json(changes as never)})`;
    await audit(t, ctx, `Подготовлено соглашение № ${n}: ${groundLabel(d.ground)}`, { contractId });
  });
}

export async function cancelAmendment(ctx: Ctx, id: number): Promise<void> {
  require_(ctx, 'contract.manage');
  await tx(ctx, async (t) => {
    const { amendment, side } = await loadAmendment(t, ctx, id);
    if (side !== 'CUSTOMER' || !['AWAITING_CUSTOMER', 'AWAITING_EXECUTOR'].includes(amendment.status)) fail('Отменить это соглашение нельзя.');
    await t`UPDATE amendments SET status = 'CANCELLED' WHERE id = ${id}`;
    await audit(t, ctx, `Соглашение № ${amendment.number} отменено`, { contractId: amendment.contractId });
  });
}

export async function applyAmendment(t: Tx, ctx: Ctx, a: Amendment, contract: Contract): Promise<void> {
  if (contract.status !== 'ACTIVE') fail('Договор не в работе.');
  await t`UPDATE amendments SET status = 'APPLIED', applied_on = ${today(ctx)} WHERE id = ${a.id}`;
  if (a.ground === TERMINATION_BY_AGREEMENT) {
    await terminateInTx(t, ctx, contract, '8', a.description);
    return;
  }

  // Проверяем, что объёмы не успели измениться, пока соглашение подписывали.
  const items = await itemsWithProgress(t, contract.id);
  for (const c of a.changes) {
    const item = items.find((i) => i.id === c.itemId)!;
    if (BigInt(c.newQty) < item.reserved || BigInt(c.newQty) < item.accepted + item.pending) {
      fail(`${c.name}: выполнено уже больше, чем предусмотрено соглашением. Отмените его и составьте заново.`);
    }
    await t`UPDATE contract_items SET qty = ${BigInt(c.newQty)}, price = ${BigInt(c.newPrice)} WHERE id = ${c.itemId}`;
  }

  const deadline = a.newDeadline ?? contract.executionDeadline;
  const validUntil = deadline > contract.validUntil ? `${deadline.slice(0, 4)}-12-31` : contract.validUntil;
  await t`UPDATE contracts SET total = ${a.newTotal}, execution_deadline = ${deadline}, valid_until = ${validUntil} WHERE id = ${contract.id}`;

  if (a.newTotal !== contract.total) {
    const amount = securityAmounts(a.newTotal, contract.advancePercent).performance;
    if (a.newTotal > contract.total) {
      // п. 552–553: при увеличении суммы обеспечение вносится дополнительно в течение 10 рабочих дней.
      const cal = await loadCalendar(t);
      await t`UPDATE securities SET amount = ${amount}, due_date = ${addWorkingDays(today(ctx), RULES.securityWorkingDays, cal)},
        provided_on = NULL, confirmed_on = NULL WHERE contract_id = ${contract.id} AND kind = 'PERFORMANCE'`;
    } else {
      await t`UPDATE securities SET amount = ${amount} WHERE contract_id = ${contract.id} AND kind = 'PERFORMANCE'`;
    }
  }
  await audit(t, ctx, `Соглашение № ${a.number} вступило в силу. Сумма договора ${tenge(a.newTotal)}`, { contractId: contract.id });
  await completeIfDone(t, ctx, contract.id);
}
