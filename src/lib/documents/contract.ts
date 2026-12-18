/** Договор по типовой форме из Правил № 687: официальный текст с подставленными данными. */
import { formatDate, formatDateLong } from '../domain/calendar';
import { formatMoney, formatQty, lineAmount, percentOf, vatIncluded } from '../domain/money';
import { PROCUREMENT_METHODS } from '../domain/rules';
import { moneyInWords } from '../domain/words';
import { securityAmounts } from '../domain/calc';
import type { Contract } from '../services/contracts';
import type { Party } from '../services/parties';
import type { SignatureRow } from '../services/signing';
import { contractBlocksKz } from './contract-kz';
import { stamp } from './stamp';
import { p, type Block, type Doc } from './model';
import SERVICES from './templates/SERVICES.json';
import SMR from './templates/SMR.json';
import WORKS from './templates/WORKS.json';

const TEMPLATES = { SMR, WORKS, SERVICES };

export interface ContractDocData {
  contract: Contract;
  customer: Party;
  executor: Party;
  items: { name: string; unit: string; qty: bigint; price: bigint }[];
  protocolNumber: string;
  protocolDate: string | null;
  description: string;
  signatures?: SignatureRow[];
}

const BLANK = '__________';

export interface FilledTemplate {
  title: string;
  appendix: string;
  lines: string[];
  requisitesHeading: string;
  unfilled: string[];
}

export function fillTemplate(d: ContractDocData): FilledTemplate {
  const { contract: c, customer, executor } = d;
  const template = TEMPLATES[c.kind];
  const vat = vatIncluded(c.total, c.vatRate);
  const security = securityAmounts(c.total, c.advancePercent);
  const securityTotal = security.performance + security.advance;
  const terms = c.terms ?? {};
  // Бюджетный код вводится как «программа/подпрограмма/специфика»; один код без дробей — это специфика.
  const code = (terms.budgetCode ?? '').split('/').map((x) => x.trim()).filter(Boolean);
  const [program, subprogram, specific] = code.length === 3 ? code : ['', '', terms.budgetCode ?? ''];

  const values: Record<string, string> = {
    'Идентификационный номер': `Идентификатор в системе: ${c.id}`,
    'регион Заказчика': customer.region || BLANK,
    'номер договора': c.number,
    'дата договора': formatDate(c.contractDate),
    'полное наименование Заказчика': customer.name,
    'должность Заказчика': customer.signatoryPosition,
    'ФИО (при его наличии) Заказчика': customer.signatoryName,
    'ФИО (при его наличии) (при его наличии) Заказчика': customer.signatoryName,
    'основание Заказчика': customer.signatoryBasis,
    'полное наименование Поставщика': executor.name,
    'должность Поставщика': executor.signatoryPosition,
    'ФИО (при его наличии) Поставщика': executor.signatoryName,
    'основание Поставщика': executor.signatoryBasis,
    'способ закупки': PROCUREMENT_METHODS[c.method].toLowerCase(),
    'дата итогов': d.protocolDate ? formatDate(d.protocolDate) : BLANK,
    'номер итогов': d.protocolNumber || BLANK,
    'Код специфики': specific || BLANK,
    'Краткое описание предмета договора по специфике 1': c.subject,
    'Краткое описание предмета договора по специфике №': c.subject,
    'наименование закупки': c.subject,
    'местонахождение объекта': c.place,
    'название Генерального проектировщика': terms.designer || BLANK,
    'сумма договора': formatMoney(c.total),
    'сумма Договора': formatMoney(c.total),
    'сумма прописью': moneyInWords(c.total),
    'сумма НДС': formatMoney(vat),
    ____: c.contractDate.slice(0, 4),
    'Код и наименование программы': program || BLANK,
    'Код и наименование подпрограммы': subprogram || BLANK,
    'код и наименование специфики': specific || BLANK,
    'сумма по специфике': formatMoney(c.total),
    'сумма по специфике прописью': moneyInWords(c.total),
    'в том числе НДС': c.vatRate ? 'в том числе НДС' : '',
    'без учета НДС': c.vatRate ? '' : 'без учета НДС',
    'условие оплаты': 'по факту выполнения работ',
    'cрок устранения несоответствий': `${terms.defectDays ?? 10} рабочих дней`,
    'срок устранения несоответствий': `${terms.defectDays ?? 10} рабочих дней`,
    'срок гарантии': `${c.warrantyMonths} месяцев`,
    'срок действия': formatDate(c.validUntil),
    // В договоре на услуги тот же срок обозначен чертой: «действует по ______ года».
    ______: formatDate(c.validUntil),
    'кол-во дней': String(terms.suspensionDays ?? 30),
    'зарегистрированный в территориальном органе государственного казначейства/подписанный': c.needsRegistration ? 'зарегистрированный в территориальном органе государственного казначейства' : 'подписанный',
    'зарегистрированный в территориальном органе государственного казначейства/ подписанный': c.needsRegistration ? 'зарегистрированный в территориальном органе государственного казначейства' : 'подписанный',
    'после его регистрации Заказчиком в территориальном подразделении государственного казначейства Министерства финансов Республики Казахстан/со дня подписания': c.needsRegistration ? 'после его регистрации Заказчиком в территориальном подразделении государственного казначейства Министерства финансов Республики Казахстан' : 'со дня подписания',
    'после регистрации его Заказчиком в территориальном подразделении государственного казначейства Министерства финансов Республики Казахстан/со дня подписания': c.needsRegistration ? 'после регистрации его Заказчиком в территориальном подразделении государственного казначейства Министерства финансов Республики Казахстан' : 'со дня подписания',
    'сумма обеспечения': formatMoney(securityTotal),
    'сумма обеспечения прописью': moneyInWords(securityTotal),
  };

  const unfilled = new Set<string>();
  const lines = template.body
    // Предмет договора один, поэтому строки-заготовки для дополнительных специфик не нужны.
    .filter((l) => l !== '<Новый абзац>' && !/^по специфике - \d?\.$/.test(l) && !l.includes('по специфике №'))
    .map((line) => {
      // Соседние поля в исходном тексте идут без пробела: «<должность><ФИО>».
      let out = line.replace(/></g, '> <');
      if (out.includes('по специфике 1>')) out = out.replace(/;$/, '.');
      // Составные конструкции «с НДС / без НДС».
      out = out.replace(/<в том числе НДС <сумма НДС> теңге> ?\/ ?(?:<без учета НДС>|без НДС>)/g, c.vatRate ? `в том числе НДС ${formatMoney(vat)} теңге` : 'без НДС');
      out = out.replace(/<в том числе НДС> <сумма НДС> теңге ?\/ ?<без учета НДС>/g, c.vatRate ? `в том числе НДС ${formatMoney(vat)} теңге` : 'без учета НДС');
      // Оговорка о демпинговой сумме не включается: антидемпинговые меры не применялись.
      out = out.replace(/,? ?<а также сумму в соответствии со статьей 13 Закона равную <сумма> теңге>/g, '');
      // В части шаблонов суммы оставлены пустыми местами без маркеров.
      out = out
        .replace(/равную теңге и размеров аванса/, `равную ${formatMoney(security.performance)} теңге и размеров аванса`)
        .replace(/к Договору равную теңге, теңге>/, `к Договору равную ${formatMoney(security.advance)} теңге`)
        .replace(/что в общем составляет \(\) теңге/, `что в общем составляет ${formatMoney(securityTotal)} (${moneyInWords(securityTotal)}) теңге`)
        .replace(
          /по бюджетной программе, подпрограмме, специфике - \(\) теңге, теңге ?\/?1?\./,
          `по бюджетной программе ${program || BLANK}, подпрограмме ${subprogram || BLANK}, специфике ${specific || BLANK} - ${formatMoney(c.total)} (${moneyInWords(c.total)}) теңге.`,
        );
      // Поля «<сумма>» в пункте об обеспечении идут по порядку: исполнение, аванс.
      if (/обеспечения исполнения Договора/.test(out) && out.includes('<сумма>')) {
        const amounts = [security.performance, security.advance];
        let i = 0;
        out = out.replace(/<сумма>/g, () => formatMoney(amounts[Math.min(i++, 1)]));
      } else if (out.includes('<сумма>')) {
        out = out.replace(/<сумма>/g, formatMoney(percentOf(c.total, c.retentionPercent)));
      }
      return out.replace(/<([^<>]*)>/g, (_, key: string) => {
        const value = values[key.trim()];
        if (value === undefined || value === BLANK) unfilled.add(key.trim());
        return value ?? BLANK;
      });
    });

  return { title: template.title, appendix: template.appendix, lines, requisitesHeading: template.requisitesHeading, unfilled: [...unfilled] };
}

function requisites(party: Party, role: string, mark: string): string {
  const lines = [
    role,
    party.name,
    party.address,
    `${party.kind === 'LEGAL' ? 'БИН' : 'ИИН'} ${party.binIin}`,
    `БИК ${party.bik || BLANK}`,
    `ИИК ${party.iik || BLANK}`,
    party.bankName || BLANK,
    party.phone ? `Тел.: ${party.phone}` : '',
  ].filter(Boolean);
  const signer = mark ? `${party.signatoryPosition}\n${mark}` : `${party.signatoryPosition} ${party.signatoryName}`.trim();
  return `${lines.join('\n')}\n\n${signer}`;
}

/** Договор на двух языках: сначала казахский текст целиком, затем русский. */
export function contractDoc(d: ContractDocData): Doc {
  const { contract: c } = d;
  return {
    title: `Шарт / Договор № ${c.number}`,
    filename: `Договор_${c.number.replace(/[^\p{L}\d-]+/gu, '-')}.docx`,
    blocks: [...contractBlocksKz(d), { type: 'break' }, ...contractBlocksRu(d)],
  };
}

function contractBlocksRu(d: ContractDocData): Block[] {
  const { contract: c, customer, executor, items } = d;
  const filled = fillTemplate(d);
  const blocks: Block[] = [
    p(`Приложение ${filled.appendix} к Правилам осуществления государственных закупок`, { align: 'right', small: true }),
    { type: 'h', level: 1, text: filled.title },
  ];
  for (const line of filled.lines) {
    if (/^\d{1,2}\. [А-ЯЁ][^.]{2,90}$/.test(line)) blocks.push({ type: 'h', level: 2, text: line });
    else blocks.push(p(line, { indent: true, align: 'justify' }));
  }
  blocks.push({ type: 'h', level: 2, text: filled.requisitesHeading });
  blocks.push({
    type: 'table', borderless: true, widths: [50, 50],
    rows: [[
      requisites(customer, 'Заказчик', stamp(d.signatures ?? [], 'CUSTOMER')),
      requisites(executor, c.kind === 'SERVICES' ? 'Поставщик' : 'Подрядчик', stamp(d.signatures ?? [], 'EXECUTOR')),
    ]],
  });

  blocks.push({ type: 'break' });
  blocks.push(p(`Приложение 1 к договору № ${c.number} от ${formatDateLong(c.contractDate)}`, { align: 'right' }));
  blocks.push({ type: 'h', level: 1, text: 'Перечень лотов и условия выполнения' });
  blocks.push({
    type: 'table', header: 1, widths: [6, 40, 10, 12, 16, 16],
    rows: [
      ['№', 'Наименование', 'Ед. изм.', 'Количество', 'Цена за единицу, ₸', 'Сумма, ₸'],
      ...items.map((i, n) => [
        String(n + 1), i.name, i.unit,
        { text: formatQty(i.qty), align: 'right' as const },
        { text: formatMoney(i.price), align: 'right' as const },
        { text: formatMoney(lineAmount(i.qty, i.price)), align: 'right' as const },
      ]),
      [{ text: 'Итого', span: 5, bold: true }, { text: formatMoney(c.total), bold: true, align: 'right' }],
    ],
  });
  blocks.push(p(`Место выполнения: ${c.place}.`));
  blocks.push(p(`Срок выполнения: до ${formatDate(c.executionDeadline)} включительно.`));
  blocks.push(p(`Авансовый платеж: ${c.advancePercent} % суммы договора.`));

  blocks.push({ type: 'break' });
  blocks.push(p(`Приложение 2 к договору № ${c.number} от ${formatDateLong(c.contractDate)}`, { align: 'right' }));
  blocks.push({ type: 'h', level: 1, text: 'Техническая спецификация' });
  for (const line of (d.description || 'Техническая спецификация прилагается к лоту отдельным файлом.').split('\n')) {
    blocks.push(p(line, { align: 'justify' }));
  }

  return blocks;
}
