import { cancelAmendmentAction, createAmendmentAction, terminateAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { SignButton } from '@/components/sign-button';
import { Signatures } from '@/components/signatures';
import { Badge, Empty, Field, Section } from '@/components/ui';
import { formatDate } from '@/lib/domain/calendar';
import { formatQty, moneyInput, qtyInput, tenge } from '@/lib/domain/money';
import { can } from '@/lib/domain/roles';
import { AMENDMENT_GROUNDS, TERMINATION_GROUNDS } from '@/lib/domain/rules';
import { testSigningAllowed } from '@/lib/eds/mode';
import { groundLabel, listAmendments, TERMINATION_BY_AGREEMENT } from '@/lib/services/amendments';
import { itemsWithProgress } from '@/lib/services/contracts';
import { listSignatures } from '@/lib/services/signing';
import type { TabProps } from './types';

const STATUS = { AWAITING_CUSTOMER: 'Ждёт подписи заказчика', AWAITING_EXECUTOR: 'Ждёт подписи исполнителя', APPLIED: 'Действует', CANCELLED: 'Отменено' } as const;

export async function AmendmentsTab({ ctx, contract: c, side }: TabProps) {
  const [list, items] = await Promise.all([listAmendments(ctx, c.id), itemsWithProgress(ctx.sql, c.id)]);
  const signatures = await Promise.all(list.map((a) => listSignatures(ctx.sql, 'amendment', a.id)));
  const open = list.some((a) => a.status.startsWith('AWAITING'));
  const manage = side === 'CUSTOMER' && c.status === 'ACTIVE';

  return (
    <>
      <Section title="Дополнительные соглашения" hint="Изменить заключённый договор можно только по основаниям пункта 2 статьи 18 Закона.">
        {list.length === 0 ? (
          <Empty>Изменений не было.</Empty>
        ) : (
          <ul className="grid gap-3">
            {list.map((a, i) => {
              const myTurn = (side === 'CUSTOMER' && a.status === 'AWAITING_CUSTOMER') || (side === 'EXECUTOR' && a.status === 'AWAITING_EXECUTOR');
              return (
                <li key={a.id} className="card-soft grid gap-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="font-bold">№ {a.number}. {groundLabel(a.ground)}</p>
                    <Badge tone={a.status === 'APPLIED' ? 'ok' : a.status === 'CANCELLED' ? 'default' : 'warn'}>{STATUS[a.status]}</Badge>
                  </div>
                  <p className="text-sm">{a.description}</p>
                  <p className="muted text-sm">
                    {a.newTotal !== a.oldTotal && `Сумма: ${tenge(a.oldTotal)} → ${tenge(a.newTotal)}. `}
                    {a.newDeadline && `Срок: ${formatDate(a.oldDeadline)} → ${formatDate(a.newDeadline)}. `}
                    {a.changes.map((x) => `${x.name}: ${formatQty(BigInt(x.oldQty))} → ${formatQty(BigInt(x.newQty))} ${x.unit}`).join('; ')}
                  </p>
                  {a.status !== 'CANCELLED' && <Signatures rows={signatures[i]} expected={['CUSTOMER', 'EXECUTOR']} />}
                  <div className="flex flex-wrap items-start gap-2">
                    {myTurn && can(ctx.role, 'contract.sign') && <SignButton entity="amendment" id={a.id} label="Подписать" testAllowed={testSigningAllowed()} />}
                    <a className="btn btn-ghost" href={`/api/documents/amendment/${a.id}?format=pdf`}>Скачать PDF</a>
                    <a className="btn btn-ghost" href={`/api/documents/amendment/${a.id}`}>Скачать Word</a>
                    {side === 'CUSTOMER' && a.status.startsWith('AWAITING') && can(ctx.role, 'contract.manage') && (
                      <ActionForm action={cancelAmendmentAction} hidden={{ amendmentId: a.id }} submit="Отменить" tone="danger" className="" confirm={`Отменить соглашение № ${a.number}?`} />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      {manage && !open && can(ctx.role, 'contract.manage') && (
        <Section title="Подготовить соглашение">
          <ActionForm action={createAmendmentAction} hidden={{ contractId: c.id }} submit="Подготовить" tone="soft" confirm="Подготовить соглашение?">
            <Field label="Основание (статья 18 Закона)">
              <select name="ground" className="input">
                {Object.entries(AMENDMENT_GROUNDS).map(([k, g]) => <option key={k} value={k}>п. 2 пп. {k}: {g.label}</option>)}
                <option value={TERMINATION_BY_AGREEMENT}>Расторжение по соглашению сторон (п. 4 пп. 8)</option>
              </select>
            </Field>
            <Field label="Обоснование"><textarea name="description" className="input" required minLength={10} /></Field>
            <Field label="Новый срок выполнения" hint="Только для оснований, меняющих срок."><input type="date" name="newDeadline" className="input" /></Field>
            <fieldset className="grid gap-2">
              <legend className="muted mb-1 text-sm font-semibold">Объёмы и цены (меняйте только то, что нужно по основанию)</legend>
              {items.map((i) => (
                <div key={i.id} className="card-soft grid gap-2 !p-3 sm:grid-cols-[1fr_10rem_10rem] sm:items-end">
                  <p className="font-semibold">{i.name}, {i.unit}<input type="hidden" name="item" value={i.id} /></p>
                  <Field label="Количество"><input name="qty" className="input" inputMode="decimal" defaultValue={qtyInput(i.qty)} /></Field>
                  <Field label="Цена, ₸"><input name="price" className="input" inputMode="decimal" defaultValue={moneyInput(i.price)} /></Field>
                </div>
              ))}
            </fieldset>
          </ActionForm>
        </Section>
      )}

      {manage && can(ctx.role, 'contract.sign') && (
        <Section title="Расторжение заказчиком" hint="Только по основаниям пункта 4 статьи 18 Закона.">
          <ActionForm action={terminateAction} hidden={{ contractId: c.id }} submit="Расторгнуть договор" tone="danger" confirm="Расторгнуть договор? Это действие необратимо.">
            <Field label="Основание">
              <select name="ground" className="input">{Object.entries(TERMINATION_GROUNDS).filter(([k]) => k !== '8').map(([k, v]) => <option key={k} value={k}>пп. {k}: {v}</option>)}</select>
            </Field>
            <Field label="Обстоятельства"><textarea name="note" className="input" required minLength={10} /></Field>
          </ActionForm>
        </Section>
      )}
    </>
  );
}
