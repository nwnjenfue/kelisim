import { formatDate, formatDateLong, kzDate } from '../domain/calendar';
import { formatMoney, formatQty } from '../domain/money';
import { moneyInWords } from '../domain/words';
import { groundLabel, TERMINATION_BY_AGREEMENT, type Amendment } from '../services/amendments';
import type { Contract } from '../services/contracts';
import type { Party } from '../services/parties';
import type { SignatureRow } from '../services/signing';
import { p, type Block, type Doc } from './model';

export function amendmentDoc(d: { amendment: Amendment; contract: Contract; customer: Party; executor: Party; signatures: SignatureRow[] }): Doc {
  const { amendment: a, contract: c, customer, executor } = d;
  const terminate = a.ground === TERMINATION_BY_AGREEMENT;
  const point = terminate ? 'подпунктом 8) пункта 4' : `подпунктом ${a.ground}) пункта 2`;
  const name = terminate ? 'Соглашение о расторжении' : 'Дополнительное соглашение';
  const side = (x: Party, role: string, key: 'CUSTOMER' | 'EXECUTOR') => {
    const s = d.signatures.find((v) => v.side === key);
    const mark = s ? `${s.signerName}, ${s.method === 'EDS' ? 'подписано ЭЦП' : 'ТЕСТОВАЯ ПОДПИСЬ, не ЭЦП'} ${formatDate(kzDate(s.signedAt))}` : '________________';
    return `${role}\n${x.name}\n${x.address}\nБИН/ИИН ${x.binIin}\nИИК ${x.iik}\nБИК ${x.bik}, ${x.bankName}\n\n${x.signatoryPosition} ${x.signatoryName}\n${mark}`;
  };
  const blocks: Block[] = [
    { type: 'h', level: 1, text: `${name} № ${a.number}` },
    p(`к договору о государственных закупках № ${c.number} от ${formatDateLong(c.contractDate)}`, { align: 'center' }),
    p(`${customer.name} (Заказчик) и ${executor.name} (Поставщик), в соответствии с ${point} статьи 18 Закона Республики Казахстан «О государственных закупках», заключили настоящее соглашение о нижеследующем.`, { align: 'justify', indent: true }),
    p(`1. Основание: ${groundLabel(a.ground)}.`, { align: 'justify' }),
    p(`2. Обоснование: ${a.description}`, { align: 'justify' }),
  ];
  if (terminate) {
    blocks.push(p('3. Стороны пришли к соглашению расторгнуть договор. Выполненные и принятые объемы подлежат оплате.', { align: 'justify' }));
  } else {
    let n = 3;
    if (a.newTotal !== a.oldTotal) {
      blocks.push(p(`${n++}. Изменить общую сумму договора с ${formatMoney(a.oldTotal)} теңге на ${formatMoney(a.newTotal)} (${moneyInWords(a.newTotal)}) теңге.`));
    }
    if (a.newDeadline) blocks.push(p(`${n++}. Изменить срок выполнения с ${formatDate(a.oldDeadline)} на ${formatDate(a.newDeadline)}.`));
    if (a.changes.length) {
      blocks.push(p(`${n++}. Изложить позиции приложения 1 к договору в следующей редакции:`));
      blocks.push({
        type: 'table', header: 1, widths: [34, 10, 14, 14, 14, 14],
        rows: [
          ['Наименование', 'Ед. изм.', 'Количество было', 'Количество стало', 'Цена была, ₸', 'Цена стала, ₸'],
          ...a.changes.map((x) => [x.name, x.unit, formatQty(BigInt(x.oldQty)), formatQty(BigInt(x.newQty)), formatMoney(BigInt(x.oldPrice)), formatMoney(BigInt(x.newPrice))]),
        ],
      });
    }
    blocks.push(p(`${n}. Остальные условия договора остаются без изменений.`));
  }
  blocks.push({ type: 'h', level: 2, text: 'Реквизиты и подписи сторон' });
  blocks.push({ type: 'table', borderless: true, widths: [50, 50], rows: [[side(customer, 'Заказчик', 'CUSTOMER'), side(executor, 'Поставщик', 'EXECUTOR')]] });
  return { title: `${name} № ${a.number}`, filename: `Соглашение-${a.number}_${c.number.replace(/[^\p{L}\d-]+/gu, '-')}.docx`, blocks };
}
