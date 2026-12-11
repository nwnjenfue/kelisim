import type { Metadata } from 'next';
import Link from 'next/link';
import { Empty, PageHead, Progress, Status, Table } from '@/components/ui';
import { formatDate } from '@/lib/domain/calendar';
import { tenge } from '@/lib/domain/money';
import { CONTRACT_KINDS } from '@/lib/domain/rules';
import { CONTRACT_STATUS } from '@/lib/domain/status';
import { requireCtx } from '@/lib/session';
import { listContracts } from '@/lib/services/contracts';

export const metadata: Metadata = { title: 'Договоры' };

export default async function ContractsPage() {
  const ctx = await requireCtx();
  const contracts = await listContracts(ctx);
  return (
    <>
      <PageHead title="Договоры" subtitle="Договор формируется автоматически после определения победителя по лоту." />
      {contracts.length === 0 ? (
        <Empty>Договоров пока нет.</Empty>
      ) : (
        <Table
          head={['Договор', 'Другая сторона', 'Сумма', 'Принято по актам', 'Срок', 'Статус']}
          numeric={[2]}
          rows={contracts.map((c) => [
            <div key="n" className="min-w-52">
              <Link href={`/contracts/${c.id}`} className="link">№ {c.number}</Link>
              <p className="text-sm">{c.subject}</p>
              <p className="muted text-xs">{CONTRACT_KINDS[c.kind]}</p>
            </div>,
            c.customerId === ctx.partyId ? c.executorName : c.customerName,
            tenge(c.total),
            <div key="p" className="min-w-32"><Progress value={c.acted} total={c.total} /></div>,
            formatDate(c.executionDeadline),
            <Status key="s" value={c.status} labels={CONTRACT_STATUS} />,
          ])}
        />
      )}
    </>
  );
}
