import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PageHead, Status, Stepper, Tabs } from '@/components/ui';
import { CONTRACT_KINDS } from '@/lib/domain/rules';
import { CONTRACT_STATUS } from '@/lib/domain/status';
import { AppError } from '@/lib/services/context';
import { loadContract, SIDE_LABEL, worksAccepted } from '@/lib/services/contracts';
import { getParty } from '@/lib/services/parties';
import { requireCtx } from '@/lib/session';
import { AmendmentsTab } from './amendments-tab';
import { FinanceTab } from './finance-tab';
import { HistoryTab } from './history-tab';
import { OverviewTab } from './overview-tab';
import { WorksTab } from './works-tab';
import { ActsTab } from './acts-tab';
import { DocumentsPanel } from '@/components/documents-panel';

const TABS: [string, string][] = [
  ['overview', 'Договор'],
  ['works', 'Работы'],
  ['acts', 'Акты'],
  ['finance', 'Оплата'],
  ['documents', 'Документы'],
  ['amendments', 'Изменения'],
  ['history', 'История'],
];

export const metadata: Metadata = { title: 'Карточка договора' };

export default async function ContractPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const ctx = await requireCtx();
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const { contract, side } = await loadContract(ctx.sql, ctx, id).catch((e) => {
    if (e instanceof AppError) notFound();
    throw e;
  });
  const wanted = (await searchParams).tab ?? 'overview';
  // Надзор не участвует в расчётах и изменениях договора.
  const tabs = side === 'CUSTOMER' || side === 'EXECUTOR' ? TABS : TABS.filter(([k]) => !['finance', 'amendments'].includes(k));
  const tab = tabs.some(([k]) => k === wanted) ? wanted : 'overview';
  const [customer, executor] = await Promise.all([getParty(ctx.sql, contract.customerId), getParty(ctx.sql, contract.executorId)]);

  const [{ signedActs, anyActs }] = await ctx.sql<{ signedActs: number; anyActs: number }[]>`
    SELECT count(*) FILTER (WHERE status = 'SIGNED')::int AS signed_acts,
           count(*) FILTER (WHERE status IN ('SENT','EXTENDED','SIGNED'))::int AS any_acts
    FROM acts WHERE contract_id = ${id}`;
  const accepted = contract.status === 'ACTIVE' && (await worksAccepted(ctx.sql, contract));
  const step =
    contract.status === 'DRAFT' || contract.status === 'AWAITING_EXECUTOR' || contract.status === 'AWAITING_REGISTRATION'
      ? 1
      : contract.status === 'COMPLETED'
        ? 6
        : accepted ? 4 : anyActs > signedActs ? 3 : 2;

  const props = { ctx, contract, side, customer, executor };

  return (
    <>
      <PageHead title={`Договор № ${contract.number}`} subtitle={`${contract.subject} · ${CONTRACT_KINDS[contract.kind]} · вы — ${SIDE_LABEL[side].toLowerCase()}`}>
        <Status value={contract.status} labels={CONTRACT_STATUS} />
        <a className="btn btn-ghost" href={`/api/documents/contract/${id}?format=pdf`}>Скачать PDF (қаз + рус)</a>
        <a className="btn btn-ghost" href={`/api/documents/contract/${id}`}>Скачать Word</a>
        <a className="btn btn-ghost" href={`/print/contract/${id}`} target="_blank" rel="noreferrer">Печать / PDF</a>
      </PageHead>
      {contract.status !== 'TERMINATED' && <Stepper steps={['Заявка', 'Подписание договора', 'Работа', 'АВР на подписи', 'Оплата', 'Исполнен']} current={step} />}
      {accepted && (
        <p className="note">Все работы приняты. Договор станет исполненным после полной оплаты (ст. 17 п. 9 Закона).</p>
      )}
      <Tabs base={`/contracts/${id}`} current={tab} tabs={tabs} />
      {tab === 'overview' && <OverviewTab {...props} />}
      {tab === 'works' && <WorksTab {...props} />}
      {tab === 'acts' && <ActsTab {...props} />}
      {tab === 'finance' && <FinanceTab {...props} />}
      {tab === 'documents' && (
        <>
          <DocumentsPanel ctx={ctx} scope="CONTRACT" id={id} title="Документы договора" />
          <DocumentsPanel ctx={ctx} scope="LOT" id={contract.lotId} title="Документы лота (техническая спецификация)" />
        </>
      )}
      {tab === 'amendments' && <AmendmentsTab {...props} />}
      {tab === 'history' && <HistoryTab {...props} />}
    </>
  );
}
