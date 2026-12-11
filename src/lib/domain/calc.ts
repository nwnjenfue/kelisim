import { AppError } from './errors';
import { addDays, daysBetween, type ISODate } from './calendar';
import { divRound, percentOf, sum } from './money';
import { RULES } from './rules';

export interface SettlementInput {
  contractTotal: bigint;
  /** Фактически выплаченный аванс. */
  advancePaid: bigint;
  retentionPercent: number;
  /** Сумма ранее подписанных актов. */
  previouslyActed: bigint;
  previousAdvanceOffset: bigint;
  previousRetention: bigint;
  actAmount: bigint;
  penalty: bigint;
}

export interface Settlement {
  advanceOffset: bigint;
  retention: bigint;
  penalty: bigint;
  payable: bigint;
}

const min = (a: bigint, b: bigint) => (a < b ? a : b);
const max = (a: bigint, b: bigint) => (a > b ? a : b);

/**
 * Расчёт по акту. Зачёт аванса и удержание считаются нарастающим итогом,
 * поэтому после последнего акта суммы сходятся до тиына.
 */
export function settleAct(i: SettlementInput): Settlement {
  if (i.actAmount <= 0n) throw new AppError('Сумма акта должна быть больше нуля');
  if (i.penalty < 0n) throw new AppError('Неустойка не может быть отрицательной');
  const cumulative = i.previouslyActed + i.actAmount;
  if (cumulative > i.contractTotal) throw new AppError('Сумма актов превышает сумму договора');

  const offsetTarget = divRound(i.advancePaid * cumulative, i.contractTotal);
  const advanceOffset = max(0n, min(offsetTarget - i.previousAdvanceOffset, i.actAmount));

  const retentionTarget = percentOf(cumulative, i.retentionPercent);
  const retention = max(0n, min(retentionTarget - i.previousRetention, i.actAmount - advanceOffset));

  const available = i.actAmount - advanceOffset - retention;
  if (i.penalty > available) throw new AppError('Неустойка превышает сумму, подлежащую перечислению по акту');
  return { advanceOffset, retention, penalty: i.penalty, payable: available - i.penalty };
}

export interface PenaltyInput {
  contractTotal: bigint;
  /** Последний день срока исполнения. */
  deadline: ISODate;
  /** Дата расчёта (включительно). */
  asOf: ISODate;
  /** Принятые объёмы с датой сдачи. */
  performed: { date: ISODate; amount: bigint }[];
  basisPoints?: number;
  capPercent?: number;
}

export interface PenaltyResult {
  /** Дней просрочки, в которые оставались неисполненные обязательства. */
  days: number;
  amount: bigint;
  capped: boolean;
}

/**
 * Неустойка исполнителя: 0,1 % в день от неисполненной части (при полном
 * неисполнении — от всей суммы), не более предела от суммы договора.
 * База пересчитывается на каждый день с учётом уже сданных объёмов.
 */
export function executorPenalty(i: PenaltyInput): PenaltyResult {
  const bp = BigInt(i.basisPoints ?? RULES.penaltyBasisPointsPerDay);
  const cap = percentOf(i.contractTotal, i.capPercent ?? RULES.executorPenaltyCapPercent);
  const overdue = daysBetween(i.deadline, i.asOf);
  let days = 0;
  let accrued = 0n;
  for (let n = 1; n <= overdue; n++) {
    const day = addDays(i.deadline, n);
    // Объём, сданный в этот день, в этот день уже не считается просроченным.
    const done = sum(i.performed.filter((p) => p.date <= day).map((p) => p.amount));
    const outstanding = i.contractTotal - done;
    if (outstanding <= 0n) break;
    days++;
    accrued += outstanding * bp;
  }
  const amount = divRound(accrued, 10000n);
  return { days, amount: min(amount, cap), capped: amount > cap };
}

/** Пеня заказчика за просрочку оплаты. */
export function customerPenalty(
  contractTotal: bigint,
  unpaid: bigint,
  dueDate: ISODate,
  asOf: ISODate,
): PenaltyResult {
  const days = Math.max(0, daysBetween(dueDate, asOf));
  if (unpaid <= 0n || days === 0) return { days: 0, amount: 0n, capped: false };
  const amount = divRound(unpaid * BigInt(RULES.penaltyBasisPointsPerDay) * BigInt(days), 10000n);
  const cap = percentOf(contractTotal, RULES.customerPenaltyCapPercent);
  return { days, amount: min(amount, cap), capped: amount > cap };
}

export function securityAmounts(contractTotal: bigint, advancePercent: number) {
  return {
    performance: percentOf(contractTotal, RULES.performanceSecurityPercent),
    advance: percentOf(contractTotal, advancePercent),
  };
}

/** Сколько ещё можно включить в акт по позиции. */
export function availableQty(contractQty: bigint, accepted: bigint, alreadyActed: bigint): bigint {
  return max(0n, min(accepted, contractQty) - alreadyActed);
}

export function subcontractExceeds(contractTotal: bigint, subcontracted: bigint): boolean {
  return subcontracted * 100n > contractTotal * BigInt(RULES.maxSubcontractPercent);
}
