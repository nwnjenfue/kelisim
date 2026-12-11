import { formatDate, isValidDate } from '../domain/calendar';
import { formatQty } from '../domain/money';
import { loadContract, itemsWithProgress } from './contracts';
import { audit, fail, require_, today, tx, type Ctx } from './context';

export interface Stage {
  id: number;
  name: string;
  startDate: string;
  endDate: string;
  doneOn: string | null;
}

export interface ProgressRow {
  id: number;
  itemName: string;
  unit: string;
  stageName: string | null;
  qty: bigint;
  workDate: string;
  note: string;
  status: 'SUBMITTED' | 'ACCEPTED' | 'REJECTED';
  reviewNote: string;
  authorName: string;
}

export const listStages = (ctx: Ctx, contractId: number) =>
  ctx.sql<Stage[]>`SELECT id, name, start_date, end_date, done_on FROM stages WHERE contract_id = ${contractId} ORDER BY start_date, id`;

export const listProgress = (ctx: Ctx, contractId: number) =>
  ctx.sql<ProgressRow[]>`
    SELECT p.id, i.name AS item_name, i.unit, s.name AS stage_name, p.qty, p.work_date, p.note, p.status, p.review_note,
           u.full_name AS author_name
    FROM progress p
    JOIN contract_items i ON i.id = p.item_id
    LEFT JOIN stages s ON s.id = p.stage_id
    JOIN users u ON u.id = p.created_by
    WHERE p.contract_id = ${contractId} ORDER BY p.work_date DESC, p.id DESC`;

export async function addStage(ctx: Ctx, contractId: number, d: { name: string; startDate: string; endDate: string }) {
  require_(ctx, 'schedule.manage');
  if (!d.name.trim()) fail('Укажите наименование этапа.');
  if (!isValidDate(d.startDate) || !isValidDate(d.endDate) || d.endDate < d.startDate) fail('Проверьте даты этапа.');
  await tx(ctx, async (t) => {
    const { contract, side } = await loadContract(t, ctx, contractId, true);
    if (side !== 'EXECUTOR' || contract.status !== 'ACTIVE') fail('График составляет исполнитель по действующему договору.');
    if (d.endDate > contract.executionDeadline) fail(`Этап не может заканчиваться позже срока договора (${formatDate(contract.executionDeadline)}).`);
    await t`INSERT INTO stages (contract_id, name, start_date, end_date) VALUES (${contractId}, ${d.name.trim()}, ${d.startDate}, ${d.endDate})`;
    await audit(t, ctx, `В график добавлен этап «${d.name.trim()}»`, { contractId });
  });
}

export async function finishStage(ctx: Ctx, stageId: number) {
  require_(ctx, 'schedule.manage');
  await tx(ctx, async (t) => {
    const [s] = await t<{ contractId: number; name: string; doneOn: string | null }[]>`SELECT contract_id, name, done_on FROM stages WHERE id = ${stageId} FOR UPDATE`;
    if (!s || s.doneOn) fail('Этап не найден или уже завершён.');
    const { side, contract } = await loadContract(t, ctx, s.contractId, true);
    if (side !== 'EXECUTOR' || contract.status !== 'ACTIVE') fail('Этап завершает исполнитель.');
    await t`UPDATE stages SET done_on = ${today(ctx)} WHERE id = ${stageId}`;
    await audit(t, ctx, `Этап «${s.name}» завершён`, { contractId: s.contractId });
  });
}

export async function addProgress(
  ctx: Ctx,
  contractId: number,
  d: { itemId: number; stageId: number | null; qty: bigint; workDate: string; note: string },
) {
  require_(ctx, 'progress.add');
  if (d.qty <= 0n) fail('Объём должен быть больше нуля.');
  await tx(ctx, async (t) => {
    const { contract, side } = await loadContract(t, ctx, contractId, true);
    if (side !== 'EXECUTOR' || contract.status !== 'ACTIVE') fail('Объёмы вносит исполнитель по действующему договору.');
    if (!isValidDate(d.workDate) || d.workDate > today(ctx) || d.workDate < contract.effectiveDate!) {
      fail('Дата работ должна быть между вступлением договора в силу и сегодняшним днём.');
    }
    const item = (await itemsWithProgress(t, contractId)).find((i) => i.id === d.itemId) ?? fail('Позиция не найдена.');
    const left = item.qty - item.accepted - item.pending;
    if (d.qty > left) fail(`Объём превышает остаток по договору: ${formatQty(left)} ${item.unit}.`);
    if (d.stageId) {
      const [stage] = await t`SELECT 1 FROM stages WHERE id = ${d.stageId} AND contract_id = ${contractId}`;
      if (!stage) fail('Этап не найден.');
    }
    const status = contract.techSupervisorId ? 'SUBMITTED' : 'ACCEPTED';
    await t`INSERT INTO progress (contract_id, item_id, stage_id, qty, work_date, note, status, created_by)
      VALUES (${contractId}, ${d.itemId}, ${d.stageId}, ${d.qty}, ${d.workDate}, ${d.note.trim()}, ${status}, ${ctx.userId})`;
    await audit(t, ctx, `Выполнено: ${item.name} — ${formatQty(d.qty)} ${item.unit}`, { contractId });
  });
}

export async function reviewProgress(ctx: Ctx, progressId: number, accept: boolean, note: string) {
  require_(ctx, 'progress.review');
  if (!accept && note.trim().length < 5) fail('Опишите замечания.');
  await tx(ctx, async (t) => {
    const [p] = await t<{ contractId: number; status: string }[]>`SELECT contract_id, status FROM progress WHERE id = ${progressId} FOR UPDATE`;
    if (!p || p.status !== 'SUBMITTED') fail('Запись уже проверена.');
    const { side } = await loadContract(t, ctx, p.contractId, true);
    if (side !== 'TECH') fail('Объёмы проверяет технический надзор.');
    await t`UPDATE progress SET status = ${accept ? 'ACCEPTED' : 'REJECTED'}, review_note = ${note.trim()}, reviewed_by = ${ctx.userId} WHERE id = ${progressId}`;
    await audit(t, ctx, accept ? 'Технадзор принял объём' : `Технадзор: замечания — ${note.trim()}`, { contractId: p.contractId });
  });
}
