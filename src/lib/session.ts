import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { db } from './db/client';
import { testSigningAllowed } from './eds/mode';
import type { Role } from './domain/roles';
import { createSession, dropSession, SESSION_HOURS, sessionByToken } from './services/auth';
import type { Ctx } from './services/context';
import { getParty } from './services/parties';

const COOKIE = 'gz_session';

export async function startSession(userId: number, partyId: number, method: 'EDS' | 'TEST') {
  const token = await createSession(db(), userId, partyId, method);
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_HOURS * 3600,
  });
}

export async function endSession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await dropSession(db(), token);
  jar.delete(COOKIE);
}

export const currentCtx = cache(async (): Promise<Ctx | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const sql = db();
  const s = await sessionByToken(sql, token);
  // Тестовые сессии перестают действовать, как только тестовый режим выключен.
  if (!s || (s.authMethod === 'TEST' && !testSigningAllowed())) return null;
  return {
    sql,
    userId: s.userId,
    partyId: s.partyId,
    role: s.role as Role,
    userName: s.fullName,
    iin: s.iin,
    authMethod: s.authMethod,
    now: () => new Date(),
  };
});

export async function requireCtx(): Promise<Ctx> {
  return (await currentCtx()) ?? redirect('/login');
}

export const currentParty = cache(async () => {
  const ctx = await requireCtx();
  return getParty(ctx.sql, ctx.partyId);
});
