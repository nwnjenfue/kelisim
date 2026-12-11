import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { awardLotAction, cancelLotAction, publishLotAction, submitApplicationAction, withdrawApplicationAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { DocumentsPanel } from '@/components/documents-panel';
import { Empty, Facts, Field, PageHead, Section, Status, Table } from '@/components/ui';
import { formatDate, kzDate } from '@/lib/domain/calendar';
import { formatMoney, formatQty, lineAmount, moneyInput, tenge } from '@/lib/domain/money';
import { can } from '@/lib/domain/roles';
import { CONTRACT_KINDS, PROCUREMENT_METHODS } from '@/lib/domain/rules';
import { APPLICATION_STATUS, LOT_STATUS } from '@/lib/domain/status';
import { AppError } from '@/lib/services/context';
import { currentParty, requireCtx } from '@/lib/session';
import { getLot } from '@/lib/services/lots';

const kzTime = (d: Date) => d.toLocaleString('ru-RU', { timeZone: 'Asia/Almaty', dateStyle: 'short', timeStyle: 'short' });

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  return { title: `Лот № ${Number((await params).id) || ''}` };
}

export default async function LotPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireCtx();
  const party = await currentParty();
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const data = await getLot(ctx, id).catch((e) => {
    if (e instanceof AppError) notFound();
    throw e;
  });
  const { lot, positions, own, opened, applications, mine, myPrices } = data;
  const manage = own && can(ctx.role, 'lot.manage');
  const canApply = !own && party.isExecutor && lot.status === 'PUBLISHED' && !opened && can(ctx.role, 'application.manage');

  return (
    <>
      <PageHead title={lot.title} subtitle={`Лот № ${lot.id} · ${lot.customerName}`}>
        <Status value={lot.status} labels={LOT_STATUS} />
        {data.contractId && <Link className="btn btn-soft" href={`/contracts/${data.contractId}`}>Открыть договор</Link>}
      </PageHead>

      <Facts
        items={[
          ['Вид', CONTRACT_KINDS[lot.kind]],
          ['Способ', PROCUREMENT_METHODS[lot.method]],
          ['Выделенная сумма', tenge(lot.amount)],
          ['Приём заявок до', kzTime(lot.offersDeadline)],
          ['Срок выполнения', formatDate(lot.executionDeadline)],
          ['Аванс', `${lot.advancePercent}%`],
          ['Место', lot.place],
          ...(lot.protocolNumber ? [['Протокол', `№ ${lot.protocolNumber} от ${formatDate(lot.protocolDate)}`] as [string, string]] : []),
        ]}
      />

      <Section title="Позиции" hint={lot.description || undefined}>
        <Table
          head={['Наименование', 'Ед.', 'Количество', 'Цена, ₸', 'Сумма, ₸']}
          numeric={[2, 3, 4]}
          rows={positions.map((p) => [p.name, p.unit, formatQty(p.qty), formatMoney(p.price), formatMoney(lineAmount(p.qty, p.price))])}
        />
      </Section>

      <DocumentsPanel ctx={ctx} scope="LOT" id={lot.id} title="Документы лота" />

      {manage && (lot.status === 'DRAFT' || lot.status === 'PUBLISHED') && (
        <Section title="Управление лотом">
          <div className="flex flex-wrap items-start gap-2">
            {lot.status === 'DRAFT' && <ActionForm action={publishLotAction} hidden={{ lotId: id }} submit="Опубликовать" className="" />}
            <ActionForm action={cancelLotAction} hidden={{ lotId: id }} submit="Отменить лот" tone="danger" className="" confirm="Отменить лот? Это действие необратимо." />
          </div>
        </Section>
      )}

      {own && lot.status !== 'DRAFT' && (
        <Section title="Заявки" hint={opened ? 'Приём окончен.' : `Подано: ${data.applicationCount}. Участники и цены откроются после окончания приёма.`}>
          {opened && applications.length === 0 && <Empty>Заявок не поступило.</Empty>}
          {applications.length > 0 && (
            <div className="grid gap-4">
              <Table
                head={['Исполнитель', 'БИН/ИИН', 'Цена предложения', 'Подана', 'Статус']}
                numeric={[2]}
                rows={applications.map((a) => [a.executorName, a.executorBin, tenge(a.amount!), kzTime(a.submittedAt), <Status key="s" value={a.status} labels={APPLICATION_STATUS} />])}
              />
              {applications.map((a) => (
                <DocumentsPanel key={a.id} ctx={ctx} scope="APPLICATION" id={a.id} title={`Документы заявки: ${a.executorName}`} />
              ))}
              {manage && lot.status === 'PUBLISHED' && (
                <div className="card-soft">
                  <h3 className="mb-2 font-bold">Подведение итогов</h3>
                  <ActionForm action={awardLotAction} hidden={{ lotId: id }} submit="Определить победителя и сформировать договор" className="grid gap-3 md:grid-cols-2" confirm="Подвести итоги? Решение нельзя изменить.">
                    {lot.method === 'PRICE_REQUEST' ? (
                      <p className="note md:col-span-2">Победит наименьшая цена: {applications[0].executorName}, {tenge(applications[0].amount!)}. При равных ценах — поданная раньше.</p>
                    ) : (
                      <>
                        <Field label="Победитель по протоколу">
                          <select name="applicationId" className="input">{applications.map((a) => <option key={a.id} value={a.id}>{a.executorName} — {tenge(a.amount!)}</option>)}</select>
                        </Field>
                        <Field label="Обоснование"><input name="reason" className="input" required /></Field>
                      </>
                    )}
                    <Field label="Номер протокола об итогах"><input autoComplete="off" spellCheck={false} name="protocolNumber" className="input" required /></Field>
                  </ActionForm>
                </div>
              )}
            </div>
          )}
        </Section>
      )}

      {mine && (
        <>
          <Section title="Ваша заявка" actions={<Status value={mine.status} labels={APPLICATION_STATUS} />}>
            <p className="font-semibold">Цена предложения: {tenge(mine.amount!)} <span className="muted font-normal">· подана {kzTime(mine.submittedAt)}</span></p>
            {mine.status === 'SUBMITTED' && !opened && lot.status === 'PUBLISHED' && (
              <div className="mt-3"><ActionForm action={withdrawApplicationAction} hidden={{ lotId: id }} submit="Отозвать заявку" tone="danger" className="" confirm="Отозвать заявку?" /></div>
            )}
          </Section>
          <DocumentsPanel ctx={ctx} scope="APPLICATION" id={mine.id} title="Документы вашей заявки" />
        </>
      )}

      {canApply && (
        <Section title={mine?.status === 'SUBMITTED' ? 'Изменить заявку' : 'Подать заявку'} hint={`Укажите свою цену за единицу. Итог не выше ${tenge(lot.amount)}.`}>
          <ActionForm action={submitApplicationAction} hidden={{ lotId: id }} submit="Отправить заявку">
            {positions.map((p) => (
              <div key={p.id} className="card-soft grid gap-2 sm:grid-cols-[1fr_14rem] sm:items-center">
                <span className="font-semibold">{p.name} <span className="muted font-normal">· {formatQty(p.qty)} {p.unit}</span></span>
                <Field label="Цена за единицу, ₸">
                  <input type="hidden" name="position" value={p.id} />
                  <input name="price" className="input" inputMode="decimal" required defaultValue={moneyInput(myPrices.get(p.id) ?? p.price)} />
                </Field>
              </div>
            ))}
            <Field label="Комментарий"><textarea name="comment" className="input" defaultValue={mine?.comment} /></Field>
          </ActionForm>
        </Section>
      )}
      {!own && lot.status === 'PUBLISHED' && opened && <p className="note">Приём заявок окончен {formatDate(kzDate(lot.offersDeadline))}. Заказчик подводит итоги.</p>}
    </>
  );
}
