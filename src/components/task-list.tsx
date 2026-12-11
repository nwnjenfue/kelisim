import Link from 'next/link';
import { formatDate } from '@/lib/domain/calendar';
import { plural } from '@/lib/domain/words';
import type { Task } from '@/lib/services/deadlines';
import { Badge, Empty } from './ui';

function Due({ task }: { task: Task }) {
  if (!task.date || task.daysLeft === null) return <Badge>без срока</Badge>;
  const days = Math.abs(task.daysLeft);
  const word = `${days} ${plural(days, ['день', 'дня', 'дней'])}`;
  const tone = task.daysLeft < 0 ? 'bad' : task.daysLeft <= 3 ? 'warn' : 'default';
  return (
    <span className="flex flex-wrap items-center justify-end gap-1.5">
      <Badge tone={tone}>{task.daysLeft < 0 ? `просрочено на ${word}` : task.daysLeft === 0 ? 'сегодня' : `через ${word}`}</Badge>
      <span className="muted text-xs tabular-nums" title={task.provisional ? 'Год без утверждённого производственного календаря: дата может измениться' : undefined}>
        {formatDate(task.date)}{task.provisional ? ' *' : ''}
      </span>
    </span>
  );
}

export function TaskList({ tasks, empty }: { tasks: Task[]; empty: string }) {
  if (!tasks.length) return <Empty>{empty}</Empty>;
  return (
    <ul className="grid gap-2">
      {tasks.map((t, i) => (
        <li key={i}>
          <Link href={t.href} className="card-soft flex flex-wrap items-center justify-between gap-2 !p-3 hover:border-[var(--brand)]">
            <span className="min-w-0">
              <span className="block font-semibold break-words">{t.title}</span>
              <span className="muted block text-sm break-words">{t.detail}</span>
            </span>
            <Due task={t} />
          </Link>
        </li>
      ))}
    </ul>
  );
}
