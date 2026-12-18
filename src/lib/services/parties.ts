import type { Sql } from '../db/client';
import { isValidBik, isValidBinIin, isValidIik } from '../domain/ids';
import { MEMBER_ROLES, ROLES, type Role } from '../domain/roles';
import { audit, fail, require_, tx, type Ctx, type Tx } from './context';

export interface Party {
  id: number;
  kind: 'LEGAL' | 'INDIVIDUAL';
  binIin: string;
  name: string;
  address: string;
  phone: string;
  email: string;
  iik: string;
  bik: string;
  bankName: string;
  vatPayer: boolean;
  signatoryName: string;
  signatoryPosition: string;
  signatoryBasis: string;
  isCustomer: boolean;
  isExecutor: boolean;
  region: string;
}

export async function getParty(sql: Sql | Tx, id: number): Promise<Party> {
  const [p] = await sql<Party[]>`
    SELECT p.*, c.party_id IS NOT NULL AS is_customer, e.party_id IS NOT NULL AS is_executor,
      COALESCE(c.region, '') AS region
    FROM parties p
    LEFT JOIN customers c ON c.party_id = p.id
    LEFT JOIN executors e ON e.party_id = p.id
    WHERE p.id = ${id}`;
  return p ?? fail('Организация не найдена.');
}

export interface NewParty {
  kind: 'LEGAL' | 'INDIVIDUAL';
  binIin: string;
  name: string;
  asCustomer: boolean;
  asExecutor: boolean;
}

/** Регистрация организации (или физлица) вместе с первым пользователем-руководителем. */
export async function register(
  sql: Sql,
  party: NewParty,
  person: { iin: string; fullName: string },
): Promise<{ userId: number; partyId: number }> {
  if (!isValidBinIin(party.binIin)) fail('Неверный ИИН/БИН: не сходится контрольный разряд.');
  if (!isValidBinIin(person.iin)) fail('Неверный ИИН подписанта.');
  if (party.name.trim().length < 2) fail('Укажите наименование.');
  if (!party.asCustomer && !party.asExecutor) fail('Выберите: заказчик, исполнитель или оба.');
  if (party.kind === 'INDIVIDUAL' && party.binIin !== person.iin) fail('Физлицо может зарегистрировать только себя.');

  return (await sql.begin(async (t) => {
    const [exists] = await t`SELECT 1 FROM parties WHERE bin_iin = ${party.binIin}`;
    if (exists) fail('Организация с таким ИИН/БИН уже зарегистрирована. Попросите руководителя добавить вас.');
    const [p] = await t<{ id: number }[]>`
      INSERT INTO parties (kind, bin_iin, name, signatory_name, signatory_position, signatory_basis)
      VALUES (${party.kind}, ${party.binIin}, ${party.name.trim()}, ${person.fullName},
              ${party.kind === 'LEGAL' ? 'Директор' : ''},
              ${party.kind === 'LEGAL' ? 'Устава' : 'удостоверения личности'})
      RETURNING id`;
    if (party.asCustomer) await t`INSERT INTO customers (party_id) VALUES (${p.id})`;
    if (party.asExecutor) await t`INSERT INTO executors (party_id) VALUES (${p.id})`;
    const [u] = await t<{ id: number }[]>`
      INSERT INTO users (iin, full_name) VALUES (${person.iin}, ${person.fullName})
      ON CONFLICT (iin) DO UPDATE SET iin = EXCLUDED.iin RETURNING id`;
    await t`INSERT INTO memberships (user_id, party_id, role) VALUES (${u.id}, ${p.id}, 'DIRECTOR')`;
    await t`INSERT INTO audit_log (user_id, party_id, action) VALUES (${u.id}, ${p.id}, 'Организация зарегистрирована')`;
    return { userId: u.id, partyId: p.id };
  })) as { userId: number; partyId: number };
}

export type PartyDetails = Pick<
  Party,
  'name' | 'address' | 'phone' | 'email' | 'iik' | 'bik' | 'bankName' | 'vatPayer' | 'signatoryName' | 'signatoryPosition' | 'signatoryBasis'
>;

export async function updateParty(
  ctx: Ctx,
  d: PartyDetails & { asCustomer: boolean; asExecutor: boolean; region: string },
): Promise<void> {
  require_(ctx, 'org.manage');
  const iik = d.iik.replace(/\s/g, '').toUpperCase();
  const bik = d.bik.replace(/\s/g, '').toUpperCase();
  if (iik && !isValidIik(iik)) fail('ИИК указан неверно (20 символов, начинается с KZ, не сходится контрольная сумма).');
  if (bik && !isValidBik(bik)) fail('БИК должен состоять из 8 латинских букв и цифр.');
  if (d.name.trim().length < 2) fail('Укажите наименование.');
  await tx(ctx, async (t) => {
    await t`UPDATE parties SET name = ${d.name.trim()}, address = ${d.address}, phone = ${d.phone}, email = ${d.email},
      iik = ${iik}, bik = ${bik}, bank_name = ${d.bankName}, vat_payer = ${d.vatPayer},
      signatory_name = ${d.signatoryName}, signatory_position = ${d.signatoryPosition}, signatory_basis = ${d.signatoryBasis}
      WHERE id = ${ctx.partyId}`;
    if (d.asCustomer) await t`INSERT INTO customers (party_id) VALUES (${ctx.partyId}) ON CONFLICT DO NOTHING`;
    if (d.asExecutor) await t`INSERT INTO executors (party_id) VALUES (${ctx.partyId}) ON CONFLICT DO NOTHING`;
    await t`UPDATE customers SET region = ${d.region.trim()} WHERE party_id = ${ctx.partyId}`;
    await audit(t, ctx, 'Реквизиты организации обновлены');
  });
}

export async function listMembers(ctx: Ctx) {
  return ctx.sql<{ userId: number; iin: string; fullName: string; role: Role; active: boolean }[]>`
    SELECT u.id AS user_id, u.iin, u.full_name, m.role, m.active
    FROM memberships m JOIN users u ON u.id = m.user_id
    WHERE m.party_id = ${ctx.partyId} ORDER BY u.full_name`;
}

export async function saveMember(ctx: Ctx, m: { iin: string; fullName: string; role: Role; active: boolean }) {
  require_(ctx, 'org.manage');
  if (!isValidBinIin(m.iin)) fail('Неверный ИИН сотрудника.');
  if (!MEMBER_ROLES.some(([key]) => key === m.role)) fail('Неизвестная роль.');
  if (ctx.role === 'SUPPORT') fail('Для этого действия у вашей роли нет прав.');
  if (m.fullName.trim().length < 3) fail('Укажите ФИО.');
  if (m.iin === ctx.iin && (m.role !== 'DIRECTOR' || !m.active)) fail('Нельзя отключить себя или снять с себя роль руководителя.');
  await tx(ctx, async (t) => {
    // ФИО существующего пользователя не перезаписываем: он мог прийти из сертификата ЭЦП.
    const [u] = await t<{ id: number }[]>`
      INSERT INTO users (iin, full_name) VALUES (${m.iin}, ${m.fullName.trim()})
      ON CONFLICT (iin) DO UPDATE SET iin = EXCLUDED.iin RETURNING id`;
    await t`INSERT INTO memberships (user_id, party_id, role, active)
      VALUES (${u.id}, ${ctx.partyId}, ${m.role}, ${m.active})
      ON CONFLICT (user_id, party_id) DO UPDATE SET role = EXCLUDED.role, active = EXCLUDED.active`;
    if (!m.active) await t`DELETE FROM sessions WHERE user_id = ${u.id} AND party_id = ${ctx.partyId}`;
    await audit(t, ctx, `Доступ сотрудника изменён: ${m.fullName.trim()} (${ROLES[m.role]})`);
  });
}

export interface RegistryRow {
  id: number;
  kind: 'LEGAL' | 'INDIVIDUAL';
  binIin: string;
  name: string;
  address: string;
  phone: string;
  email: string;
  contracts: number;
  activeContracts: number;
}

/** Реестр заказчиков или исполнителей. */
export async function registry(ctx: Ctx, type: 'customers' | 'executors', search: string): Promise<RegistryRow[]> {
  const table = ctx.sql(type);
  const column = ctx.sql(type === 'customers' ? 'customer_id' : 'executor_id');
  const like = `%${search.trim().replace(/[%_\\]/g, '\\$&')}%`;
  return ctx.sql<RegistryRow[]>`
    SELECT p.id, p.kind, p.bin_iin, p.name, p.address, p.phone, p.email,
      (SELECT count(*)::int FROM contracts k WHERE k.${column} = p.id) AS contracts,
      (SELECT count(*)::int FROM contracts k WHERE k.${column} = p.id AND k.status = 'ACTIVE') AS active_contracts
    FROM ${table} r JOIN parties p ON p.id = r.party_id
    WHERE p.name ILIKE ${like} OR p.bin_iin LIKE ${like}
    ORDER BY p.name LIMIT 200`;
}
