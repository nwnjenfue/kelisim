import { registerTreasuryAction, updateDraftAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { SignButton } from '@/components/sign-button';
import { Signatures } from '@/components/signatures';
import { Facts, Field, Progress, Section, Table } from '@/components/ui';
import { addWorkingDays, formatDate } from '@/lib/domain/calendar';
import { formatMoney, formatQty, lineAmount, tenge, vatIncluded } from '@/lib/domain/money';
import { can } from '@/lib/domain/roles';
import { PROCUREMENT_METHODS, RULES, TERMINATION_GROUNDS } from '@/lib/domain/rules';
import { testSigningAllowed } from '@/lib/eds/mode';
import { loadCalendar } from '@/lib/services/context';
import { itemsWithProgress, signingBlockers } from '@/lib/services/contracts';
import { getParty } from '@/lib/services/parties';
import { listSignatures } from '@/lib/services/signing';
import { Remaining } from './remaining';
import type { TabProps } from './types';

export async function OverviewTab({ ctx, contract: c, side, customer, executor }: TabProps) {
  const [items, signatures] = await Promise.all([itemsWithProgress(ctx.sql, c.id), listSignatures(ctx.sql, 'contract', c.id)]);
  const draft = c.status === 'DRAFT' && side === 'CUSTOMER';
  const blockers = draft ? await signingBlockers(ctx.sql, c) : [];
  const binOf = async (id: number | null) => (id ? (await getParty(ctx.sql, id)) : null);
  const [tech, author] = await Promise.all([binOf(c.techSupervisorId), binOf(c.authorSupervisorId)]);
  const signBy = c.status === 'AWAITING_EXECUTOR' ? addWorkingDays(c.sentOn!, RULES.executorSignWorkingDays, await loadCalendar(ctx.sql)) : null;
  const maySign = can(ctx.role, 'contract.sign') && ((draft && !blockers.length) || (side === 'EXECUTOR' && c.status === 'AWAITING_EXECUTOR'));

  return (
    <>
      <Remaining ctx={ctx} contract={c} side={side} customer={customer} executor={executor} />
      {c.status === 'TERMINATED' && (
        <p className="note note-bad">Расторгнут {formatDate(c.terminatedOn)}: {TERMINATION_GROUNDS[c.terminationGround!]}. {c.terminationNote}</p>
      )}
      <Facts
        items={[
          ['Заказчик', `${customer.name} · БИН ${customer.binIin}`],
          [c.kind === 'SERVICES' ? 'Поставщик' : 'Подрядчик', `${executor.name} · ИИН/БИН ${executor.binIin}`],
          ['Сумма', <span key="s">{tenge(c.total)}<span className="muted block text-xs font-normal">{c.vatRate ? `в т. ч. НДС ${c.vatRate}%: ${tenge(vatIncluded(c.total, c.vatRate))}` : 'без НДС'}</span></span>],
          ['Дата договора', formatDate(c.contractDate)],
          ['Срок выполнения', formatDate(c.executionDeadline)],
          ['Действует до', formatDate(c.validUntil)],
          ['Аванс', `${c.advancePercent}%`],
          ['Гарантийное удержание', `${c.retentionPercent}%`],
          ['Способ закупки', PROCUREMENT_METHODS[c.method]],
          ['Место', c.place],
          ['Технический надзор', tech?.name ?? '—'],
          ['Авторский надзор', author?.name ?? '—'],
        ]}
      />

      <Section title="Подписание" hint={signBy ? `Исполнителю подписать до ${formatDate(signBy)} (п. 526 Правил).` : 'Сначала подписывает заказчик, затем исполнитель.'}>
        <div className="grid gap-3">
          <Signatures rows={signatures} expected={['CUSTOMER', 'EXECUTOR']} />
          {blockers.map((b) => <p key={b} className="note note-warn">{b}</p>)}
          {maySign && <SignButton entity="contract" id={c.id} label="Подписать" testAllowed={testSigningAllowed()} />}
          {c.status === 'AWAITING_REGISTRATION' && side === 'CUSTOMER' && can(ctx.role, 'finance.manage') && (
            <ActionForm action={registerTreasuryAction} hidden={{ contractId: c.id }} submit="Договор зарегистрирован в казначействе" className="" />
          )}
        </div>
      </Section>

      <Section title="Предмет договора">
        <Table
          head={['Наименование', 'Ед.', 'Объём', 'Цена, ₸', 'Сумма, ₸', 'Принято по актам']}
          numeric={[2, 3, 4]}
          rows={items.map((i) => [i.name, i.unit, formatQty(i.qty), formatMoney(i.price), formatMoney(lineAmount(i.qty, i.price)), <div key="p" className="min-w-32"><Progress value={i.signed} total={i.qty} /></div>])}
        />
      </Section>

      {draft && can(ctx.role, 'contract.manage') && (
        <Section title="Условия проекта договора" hint="Эти поля подставляются в типовую форму. После подписи изменить их нельзя.">
          <ActionForm action={updateDraftAction} hidden={{ contractId: c.id }} submit="Сохранить условия" tone="soft" className="grid gap-3 md:grid-cols-2">
            <Field label="Номер договора"><input autoComplete="off" spellCheck={false} name="number" className="input" defaultValue={c.number} required /></Field>
            <Field label="Действует до"><input type="date" name="validUntil" className="input" defaultValue={c.validUntil} required /></Field>
            <Field label="Бюджетный код" hint="Программа/подпрограмма/специфика, например 261/011/159."><input autoComplete="off" spellCheck={false} name="budgetCode" className="input" defaultValue={c.terms.budgetCode} /></Field>
            <Field label="Гарантия, месяцев"><input type="number" name="warrantyMonths" className="input" defaultValue={c.warrantyMonths} min={0} max={240} required /></Field>
            <Field label="Гарантийное удержание, %" hint="Для СМР по типовому договору 5%."><input type="number" name="retentionPercent" className="input" defaultValue={c.retentionPercent} min={0} max={10} required /></Field>
            <Field label="Срок устранения замечаний, рабочих дней"><input type="number" name="defectDays" className="input" defaultValue={c.terms.defectDays ?? 10} min={1} max={365} required /></Field>
            <Field label="Порог приостановки работ, дней" hint="Для условий расторжения."><input type="number" name="suspensionDays" className="input" defaultValue={c.terms.suspensionDays ?? 30} min={1} max={365} required /></Field>
            <Field label="Генеральный проектировщик (для СМР)"><input name="designer" className="input" defaultValue={c.terms.designer} /></Field>
            <Field label="БИН технического надзора" hint="Обязателен для СМР. Организация должна быть зарегистрирована."><input autoComplete="off" spellCheck={false} name="techBin" className="input" inputMode="numeric" maxLength={12} defaultValue={tech?.binIin} /></Field>
            <Field label="БИН авторского надзора"><input autoComplete="off" spellCheck={false} name="authorBin" className="input" inputMode="numeric" maxLength={12} defaultValue={author?.binIin} /></Field>
            <label className="check md:col-span-2"><input type="checkbox" name="needsRegistration" defaultChecked={c.needsRegistration} /> Вступает в силу после регистрации в казначействе</label>
          </ActionForm>
        </Section>
      )}
    </>
  );
}
