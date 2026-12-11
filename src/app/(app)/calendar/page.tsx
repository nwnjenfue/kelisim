import type { Metadata } from 'next';
import { TaskList } from '@/components/task-list';
import { PageHead, Section, Table } from '@/components/ui';
import { formatDate } from '@/lib/domain/calendar';
import { today } from '@/lib/services/context';
import { requireCtx } from '@/lib/session';
import { listTasks } from '@/lib/services/deadlines';

export const metadata: Metadata = { title: 'Сроки' };

export default async function CalendarPage() {
  const ctx = await requireCtx();
  const tasks = await listTasks(ctx);
  const holidays = await ctx.sql<{ day: string; name: string; confirmed: boolean | null }[]>`
    SELECT h.day, h.name, y.confirmed FROM holidays h
    LEFT JOIN calendar_years y ON y.year = extract(year FROM h.day)::int
    WHERE h.day >= ${today(ctx)} ORDER BY h.day LIMIT 20`;
  return (
    <>
      <PageHead title="Сроки" subtitle="Рабочие дни считаются по производственному календарю РК. * — календарь года ещё не утверждён." />
      <Section title="Ваши действия">
        <TaskList tasks={tasks.filter((t) => t.mine)} empty="Нет задач." />
      </Section>
      <Section title="Ожидаем другую сторону">
        <TaskList tasks={tasks.filter((t) => !t.mine)} empty="Нет ожиданий." />
      </Section>
      <Section title="Ближайшие нерабочие праздничные дни">
        <Table head={['Дата', 'Праздник', 'Статус']} rows={holidays.map((h) => [formatDate(h.day), h.name, h.confirmed ? 'утверждён' : 'расчётный *'])} />
      </Section>
    </>
  );
}
