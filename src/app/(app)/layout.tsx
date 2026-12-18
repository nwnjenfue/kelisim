import { LogOut } from 'lucide-react';
import type { ReactNode } from 'react';
import { logoutAction, switchPartyAction } from '@/app/actions';
import { Nav } from '@/components/nav';
import { Badge } from '@/components/ui';
import { ROLES } from '@/lib/domain/roles';
import { currentParty, requireCtx } from '@/lib/session';
import { membershipsByIin } from '@/lib/services/auth';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const ctx = await requireCtx();
  const [party, memberships] = await Promise.all([
    currentParty(),
    ctx.authMethod === 'TEST' ? membershipsByIin(ctx.sql, ctx.iin) : [],
  ]);

  return (
    <div className="mx-auto flex min-h-screen max-w-[88rem] flex-col gap-4 p-3 lg:flex-row lg:p-5">
      <a href="#content" className="skip-link">К содержимому</a>
      <aside className="card min-w-0 !p-3 lg:sticky lg:top-5 lg:h-[calc(100vh-2.5rem)] lg:w-60 lg:shrink-0 lg:overflow-y-auto">
        <div className="mb-2 flex items-center gap-2 px-2 lg:mb-3">
          <span className="grid h-9 w-9 place-items-center rounded-2xl bg-[var(--brand)] text-lg font-black text-white" aria-hidden>К</span>
          <span className="text-lg font-bold" translate="no">Келісім</span>
        </div>
        <Nav supportOnly={ctx.role === 'SUPPORT'} />
      </aside>

      <div className="min-w-0 flex-1">
        <div className="card mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 !py-3">
          <div className="min-w-0 flex-1 basis-48">
            <p className="truncate font-bold">{party.name}</p>
            <p className="muted truncate text-sm">
              {ctx.userName} · {ROLES[ctx.role]}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="hidden gap-2 sm:flex">
              {party.isCustomer && <Badge tone="brand">Заказчик</Badge>}
              {party.isExecutor && <Badge tone="ok">Исполнитель</Badge>}
            </span>
            {ctx.authMethod === 'TEST' ? <Badge tone="warn">Тестовый режим<span className="hidden sm:inline"> без ЭЦП</span></Badge> : <Badge tone="ok">Вход по ЭЦП</Badge>}
            {memberships.length > 1 && (
              <form action={switchPartyAction} className="flex gap-1">
                <select name="partyId" defaultValue={ctx.partyId} className="input !w-auto" aria-label="Организация">
                  {memberships.map((m) => (
                    <option key={m.partyId} value={m.partyId}>{m.partyName}</option>
                  ))}
                </select>
                <button className="btn btn-ghost">Перейти</button>
              </form>
            )}
            <form action={logoutAction}>
              <button className="btn btn-ghost" aria-label="Выйти">
                <LogOut size={16} aria-hidden />
                <span className="hidden sm:inline">Выйти</span>
              </button>
            </form>
          </div>
        </div>
        <main id="content" className="grid min-w-0 gap-4 pb-10 [&>*]:min-w-0">{children}</main>
      </div>
    </div>
  );
}
