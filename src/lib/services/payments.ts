import { customerPenalty } from '../domain/calc';
import { isValidDate } from '../domain/calendar';
import { tenge } from '../domain/money';
import { completeIfDone, loadContract } from './contracts';
import { audit, fail, require_, today, tx, type Ctx } from './context';

export interface Payment {
  id: number;
  contractId: number;
  contractNumber: string;
  contractTotal: bigint;
  actNumber: number | null;
  kind: 'ADVANCE' | 'ACT' | 'RETENTION';
  amount: bigint;
  paid: bigint;
  dueDate: string;
  paidOn: string | null;
  counterparty: string;
  incoming: boolean;
}

export const PAYMENT_KIND = { ADVANCE: 'Аванс', ACT: 'Оплата по акту', RETENTION: 'Гарантийное удержание' } as const;

export async function listPayments(ctx: Ctx, contractId: number | null = null) {
  const rows = await ctx.sql<Payment[]>`
    SELECT p.*, k.number AS contract_number, k.total AS contract_total, a.number AS act_number,
      CASE WHEN k.customer_id = ${ctx.partyId} THEN e.name ELSE c.name END AS counterparty,
      k.executor_id = ${ctx.partyId} AS incoming
    FROM payments p
    JOIN contracts k ON k.id = p.contract_id
    JOIN parties c ON c.id = k.customer_id
    JOIN parties e ON e.id = k.executor_id
    LEFT JOIN acts a ON a.id = p.act_id
    WHERE (k.customer_id = ${ctx.partyId} OR k.executor_id = ${ctx.partyId})
      AND (${contractId}::int IS NULL OR k.id = ${contractId})
    ORDER BY p.due_date, p.id`;
  const now = today(ctx);
  return rows.map((p) => ({
    ...p,
    left: p.amount - p.paid,
    penalty: customerPenalty(p.contractTotal, p.amount - p.paid, p.dueDate, now),
  }));
}

export async function recordPayment(ctx: Ctx, paymentId: number, d: { amount: bigint; paidOn: string; docNumber: string }) {
  require_(ctx, 'finance.manage');
  if (d.amount <= 0n) fail('Сумма должна быть больше нуля.');
  if (!d.docNumber.trim()) fail('Укажите номер платёжного документа.');
  await tx(ctx, async (t) => {
    const [p] = await t<{ contractId: number; amount: bigint; paid: bigint }[]>`SELECT contract_id, amount, paid FROM payments WHERE id = ${paymentId} FOR UPDATE`;
    if (!p) fail('Платёж не найден.');
    const { side, contract } = await loadContract(t, ctx, p.contractId, true);
    if (side !== 'CUSTOMER') fail('Оплату отмечает заказчик.');
    if (!isValidDate(d.paidOn) || d.paidOn > today(ctx) || d.paidOn < contract.contractDate) fail('Проверьте дату платежа.');
    if (d.amount > p.amount - p.paid) fail(`Сумма больше остатка: ${tenge(p.amount - p.paid)}.`);
    const paid = p.paid + d.amount;
    await t`INSERT INTO payment_records (payment_id, amount, paid_on, doc_number, created_by)
      VALUES (${paymentId}, ${d.amount}, ${d.paidOn}, ${d.docNumber.trim()}, ${ctx.userId})`;
    await t`UPDATE payments SET paid = ${paid}, paid_on = ${paid === p.amount ? d.paidOn : null} WHERE id = ${paymentId}`;
    await audit(t, ctx, `Оплата ${tenge(d.amount)}, документ ${d.docNumber.trim()}`, { contractId: p.contractId });
    await completeIfDone(t, ctx, p.contractId);
  });
}
