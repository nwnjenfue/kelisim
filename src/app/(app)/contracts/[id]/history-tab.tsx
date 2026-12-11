import { Empty, Section } from '@/components/ui';
import type { TabProps } from './types';

export async function HistoryTab({ ctx, contract: c }: TabProps) {
  const rows = await ctx.sql<{ at: Date; action: string; fullName: string | null; partyName: string | null }[]>`
    SELECT a.at, a.action, u.full_name, p.name AS party_name
    FROM audit_log a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN parties p ON p.id = a.party_id
    WHERE a.contract_id = ${c.id}
       OR (a.lot_id = ${c.lotId} AND a.contract_id IS NULL AND a.party_id = ${ctx.partyId})
    ORDER BY a.at DESC, a.id DESC LIMIT 300`;
  return (
    <Section title="История действий" hint="Журнал нельзя изменить или удалить.">
      {rows.length === 0 ? (
        <Empty>Записей нет.</Empty>
      ) : (
        <ol className="long-list grid gap-2">
          {rows.map((r, i) => (
            <li key={i} className="card-soft !p-3">
              <p className="font-semibold break-words">{r.action}</p>
              <p className="muted text-xs">
                {r.at.toLocaleString('ru-RU', { timeZone: 'Asia/Almaty', dateStyle: 'short', timeStyle: 'short' })} · {r.fullName} · {r.partyName}
              </p>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}
