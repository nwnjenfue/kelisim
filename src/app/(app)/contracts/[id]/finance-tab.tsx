import { addSubcontractAction, commissionAction, confirmSecurityAction, provideSecurityAction, returnSecurityAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { Payments } from '@/components/payments-table';
import { Badge, Empty, Facts, Field, Section, Table } from '@/components/ui';
import { executorPenalty } from '@/lib/domain/calc';
import { formatDate } from '@/lib/domain/calendar';
import { formatMoney, sum, tenge } from '@/lib/domain/money';
import { can } from '@/lib/domain/roles';
import { RULES } from '@/lib/domain/rules';
import { today } from '@/lib/services/context';
import { worksAccepted } from '@/lib/services/contracts';
import { listPayments } from '@/lib/services/payments';
import type { TabProps } from './types';

const SECURITY_KIND = { PERFORMANCE: 'Обеспечение исполнения (3%)', ADVANCE: 'Обеспечение аванса' } as const;
const SECURITY_METHOD = { WALLET: 'Деньги в электронном кошельке', BANK_GUARANTEE: 'Банковская гарантия', INSURANCE: 'Договор страхования' } as const;

export async function FinanceTab({ ctx, contract: c, side }: TabProps) {
  const now = today(ctx);
  const payments = await listPayments(ctx, c.id);
  const securities = await ctx.sql<{ id: number; kind: keyof typeof SECURITY_KIND; amount: bigint; dueDate: string; method: keyof typeof SECURITY_METHOD | null; docNumber: string; providedOn: string | null; confirmedOn: string | null; returnedOn: string | null }[]>`
    SELECT * FROM securities WHERE contract_id = ${c.id} ORDER BY kind DESC`;
  const acts = await ctx.sql<{ sentOn: string; amount: bigint; retention: bigint; penalty: bigint }[]>`
    SELECT sent_on, amount, retention, penalty FROM acts WHERE contract_id = ${c.id} AND status = 'SIGNED'`;
  const subs = await ctx.sql<{ id: number; name: string; binIin: string; amount: bigint; scope: string }[]>`
    SELECT * FROM subcontracts WHERE contract_id = ${c.id} ORDER BY id`;

  const acted = sum(acts.map((a) => a.amount));
  const paid = sum(payments.map((p) => p.paid));
  const penalty = executorPenalty({ contractTotal: c.total, deadline: c.executionDeadline, asOf: c.status === 'ACTIVE' ? now : c.executionDeadline, performed: acts.map((a) => ({ date: a.sentOn, amount: a.amount })) });
  const subTotal = sum(subs.map((s) => s.amount));
  const finance = can(ctx.role, 'finance.manage');
  const allActed = acted >= c.total;
  const accepted = c.status === 'COMPLETED' || (c.status === 'ACTIVE' && (await worksAccepted(ctx.sql, c)));

  return (
    <>
      <Facts
        items={[
          ['Сумма договора', tenge(c.total)],
          ['Принято по актам', tenge(acted)],
          ['Остаток объёмов', tenge(c.total - acted)],
          ['Перечислено', tenge(paid)],
          ['Удержано гарантийных', tenge(sum(acts.map((a) => a.retention)))],
          ['Удержано неустойки', tenge(sum(acts.map((a) => a.penalty)))],
        ]}
      />
      {penalty.amount > 0n && (
        <p className="note note-bad">
          Просрочка исполнения {penalty.days} дн. Расчётная неустойка на сегодня: {tenge(penalty.amount)}
          {penalty.capped ? ' (достигнут предел 15%)' : ''}. Основание: 0,1% в день от неисполненной части.
        </p>
      )}

      <Section title="Платежи" hint={`Оплата не позднее ${RULES.paymentCalendarDays} календарных дней после подписания акта (ст. 17 п. 6 Закона).`}>
        <Payments rows={payments} today={now} canRecord={finance && side === 'CUSTOMER'} />
      </Section>

      <Section title="Обеспечение договора">
        {securities.length === 0 ? (
          <Empty>Требования появятся после вступления договора в силу.</Empty>
        ) : (
          <ul className="grid gap-2">
            {securities.map((s) => (
              <li key={s.id} className="card-soft !p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">{SECURITY_KIND[s.kind]} · {tenge(s.amount)}</p>
                    <p className="muted text-sm">внести до {formatDate(s.dueDate)}{s.method ? ` · ${SECURITY_METHOD[s.method]}, № ${s.docNumber}` : ''}</p>
                  </div>
                  {s.returnedOn ? <Badge>возвращено</Badge> : s.confirmedOn ? <Badge tone="ok">подтверждено</Badge> : s.providedOn ? <Badge tone="warn">ждёт подтверждения</Badge> : <Badge tone={s.dueDate < now ? 'bad' : 'warn'}>не внесено</Badge>}
                </div>
                {finance && side === 'EXECUTOR' && !s.confirmedOn && (
                  <ActionForm action={provideSecurityAction} hidden={{ securityId: s.id }} submit="Отметить как внесённое" tone="soft" className="mt-2 grid gap-2 sm:grid-cols-2">
                    <Field label="Вид">
                      <select name="method" className="input" defaultValue={s.method ?? 'WALLET'}>{Object.entries(SECURITY_METHOD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                    </Field>
                    <Field label="Номер документа"><input autoComplete="off" spellCheck={false} name="docNumber" className="input" defaultValue={s.docNumber} required /></Field>
                  </ActionForm>
                )}
                {finance && side === 'CUSTOMER' && s.providedOn && !s.confirmedOn && (
                  <div className="mt-2"><ActionForm action={confirmSecurityAction} hidden={{ securityId: s.id }} submit="Подтвердить поступление" className="" /></div>
                )}
                {finance && side === 'CUSTOMER' && accepted && s.confirmedOn && !s.returnedOn && (
                  <div className="mt-2"><ActionForm action={returnSecurityAction} hidden={{ securityId: s.id }} submit="Отметить возврат" tone="soft" className="" /></div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>

      {c.kind === 'SMR' && side === 'CUSTOMER' && c.status === 'ACTIVE' && !c.commissionedOn && allActed && can(ctx.role, 'act.sign') && (
        <Section title="Приёмка объекта в эксплуатацию" hint="После неё договор будет исполнен, а гарантийное удержание подлежит выплате в течение 30 дней.">
          <ActionForm action={commissionAction} hidden={{ contractId: c.id }} submit="Объект принят" className="grid gap-3 sm:max-w-xs">
            <Field label="Дата акта приёмки объекта"><input type="date" name="date" className="input" defaultValue={now} max={now} required /></Field>
          </ActionForm>
        </Section>
      )}

      <Section title="Субподрядчики" hint={`Не более ${RULES.maxSubcontractPercent}% суммы договора. Сейчас: ${formatMoney(subTotal)} ₸ из ${formatMoney(c.total)} ₸.`}>
        <div className="grid gap-3">
          {subs.length > 0 && <Table head={['Субподрядчик', 'ИИН/БИН', 'Работы', 'Сумма, ₸']} numeric={[3]} rows={subs.map((s) => [s.name, s.binIin, s.scope, formatMoney(s.amount)])} />}
          {side === 'EXECUTOR' && c.status === 'ACTIVE' && can(ctx.role, 'contract.manage') && (
            <ActionForm action={addSubcontractAction} hidden={{ contractId: c.id }} submit="Добавить" tone="soft" className="grid gap-3 sm:grid-cols-2" reset>
              <Field label="Наименование"><input name="name" className="input" required /></Field>
              <Field label="ИИН/БИН"><input autoComplete="off" spellCheck={false} name="binIin" className="input" inputMode="numeric" maxLength={12} required /></Field>
              <Field label="Сумма, ₸"><input name="amount" className="input" inputMode="decimal" required /></Field>
              <Field label="Какие работы"><input name="scope" className="input" required /></Field>
            </ActionForm>
          )}
        </div>
      </Section>
    </>
  );
}
