import { formatDate, kzDate } from '@/lib/domain/calendar';
import { SIDE_LABEL, type Side } from '@/lib/services/contracts';
import type { SignatureRow } from '@/lib/services/signing';
import { Badge } from './ui';

export function Signatures({ rows, expected }: { rows: SignatureRow[]; expected: Side[] }) {
  return (
    <ul className="grid gap-2 sm:grid-cols-2">
      {expected.map((side) => {
        const s = rows.find((r) => r.side === side);
        return (
          <li key={side} className="card-soft !p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold">{SIDE_LABEL[side]}</span>
              {s ? (
                <Badge tone={s.method === 'EDS' ? 'ok' : 'warn'}>{s.method === 'EDS' ? '✓ ЭЦП' : '✓ тестовая подпись'}</Badge>
              ) : (
                <Badge>ожидается</Badge>
              )}
            </div>
            {s && (
              <p className="muted mt-1 text-xs break-all">
                {s.signerName} · {formatDate(kzDate(s.signedAt))} · отпечаток {s.contentHash.slice(0, 16)}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
