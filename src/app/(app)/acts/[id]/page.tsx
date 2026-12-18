import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cancelActAction, extendActAction, rejectActAction, setInvoiceAction, setPenaltyAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { DocumentsPanel } from '@/components/documents-panel';
import { SignButton } from '@/components/sign-button';
import { Signatures } from '@/components/signatures';
import { Facts, Field, PageHead, Section, Status, Stepper, Table } from '@/components/ui';
import { formatDate } from '@/lib/domain/calendar';
import { formatMoney, formatQty, moneyInput, tenge, vatIncluded } from '@/lib/domain/money';
import { can } from '@/lib/domain/roles';
import { ACT_FORMS } from '@/lib/domain/rules';
import { ACT_STATUS } from '@/lib/domain/status';
import { moneyInWords } from '@/lib/domain/words';
import { actData } from '@/lib/documents/load';
import { testSigningAllowed } from '@/lib/eds/mode';
import { missingActDocuments, suggestedPenalty } from '@/lib/services/acts';
import { AppError, today } from '@/lib/services/context';
import { sideOf, type Side } from '@/lib/services/contracts';
import { requireCtx } from '@/lib/session';

export const metadata: Metadata = { title: 'Акт выполненных работ' };

export default async function ActPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireCtx();
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const d = await actData(ctx, id).catch((e) => {
    if (e instanceof AppError) notFound();
    throw e;
  });
  const { act, contract, customer, executor, lines, settlement: s, signatures } = d;
  const side = sideOf(contract, ctx.partyId)!;
  const now = today(ctx);

  const reviewing = act.status === 'SENT' || act.status === 'EXTENDED';
  const expected: Side[] = [
    ...(contract.kind === 'SMR' && contract.techSupervisorId ? (['TECH'] as const) : []),
    ...(contract.kind === 'SMR' && contract.authorSupervisorId ? (['AUTHOR'] as const) : []),
    'EXECUTOR',
    'CUSTOMER',
  ];
  const signed = (x: Side) => signatures.some((v) => v.side === x);
  const missing = act.status === 'DRAFT' ? await missingActDocuments(ctx.sql, contract, id) : [];
  const waitingSupervisor = expected.filter((x) => (x === 'TECH' || x === 'AUTHOR') && !signed(x));
  const penalty = reviewing && side === 'CUSTOMER' ? await suggestedPenalty(ctx.sql, contract, act, now) : null;

  const maySign =
    contract.status === 'ACTIVE' &&
    ((act.status === 'DRAFT' && (side === 'TECH' || side === 'AUTHOR') && !signed(side) && can(ctx.role, 'progress.review')) ||
      (act.status === 'DRAFT' && side === 'EXECUTOR' && !missing.length && !waitingSupervisor.length && can(ctx.role, 'act.sign')) ||
      (reviewing && side === 'CUSTOMER' && can(ctx.role, 'act.sign')));

  const [unpaid] = await ctx.sql`SELECT 1 FROM payments WHERE act_id = ${id} AND paid < amount`;
  // Аванс, который не выплатили до подписания акта, отменяется: предупреждаем заранее.
  const [openAdvance] = await ctx.sql<{ amount: bigint; paid: bigint }[]>`
    SELECT amount, paid FROM payments WHERE contract_id = ${contract.id} AND kind = 'ADVANCE' AND paid < amount`;
  const step = act.status === 'DRAFT' ? 0 : reviewing ? 1 : act.status === 'SIGNED' ? (!act.esfNumber ? 2 : unpaid ? 3 : 4) : 1;

  return (
    <>
      <PageHead
        title={`Акт № ${act.number}`}
        subtitle={<><Link className="link" href={`/contracts/${contract.id}?tab=acts`}>Договор № {contract.number}</Link> · {ACT_FORMS[contract.kind]}</>}
      >
        <Status value={act.status} labels={ACT_STATUS} />
        <a className="btn btn-ghost" href={`/api/documents/act/${id}?format=pdf`}>Скачать PDF</a>
        <a className="btn btn-ghost" href={`/api/documents/act/${id}`}>Скачать Word</a>
        <a className="btn btn-ghost" href={`/print/act/${id}`} target="_blank" rel="noreferrer">Печать / PDF</a>
      </PageHead>

      {act.status !== 'REJECTED' && act.status !== 'CANCELLED' && <Stepper steps={['Подготовка', 'Приёмка заказчиком', 'Счёт-фактура', 'Оплата']} current={step} />}
      {act.status === 'REJECTED' && <p className="note note-bad"><b>Мотивированный отказ {formatDate(act.rejectedOn)}:</b> {act.rejectionReason}. Устраните замечания и сформируйте новый акт.</p>}
      {openAdvance && ['DRAFT', 'SENT', 'EXTENDED'].includes(act.status) && (
        <p className="note note-bad">
          Аванс {tenge(openAdvance.amount - openAdvance.paid)} ещё не выплачен. Если акт будет подписан сейчас, обязательство по авансу отменится
          и к оплате пойдёт вся сумма акта без зачёта. Чтобы аванс был учтён, заказчику сначала нужно отметить его оплату во вкладке «Оплата» договора.
        </p>
      )}
      {reviewing && (
        <p className="note note-warn">
          Заказчику подписать или отказать до <b>{formatDate(act.reviewDeadline)}</b> включительно (п. 587 Правил).
          {act.status === 'EXTENDED' && ` Дополнительное изучение: ${act.extensionReason}`}
        </p>
      )}

      <Facts
        items={[
          ['Исполнитель', executor.name],
          ['Заказчик', customer.name],
          ['Период работ', `${formatDate(act.periodFrom)} — ${formatDate(act.periodTo)}`],
          ['Сумма акта', <span key="a">{tenge(act.amount)}<span className="muted block text-xs font-normal">{moneyInWords(act.amount)}</span></span>],
          ['НДС', contract.vatRate ? tenge(vatIncluded(act.amount, contract.vatRate)) : 'без НДС'],
          ...(contract.kind === 'SMR' ? ([['Номер в строительной системе', act.externalNumber || '—']] as [string, string][]) : []),
        ]}
      />

      <Section title="Выполненные работы">
        <Table
          head={['Наименование', 'Ед.', 'Количество', 'Цена, ₸', 'Сумма, ₸']}
          numeric={[2, 3, 4]}
          rows={lines.map((l) => [l.name, l.unit, formatQty(l.qty), formatMoney(l.price), formatMoney(l.amount)])}
        />
      </Section>

      {act.status !== 'REJECTED' && act.status !== 'CANCELLED' && (
        <Section title="Расчёт к перечислению" hint={act.status === 'SIGNED' ? `Зафиксирован при подписании ${formatDate(act.signedOn)}.` : 'Предварительный расчёт.'}>
          <Table
            head={['Показатель', 'Сумма, ₸']}
            numeric={[1]}
            rows={[
              ['Сумма акта', formatMoney(act.amount)],
              ['− зачёт аванса', formatMoney(s.advanceOffset)],
              ['− гарантийное удержание', formatMoney(s.retention)],
              ['− неустойка', formatMoney(s.penalty)],
              [<b key="k">К перечислению</b>, <b key="v">{formatMoney(s.payable)}</b>],
            ]}
          />
        </Section>
      )}

      <DocumentsPanel ctx={ctx} scope="ACT" id={id} title="Приложения к акту" />

      {penalty && penalty.amount > 0n && can(ctx.role, 'act.review') && (
        <Section title="Неустойка за просрочку" hint={`Расчёт: ${penalty.days} дн., не более ${tenge(penalty.amount)}. Укажите удерживаемую сумму до подписания.`}>
          <ActionForm action={setPenaltyAction} hidden={{ actId: id }} submit="Учесть в акте" tone="soft" className="grid gap-3 sm:max-w-sm">
            <Field label="Неустойка, ₸"><input name="penalty" className="input" inputMode="decimal" defaultValue={moneyInput(act.penalty || penalty.amount)} required /></Field>
          </ActionForm>
        </Section>
      )}

      <Section title="Подписи">
        <div className="grid gap-3">
          <Signatures rows={signatures} expected={expected} />
          {missing.length > 0 && <p className="note note-warn">Перед отправкой приложите: {missing.join('; ')}.</p>}
          {act.status === 'DRAFT' && waitingSupervisor.length > 0 && <p className="note">Сначала акт подписывает надзор, затем исполнитель.</p>}
          {maySign && <SignButton entity="act" id={id} label={side === 'EXECUTOR' ? 'Подписать и отправить' : side === 'CUSTOMER' ? 'Принять и подписать' : 'Подтвердить'} testAllowed={testSigningAllowed()} />}
          {act.status === 'DRAFT' && side === 'EXECUTOR' && can(ctx.role, 'act.manage') && (
            <ActionForm action={cancelActAction} hidden={{ actId: id }} submit="Отменить черновик" tone="danger" className="" confirm="Отменить черновик акта?" />
          )}
        </div>
      </Section>

      {reviewing && side === 'CUSTOMER' && can(ctx.role, 'act.review') && (
        <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
          <Section title="Мотивированный отказ">
            <ActionForm action={rejectActAction} hidden={{ actId: id }} submit="Отказать в принятии" tone="danger" confirm="Направить отказ исполнителю?">
              <Field label="Аргументированные замечания"><textarea name="reason" className="input" required minLength={20} /></Field>
            </ActionForm>
          </Section>
          {act.status === 'SENT' && now <= act.reviewDeadline! && (
            <Section title="Дополнительное изучение" hint="Срок станет 10 рабочих дней. Уведомить можно только в первые 3.">
              <ActionForm action={extendActAction} hidden={{ actId: id }} submit="Уведомить исполнителя" tone="soft">
                <Field label="Причина"><textarea name="reason" className="input" required /></Field>
              </ActionForm>
            </Section>
          )}
        </div>
      )}

      {act.status === 'SIGNED' && (
        <Section title="Электронный счёт-фактура" hint="Выписывается в системе ЭСФ; здесь фиксируются номер и дата.">
          {act.esfNumber ? (
            <p className="font-semibold">№ {act.esfNumber} от {formatDate(act.esfDate)}</p>
          ) : side === 'EXECUTOR' && can(ctx.role, 'finance.manage') ? (
            <ActionForm action={setInvoiceAction} hidden={{ actId: id }} submit="Сохранить" tone="soft" className="grid gap-3 sm:grid-cols-2">
              <Field label="Номер ЭСФ"><input autoComplete="off" spellCheck={false} name="esfNumber" className="input" required /></Field>
              <Field label="Дата"><input type="date" name="esfDate" className="input" defaultValue={now} min={act.signedOn!} max={now} required /></Field>
            </ActionForm>
          ) : (
            <p className="muted">Ожидается от исполнителя.</p>
          )}
        </Section>
      )}
    </>
  );
}
