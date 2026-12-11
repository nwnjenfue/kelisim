import Link from 'next/link';
import { createActAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { Empty, Field, Section, Status, Table } from '@/components/ui';
import { availableQty } from '@/lib/domain/calc';
import { formatDate } from '@/lib/domain/calendar';
import { formatMoney, formatQty, qtyInput, tenge } from '@/lib/domain/money';
import { can } from '@/lib/domain/roles';
import { ACT_FORMS } from '@/lib/domain/rules';
import { ACT_STATUS } from '@/lib/domain/status';
import { listActs } from '@/lib/services/acts';
import { today } from '@/lib/services/context';
import { itemsWithProgress } from '@/lib/services/contracts';
import type { TabProps } from './types';

export async function ActsTab({ ctx, contract: c, side }: TabProps) {
  const [acts, items] = await Promise.all([listActs(ctx, c.id), itemsWithProgress(ctx.sql, c.id)]);
  const free = items.map((i) => ({ ...i, free: availableQty(i.qty, i.accepted, i.reserved) })).filter((i) => i.free > 0n);
  const mayCreate = side === 'EXECUTOR' && c.status === 'ACTIVE' && can(ctx.role, 'act.manage');
  const now = today(ctx);

  return (
    <>
      <Section title="Акты по договору" hint={ACT_FORMS[c.kind]}>
        {acts.length === 0 ? (
          <Empty>Актов пока нет.</Empty>
        ) : (
          <Table
            head={['Акт', 'Период', 'Сумма', 'К перечислению', 'Статус']}
            numeric={[2, 3]}
            rows={acts.map((a) => [
              <Link key="l" href={`/acts/${a.id}`} className="link">№ {a.number}</Link>,
              `${formatDate(a.periodFrom)} — ${formatDate(a.periodTo)}`,
              tenge(a.amount),
              a.status === 'SIGNED' ? tenge(a.payable) : '—',
              <Status key="s" value={a.status} labels={ACT_STATUS} />,
            ])}
          />
        )}
      </Section>

      {mayCreate && (
        <Section title="Сформировать акт" hint="Доступны только выполненные и принятые объёмы, ещё не вошедшие в другие акты.">
          {free.length === 0 ? (
            <Empty>Нет объёмов для акта. Сначала запишите выполненные работы во вкладке «Работы».</Empty>
          ) : (
            <ActionForm action={createActAction} hidden={{ contractId: c.id }} submit="Сформировать акт" className="grid gap-3 sm:grid-cols-2">
              <Field label="Период с"><input type="date" name="periodFrom" className="input" defaultValue={c.effectiveDate!} min={c.effectiveDate!} max={now} required /></Field>
              <Field label="Период по"><input type="date" name="periodTo" className="input" defaultValue={now} max={now} required /></Field>
              {c.kind === 'SMR' && (
                <div className="sm:col-span-2">
                  <Field label="Номер акта в строительной цифровой системе" hint="По типовому договору СМР официальный акт формируется там; номер нужен для сверки.">
                    <input autoComplete="off" spellCheck={false} name="externalNumber" className="input" />
                  </Field>
                </div>
              )}
              <div className="grid gap-2 sm:col-span-2">
                {free.map((i) => (
                  <div key={i.id} className="card-soft grid gap-2 !p-3 sm:grid-cols-[1fr_14rem] sm:items-center">
                    <p className="font-semibold">{i.name}<span className="muted block text-sm font-normal">доступно {formatQty(i.free)} {i.unit} по {formatMoney(i.price)} ₸</span></p>
                    <Field label="Объём в акт">
                      <input type="hidden" name="item" value={i.id} />
                      <input name="qty" className="input" inputMode="decimal" defaultValue={qtyInput(i.free)} />
                    </Field>
                  </div>
                ))}
              </div>
            </ActionForm>
          )}
        </Section>
      )}
    </>
  );
}
