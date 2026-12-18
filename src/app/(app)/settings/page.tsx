import type { Metadata } from 'next';
import { addDocumentTypeAction, disableDocumentTypeAction, saveMemberAction, updatePartyAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { DocumentsPanel } from '@/components/documents-panel';
import { Badge, Field, PageHead, Section, Table } from '@/components/ui';
import { can, MEMBER_ROLES, ROLES } from '@/lib/domain/roles';
import { CONTRACT_KINDS } from '@/lib/domain/rules';
import { listOwnTypes, SCOPE_LABEL } from '@/lib/services/documents';
import { listMembers } from '@/lib/services/parties';
import { currentParty, requireCtx } from '@/lib/session';

export const metadata: Metadata = { title: 'Организация' };

export default async function SettingsPage() {
  const ctx = await requireCtx();
  const p = await currentParty();
  const [members, types] = await Promise.all([listMembers(ctx), listOwnTypes(ctx)]);
  const manage = can(ctx.role, 'org.manage');

  return (
    <>
      <PageHead title="Организация" subtitle={`${p.kind === 'LEGAL' ? 'БИН' : 'ИИН'} ${p.binIin}`} />

      <Section title="Реквизиты" hint="Без адреса, ИИК, БИК, банка и подписанта договор подписать нельзя.">
        {manage ? (
          <ActionForm action={updatePartyAction} submit="Сохранить реквизиты" className="grid gap-3 md:grid-cols-2">
            <div className="md:col-span-2"><Field label="Полное наименование"><input name="name" className="input" defaultValue={p.name} required /></Field></div>
            <Field label="Юридический адрес"><input name="address" className="input" defaultValue={p.address} autoComplete="street-address" /></Field>
            <Field label="Регион (для договора)"><input name="region" className="input" defaultValue={p.region} placeholder="г. Астана…" /></Field>
            <Field label="Телефон"><input name="phone" type="tel" className="input" defaultValue={p.phone} autoComplete="tel" /></Field>
            <Field label="Email"><input name="email" type="email" className="input" defaultValue={p.email} autoComplete="email" spellCheck={false} /></Field>
            <Field label="ИИК (IBAN)"><input autoComplete="off" spellCheck={false} name="iik" className="input" defaultValue={p.iik} placeholder="KZ…" /></Field>
            <Field label="БИК"><input autoComplete="off" spellCheck={false} name="bik" className="input" defaultValue={p.bik} /></Field>
            <Field label="Банк"><input name="bankName" className="input" defaultValue={p.bankName} /></Field>
            <Field label="ФИО подписанта"><input name="signatoryName" className="input" defaultValue={p.signatoryName} /></Field>
            <Field label="Должность подписанта"><input name="signatoryPosition" className="input" defaultValue={p.signatoryPosition} /></Field>
            <Field label="Действует на основании"><input name="signatoryBasis" className="input" defaultValue={p.signatoryBasis} /></Field>
            <div className="flex flex-wrap gap-4 md:col-span-2">
              <label className="check"><input type="checkbox" name="vatPayer" defaultChecked={p.vatPayer} /> Плательщик НДС</label>
              <label className="check"><input type="checkbox" name="asCustomer" defaultChecked={p.isCustomer} disabled={p.isCustomer} /> Заказчик</label>
              <label className="check"><input type="checkbox" name="asExecutor" defaultChecked={p.isExecutor} disabled={p.isExecutor} /> Исполнитель</label>
            </div>
          </ActionForm>
        ) : (
          <p className="muted">Реквизиты изменяет руководитель.</p>
        )}
      </Section>

      <Section title="Сотрудники и роли" hint="Сотрудник входит своей ЭЦП; доступ выдаётся по ИИН.">
        <div className="grid gap-3">
          <Table
            head={['ФИО', 'ИИН', 'Роль', 'Доступ']}
            rows={members.map((m) => [m.fullName, m.iin, ROLES[m.role], <Badge key="a" tone={m.active ? 'ok' : 'default'}>{m.active ? 'открыт' : 'закрыт'}</Badge>])}
          />
          {manage && (
            <ActionForm action={saveMemberAction} submit="Выдать или изменить доступ" tone="soft" className="grid gap-3 sm:grid-cols-3" reset>
              <Field label="ИИН"><input autoComplete="off" spellCheck={false} name="iin" className="input" inputMode="numeric" maxLength={12} required /></Field>
              <Field label="ФИО"><input name="fullName" className="input" required /></Field>
              <Field label="Роль"><select name="role" className="input" defaultValue="MANAGER">{MEMBER_ROLES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
              <label className="check sm:col-span-3"><input type="checkbox" name="active" defaultChecked /> Доступ открыт</label>
            </ActionForm>
          )}
        </div>
      </Section>

      <Section title="Типы документов" hint="Системные требования заданы Правилами; заказчик может добавить свои.">
        <div className="grid gap-3">
          <Table
            head={['Документ', 'Раздел', 'Кто загружает', 'Обязателен', 'Источник']}
            rows={types.filter((t) => t.active).map((t) => [
              t.title,
              `${SCOPE_LABEL[t.scope]}${t.kind ? ` · ${CONTRACT_KINDS[t.kind as keyof typeof CONTRACT_KINDS]}` : ''}`,
              t.uploader === 'CUSTOMER' ? 'Заказчик' : t.uploader === 'EXECUTOR' ? 'Исполнитель' : 'Любая сторона',
              t.required ? 'да' : 'нет',
              t.ownerId && manage ? <ActionForm key="x" action={disableDocumentTypeAction} hidden={{ typeId: t.id }} submit="Отключить" tone="danger" className="" confirm={`Отключить тип «${t.title}»?`} /> : <Badge key="s">системный</Badge>,
            ])}
          />
          {manage && (
            <ActionForm action={addDocumentTypeAction} submit="Добавить тип документа" tone="soft" className="grid gap-3 sm:grid-cols-2" reset>
              <Field label="Название"><input name="title" className="input" required /></Field>
              <Field label="Раздел"><select name="scope" className="input">{Object.entries(SCOPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
              <Field label="Вид закупки"><select name="kind" className="input"><option value="">Любой</option>{Object.entries(CONTRACT_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
              <Field label="Кто загружает"><select name="uploader" className="input"><option value="EXECUTOR">Исполнитель</option><option value="CUSTOMER">Заказчик</option><option value="ANY">Любая сторона</option></select></Field>
              <label className="check"><input type="checkbox" name="required" /> Обязательный (для лота и акта блокирует отправку)</label>
            </ActionForm>
          )}
        </div>
      </Section>

      <DocumentsPanel ctx={ctx} scope="PARTY" id={ctx.partyId} title="Документы организации" />
    </>
  );
}
