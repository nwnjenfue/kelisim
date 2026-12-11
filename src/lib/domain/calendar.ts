/**
 * Производственный календарь РК (пятидневная неделя).
 * Даты — строки YYYY-MM-DD в часовом поясе Казахстана (UTC+5).
 */
import { AppError } from './errors';

export type ISODate = string;

export interface Holiday {
  date: ISODate;
  name: string;
}

export interface Calendar {
  holidays: ReadonlySet<ISODate>;
  /** Годы, по которым даты подтверждены официальным календарём. */
  confirmedYears: ReadonlySet<number>;
  /** Годы, по которым даты вообще заполнены. */
  knownYears: ReadonlySet<number>;
}

/**
 * 2026: производственный календарь (ред. от 01.07.2026), сверен с помесячным балансом рабочих дней.
 * 2027: рассчитан по Закону о праздниках (с переносом выпавших на выходные);
 * постановление о переносах ещё не опубликовано, поэтому год не помечен подтверждённым.
 */
export const DEFAULT_HOLIDAYS: Holiday[] = [
  { date: '2026-01-01', name: 'Новый год' },
  { date: '2026-01-02', name: 'Новый год' },
  { date: '2026-01-07', name: 'Православное Рождество' },
  { date: '2026-03-09', name: 'Выходной за 8 марта' },
  { date: '2026-03-23', name: 'Наурыз мейрамы' },
  { date: '2026-03-24', name: 'Выходной за 21 марта' },
  { date: '2026-03-25', name: 'Выходной за 22 марта' },
  { date: '2026-05-01', name: 'Праздник единства народа Казахстана' },
  { date: '2026-05-07', name: 'День защитника Отечества' },
  { date: '2026-05-11', name: 'Выходной за 9 мая' },
  { date: '2026-05-27', name: 'Курбан айт' },
  { date: '2026-07-06', name: 'День Столицы' },
  { date: '2026-10-26', name: 'Выходной за 25 октября' },
  { date: '2026-12-16', name: 'День Независимости' },

  { date: '2027-01-01', name: 'Новый год' },
  { date: '2027-01-04', name: 'Выходной за 2 января' },
  { date: '2027-01-07', name: 'Православное Рождество' },
  { date: '2027-03-08', name: 'Международный женский день' },
  { date: '2027-03-15', name: 'День Конституции' },
  { date: '2027-03-22', name: 'Наурыз мейрамы' },
  { date: '2027-03-23', name: 'Наурыз мейрамы' },
  { date: '2027-03-24', name: 'Выходной за 21 марта' },
  { date: '2027-05-03', name: 'Выходной за 1 мая' },
  { date: '2027-05-07', name: 'День защитника Отечества' },
  { date: '2027-05-10', name: 'Выходной за 9 мая' },
  { date: '2027-07-06', name: 'День Столицы' },
  { date: '2027-10-25', name: 'День Республики' },
  { date: '2027-12-16', name: 'День Независимости' },
];

export const DEFAULT_CONFIRMED_YEARS = [2026];

export function makeCalendar(holidays: Holiday[], confirmedYears: number[]): Calendar {
  return {
    holidays: new Set(holidays.map((h) => h.date)),
    confirmedYears: new Set(confirmedYears),
    knownYears: new Set(holidays.map((h) => Number(h.date.slice(0, 4)))),
  };
}

export const defaultCalendar = makeCalendar(DEFAULT_HOLIDAYS, DEFAULT_CONFIRMED_YEARS);

const DAY = 86_400_000;
const toUtc = (d: ISODate) => Date.parse(`${d}T00:00:00Z`);
const fromUtc = (ms: number): ISODate => new Date(ms).toISOString().slice(0, 10);

export function isValidDate(d: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(toUtc(d)) && fromUtc(toUtc(d)) === d;
}

export const addDays = (d: ISODate, n: number): ISODate => fromUtc(toUtc(d) + n * DAY);

/** Сколько календарных дней от a до b (отрицательно, если b раньше). */
export const daysBetween = (a: ISODate, b: ISODate): number => Math.round((toUtc(b) - toUtc(a)) / DAY);

export function isWorkingDay(d: ISODate, cal: Calendar): boolean {
  const weekday = new Date(toUtc(d)).getUTCDay();
  return weekday !== 0 && weekday !== 6 && !cal.holidays.has(d);
}

/** «В течение N рабочих дней со дня события»: N-й рабочий день после даты события. */
export function addWorkingDays(from: ISODate, n: number, cal: Calendar): ISODate {
  if (!Number.isInteger(n) || n < 0) throw new AppError('Число дней должно быть целым и неотрицательным');
  let date = from;
  let left = n;
  while (left > 0) {
    date = addDays(date, 1);
    if (isWorkingDay(date, cal)) left--;
  }
  return date;
}

/** Срок в календарных дням; если последний день нерабочий, переносится на следующий рабочий (ГК РК, ст. 175). */
export function addCalendarTerm(from: ISODate, n: number, cal: Calendar): ISODate {
  let date = addDays(from, n);
  while (!isWorkingDay(date, cal)) date = addDays(date, 1);
  return date;
}

/** true, если срок попадает на год без официально подтверждённого календаря. */
export function isProvisional(date: ISODate, cal: Calendar): boolean {
  return !cal.confirmedYears.has(Number(date.slice(0, 4)));
}

/** Дата в Казахстане (UTC+5) для момента времени. */
export function kzDate(instant: Date = new Date()): ISODate {
  return fromUtc(instant.getTime() + 5 * 3_600_000);
}

export function formatDate(d: ISODate | null | undefined): string {
  if (!d) return '—';
  const [y, m, day] = d.slice(0, 10).split('-');
  return `${day}.${m}.${y}`;
}

const MONTHS_GEN = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];

export function formatDateLong(d: ISODate): string {
  const [y, m, day] = d.slice(0, 10).split('-');
  return `«${day}» ${MONTHS_GEN[Number(m) - 1]} ${y} года`;
}
