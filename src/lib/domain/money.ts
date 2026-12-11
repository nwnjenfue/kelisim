/**
 * Деньги: целые тиыны (bigint). Количество: тысячные доли единицы (bigint).
 * Дробные типы не используются, поэтому копейки не теряются.
 */
import { AppError } from './errors';

export const QTY_SCALE = 1000n;

/** Деление с округлением «половина вверх» для неотрицательных чисел. */
export function divRound(num: bigint, den: bigint): bigint {
  if (den <= 0n) throw new AppError('Делитель должен быть положительным');
  const sign = num < 0n ? -1n : 1n;
  const abs = num < 0n ? -num : num;
  return sign * ((abs * 2n + den) / (den * 2n));
}

export function lineAmount(qtyMilli: bigint, priceTiyn: bigint): bigint {
  return divRound(qtyMilli * priceTiyn, QTY_SCALE);
}

export const sum = (values: Iterable<bigint>): bigint => {
  let total = 0n;
  for (const v of values) total += v;
  return total;
};

/** НДС «в том числе»: сумма уже содержит налог. */
export function vatIncluded(totalTiyn: bigint, ratePercent: number): bigint {
  if (!ratePercent) return 0n;
  return divRound(totalTiyn * BigInt(ratePercent), 100n + BigInt(ratePercent));
}

export function percentOf(amount: bigint, percent: number): bigint {
  return divRound(amount * BigInt(Math.round(percent * 100)), 10000n);
}

function parseScaled(input: string, decimals: number, what: string): bigint {
  const clean = input.replace(/[\s  ]/g, '').replace(',', '.');
  const re = new RegExp(`^\\d{1,15}(\\.\\d{1,${decimals}})?$`);
  if (!re.test(clean)) throw new AppError(`Некорректное значение: ${what} «${input}»`);
  const [int, frac = ''] = clean.split('.');
  return BigInt(int + frac.padEnd(decimals, '0'));
}

export const parseMoney = (s: string) => parseScaled(s, 2, 'сумма');
export const parseQty = (s: string) => parseScaled(s, 3, 'количество');

function group(int: string): string {
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

export function formatMoney(tiyn: bigint): string {
  const neg = tiyn < 0n;
  const abs = neg ? -tiyn : tiyn;
  const frac = (abs % 100n).toString().padStart(2, '0');
  return `${neg ? '−' : ''}${group((abs / 100n).toString())},${frac}`;
}

export const tenge = (tiyn: bigint) => `${formatMoney(tiyn)} ₸`;

export function formatQty(milli: bigint): string {
  const int = group((milli / QTY_SCALE).toString());
  const frac = (milli % QTY_SCALE).toString().padStart(3, '0').replace(/0+$/, '');
  return frac ? `${int},${frac}` : int;
}

/** Значение для поля ввода: без разделителей разрядов. */
export const moneyInput = (tiyn: bigint) => formatMoney(tiyn).replace(/ /g, '');
export const qtyInput = (milli: bigint) => formatQty(milli).replace(/ /g, '');
