import Link from 'next/link';
import { recordPaymentAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { formatDate } from '@/lib/domain/calendar';
import { moneyInput, tenge } from '@/lib/domain/money';
import { PAYMENT_KIND, type listPayments } from '@/lib/services/payments';
import { Badge, Empty, Field } from './ui';

type Row = Awaited<ReturnType<typeof listPayments>>[number];

export function Payments({ rows, today, canRecord, showContract = false, empty = 'Платежей пока нет.' }: { rows: Row[]; today: string; canRecord: boolean; showContract?: boolean; empty?: string }) {
  if (!rows.length) return <Empty>{empty}</Empty>;
  return (
    <ul className="grid gap-2">
      {rows.map((p) => (
        <li key={p.id} className="card-soft !p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="font-semibold">{PAYMENT_KIND[p.kind]}{p.actNumber ? ` № ${p.actNumber}` : ''} · {tenge(p.amount)}</p>
              <p className="muted text-sm">
                {showContract && <><Link className="link" href={`/contracts/${p.contractId}?tab=finance`}>Договор № {p.contractNumber}</Link> · {p.counterparty} · </>}
                срок {formatDate(p.dueDate)}
                {p.paid > 0n && p.left > 0n && ` · оплачено ${tenge(p.paid)}`}
              </p>
              {p.penalty.amount > 0n && (
                <p className="text-sm text-[var(--bad)]">Пеня за просрочку {p.penalty.days} дн.: {tenge(p.penalty.amount)} (0,1% в день, не более 10% договора; кроме секвестра и нехватки средств бюджета)</p>
              )}
            </div>
            <div className="flex flex-wrap gap-1">
              {showContract && <Badge tone={p.incoming ? 'ok' : 'brand'}>{p.incoming ? 'нам' : 'мы платим'}</Badge>}
              {p.left === 0n ? <Badge tone="ok">оплачено {formatDate(p.paidOn)}</Badge> : p.dueDate < today ? <Badge tone="bad">просрочено</Badge> : <Badge tone="warn">ожидается {tenge(p.left)}</Badge>}
            </div>
          </div>
          {canRecord && !p.incoming && p.left > 0n && (
            <details className="mt-2">
              <summary className="link cursor-pointer text-sm">Отметить оплату</summary>
              <ActionForm action={recordPaymentAction} hidden={{ paymentId: p.id }} submit="Записать оплату" tone="soft" className="mt-2 grid gap-2 sm:grid-cols-3">
                <Field label="Сумма, ₸"><input name="amount" className="input" inputMode="decimal" defaultValue={moneyInput(p.left)} required /></Field>
                <Field label="Дата платежа"><input type="date" name="paidOn" className="input" defaultValue={today} max={today} required /></Field>
                <Field label="№ платёжного поручения"><input autoComplete="off" spellCheck={false} name="docNumber" className="input" required /></Field>
              </ActionForm>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}
