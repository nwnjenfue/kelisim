import type { Metadata } from 'next';
import { createLotAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { PositionsEditor } from '@/components/positions-editor';
import { Field, PageHead } from '@/components/ui';
import { CONTRACT_KINDS, PROCUREMENT_METHODS } from '@/lib/domain/rules';
import { requireCtx } from '@/lib/session';

export const metadata: Metadata = { title: 'Новый лот' };

export default async function NewLotPage() {
  await requireCtx();
  return (
    <>
      <PageHead title="Новый лот" subtitle="Лоты делятся по однородным видам работ и месту выполнения (п. 14 Правил)." />
      <div className="card">
        <ActionForm action={createLotAction} submit="Сохранить черновик" className="grid gap-4 md:grid-cols-2" warnUnsaved>
          <div className="md:col-span-2"><Field label="Наименование лота"><input name="title" className="input" required maxLength={300} /></Field></div>
          <Field label="Вид закупки">
            <select name="kind" className="input">{Object.entries(CONTRACT_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </Field>
          <Field label="Способ">
            <select name="method" className="input">{Object.entries(PROCUREMENT_METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </Field>
          <div className="md:col-span-2"><Field label="Место выполнения"><input name="place" className="input" required placeholder="г. Астана, ул. …" /></Field></div>
          <Field label="Приём заявок до (время Казахстана)"><input type="datetime-local" name="offersDeadline" className="input" required /></Field>
          <Field label="Срок выполнения (последний день)"><input type="date" name="executionDeadline" className="input" required /></Field>
          <Field label="Аванс, %"><input type="number" name="advancePercent" className="input" min={0} max={100} defaultValue={0} required /></Field>
          <div className="md:col-span-2">
            <Field label="Техническое описание" hint="Попадёт в приложение 2 к договору.">
              <textarea name="description" className="input" />
            </Field>
          </div>
          <div className="md:col-span-2"><PositionsEditor /></div>
        </ActionForm>
      </div>
    </>
  );
}
