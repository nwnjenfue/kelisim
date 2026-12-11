import { subcontractExceeds, securityAmounts } from '../domain/calc';
import { addCalendarTerm, addWorkingDays, formatDate, isValidDate } from '../domain/calendar';
import { fillTemplate } from '../documents/contract';
import { isValidBinIin } from '../domain/ids';
import { sum, tenge } from '../domain/money';
import { RULES, TERMINATION_GROUNDS, type ContractKind, type ProcurementMethod } from '../domain/rules';
import { assertTransition, type ContractStatus } from '../domain/status';
import { audit, fail, loadCalendar, require_, today, tx, type Ctx, type Tx } from './context';
import { getParty, type Party } from './parties';

export interface Contract {
  id: number;
  number: string;
  contractDate: string;
  lotId: number;
  kind: ContractKind;
  method: ProcurementMethod;
  customerId: number;
  executorId: number;
  subject: string;
  place: string;
  total: bigint;
  vatRate: number;
  advancePercent: number;
  retentionPercent: number;
  executionDeadline: string;
  validUntil: string;
  needsRegistration: boolean;
  warrantyMonths: number;
  terms: ContractTerms;
  status: ContractStatus;
  sentOn: string | null;
  effectiveDate: string | null;
  completedOn: string | null;
  commissionedOn: string | null;
  terminatedOn: string | null;
  terminationGround: string | null;
  terminationNote: string | null;
  techSupervisorId: number | null;
  authorSupervisorId: number | null;
}

export interface ContractTerms {
  budgetCode?: string;
  defectDays?: number;
  suspensionDays?: number;
  designer?: string;
}

export type Side = 'CUSTOMER' | 'EXECUTOR' | 'TECH' | 'AUTHOR';

export const SIDE_LABEL: Record<Side, string> = {
  CUSTOMER: 'Заказчик',
  EXECUTOR: 'Исполнитель',
  TECH: 'Технический надзор',
  AUTHOR: 'Авторский надзор',
};

export function sideOf(c: Contract, partyId: number): Side | null {
  if (c.customerId === partyId) return 'CUSTOMER';
  if (c.executorId === partyId) return 'EXECUTOR';
  if (c.techSupervisorId === partyId) return 'TECH';
  if (c.authorSupervisorId === partyId) return 'AUTHOR';
  return null;
}

/** Договор виден только его участникам. */
export async function loadContract(t: Tx | Ctx['sql'], ctx: Ctx, id: number, lock = false) {
  const [c] = lock
    ? await t<Contract[]>`SELECT * FROM contracts WHERE id = ${id} FOR UPDATE`
    : await t<Contract[]>`SELECT * FROM contracts WHERE id = ${id}`;
  const side = c ? sideOf(c, ctx.partyId) : null;
  // Исполнитель не видит проект, пока заказчик его не подписал и не направил.
  if (!c || !side || (c.status === 'DRAFT' && side !== 'CUSTOMER')) fail('Договор не найден.');
  return { contract: c, side };
}

export interface ItemProgress {
  id: number;
  name: string;
  unit: string;
  qty: bigint;
  price: bigint;
  accepted: bigint;
  pending: bigint;
  reserved: bigint;
  signed: bigint;
}

/** Позиции договора с объёмами: принято, на проверке, включено в акты, подписано. */
export function itemsWithProgress(t: Tx | Ctx['sql'], contractId: number) {
  return t<ItemProgress[]>`
    SELECT i.id, i.name, i.unit, i.qty, i.price,
      COALESCE((SELECT sum(qty) FROM progress p WHERE p.item_id = i.id AND p.status = 'ACCEPTED'), 0)::bigint AS accepted,
      COALESCE((SELECT sum(qty) FROM progress p WHERE p.item_id = i.id AND p.status = 'SUBMITTED'), 0)::bigint AS pending,
      COALESCE((SELECT sum(l.qty) FROM act_lines l JOIN acts a ON a.id = l.act_id
                WHERE l.item_id = i.id AND a.status IN ('DRAFT','SENT','EXTENDED','SIGNED')), 0)::bigint AS reserved,
      COALESCE((SELECT sum(l.qty) FROM act_lines l JOIN acts a ON a.id = l.act_id
                WHERE l.item_id = i.id AND a.status = 'SIGNED'), 0)::bigint AS signed
    FROM contract_items i WHERE i.contract_id = ${contractId} ORDER BY i.id`;
}

export async function listContracts(ctx: Ctx) {
  return ctx.sql<(Contract & { customerName: string; executorName: string; acted: bigint })[]>`
    SELECT k.*, c.name AS customer_name, e.name AS executor_name,
      COALESCE((SELECT sum(amount) FROM acts a WHERE a.contract_id = k.id AND a.status = 'SIGNED'), 0)::bigint AS acted
    FROM contracts k
    JOIN parties c ON c.id = k.customer_id
    JOIN parties e ON e.id = k.executor_id
    WHERE k.customer_id = ${ctx.partyId}
       OR (k.status <> 'DRAFT' AND ${ctx.partyId} IN (k.executor_id, k.tech_supervisor_id, k.author_supervisor_id))
    ORDER BY k.created_at DESC, k.id DESC`;
}

export interface DraftTerms {
  number: string;
  validUntil: string;
  needsRegistration: boolean;
  warrantyMonths: number;
  retentionPercent: number;
  techBin: string;
  authorBin: string;
  budgetCode: string;
  defectDays: number;
  suspensionDays: number;
  designer: string;
}

export async function updateDraft(ctx: Ctx, contractId: number, d: DraftTerms): Promise<void> {
  require_(ctx, 'contract.manage');
  await tx(ctx, async (t) => {
    const { contract, side } = await loadContract(t, ctx, contractId, true);
    if (side !== 'CUSTOMER' || contract.status !== 'DRAFT') fail('Изменить можно только проект договора до подписания.');
    if (!d.number.trim()) fail('Укажите номер договора.');
    if (!isValidDate(d.validUntil) || d.validUntil < contract.executionDeadline) fail('Срок действия договора не может быть раньше срока выполнения.');
    if (!Number.isInteger(d.warrantyMonths) || d.warrantyMonths < 0 || d.warrantyMonths > 240) fail('Гарантия: от 0 до 240 месяцев.');
    if (!Number.isInteger(d.retentionPercent) || d.retentionPercent < 0 || d.retentionPercent > 10) fail('Гарантийное удержание: от 0 до 10 %.');

    for (const n of [d.defectDays, d.suspensionDays]) {
      if (!Number.isInteger(n) || n < 1 || n > 365) fail('Сроки в днях: от 1 до 365.');
    }
    const terms: ContractTerms = {
      budgetCode: d.budgetCode.trim(), defectDays: d.defectDays,
      suspensionDays: d.suspensionDays, designer: d.designer.trim(),
    };

    const supervisor = async (bin: string, label: string) => {
      const value = bin.trim();
      if (!value) return null;
      const [p] = await t<{ id: number }[]>`SELECT id FROM parties WHERE bin_iin = ${value}`;
      if (!p) fail(`${label}: организация с БИН ${value} не зарегистрирована в системе.`);
      if (p.id === contract.customerId || p.id === contract.executorId) fail(`${label} не может быть стороной договора.`);
      return p.id;
    };
    const tech = await supervisor(d.techBin, 'Технический надзор');
    const author = await supervisor(d.authorBin, 'Авторский надзор');

    const [dup] = await t`SELECT 1 FROM contracts WHERE customer_id = ${contract.customerId} AND number = ${d.number.trim()} AND id <> ${contractId}`;
    if (dup) fail('Договор с таким номером уже есть.');
    await t`UPDATE contracts SET number = ${d.number.trim()}, valid_until = ${d.validUntil},
      needs_registration = ${d.needsRegistration}, warranty_months = ${d.warrantyMonths},
      retention_percent = ${d.retentionPercent}, terms = ${t.json(terms as never)}, tech_supervisor_id = ${tech}, author_supervisor_id = ${author}
      WHERE id = ${contractId}`;
    await audit(t, ctx, 'Условия проекта договора изменены', { contractId });
  });
}

/** Где пользователь заполняет поле типового договора. */
const FIELD_HINTS: [RegExp, string][] = [
  [/специфик|программ/i, 'бюджетный код «программа/подпрограмма/специфика» в условиях договора'],
  [/регион/i, 'регион заказчика в реквизитах организации'],
  [/проектировщик/i, 'генерального проектировщика в условиях договора'],
  [/должность|основание/i, 'должность и основание подписанта в реквизитах'],
];

export function missingRequisites(p: Party): string[] {
  const missing: string[] = [];
  if (!p.address) missing.push('юридический адрес');
  if (!p.iik) missing.push('ИИК');
  if (!p.bik) missing.push('БИК');
  if (!p.bankName) missing.push('банк');
  if (!p.signatoryName) missing.push('ФИО подписанта');
  return missing;
}

/** Что мешает подписать договор. Пустой список — можно подписывать. */
export async function signingBlockers(t: Tx | Ctx['sql'], c: Contract): Promise<string[]> {
  const out: string[] = [];
  const customer = await getParty(t, c.customerId);
  const executor = await getParty(t, c.executorId);
  const a = missingRequisites(customer);
  if (a.length) out.push(`У заказчика не заполнено: ${a.join(', ')}.`);
  const b = missingRequisites(executor);
  if (b.length) out.push(`У исполнителя не заполнено: ${b.join(', ')}.`);
  if (c.kind === 'SMR' && !c.techSupervisorId) out.push('Для строительно-монтажных работ укажите технический надзор.');

  // Договор с пропусками подписывать нельзя: проверяем сам заполненный текст типовой формы.
  const [lot] = await t<{ protocolNumber: string; protocolDate: string | null }[]>`
    SELECT protocol_number, protocol_date FROM lots WHERE id = ${c.lotId}`;
  const { unfilled } = fillTemplate({ contract: c, customer, executor, items: [], description: '', ...lot });
  const fields = new Set(unfilled.map((key) => FIELD_HINTS.find(([re]) => re.test(key))?.[1] ?? key));
  if (fields.size) out.push(`В тексте договора останутся пустые места. Заполните: ${[...fields].join(', ')}.`);
  return out;
}

/** Договор вступил в силу: фиксируем дату и требования по обеспечению. */
export async function activateContract(t: Tx, ctx: Ctx, c: Contract): Promise<void> {
  const cal = await loadCalendar(t);
  const effective = today(ctx);
  const due = addWorkingDays(effective, RULES.securityWorkingDays, cal);
  await t`UPDATE contracts SET status = 'ACTIVE', effective_date = ${effective} WHERE id = ${c.id}`;
  const amounts = securityAmounts(c.total, c.advancePercent);
  await t`INSERT INTO securities (contract_id, kind, amount, due_date) VALUES (${c.id}, 'PERFORMANCE', ${amounts.performance}, ${due})`;
  if (amounts.advance > 0n) {
    await t`INSERT INTO securities (contract_id, kind, amount, due_date) VALUES (${c.id}, 'ADVANCE', ${amounts.advance}, ${due})`;
  }
  await audit(t, ctx, `Договор вступил в силу. Обеспечение внести до ${formatDate(due)}`, { contractId: c.id });
}

export async function registerInTreasury(ctx: Ctx, contractId: number): Promise<void> {
  require_(ctx, 'finance.manage');
  await tx(ctx, async (t) => {
    const { contract, side } = await loadContract(t, ctx, contractId, true);
    if (side !== 'CUSTOMER') fail('Регистрацию отмечает заказчик.');
    if (contract.status !== 'AWAITING_REGISTRATION') fail('Договор не ожидает регистрации.');
    await activateContract(t, ctx, contract);
  });
}

export async function provideSecurity(ctx: Ctx, securityId: number, method: string, docNumber: string): Promise<void> {
  require_(ctx, 'finance.manage');
  if (!['WALLET', 'BANK_GUARANTEE', 'INSURANCE'].includes(method)) fail('Выберите вид обеспечения.');
  if (!docNumber.trim()) fail('Укажите номер документа, подтверждающего обеспечение.');
  await tx(ctx, async (t) => {
    const [s] = await t<{ contractId: number; confirmedOn: string | null }[]>`SELECT contract_id, confirmed_on FROM securities WHERE id = ${securityId} FOR UPDATE`;
    if (!s) fail('Запись не найдена.');
    const { side } = await loadContract(t, ctx, s.contractId, true);
    if (side !== 'EXECUTOR') fail('Обеспечение вносит исполнитель.');
    if (s.confirmedOn) fail('Обеспечение уже подтверждено заказчиком.');
    await t`UPDATE securities SET method = ${method}, doc_number = ${docNumber.trim()}, provided_on = ${today(ctx)} WHERE id = ${securityId}`;
    await audit(t, ctx, `Исполнитель внёс обеспечение, документ ${docNumber.trim()}`, { contractId: s.contractId });
  });
}

export async function confirmSecurity(ctx: Ctx, securityId: number): Promise<void> {
  require_(ctx, 'finance.manage');
  await tx(ctx, async (t) => {
    const [s] = await t<{ contractId: number; providedOn: string | null; confirmedOn: string | null }[]>`
      SELECT contract_id, provided_on, confirmed_on FROM securities WHERE id = ${securityId} FOR UPDATE`;
    if (!s) fail('Запись не найдена.');
    const { contract, side } = await loadContract(t, ctx, s.contractId, true);
    if (side !== 'CUSTOMER') fail('Обеспечение подтверждает заказчик.');
    if (!s.providedOn || s.confirmedOn) fail('Подтверждать нечего.');
    await t`UPDATE securities SET confirmed_on = ${today(ctx)} WHERE id = ${securityId}`;
    await audit(t, ctx, 'Заказчик подтвердил обеспечение', { contractId: contract.id });

    const [{ open }] = await t<{ open: number }[]>`SELECT count(*)::int AS open FROM securities WHERE contract_id = ${contract.id} AND confirmed_on IS NULL`;
    const [advance] = await t`SELECT 1 FROM payments WHERE contract_id = ${contract.id} AND kind = 'ADVANCE'`;
    if (open === 0 && contract.advancePercent > 0 && !advance && contract.status === 'ACTIVE') {
      const cal = await loadCalendar(t);
      const amount = securityAmounts(contract.total, contract.advancePercent).advance;
      await t`INSERT INTO payments (contract_id, kind, amount, due_date)
        VALUES (${contract.id}, 'ADVANCE', ${amount}, ${addWorkingDays(today(ctx), RULES.advanceWorkingDays, cal)})`;
      await audit(t, ctx, `Назначен аванс ${tenge(amount)}`, { contractId: contract.id });
    }
  });
}

export async function returnSecurity(ctx: Ctx, securityId: number): Promise<void> {
  require_(ctx, 'finance.manage');
  await tx(ctx, async (t) => {
    const [s] = await t<{ contractId: number; confirmedOn: string | null; returnedOn: string | null }[]>`
      SELECT contract_id, confirmed_on, returned_on FROM securities WHERE id = ${securityId} FOR UPDATE`;
    if (!s) fail('Запись не найдена.');
    const { contract, side } = await loadContract(t, ctx, s.contractId, true);
    if (side !== 'CUSTOMER') fail('Возврат отмечает заказчик.');
    // п. 550 Правил: после исполнения обязательств поставщиком, оплаты ждать не нужно.
    if (contract.status !== 'COMPLETED' && !(contract.status === 'ACTIVE' && (await worksAccepted(t, contract)))) {
      fail('Обеспечение возвращается после того, как исполнитель выполнил все обязательства.');
    }
    if (!s.confirmedOn || s.returnedOn) fail('Возвращать нечего.');
    await t`UPDATE securities SET returned_on = ${today(ctx)} WHERE id = ${securityId}`;
    await audit(t, ctx, 'Обеспечение возвращено', { contractId: contract.id });
  });
}

export async function addSubcontract(
  ctx: Ctx,
  contractId: number,
  d: { name: string; binIin: string; amount: bigint; scope: string },
): Promise<void> {
  require_(ctx, 'contract.manage');
  if (!d.name.trim() || !d.scope.trim()) fail('Заполните наименование и объём работ субподрядчика.');
  if (!isValidBinIin(d.binIin)) fail('Неверный БИН/ИИН субподрядчика.');
  if (d.amount <= 0n) fail('Сумма должна быть больше нуля.');
  await tx(ctx, async (t) => {
    const { contract, side } = await loadContract(t, ctx, contractId, true);
    if (side !== 'EXECUTOR') fail('Субподрядчиков указывает исполнитель.');
    if (contract.status !== 'ACTIVE') fail('Договор не в работе.');
    const rows = await t<{ amount: bigint }[]>`SELECT amount FROM subcontracts WHERE contract_id = ${contractId}`;
    const total = sum(rows.map((r) => r.amount)) + d.amount;
    if (subcontractExceeds(contract.total, total)) fail(`Субподряд не может превышать ${RULES.maxSubcontractPercent} % суммы договора (ст. 17 п. 8 Закона).`);
    await t`INSERT INTO subcontracts (contract_id, name, bin_iin, amount, scope)
      VALUES (${contractId}, ${d.name.trim()}, ${d.binIin}, ${d.amount}, ${d.scope.trim()})`;
    await audit(t, ctx, `Добавлен субподрядчик: ${d.name.trim()}`, { contractId });
  });
}

/** Исполнитель выполнил обязательства: всё принято по актам (для стройки принят и объект). */
export async function worksAccepted(t: Tx | Ctx['sql'], c: Contract): Promise<boolean> {
  if (c.kind === 'SMR' && !c.commissionedOn) return false;
  const items = await itemsWithProgress(t, c.id);
  return items.every((i) => i.signed >= i.qty);
}

/**
 * Договор исполнен, только когда обе стороны выполнили обязательства (ст. 17 п. 9 Закона):
 * работы приняты и всё оплачено. После приёмки назначается выплата гарантийного удержания.
 */
export async function completeIfDone(t: Tx, ctx: Ctx, contractId: number): Promise<void> {
  const [c] = await t<Contract[]>`SELECT * FROM contracts WHERE id = ${contractId}`;
  if (c.status !== 'ACTIVE' || !(await worksAccepted(t, c))) return;

  const [{ retention }] = await t<{ retention: bigint }[]>`
    SELECT COALESCE(sum(retention), 0)::bigint AS retention FROM acts WHERE contract_id = ${contractId} AND status = 'SIGNED'`;
  const [scheduled] = await t`SELECT 1 FROM payments WHERE contract_id = ${contractId} AND kind = 'RETENTION'`;
  if (retention > 0n && !scheduled) {
    const cal = await loadCalendar(t);
    await t`INSERT INTO payments (contract_id, kind, amount, due_date)
      VALUES (${contractId}, 'RETENTION', ${retention}, ${addCalendarTerm(c.commissionedOn ?? today(ctx), RULES.paymentCalendarDays, cal)})`;
    await audit(t, ctx, `Назначен возврат гарантийного удержания ${tenge(retention)}`, { contractId });
  }

  const [unpaid] = await t`SELECT 1 FROM payments WHERE contract_id = ${contractId} AND paid < amount LIMIT 1`;
  if (unpaid) return;
  assertTransition('contract', c.status, 'COMPLETED');
  await t`UPDATE contracts SET status = 'COMPLETED', completed_on = ${today(ctx)} WHERE id = ${contractId}`;
  await audit(t, ctx, 'Договор исполнен: работы приняты и оплачены', { contractId });
}

export async function commissionObject(ctx: Ctx, contractId: number, date: string): Promise<void> {
  require_(ctx, 'act.sign');
  await tx(ctx, async (t) => {
    const { contract, side } = await loadContract(t, ctx, contractId, true);
    if (side !== 'CUSTOMER' || contract.kind !== 'SMR' || contract.status !== 'ACTIVE') fail('Приёмку объекта отмечает заказчик по действующему договору СМР.');
    if (!isValidDate(date) || date > today(ctx) || date < contract.effectiveDate!) fail('Неверная дата акта приёмки объекта.');
    const items = await itemsWithProgress(t, contractId);
    if (items.some((i) => i.signed < i.qty)) fail('Сначала подпишите акты на все объёмы договора.');
    await t`UPDATE contracts SET commissioned_on = ${date} WHERE id = ${contractId}`;
    await audit(t, ctx, `Объект принят в эксплуатацию ${formatDate(date)}`, { contractId });
    await completeIfDone(t, ctx, contractId);
  });
}

export async function terminateInTx(t: Tx, ctx: Ctx, contract: Contract, ground: string, note: string): Promise<void> {
  assertTransition('contract', contract.status, 'TERMINATED');
  const [open] = await t`SELECT 1 FROM acts WHERE contract_id = ${contract.id} AND status IN ('SENT','EXTENDED')`;
  if (open) fail('Сначала подпишите или отклоните акты, находящиеся на рассмотрении.');
  await t`UPDATE acts SET status = 'CANCELLED' WHERE contract_id = ${contract.id} AND status = 'DRAFT'`;
  await t`UPDATE contracts SET status = 'TERMINATED', terminated_on = ${today(ctx)},
    termination_ground = ${ground}, termination_note = ${note} WHERE id = ${contract.id}`;
  await t`DELETE FROM payments WHERE contract_id = ${contract.id} AND kind = 'ADVANCE' AND paid = 0`;
  // Принятые работы оплачиваются полностью, поэтому удержанное по актам подлежит выплате.
  const [{ retention }] = await t<{ retention: bigint }[]>`
    SELECT COALESCE(sum(retention), 0)::bigint AS retention FROM acts WHERE contract_id = ${contract.id} AND status = 'SIGNED'`;
  if (retention > 0n) {
    const cal = await loadCalendar(t);
    await t`INSERT INTO payments (contract_id, kind, amount, due_date)
      VALUES (${contract.id}, 'RETENTION', ${retention}, ${addCalendarTerm(today(ctx), RULES.paymentCalendarDays, cal)})`;
  }
  await audit(t, ctx, `Договор расторгнут: ${TERMINATION_GROUNDS[ground]}`, { contractId: contract.id });
}

/** Расторжение заказчиком. Расторжение по соглашению (основание 8) оформляется соглашением двух сторон. */
export async function terminateContract(ctx: Ctx, contractId: number, ground: string, note: string): Promise<void> {
  require_(ctx, 'contract.sign');
  if (!(ground in TERMINATION_GROUNDS) || ground === '8') fail('Выберите основание расторжения.');
  if (note.trim().length < 10) fail('Опишите обстоятельства расторжения (не короче 10 символов).');
  await tx(ctx, async (t) => {
    const { contract, side } = await loadContract(t, ctx, contractId, true);
    if (side !== 'CUSTOMER') fail('Расторжение оформляет заказчик.');
    await terminateInTx(t, ctx, contract, ground, note.trim());
  });
}
