/**
 * Акты по официальным формам:
 *  WORKS    — приложение 50 к Правилам № 687;
 *  SERVICES — приложение 51;
 *  SMR      — форма 2-В.
 */
import { formatDate, formatDateLong } from '../domain/calendar';
import { formatMoney, formatQty, vatIncluded } from '../domain/money';
import { moneyInWords } from '../domain/words';
import type { Act, ActLine } from '../services/acts';
import type { Contract } from '../services/contracts';
import type { Party } from '../services/parties';
import type { SignatureRow } from '../services/signing';
import { stamp } from './stamp';
import { p, type Block, type Cell, type Doc } from './model';

export interface ActDocData {
  act: Act;
  contract: Contract;
  customer: Party;
  executor: Party;
  lines: ActLine[];
  /** Расчёт: для подписанного акта — зафиксированный, иначе предварительный. */
  settlement: { advanceOffset: bigint; retention: bigint; penalty: bigint; payable: bigint };
  advancePaid: bigint;
  paidTotal: bigint;
  previouslyActed: bigint;
  amendments: { number: number; appliedOn: string | null }[];
  attachments: string[];
  signatures: SignatureRow[];
}

const right = (text: string, bold = false): Cell => ({ text, align: 'right', bold });
const center = (text: string): Cell => ({ text, align: 'center' });
const numbers = (n: number): Cell[] => Array.from({ length: n }, (_, i) => center(String(i + 1)));

const signature = (d: ActDocData, side: SignatureRow['side']) => stamp(d.signatures, side);

/** Должность и либо отметка о подписи, либо ФИО с местом для подписи. */
const signer = (d: ActDocData, side: SignatureRow['side'], party: Party) => {
  const mark = signature(d, side);
  return mark ? `${party.signatoryPosition}\n${mark}` : `${party.signatoryPosition} ${party.signatoryName}\n________________ М.П.`;
};

function totalPhrase(d: ActDocData): string {
  const { act, contract } = d;
  const vat = contract.vatRate
    ? `, в том числе НДС ${formatMoney(vatIncluded(act.amount, contract.vatRate))} теңге`
    : ', без НДС';
  return `${formatMoney(act.amount)} (${moneyInWords(act.amount)}) теңге${vat}`;
}

function portalForm(d: ActDocData): Block[] {
  const { act, contract: c, customer, executor, lines } = d;
  const services = c.kind === 'SERVICES';
  const agreements = d.amendments.map((a) => `дополнительным соглашением № ${a.number} от ${formatDate(a.appliedOn)}`).join(', ');
  const vatNote = c.vatRate ? 'в том числе НДС' : 'без НДС';

  const header: Cell[] = services
    ? ['№', 'Место оказания услуги', 'Наименование услуги', 'Единица измерения', 'Количество', `Цена за единицу (теңге), ${vatNote}`, 'Сумма, в теңге'].map(center)
    : ['№', 'Место выполнения работ', 'Дата/период выполнения работ', 'Наименование', 'Единица измерения', 'Количество', `Цена за единицу (теңге), ${vatNote}`, 'Сумма, в теңге'].map(center);
  const period = `${formatDate(act.periodFrom)} – ${formatDate(act.periodTo)}`;
  const widths = services ? [5, 17, 28, 10, 10, 15, 15] : [4, 15, 13, 24, 9, 9, 13, 13];

  const body: (Cell | string)[][] = lines.map((l, i) => [
    center(String(i + 1)),
    c.place,
    ...(services ? [] : [period]),
    l.name,
    center(l.unit),
    right(formatQty(l.qty)),
    right(formatMoney(l.price)),
    right(formatMoney(l.amount)),
  ]);

  const party = (x: Party) => [x.name, x.binIin, `${x.iik}\n${x.bik}`, x.bankName, x.address];

  return [
    p(`Приложение ${services ? '51' : '50'} к Правилам осуществления государственных закупок`, { align: 'right', small: true }),
    { type: 'h', level: 1, text: services ? 'Акт оказанных услуг' : 'Акт выполненных работ' },
    p(`№ ${act.number} от ${act.signedOn ? formatDateLong(act.signedOn) : '«___» ____________ 20___ года'}`, { align: 'center', bold: true }),
    p(
      `Настоящий акт составлен в том, что ${executor.name} (${services ? 'Поставщик' : 'Исполнитель'}), в соответствии с договором ${agreements ? `(и ${agreements}) ` : ''}о государственных закупках от ${formatDateLong(c.contractDate)} № ${c.number}, в лице нижеподписавшихся представителей ${services ? 'Поставщика оказал' : 'Исполнителя выполнил'}, а ${customer.name} (Заказчик), в лице нижеподписавшихся представителей Заказчика принял:`,
      { align: 'justify', indent: true },
    ),
    p(services ? 'Сведения об оказанной услуге' : 'Сведения о выполненной работе', { bold: true }),
    { type: 'table', header: 2, widths, rows: [header, numbers(header.length), ...body] },
    p(`Стоимость ${services ? 'оказанных услуг' : 'выполненных работ'} по данному акту, согласно Договору, составляет ${totalPhrase(d)}.`),
    {
      type: 'table', header: 1, widths: [22, 13, 20, 13, 16, 16],
      rows: [
        [`Наименование ${services ? 'Поставщика' : 'Исполнителя'}`, 'ИИН/БИН', 'ИИК/БИК', 'Банк', 'Юридический адрес', 'Утверждаю'].map(center),
        [...party(executor), signer(d, 'EXECUTOR', executor)],
      ],
    },
    p('Информация по договору', { bold: true }),
    p('1. Общие сведения'),
    {
      type: 'table', header: 2, widths: [18, 16, 18, 16, 20, 12],
      rows: [
        ['Общая стоимость Договора', 'Сумма авансовых платежей', 'Сумма оплаты с начала действия Договора', 'Ранее заактированные суммы', 'Сумма неустойки (штраф, пеня)', 'Количество просроченных дней'].map(center),
        numbers(6),
        [right(formatMoney(c.total)), right(formatMoney(d.advancePaid)), right(formatMoney(d.paidTotal)), right(formatMoney(d.previouslyActed)), right(formatMoney(d.settlement.penalty)), center(String(act.penaltyDays))],
      ],
    },
    p(`2. Код Единой бюджетной классификации расходов (Программа/Подпрограмма/Специфика): ${c.terms?.budgetCode || '—'}`),
    p(`3. Фактически ${services ? 'оказанные по данному акту услуги' : 'выполненные по данному акту работы'}`),
    {
      type: 'table', header: 2, widths: [5, 35, 18, 9, 10, 11, 12],
      rows: [
        ['№', 'Наименование', services ? 'Дата/период оказания услуг' : 'Дата/период выполнения работ', 'Единица измерения', 'Количество', 'Цена за единицу, теңге', 'Сумма, в теңге'].map(center),
        numbers(7),
        ...lines.map((l, i) => [center(String(i + 1)), l.name, center(period), center(l.unit), right(formatQty(l.qty)), right(formatMoney(l.price)), right(formatMoney(l.amount))]),
      ],
    },
    p(`4. Сумма, требуемая к перечислению Поставщику: ${formatMoney(d.settlement.payable)} теңге (удержано: зачет аванса ${formatMoney(d.settlement.advanceOffset)}; гарантийное удержание ${formatMoney(d.settlement.retention)}; неустойка ${formatMoney(d.settlement.penalty)}).`),
    p(`Приложение: ${d.attachments.length ? d.attachments.join('; ') : '—'}`),
    {
      type: 'table', header: 1, widths: [22, 13, 20, 13, 16, 16],
      rows: [
        ['Наименование заказчика', 'ИИН/БИН', 'ИИК/БИК', 'Банк', 'Юридический адрес', 'Утверждаю (руководитель организации)'].map(center),
        [...party(customer), signer(d, 'CUSTOMER', customer)],
      ],
    },
  ];
}

function form2v(d: ActDocData): Block[] {
  const { act, contract: c, customer, executor, lines } = d;
  const contacts = (x: Party) => [x.name, x.address, x.phone, x.email].filter(Boolean).join(', ');
  return [
    p('Форма 2-В', { align: 'right', small: true }),
    { type: 'h', level: 1, text: `Акт выполненных работ № ${act.number} за ${act.periodTo.slice(0, 4)} года` },
    p(`Заказчик: ${contacts(customer)}`),
    p(`Подрядчик: ${contacts(executor)}`),
    p(`Стройка: ${c.subject}, ${c.place}`),
    p(`Объект: ${c.subject}`),
    p(`Договор подряда (контракт) № ${c.number} от ${formatDate(c.contractDate)}`),
    p(`Период выполнения: ${formatDate(act.periodFrom)} – ${formatDate(act.periodTo)}${act.externalNumber ? `. Номер в строительной цифровой системе: ${act.externalNumber}` : ''}`),
    {
      type: 'table', header: 2, widths: [6, 10, 10, 34, 9, 9, 11, 13],
      rows: [
        ['№ по порядку', 'Позиция по смете', 'Шифр норм и коды ресурсов', 'Наименование работ и затрат', 'Единица измерения', 'Количество', 'Цена за единицу', 'Стоимость, в теңге'].map(center),
        numbers(8),
        ...lines.map((l, i) => [center(String(i + 1)), center(String(i + 1)), '', l.name, center(l.unit), right(formatQty(l.qty)), right(formatMoney(l.price)), right(formatMoney(l.amount))]),
        [{ text: 'ИТОГО', span: 7, bold: true }, right(formatMoney(act.amount), true)],
      ],
    },
    p(`Всего по акту: ${totalPhrase(d)}.`),
    p(`К перечислению: ${formatMoney(d.settlement.payable)} теңге (зачет аванса ${formatMoney(d.settlement.advanceOffset)}; гарантийное удержание ${formatMoney(d.settlement.retention)}; неустойка ${formatMoney(d.settlement.penalty)}).`),
    {
      type: 'table', borderless: true, widths: [50, 50],
      rows: [[
        `Сдал (Подрядчик)\n${executor.name}\n${signer(d, 'EXECUTOR', executor)}`,
        `Принял (Заказчик)\n${customer.name}\n${signer(d, 'CUSTOMER', customer)}`,
      ]],
    },
    p(`Эксперт(ы) технического надзора: ${signature(d, 'TECH').replace(/\n/g, ', ') || '________________________________'}`),
    p(`Эксперт(ы) авторского надзора: ${signature(d, 'AUTHOR').replace(/\n/g, ', ') || '________________________________'}`),
  ];
}

export function actDoc(d: ActDocData): Doc {
  const blocks = d.contract.kind === 'SMR' ? form2v(d) : portalForm(d);
  if (d.act.status === 'REJECTED') {
    blocks.push({ type: 'break' });
    blocks.push({ type: 'h', level: 1, text: 'Мотивированный отказ в принятии' });
    blocks.push(p(`По акту № ${d.act.number} к договору № ${d.contract.number}, дата отказа ${formatDate(d.act.rejectedOn)}.`));
    blocks.push(p(d.act.rejectionReason ?? '', { align: 'justify' }));
    blocks.push(p(`Заказчик: ${d.customer.name}`));
  }
  return {
    title: `Акт № ${d.act.number} к договору № ${d.contract.number}`,
    filename: `Акт-${d.act.number}_${d.contract.number.replace(/[^\p{L}\d-]+/gu, '-')}.docx`,
    landscape: true,
    blocks,
  };
}
