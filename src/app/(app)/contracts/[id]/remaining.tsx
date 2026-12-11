import Link from 'next/link';
import { Badge, Section } from '@/components/ui';
import { formatQty, lineAmount, sum, tenge } from '@/lib/domain/money';
import { itemsWithProgress, worksAccepted } from '@/lib/services/contracts';
import { listPayments } from '@/lib/services/payments';
import { today } from '@/lib/services/context';
import type { TabProps } from './types';

interface Todo {
  who: 'Исполнитель' | 'Заказчик';
  text: string;
  href: string;
}

/** Что мешает договору стать «Исполнен»: объёмы, акты, оплаты. Собирается из текущих данных. */
export async function Remaining({ ctx, contract: c, side }: TabProps) {
  if (c.status !== 'ACTIVE' || (side !== 'CUSTOMER' && side !== 'EXECUTOR')) return null;
  const base = `/contracts/${c.id}`;
  const [items, payments, securities] = await Promise.all([
    itemsWithProgress(ctx.sql, c.id),
    listPayments(ctx, c.id),
    ctx.sql<{ kind: string; providedOn: string | null }[]>`SELECT kind, provided_on FROM securities WHERE contract_id = ${c.id} AND confirmed_on IS NULL`,
  ]);
  const todo: Todo[] = [];

  for (const i of items) {
    const notDone = i.qty - i.accepted - i.pending;
    const toAct = i.accepted - i.reserved;
    const waiting = i.reserved - i.signed;
    const money = (qty: bigint) => tenge(lineAmount(qty, i.price));
    if (notDone > 0n) todo.push({ who: 'Исполнитель', href: `${base}?tab=works`, text: `Выполнить и записать: ${i.name} — ${formatQty(notDone)} ${i.unit} (${money(notDone)})` });
    if (i.pending > 0n) todo.push({ who: 'Исполнитель', href: `${base}?tab=works`, text: `Ждёт проверки надзором: ${i.name} — ${formatQty(i.pending)} ${i.unit}` });
    if (toAct > 0n) todo.push({ who: 'Исполнитель', href: `${base}?tab=acts`, text: `Включить в акт: ${i.name} — ${formatQty(toAct)} ${i.unit} (${money(toAct)})` });
    if (waiting > 0n) todo.push({ who: 'Заказчик', href: `${base}?tab=acts`, text: `Акты на подписи: ${i.name} — ${formatQty(waiting)} ${i.unit}` });
  }

  for (const s of securities) {
    todo.push(s.providedOn
      ? { who: 'Заказчик', href: `${base}?tab=finance`, text: `Подтвердить ${s.kind === 'ADVANCE' ? 'обеспечение аванса' : 'обеспечение исполнения'}` }
      : { who: 'Исполнитель', href: `${base}?tab=finance`, text: `Внести ${s.kind === 'ADVANCE' ? 'обеспечение аванса' : 'обеспечение исполнения'}` });
  }

  const unpaid = payments.filter((p) => p.left > 0n);
  if (unpaid.length) {
    const overdue = unpaid.filter((p) => p.dueDate < today(ctx)).length;
    todo.push({
      who: 'Заказчик',
      href: `${base}?tab=finance`,
      text: `Оплатить: ${tenge(sum(unpaid.map((p) => p.left)))} (платежей: ${unpaid.length}${overdue ? `, просрочено: ${overdue}` : ''})`,
    });
  }
  if (c.kind === 'SMR' && !c.commissionedOn && (await worksAccepted(ctx.sql, { ...c, commissionedOn: 'x' }))) {
    todo.push({ who: 'Заказчик', href: `${base}?tab=finance`, text: 'Принять объект в эксплуатацию' });
  }
  if (!todo.length) return null;

  return (
    <Section title="Что осталось до завершения" hint="Договор станет «Исполнен», когда всё ниже будет сделано.">
      <ul className="grid gap-2">
        {todo.map((t, i) => (
          <li key={i}>
            <Link href={t.href} className="card-soft flex flex-wrap items-center justify-between gap-2 !p-3 hover:border-[var(--brand)]">
              <span className="min-w-0 font-semibold break-words">{t.text}</span>
              <Badge tone={t.who === 'Заказчик' ? 'brand' : 'ok'}>{t.who}</Badge>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}
