import Link from 'next/link';
import { redirect } from 'next/navigation';
import { TaskList } from '@/components/task-list';
import { PageHead, Section } from '@/components/ui';
import { sum, tenge } from '@/lib/domain/money';
import { requireCtx } from '@/lib/session';
import type { Metadata } from 'next';
import { listContracts } from '@/lib/services/contracts';
import { listTasks } from '@/lib/services/deadlines';
import { listPayments } from '@/lib/services/payments';

export const metadata: Metadata = { title: 'Обзор' };

export default async function Dashboard() {
  const ctx = await requireCtx();
  if (ctx.role === 'SUPPORT') redirect('/support');
  const [tasks, contracts, payments] = await Promise.all([listTasks(ctx), listContracts(ctx), listPayments(ctx)]);
  const active = contracts.filter((c) => c.status === 'ACTIVE');
  const toReceive = sum(payments.filter((p) => p.incoming).map((p) => p.left));
  const toPay = sum(payments.filter((p) => !p.incoming).map((p) => p.left));
  const mine = tasks.filter((t) => t.mine);
  const overdue = mine.filter((t) => (t.daysLeft ?? 0) < 0).length;

  const cards: [string, string, string][] = [
    ['Договоры в работе', String(active.length), '/contracts'],
    ['Задачи за вами', overdue ? `${mine.length} · просрочено ${overdue}` : String(mine.length), '/calendar'],
    ['К получению', tenge(toReceive), '/finance'],
    ['К оплате', tenge(toPay), '/finance'],
  ];

  return (
    <>
      <PageHead title="Обзор" subtitle="Что требует действия сейчас" />
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {cards.map(([label, value, href]) => (
          <Link key={label} href={href} className="card min-w-0 !p-4 hover:border-[var(--brand)]">
            <p className="muted text-sm font-semibold">{label}</p>
            <p className="mt-1 text-lg font-bold tabular-nums break-words sm:text-xl">{value}</p>
          </Link>
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-2 [&>*]:min-w-0">
        <Section title="Ваши действия">
          <TaskList tasks={mine.slice(0, 8)} empty="Сейчас от вас ничего не требуется." />
        </Section>
        <Section title="Ожидаем другую сторону">
          <TaskList tasks={tasks.filter((t) => !t.mine).slice(0, 8)} empty="Открытых ожиданий нет." />
        </Section>
      </div>
    </>
  );
}
