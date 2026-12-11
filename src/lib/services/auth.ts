import { randomBytes } from 'node:crypto';
import type { Sql } from '../db/client';
import { verifyCms } from '../eds/verify';
import { AppError, fail } from './context';
import { register, type NewParty } from './parties';
import { sha256 } from './signing';

export const SESSION_HOURS = 8;
const CHALLENGE_MINUTES = 5;

export const challengeText = (nonce: string) => `goszakup:auth:${nonce}`;

/** Одноразовая строка, которую пользователь подписывает ключом авторизации. */
export async function newChallenge(sql: Sql): Promise<{ nonce: string; content: string }> {
  const nonce = randomBytes(24).toString('hex');
  await sql`DELETE FROM auth_challenges WHERE expires_at < now()`;
  await sql`INSERT INTO auth_challenges (nonce, expires_at) VALUES (${nonce}, now() + make_interval(mins => ${CHALLENGE_MINUTES}))`;
  return { nonce, content: Buffer.from(challengeText(nonce)).toString('base64') };
}

/** Проверяет подпись одноразовой строки и возвращает личность из сертификата. */
export async function identify(sql: Sql, nonce: string, cms: string) {
  const [row] = await sql`DELETE FROM auth_challenges WHERE nonce = ${nonce} AND expires_at > now() RETURNING nonce`;
  if (!row) fail('Сессия входа истекла. Попробуйте ещё раз.');
  return verifyCms(cms, Buffer.from(challengeText(nonce)));
}

export interface Membership {
  userId: number;
  partyId: number;
  partyName: string;
  binIin: string;
  kind: 'LEGAL' | 'INDIVIDUAL';
  role: string;
  fullName: string;
}

export const membershipsByIin = (sql: Sql, iin: string) =>
  sql<Membership[]>`
    SELECT u.id AS user_id, p.id AS party_id, p.name AS party_name, p.bin_iin, p.kind, m.role, u.full_name
    FROM users u JOIN memberships m ON m.user_id = u.id AND m.active JOIN parties p ON p.id = m.party_id
    WHERE u.iin = ${iin} ORDER BY p.name`;

/** Сертификат юрлица открывает только его организацию, сертификат физлица — его личный кабинет. */
export async function membershipForCertificate(sql: Sql, iin: string, bin: string | null): Promise<Membership> {
  const all = await membershipsByIin(sql, iin);
  const found = all.find((m) => m.binIin === (bin ?? iin));
  if (found) return found;
  throw new AppError(
    bin
      ? `Организация с БИН ${bin} не зарегистрирована или вам не выдан доступ. Зарегистрируйте её или обратитесь к руководителю.`
      : 'Вы ещё не зарегистрированы. Пройдите регистрацию.',
  );
}

export async function registerWithCertificate(
  sql: Sql,
  identity: { iin: string; bin: string | null; fullName: string; organization: string; keyUser: string[] },
  roles: { asCustomer: boolean; asExecutor: boolean },
) {
  const legal = identity.bin !== null;
  if (legal && !identity.keyUser.some((k) => k === 'CEO' || k === 'CAN_SIGN')) {
    throw new AppError('Зарегистрировать организацию может первый руководитель или лицо с правом подписи.');
  }
  return register(
    sql,
    {
      kind: legal ? 'LEGAL' : 'INDIVIDUAL',
      binIin: identity.bin ?? identity.iin,
      name: legal ? identity.organization || `Организация ${identity.bin}` : identity.fullName,
      ...roles,
    } satisfies NewParty,
    { iin: identity.iin, fullName: identity.fullName },
  );
}

export async function createSession(sql: Sql, userId: number, partyId: number, method: 'EDS' | 'TEST'): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await sql`DELETE FROM sessions WHERE expires_at < now()`;
  await sql`INSERT INTO sessions (token_hash, user_id, party_id, auth_method, expires_at)
    VALUES (${sha256(token)}, ${userId}, ${partyId}, ${method}, now() + make_interval(hours => ${SESSION_HOURS}))`;
  await sql`INSERT INTO audit_log (user_id, party_id, action) VALUES (${userId}, ${partyId}, ${method === 'EDS' ? 'Вход по ЭЦП' : 'Тестовый вход'})`;
  return token;
}

export async function sessionByToken(sql: Sql, token: string) {
  const [s] = await sql<{ userId: number; partyId: number; authMethod: 'EDS' | 'TEST'; role: string; fullName: string; iin: string }[]>`
    SELECT s.user_id, s.party_id, s.auth_method, m.role, u.full_name, u.iin
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    JOIN memberships m ON m.user_id = s.user_id AND m.party_id = s.party_id AND m.active
    WHERE s.token_hash = ${sha256(token)} AND s.expires_at > now()`;
  return s ?? null;
}

export const dropSession = (sql: Sql, token: string) => sql`DELETE FROM sessions WHERE token_hash = ${sha256(token)}`;
