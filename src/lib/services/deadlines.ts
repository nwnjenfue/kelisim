import { addWorkingDays, daysBetween, isProvisional, kzDate } from '../domain/calendar';
import { tenge } from '../domain/money';
import { RULES } from '../domain/rules';
import { can, type Permission } from '../domain/roles';
import { loadCalendar, today, type Ctx } from './context';
import { listContracts, sideOf } from './contracts';

export interface Task {
  title: string;
  detail: string;
  href: string;
  date: string | null;
  /** Действие за нами (иначе ждём другую сторону). */
  mine: boolean;
  daysLeft: number | null;
  provisional: boolean;
}

/** Все сроки по договорам и лотам организации, вычисляются из текущих данных. */
export async function listTasks(ctx: Ctx): Promise<Task[]> {
  const cal = await loadCalendar(ctx.sql);
  const now = today(ctx);
  const tasks: Task[] = [];
  const push = (t: Omit<Task, 'daysLeft' | 'provisional'>) =>
    tasks.push({
      ...t,
      daysLeft: t.date ? daysBetween(now, t.date) : null,
      provisional: t.date ? isProvisional(t.date, cal) : false,
    });
  const allowed = (p: Permission) => can(ctx.role, p);

  const contracts = await listContracts(ctx);
  const ids = contracts.map((c) => c.id);
  const byId = new Map(contracts.map((c) => [c.id, c]));

  for (const c of contracts) {
    const side = sideOf(c, ctx.partyId);
    const label = `Договор № ${c.number}`;
    const href = `/contracts/${c.id}`;
    if (c.status === 'DRAFT') push({ title: 'Проверить и подписать проект договора', detail: `${label} · ${c.executorName}`, href, date: null, mine: side === 'CUSTOMER' && allowed('contract.sign') });
    if (c.status === 'AWAITING_EXECUTOR') push({ title: 'Подписание договора исполнителем', detail: label, href, date: addWorkingDays(c.sentOn!, RULES.executorSignWorkingDays, cal), mine: side === 'EXECUTOR' });
    if (c.status === 'AWAITING_REGISTRATION') push({ title: 'Регистрация договора в казначействе', detail: label, href, date: null, mine: side === 'CUSTOMER' });
    if (c.status === 'ACTIVE' && c.acted < c.total) push({ title: 'Окончание срока выполнения', detail: `${label} · ${c.subject}`, href, date: c.executionDeadline, mine: side === 'EXECUTOR' });
  }

  if (ids.length) {
    const sql = ctx.sql;
    const securities = await sql<{ contractId: number; kind: string; amount: bigint; dueDate: string; providedOn: string | null }[]>`
      SELECT s.contract_id, s.kind, s.amount, s.due_date, s.provided_on FROM securities s JOIN contracts k ON k.id = s.contract_id
      WHERE s.contract_id IN ${sql(ids)} AND s.confirmed_on IS NULL AND k.status = 'ACTIVE'`;
    for (const s of securities) {
      const c = byId.get(s.contractId)!;
      const side = sideOf(c, ctx.partyId);
      if (side !== 'CUSTOMER' && side !== 'EXECUTOR') continue;
      const what = s.kind === 'ADVANCE' ? 'обеспечение аванса' : 'обеспечение исполнения';
      push({
        title: s.providedOn ? `Подтвердить ${what}` : `Внести ${what}`,
        detail: `Договор № ${c.number} · ${tenge(s.amount)}`,
        href: `/contracts/${c.id}?tab=finance`,
        date: s.dueDate,
        mine: s.providedOn ? side === 'CUSTOMER' : side === 'EXECUTOR',
      });
    }

    const stages = await sql<{ contractId: number; name: string; endDate: string }[]>`
      SELECT s.contract_id, s.name, s.end_date FROM stages s JOIN contracts k ON k.id = s.contract_id
      WHERE s.contract_id IN ${sql(ids)} AND s.done_on IS NULL AND k.status = 'ACTIVE'`;
    for (const s of stages) {
      const c = byId.get(s.contractId)!;
      push({ title: `Этап «${s.name}»`, detail: `Договор № ${c.number}`, href: `/contracts/${c.id}?tab=works`, date: s.endDate, mine: sideOf(c, ctx.partyId) === 'EXECUTOR' });
    }

    const progress = await sql<{ contractId: number; n: number }[]>`
      SELECT contract_id, count(*)::int AS n FROM progress WHERE contract_id IN ${sql(ids)} AND status = 'SUBMITTED' GROUP BY contract_id`;
    for (const p of progress) {
      const c = byId.get(p.contractId)!;
      push({ title: 'Проверка объёмов технадзором', detail: `Договор № ${c.number} · записей: ${p.n}`, href: `/contracts/${c.id}?tab=works`, date: null, mine: sideOf(c, ctx.partyId) === 'TECH' });
    }

    const acts = await sql<{ id: number; contractId: number; number: number; status: string; reviewDeadline: string | null; signedOn: string | null; esfNumber: string; amount: bigint }[]>`
      SELECT id, contract_id, number, status, review_deadline, signed_on, esf_number, amount FROM acts
      WHERE contract_id IN ${sql(ids)} AND status IN ('DRAFT','SENT','EXTENDED','SIGNED')`;
    const supervised = await sql<{ entityId: number; side: string }[]>`
      SELECT s.entity_id, s.side FROM signatures s JOIN acts a ON a.id = s.entity_id
      WHERE s.entity = 'act' AND a.status = 'DRAFT' AND a.contract_id IN ${sql(ids)}`;
    for (const a of acts) {
      const c = byId.get(a.contractId)!;
      const side = sideOf(c, ctx.partyId);
      const detail = `Акт № ${a.number} · договор № ${c.number} · ${tenge(a.amount)}`;
      const href = `/acts/${a.id}`;
      if (a.status === 'DRAFT' && c.status === 'ACTIVE' && side !== 'CUSTOMER') {
        // По стройке акт сначала подтверждает надзор, и только потом его отправляет исполнитель.
        const waiting = (c.kind === 'SMR' ? ([['TECH', c.techSupervisorId], ['AUTHOR', c.authorSupervisorId]] as const) : [])
          .filter(([who, id]) => id && !supervised.some((s) => s.entityId === a.id && s.side === who))
          .map(([who]) => who);
        if (waiting.length) push({ title: 'Подтвердить акт надзором', detail, href, date: null, mine: (waiting as string[]).includes(side!) });
        else push({ title: 'Подписать и направить акт', detail, href, date: null, mine: side === 'EXECUTOR' });
      }
      if (a.status === 'SENT' || a.status === 'EXTENDED') push({ title: 'Подписать акт или дать мотивированный отказ', detail, href, date: a.reviewDeadline, mine: side === 'CUSTOMER' && allowed('act.review') });
      if (a.status === 'SIGNED' && !a.esfNumber && side === 'EXECUTOR') push({ title: 'Выписать электронный счёт-фактуру', detail, href, date: null, mine: true });
    }

    const payments = await sql<{ contractId: number; amount: bigint; paid: bigint; dueDate: string; kind: string }[]>`
      SELECT contract_id, amount, paid, due_date, kind FROM payments WHERE contract_id IN ${sql(ids)} AND paid < amount`;
    for (const p of payments) {
      const c = byId.get(p.contractId)!;
      const side = sideOf(c, ctx.partyId);
      if (side !== 'CUSTOMER' && side !== 'EXECUTOR') continue;
      const what = p.kind === 'ADVANCE' ? 'Оплатить аванс' : p.kind === 'RETENTION' ? 'Вернуть гарантийное удержание' : 'Оплатить по акту';
      push({ title: what, detail: `Договор № ${c.number} · ${tenge(p.amount - p.paid)}`, href: `/contracts/${c.id}?tab=finance`, date: p.dueDate, mine: side === 'CUSTOMER' });
    }
  }

  const lots = await ctx.sql<{ id: number; title: string; offersDeadline: Date }[]>`
    SELECT id, title, offers_deadline FROM lots WHERE customer_id = ${ctx.partyId} AND status = 'PUBLISHED'`;
  for (const l of lots) {
    const closed = l.offersDeadline <= ctx.now();
    push({ title: closed ? 'Подвести итоги по лоту' : 'Окончание приёма заявок', detail: l.title, href: `/lots/${l.id}`, date: kzDate(l.offersDeadline), mine: closed });
  }

  // Сначала наши дела, внутри — по сроку.
  return tasks.sort(
    (a, b) => Number(b.mine) - Number(a.mine) || (a.date ?? '9999').localeCompare(b.date ?? '9999'),
  );
}
