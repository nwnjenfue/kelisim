import { formatDate, kzDate } from '../domain/calendar';
import type { SignatureRow } from '../services/signing';

/** Отметка о подписи в документе. Пустая строка, если сторона ещё не подписала. */
export function stamp(signatures: SignatureRow[], side: SignatureRow['side'], lang: 'ru' | 'kk' = 'ru'): string {
  const s = signatures.find((x) => x.side === side);
  if (!s) return '';
  const how = lang === 'kk'
    ? s.method === 'EDS' ? 'ЭЦҚ-мен қол қойылды' : 'СЫНАҚ ҚОЛТАҢБАСЫ, ЭЦҚ емес'
    : s.method === 'EDS' ? 'подписано ЭЦП' : 'ТЕСТОВАЯ ПОДПИСЬ, не ЭЦП';
  return `${s.signerName}\n${how} ${formatDate(kzDate(s.signedAt))}\n${s.contentHash.slice(0, 16)}`;
}
