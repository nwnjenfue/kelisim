import type { Metadata } from 'next';
import Link from 'next/link';
import { Empty, PageHead, Status, Table } from '@/components/ui';
import { formatDate } from '@/lib/domain/calendar';
import { tenge } from '@/lib/domain/money';
import { ACT_STATUS } from '@/lib/domain/status';
import { requireCtx } from '@/lib/session';
import { listActs } from '@/lib/services/acts';

export const metadata: Metadata = { title: 'Акты' };

export default async function ActsPage() {
  const ctx = await requireCtx();
  const acts = await listActs(ctx);
  return (
    <>
      <PageHead title="Акты выполненных работ" subtitle="Новый акт формируется в карточке договора, вкладка «Акты»." />
      {acts.length === 0 ? (
        <Empty>Актов пока нет.</Empty>
      ) : (
        <Table
          head={['Акт', 'Другая сторона', 'Сумма', 'Направлен', 'Срок рассмотрения', 'Статус']}
          numeric={[2]}
          rows={acts.map((a) => [
            <div key="n" className="min-w-52">
              <Link href={`/acts/${a.id}`} className="link">Акт № {a.number}</Link>
              <p className="muted text-xs">Договор № {a.contractNumber} · {a.subject}</p>
            </div>,
            a.counterparty,
            tenge(a.amount),
            formatDate(a.sentOn),
            a.status === 'SENT' || a.status === 'EXTENDED' ? formatDate(a.reviewDeadline) : '—',
            <Status key="s" value={a.status} labels={ACT_STATUS} />,
          ])}
        />
      )}
    </>
  );
}
