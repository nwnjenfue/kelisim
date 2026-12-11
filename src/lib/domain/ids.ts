/** Проверка казахстанских реквизитов: ИИН/БИН, ИИК (IBAN), БИК. */

export function isValidBinIin(value: string): boolean {
  if (!/^\d{12}$/.test(value)) return false;
  const d = [...value].map(Number);
  const check = (weights: number[]) => weights.reduce((s, w, i) => s + w * d[i], 0) % 11;
  let c = check([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  if (c === 10) c = check([3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 2]);
  return c !== 10 && c === d[11];
}

/** Дополняет 11 цифр контрольной (для тестовых данных). null — комбинация недопустима. */
export function withCheckDigit(first11: string): string | null {
  for (let d = 0; d <= 9; d++) if (isValidBinIin(first11 + d)) return first11 + d;
  return null;
}

function mod97(s: string): number {
  let rem = 0;
  for (const ch of s) {
    const v = ch >= 'A' ? (ch.charCodeAt(0) - 55).toString() : ch;
    for (const digit of v) rem = (rem * 10 + Number(digit)) % 97;
  }
  return rem;
}

export function isValidIik(value: string): boolean {
  if (!/^KZ\d{2}\d{3}[A-Z0-9]{13}$/.test(value)) return false;
  return mod97(value.slice(4) + value.slice(0, 4)) === 1;
}

export function makeIik(bankCode: string, account: string): string {
  const bban = bankCode + account;
  const check = (98 - mod97(`${bban}KZ00`)).toString().padStart(2, '0');
  return `KZ${check}${bban}`;
}

export const isValidBik = (value: string) => /^[A-Z]{4}[A-Z0-9]{4}$/.test(value);
