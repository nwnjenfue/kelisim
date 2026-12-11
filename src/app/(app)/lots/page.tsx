import type { Metadata } from 'next';
import Link from 'next/link';
import { Empty, PageHead, Section, Status, Table } from '@/components/ui';
import { formatDate, kzDate } from '@/lib/domain/calendar';
import { tenge } from '@/lib/domain/money';
import { can } from '@/lib/domain/roles';
import { CONTRACT_KINDS, PROCUREMENT_METHODS } from '@/lib/domain/rules';
import { APPLICATION_STATUS, LOT_STATUS } from '@/lib/domain/status';
import { currentParty, requireCtx } from '@/lib/session';
import { listLots } from '@/lib/services/lots';

export const metadata: Metadata = { title: 'Лоты и заявки' };

export default async function LotsPage() {
  const ctx = await requireCtx();
  const party = await currentParty();
  const lots = await listLots(ctx);
  const own = lots.filter((l) => l.customerId === ctx.partyId);
  const others = lots.filter((l) => l.customerId !== ctx.partyId);

  const table = (rows: (typeof lots)[number][], mine: boolean) => (
    <Table
      head={['Лот', mine ? 'Заявок' : 'Заказчик', 'Сумма', 'Приём до', 'Статус']}
      numeric={[2]}
      rows={rows.map((l) => [
        <div key="t" className="min-w-52">
          <Link href={`/lots/${l.id}`} className="link">{l.title}</Link>
          <p className="muted text-xs">{CONTRACT_KINDS[l.kind]} · {PROCUREMENT_METHODS[l.method]}</p>
        </div>,
        mine ? l.applications : l.customerName,
        tenge(l.amount),
        formatDate(kzDate(l.offersDeadline)),
        <span key="s" className="flex flex-wrap gap-1">
          <Status value={l.status} labels={LOT_STATUS} />
          {l.myStatus && <Status value={l.myStatus} labels={APPLICATION_STATUS} />}
        </span>,
      ])}
    />
  );

  return (
    <>
      <PageHead title="Лоты и заявки">
        {party.isCustomer && can(ctx.role, 'lot.manage') && <Link href="/lots/new" className="btn btn-primary">Новый лот</Link>}
      </PageHead>
      {party.isCustomer && (
        <Section title="Мои лоты">{own.length ? table(own, true) : <Empty>Вы ещё не создавали лоты.</Empty>}</Section>
      )}
      <Section title="Открытые лоты и мои заявки">
        {others.length ? table(others, false) : <Empty>Открытых лотов сейчас нет.</Empty>}
      </Section>
    </>
  );
}
