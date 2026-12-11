import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { testLoginAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { EdsLogin } from '@/components/eds-forms';
import { db } from '@/lib/db/client';
import { ROLES, type Role } from '@/lib/domain/roles';
import { testSigningAllowed } from '@/lib/eds/mode';
import { currentCtx } from '@/lib/session';

export const metadata: Metadata = { title: 'Вход' };
export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  if (await currentCtx()) redirect('/');
  const test = testSigningAllowed();
  const accounts = test
    ? await db()<{ iin: string; partyId: number; fullName: string; partyName: string; role: Role }[]>`
        SELECT u.iin, m.party_id, u.full_name, p.name AS party_name, m.role
        FROM memberships m JOIN users u ON u.id = m.user_id JOIN parties p ON p.id = m.party_id
        WHERE m.active ORDER BY p.name, m.role, u.full_name LIMIT 40`
    : [];

  return (
    <main className="mx-auto grid min-h-screen max-w-5xl content-center gap-5 p-4 lg:grid-cols-2 lg:items-center">
      <div>
        <span className="grid h-14 w-14 place-items-center rounded-3xl bg-[var(--brand)] text-2xl font-black text-white" aria-hidden>К</span>
        <h1 className="mt-4 text-4xl font-bold tracking-tight" translate="no">Келісім</h1>
        <p className="muted mt-3 text-lg">Заявка, договор, ход работ и акт выполненных работ между заказчиком и исполнителем — в одном месте.</p>
        <ul className="mt-5 flex flex-wrap gap-2">
          {['Лоты', 'Заявки', 'Договоры', 'Работы', 'АВР', 'Оплата'].map((s) => (
            <li key={s} className="badge badge-brand !px-3 !py-1.5">{s}</li>
          ))}
        </ul>
      </div>

      <div className="grid gap-4">
        <section className="card">
          <h2 className="mb-3 text-lg font-bold">Вход по ЭЦП</h2>
          <EdsLogin />
          <p className="mt-3 text-sm">Нет учётной записи? <Link href="/register" className="link">Регистрация</Link></p>
        </section>

        {test && (
          <section className="card">
            <h2 className="text-lg font-bold">Тестовый вход</h2>
            <p className="muted mb-3 text-sm">Только на этом компьютере в режиме разработки, без ключа ЭЦП.</p>
            {accounts.length ? (
              <ActionForm action={testLoginAction} submit="Войти" tone="soft">
                <label className="label">
                  Пользователь
                  <select name="account" className="input">
                    {accounts.map((a) => (
                      <option key={`${a.iin}:${a.partyId}`} value={`${a.iin}:${a.partyId}`}>
                        {a.partyName} — {a.fullName} ({ROLES[a.role]})
                      </option>
                    ))}
                  </select>
                </label>
              </ActionForm>
            ) : (
              <p className="note">Пользователей пока нет. Зарегистрируйтесь или выполните <code>npm run db:seed</code>.</p>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
