/** Общие помощники для демо-данных и интеграционных тестов: всё проходит через настоящие сервисы. */
import type { Sql } from '../../src/lib/db/client';
import { addDays, DEFAULT_CONFIRMED_YEARS, DEFAULT_HOLIDAYS, kzDate } from '../../src/lib/domain/calendar';
import { makeIik, withCheckDigit } from '../../src/lib/domain/ids';
import type { Role } from '../../src/lib/domain/roles';
import type { Ctx } from '../../src/lib/services/context';
import { register, saveMember, updateParty } from '../../src/lib/services/parties';
import { sign, signingPayload, type SignEntity } from '../../src/lib/services/signing';

export async function seedCalendar(sql: Sql) {
  for (const h of DEFAULT_HOLIDAYS) {
    await sql`INSERT INTO holidays (day, name) VALUES (${h.date}, ${h.name}) ON CONFLICT (day) DO NOTHING`;
  }
  for (const year of new Set(DEFAULT_HOLIDAYS.map((h) => Number(h.date.slice(0, 4))))) {
    await sql`INSERT INTO calendar_years (year, confirmed) VALUES (${year}, ${DEFAULT_CONFIRMED_YEARS.includes(year)}) ON CONFLICT (year) DO NOTHING`;
  }
}

/** Управляемые часы: можно «прожить» договор за несколько секунд. */
export class Clock {
  constructor(private ms: number) {}
  now = () => new Date(this.ms);
  date = () => kzDate(this.now());
  forward(days: number) {
    this.ms += days * 86_400_000;
  }
  plus = (days: number) => addDays(this.date(), days);
}

let counter = 0;
export function testId(): string {
  for (;;) {
    const id = withCheckDigit(`9${String(++counter).padStart(10, '0')}`);
    if (id) return id;
  }
}

export interface Org {
  partyId: number;
  bin: string;
  director: Ctx;
  member: (role: Role, name: string) => Promise<Ctx>;
}

export async function makeOrg(
  sql: Sql,
  clock: Clock,
  o: { name: string; director: string; customer?: boolean; executor?: boolean; vat?: boolean; requisites?: boolean },
): Promise<Org> {
  const bin = testId();
  const iin = testId();
  const { userId, partyId } = await register(
    sql,
    { kind: 'LEGAL', binIin: bin, name: o.name, asCustomer: !!o.customer, asExecutor: !!o.executor },
    { iin, fullName: o.director },
  );
  const director: Ctx = { sql, userId, partyId, role: 'DIRECTOR', userName: o.director, iin, authMethod: 'TEST', now: clock.now };
  if (o.requisites !== false) {
    await updateParty(director, {
      name: o.name,
      address: 'г. Астана, ул. Примерная, 1',
      phone: '+7 700 000 00 00',
      email: 'demo@example.kz',
      iik: makeIik('125', `KZT${String(partyId).padStart(10, '0')}`),
      bik: 'DEMOKZKA',
      bankName: 'АО «Демо Банк»',
      vatPayer: !!o.vat,
      signatoryName: o.director,
      signatoryPosition: 'Директор',
      signatoryBasis: 'Устава',
      region: 'г. Астана',
      asCustomer: !!o.customer,
      asExecutor: !!o.executor,
    });
  }
  return {
    partyId,
    bin,
    director,
    async member(role, name) {
      const memberIin = testId();
      await saveMember(director, { iin: memberIin, fullName: name, role, active: true });
      const [u] = await sql<{ id: number }[]>`SELECT id FROM users WHERE iin = ${memberIin}`;
      return { ...director, userId: u.id, role, userName: name, iin: memberIin };
    },
  };
}

/** Подпись в тестовом режиме тем же путём, что и из интерфейса. */
export async function testSign(ctx: Ctx, entity: SignEntity, id: number) {
  const { hash } = await signingPayload(ctx, entity, id);
  await sign(ctx, entity, id, { method: 'TEST', hash });
}

export const PDF = Buffer.from('%PDF-1.4\n% демонстрационный файл\n');
