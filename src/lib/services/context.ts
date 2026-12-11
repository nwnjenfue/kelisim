import { AppError } from '../domain/errors';
import type { Sql } from '../db/client';
import { kzDate, makeCalendar, type Calendar } from '../domain/calendar';
import { can, type Permission, type Role } from '../domain/roles';

export { AppError };

export function fail(message: string): never {
  throw new AppError(message);
}

export interface Ctx {
  sql: Sql;
  userId: number;
  userName: string;
  iin: string;
  partyId: number;
  role: Role;
  authMethod: 'EDS' | 'TEST';
  now: () => Date;
}

/** Клиент внутри транзакции; методы те же, что и у обычного подключения. */
export type Tx = Sql;

export const today = (ctx: Ctx) => kzDate(ctx.now());

export function require_(ctx: Ctx, permission: Permission): void {
  if (!can(ctx.role, permission)) fail('Для этого действия у вашей роли нет прав.');
}

export async function tx<T>(ctx: Ctx, fn: (t: Tx) => Promise<T>): Promise<T> {
  return (await ctx.sql.begin((t) => fn(t as unknown as Tx))) as T;
}

export async function audit(
  t: Tx,
  ctx: Ctx,
  action: string,
  ref: { contractId?: number; lotId?: number } = {},
): Promise<void> {
  await t`INSERT INTO audit_log (at, user_id, party_id, contract_id, lot_id, action)
    VALUES (${ctx.now()}, ${ctx.userId}, ${ctx.partyId}, ${ref.contractId ?? null}, ${ref.lotId ?? null}, ${action})`;
}

export async function loadCalendar(sql: Sql | Tx): Promise<Calendar> {
  const holidays = await sql<{ day: string; name: string }[]>`SELECT day, name FROM holidays`;
  const years = await sql<{ year: number }[]>`SELECT year FROM calendar_years WHERE confirmed`;
  return makeCalendar(
    holidays.map((h) => ({ date: h.day, name: h.name })),
    years.map((y) => y.year),
  );
}
