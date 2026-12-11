import { describe, expect, it } from 'vitest';
import { addCalendarTerm, addDays, addWorkingDays, defaultCalendar as cal, isWorkingDay, kzDate } from '../src/lib/domain/calendar';
import { customerPenalty, executorPenalty, securityAmounts, settleAct, subcontractExceeds } from '../src/lib/domain/calc';
import { isValidBinIin, isValidIik, makeIik, withCheckDigit } from '../src/lib/domain/ids';
import { formatMoney, lineAmount, parseMoney, parseQty, vatIncluded } from '../src/lib/domain/money';
import { moneyInWords, numberToWords } from '../src/lib/domain/words';
import { canTransition } from '../src/lib/domain/status';
import { can } from '../src/lib/domain/roles';
import { allow, isLocalHost } from '../src/lib/rate-limit';

const T = (tengeValue: number) => BigInt(tengeValue) * 100n;

describe('деньги', () => {
  it('разбирает и форматирует без потерь', () => {
    expect(parseMoney('1 234,5')).toBe(123450n);
    expect(parseQty('2,375')).toBe(2375n);
    expect(formatMoney(123456789n).replace(/ /g, ' ')).toBe('1 234 567,89');
    expect(() => parseMoney('-1')).toThrow();
    expect(() => parseMoney('1,234')).toThrow();
    expect(() => parseMoney('abc')).toThrow();
  });
  it('считает строку и НДС 16 % в том числе', () => {
    expect(lineAmount(2500n, 33333n)).toBe(83333n); // 2,5 × 333,33 = 833,325 → 833,33
    expect(vatIncluded(T(100_000_000), 16)).toBe(1_379_310_345n);
    expect(vatIncluded(T(100), 0)).toBe(0n);
  });
  it('пишет сумму прописью', () => {
    expect(numberToWords(100_000_000n)).toBe('сто миллионов');
    expect(numberToWords(21_002n)).toBe('двадцать одна тысяча два');
    expect(numberToWords(1_000_011n)).toBe('один миллион одиннадцать');
    expect(numberToWords(2_000_000_000n)).toBe('два миллиарда');
    expect(moneyInWords(500_005n)).toBe('пять тысяч тенге 05 тиын');
  });
});

describe('производственный календарь РК', () => {
  it.each([
    ['2026-01', 19], ['2026-03', 18], ['2026-05', 17],
    ['2026-07', 22], ['2026-10', 21], ['2026-12', 22],
  ])('баланс рабочих дней %s = %i', (month, expected) => {
    let count = 0;
    for (let d = `${month}-01`; d.startsWith(month); d = addDays(d, 1)) if (isWorkingDay(d, cal)) count++;
    expect(count).toBe(expected);
  });
  it('пропускает выходные и праздники', () => {
    expect(addWorkingDays('2026-12-14', 3, cal)).toBe('2026-12-18'); // 16.12 — праздник
    expect(addWorkingDays('2026-12-31', 3, cal)).toBe('2027-01-08'); // 1, 4, 7 января нерабочие
  });
  it('переносит окончание календарного срока с выходного (ГК ст. 175)', () => {
    expect(addCalendarTerm('2026-12-02', 30, cal)).toBe('2027-01-05'); // 01.01 пт, 02–03 выходные, 04 перенос
  });
  it('берёт дату по времени Казахстана', () => {
    expect(kzDate(new Date('2026-12-07T20:00:00Z'))).toBe('2026-12-08');
  });
});

describe('расчёт по актам', () => {
  const base = { contractTotal: T(100_000_000), advancePaid: T(30_000_000), retentionPercent: 5, penalty: 0n };

  it('пример из разбора: три акта сходятся до тиына', () => {
    let acted = 0n, offset = 0n, retention = 0n, paid = 0n;
    for (const amount of [40_000_000, 35_000_000, 25_000_000]) {
      const r = settleAct({ ...base, actAmount: T(amount), previouslyActed: acted, previousAdvanceOffset: offset, previousRetention: retention });
      acted += T(amount); offset += r.advanceOffset; retention += r.retention; paid += r.payable;
    }
    expect(offset).toBe(T(30_000_000));
    expect(retention).toBe(T(5_000_000));
    expect(paid).toBe(T(65_000_000));
  });
  it('не накапливает ошибку округления', () => {
    let acted = 0n, offset = 0n, retention = 0n;
    const total = 10_000n, advance = 3_333n;
    for (const amount of [3_333n, 3_333n, 3_334n]) {
      const r = settleAct({ contractTotal: total, advancePaid: advance, retentionPercent: 5, penalty: 0n, actAmount: amount, previouslyActed: acted, previousAdvanceOffset: offset, previousRetention: retention });
      acted += amount; offset += r.advanceOffset; retention += r.retention;
    }
    expect(offset).toBe(advance);
    expect(retention).toBe(500n);
  });
  it('запрещает превысить сумму договора и неустойку больше выплаты', () => {
    const empty = { previouslyActed: 0n, previousAdvanceOffset: 0n, previousRetention: 0n };
    expect(() => settleAct({ ...base, ...empty, actAmount: T(100_000_001) })).toThrow(/превышает сумму договора/);
    expect(() => settleAct({ ...base, ...empty, actAmount: T(100), penalty: T(90) })).toThrow(/Неустойка/);
  });
});

describe('неустойка', () => {
  const total = T(100_000_000);
  it('от неисполненной части', () => {
    const r = executorPenalty({ contractTotal: total, deadline: '2026-10-01', asOf: '2026-10-21', performed: [{ date: '2026-09-20', amount: T(75_000_000) }] });
    expect(r).toEqual({ days: 20, amount: T(500_000), capped: false });
  });
  it('уменьшает базу после сдачи и останавливается при полном исполнении', () => {
    const r = executorPenalty({ contractTotal: total, deadline: '2026-10-01', asOf: '2026-12-01', performed: [{ date: '2026-10-12', amount: total }] });
    expect(r.days).toBe(10);
    expect(r.amount).toBe(T(1_000_000));
  });
  it('ограничена 15 % у исполнителя и 10 % у заказчика', () => {
    const e = executorPenalty({ contractTotal: total, deadline: '2026-01-01', asOf: '2026-12-01', performed: [] });
    expect(e).toMatchObject({ amount: T(15_000_000), capped: true });
    const c = customerPenalty(total, total, '2026-01-01', '2026-12-01');
    expect(c).toMatchObject({ amount: T(10_000_000), capped: true });
  });
  it('нет просрочки — нет неустойки', () => {
    expect(executorPenalty({ contractTotal: total, deadline: '2026-12-31', asOf: '2026-12-08', performed: [] }).amount).toBe(0n);
  });
});

describe('обеспечение и субподряд', () => {
  it('3 % и сумма аванса', () => {
    expect(securityAmounts(T(100_000_000), 30)).toEqual({ performance: T(3_000_000), advance: T(30_000_000) });
  });
  it('субподряд не более 30 %', () => {
    expect(subcontractExceeds(1000n, 300n)).toBe(false);
    expect(subcontractExceeds(1000n, 301n)).toBe(true);
  });
});

describe('реквизиты', () => {
  it('проверяет контрольный разряд ИИН/БИН', () => {
    const bin = withCheckDigit('12024000123')!;
    expect(isValidBinIin(bin)).toBe(true);
    const wrong = bin.slice(0, 11) + ((Number(bin[11]) + 1) % 10);
    expect(isValidBinIin(wrong)).toBe(false);
    expect(isValidBinIin('123')).toBe(false);
  });
  it('проверяет ИИК по mod 97', () => {
    const iik = makeIik('125', 'KZT5004100100');
    expect(iik).toHaveLength(20);
    expect(isValidIik(iik)).toBe(true);
    expect(isValidIik(iik.slice(0, 19) + (iik[19] === '0' ? '1' : '0'))).toBe(false);
    // Эталонный пример казахстанского IBAN из реестра SWIFT.
    expect(isValidIik('KZ86125KZT5004100100')).toBe(true);
  });
});

describe('статусы и права', () => {
  it('подписанный акт нельзя изменить', () => {
    expect(canTransition('act', 'SIGNED', 'DRAFT')).toBe(false);
    expect(canTransition('act', 'SENT', 'SIGNED')).toBe(true);
    expect(canTransition('act', 'DRAFT', 'SIGNED')).toBe(false);
  });
  it('подписывает только руководитель', () => {
    expect(can('DIRECTOR', 'act.sign')).toBe(true);
    expect(can('MANAGER', 'act.sign')).toBe(false);
    expect(can('FOREMAN', 'contract.sign')).toBe(false);
  });
});

describe('защита входа', () => {
  it('ограничивает частоту попыток', () => {
    for (let i = 0; i < 3; i++) expect(allow('k', 3, 1000, 100 + i)).toBe(true);
    expect(allow('k', 3, 1000, 200)).toBe(false);
    expect(allow('k', 3, 1000, 5000)).toBe(true);
  });
  it('тестовый вход только с этого компьютера', () => {
    expect(isLocalHost('127.0.0.1:3100')).toBe(true);
    expect(isLocalHost('localhost')).toBe(true);
    expect(isLocalHost('127.0.0.1.evil.example')).toBe(false);
    expect(isLocalHost(null)).toBe(false);
  });
});
