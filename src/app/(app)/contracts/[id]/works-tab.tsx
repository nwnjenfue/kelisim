import { addProgressAction, addStageAction, finishStageAction, reviewProgressAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { Badge, Empty, Field, Progress, Section, Status, Table } from '@/components/ui';
import { formatDate } from '@/lib/domain/calendar';
import { formatQty } from '@/lib/domain/money';
import { can } from '@/lib/domain/roles';
import { PROGRESS_STATUS } from '@/lib/domain/status';
import { today } from '@/lib/services/context';
import { itemsWithProgress } from '@/lib/services/contracts';
import { listProgress, listStages } from '@/lib/services/works';
import type { TabProps } from './types';

export async function WorksTab({ ctx, contract: c, side }: TabProps) {
  const [items, stages, progress] = await Promise.all([itemsWithProgress(ctx.sql, c.id), listStages(ctx, c.id), listProgress(ctx, c.id)]);
  const now = today(ctx);
  const working = c.status === 'ACTIVE' && side === 'EXECUTOR';
  const open = items.filter((i) => i.qty - i.accepted - i.pending > 0n);

  return (
    <>
      <Section title="Объёмы" hint={c.techSupervisorId ? 'Принятым считается объём, подтверждённый технадзором.' : 'Технадзор не назначен: объём принимается при записи.'}>
        <Table
          head={['Позиция', 'По договору', 'Выполнено', 'На проверке', 'Подписано в актах', 'Готовность']}
          numeric={[1, 2, 3, 4]}
          rows={items.map((i) => [`${i.name}, ${i.unit}`, formatQty(i.qty), formatQty(i.accepted), formatQty(i.pending), formatQty(i.signed), <div key="p" className="min-w-32"><Progress value={i.accepted} total={i.qty} /></div>])}
        />
      </Section>

      <Section title="Календарный график" hint="Отставание от графика по СМР считается просрочкой (п. 8.11 типового договора).">
        <div className="grid gap-3">
          {stages.length === 0 && <Empty>Этапы ещё не добавлены.</Empty>}
          {stages.map((s) => (
            <div key={s.id} className="card-soft flex flex-wrap items-center justify-between gap-2 !p-3">
              <div>
                <p className="font-semibold">{s.name}</p>
                <p className="muted text-sm">{formatDate(s.startDate)} — {formatDate(s.endDate)}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {s.doneOn ? <Badge tone={s.doneOn > s.endDate ? 'warn' : 'ok'}>завершён {formatDate(s.doneOn)}</Badge> : s.endDate < now ? <Badge tone="bad">отставание</Badge> : <Badge tone="brand">в графике</Badge>}
                {working && !s.doneOn && can(ctx.role, 'schedule.manage') && <ActionForm action={finishStageAction} hidden={{ stageId: s.id }} submit="Завершить этап" tone="ghost" className="" />}
              </div>
            </div>
          ))}
          {working && can(ctx.role, 'schedule.manage') && (
            <ActionForm action={addStageAction} hidden={{ contractId: c.id }} submit="Добавить этап" tone="soft" className="grid gap-3 sm:grid-cols-3" reset>
              <Field label="Этап"><input name="name" className="input" required /></Field>
              <Field label="Начало"><input type="date" name="startDate" className="input" required /></Field>
              <Field label="Окончание"><input type="date" name="endDate" className="input" max={c.executionDeadline} required /></Field>
            </ActionForm>
          )}
        </div>
      </Section>

      {working && can(ctx.role, 'progress.add') && open.length > 0 && (
        <Section title="Записать выполненный объём" hint="Фото и исполнительную документацию приложите к акту или во вкладке «Документы».">
          <ActionForm action={addProgressAction} hidden={{ contractId: c.id }} submit="Записать" className="grid gap-3 sm:grid-cols-2" reset>
            <Field label="Позиция">
              <select name="itemId" className="input">{open.map((i) => <option key={i.id} value={i.id}>{i.name} — осталось {formatQty(i.qty - i.accepted - i.pending)} {i.unit}</option>)}</select>
            </Field>
            <Field label="Этап">
              <select name="stageId" className="input"><option value="">Без этапа</option>{stages.filter((s) => !s.doneOn).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
            </Field>
            <Field label="Объём"><input name="qty" className="input" inputMode="decimal" required /></Field>
            <Field label="Дата работ"><input type="date" name="workDate" className="input" defaultValue={now} min={c.effectiveDate!} max={now} required /></Field>
            <div className="sm:col-span-2"><Field label="Комментарий"><input name="note" className="input" /></Field></div>
          </ActionForm>
        </Section>
      )}

      {working && open.length === 0 && (
        <p className="note note-ok">Весь объём по договору записан. Следующий шаг — сформировать акт во вкладке «Акты».</p>
      )}

      <Section title="Журнал работ">
        {progress.length === 0 ? (
          <Empty>Записей пока нет.</Empty>
        ) : (
          <ul className="grid gap-2">
            {progress.map((p) => (
              <li key={p.id} className="card-soft !p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">{p.itemName}: {formatQty(p.qty)} {p.unit}</p>
                  <Status value={p.status} labels={PROGRESS_STATUS} />
                </div>
                <p className="muted text-sm">{formatDate(p.workDate)} · {p.authorName}{p.stageName ? ` · ${p.stageName}` : ''}{p.note ? ` · ${p.note}` : ''}</p>
                {p.reviewNote && <p className="mt-1 text-sm">Замечание надзора: {p.reviewNote}</p>}
                {side === 'TECH' && p.status === 'SUBMITTED' && can(ctx.role, 'progress.review') && (
                  <ActionForm action={reviewProgressAction} hidden={{ progressId: p.id }} submit="Сохранить решение" tone="soft" className="mt-2 grid gap-2 sm:grid-cols-2">
                    <Field label="Решение">
                      <select name="decision" className="input"><option value="accept">Принять объём</option><option value="reject">Вернуть с замечаниями</option></select>
                    </Field>
                    <Field label="Замечания"><input name="note" className="input" /></Field>
                  </ActionForm>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
