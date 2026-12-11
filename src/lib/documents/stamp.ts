import { formatDate, kzDate } from '../domain/calendar';
import type { SignatureRow } from '../services/signing';

/** Отметка о подписи в документе. Пустая строка, если сторона ещё не подписала. */
export function stamp(signatures: SignatureRow[], side: SignatureRow['side']): string {
  const s = signatures.find((x) => x.side === side);
  if (!s) return '';
  const how = s.method === 'EDS' ? 'подписано ЭЦП' : 'ТЕСТОВАЯ ПОДПИСЬ, не ЭЦП';
  return `${s.signerName}\n${how} ${formatDate(kzDate(s.signedAt))}\n${s.contentHash.slice(0, 16)}`;
}
