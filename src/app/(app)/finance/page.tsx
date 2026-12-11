import type { Metadata } from 'next';
import { Payments } from '@/components/payments-table';
import { Facts, PageHead, Section } from '@/components/ui';
import { sum, tenge } from '@/lib/domain/money';
import { can } from '@/lib/domain/roles';
import { today } from '@/lib/services/context';
import { listPayments } from '@/lib/services/payments';
import { requireCtx } from '@/lib/session';

export const metadata: Metadata = { title: 'Финансы' };

export default async function FinancePage() {
  const ctx = await requireCtx();
  const now = today(ctx);
  const rows = await listPayments(ctx);
  const open = rows.filter((p) => p.left > 0n);
  const side = (incoming: boolean, overdue: boolean) =>
    tenge(sum(open.filter((p) => p.incoming === incoming && (!overdue || p.dueDate < now)).map((p) => p.left)));
  return (
    <>
      <PageHead title="Финансы" subtitle="Авансы, оплата по актам и возврат гарантийных удержаний по всем договорам." />
      <Facts
        items={[
          ['К получению', side(true, false)],
          ['из них просрочено нам', side(true, true)],
          ['К оплате', side(false, false)],
          ['из них просрочено нами', side(false, true)],
        ]}
      />
      <Section title="Открытые платежи">
        <Payments rows={open} today={now} canRecord={can(ctx.role, 'finance.manage')} showContract empty="Открытых платежей нет: всё оплачено." />
      </Section>
      <Section title="Оплаченные">
        <Payments rows={rows.filter((p) => p.left === 0n)} today={now} canRecord={false} showContract empty="Оплаченных платежей пока нет." />
      </Section>
    </>
  );
}
