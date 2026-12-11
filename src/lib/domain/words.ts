/** Сумма прописью на русском для договоров и актов. */
import { AppError } from './errors';

const ONES = ['', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
const ONES_F = ['', 'одна', 'две', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
const TEENS = [
  'десять', 'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать',
  'пятнадцать', 'шестнадцать', 'семнадцать', 'восемнадцать', 'девятнадцать',
];
const TENS = ['', '', 'двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят', 'семьдесят', 'восемьдесят', 'девяносто'];
const HUNDREDS = ['', 'сто', 'двести', 'триста', 'четыреста', 'пятьсот', 'шестьсот', 'семьсот', 'восемьсот', 'девятьсот'];

const SCALES: [string, string, string][] = [
  ['тысяча', 'тысячи', 'тысяч'],
  ['миллион', 'миллиона', 'миллионов'],
  ['миллиард', 'миллиарда', 'миллиардов'],
  ['триллион', 'триллиона', 'триллионов'],
];

export function plural(n: bigint | number, forms: [string, string, string]): string {
  const v = Number(BigInt(n) % 100n);
  if (v >= 11 && v <= 14) return forms[2];
  const d = v % 10;
  if (d === 1) return forms[0];
  if (d >= 2 && d <= 4) return forms[1];
  return forms[2];
}

function triad(n: number, feminine: boolean): string[] {
  const out: string[] = [];
  if (n >= 100) out.push(HUNDREDS[Math.floor(n / 100)]);
  const rest = n % 100;
  if (rest >= 10 && rest < 20) {
    out.push(TEENS[rest - 10]);
  } else {
    if (rest >= 20) out.push(TENS[Math.floor(rest / 10)]);
    const d = rest % 10;
    if (d) out.push((feminine ? ONES_F : ONES)[d]);
  }
  return out;
}

export function numberToWords(value: bigint): string {
  if (value < 0n) throw new AppError('Отрицательные суммы не поддерживаются');
  if (value === 0n) return 'ноль';
  const groups: number[] = [];
  let rest = value;
  while (rest > 0n) {
    groups.push(Number(rest % 1000n));
    rest /= 1000n;
  }
  if (groups.length > SCALES.length + 1) throw new AppError('Слишком большая сумма');
  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (!g) continue;
    parts.push(...triad(g, i === 1));
    if (i > 0) parts.push(plural(g, SCALES[i - 1]));
  }
  return parts.join(' ');
}

/** «сто миллионов тенге 00 тиын» */
export function moneyInWords(tiyn: bigint): string {
  const t = tiyn / 100n;
  const k = (tiyn % 100n).toString().padStart(2, '0');
  const words = numberToWords(t);
  return `${words} тенге ${k} тиын`;
}
