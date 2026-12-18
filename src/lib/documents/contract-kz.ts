/**
 * Казахская часть договора: официальная типовая форма на казахском языке из Правил № 687.
 * Данные, которые ввели пользователи (названия, предмет, позиции), вставляются как есть.
 */
import { formatDate } from '../domain/calendar';
import { securityAmounts } from '../domain/calc';
import { formatMoney, formatQty, lineAmount, percentOf, vatIncluded } from '../domain/money';
import { moneyInWordsKz } from '../domain/words';
import type { ProcurementMethod } from '../domain/rules';
import type { Party } from '../services/parties';
import type { ContractDocData, FilledTemplate } from './contract';
import { p, type Block } from './model';
import { stamp } from './stamp';
import SERVICES from './templates/SERVICES.kz.json';
import SMR from './templates/SMR.kz.json';
import WORKS from './templates/WORKS.kz.json';

const TEMPLATES = { SMR, WORKS, SERVICES };
const BLANK = '__________';

const METHODS: Record<ProcurementMethod, string> = {
  PRICE_REQUEST: 'баға ұсыныстарын сұрату',
  TENDER: 'конкурс',
  AUCTION: 'аукцион',
  SINGLE_SOURCE: 'бір көзден алу',
};

/** «г. Астана» → «Астана қ.» */
const city = (value: string) => value.replace(/^г\.\s*([^,]+)/, '$1 қ.');

/** Самые частые основания полномочий; остальное остаётся так, как введено. */
function basis(value: string): string {
  const v = value.trim();
  if (/^устав[а]?$/i.test(v)) return 'Жарғы';
  if (/^положени[ея]$/i.test(v)) return 'Ереже';
  const paper = /^(приказ|доверенност)[а-я]*\s*(.*)$/i.exec(v);
  if (paper) return `${paper[2]} ${paper[1].toLowerCase() === 'приказ' ? 'бұйрық' : 'сенімхат'}`.trim();
  return v;
}

export function fillTemplateKz(d: ContractDocData): FilledTemplate {
  const { contract: c, customer, executor } = d;
  const template = TEMPLATES[c.kind];
  const vat = vatIncluded(c.total, c.vatRate);
  const security = securityAmounts(c.total, c.advancePercent);
  const securityTotal = security.performance + security.advance;
  const terms = c.terms ?? {};
  const code = (terms.budgetCode ?? '').split('/').map((x) => x.trim()).filter(Boolean);
  const [program, subprogram, specific] = code.length === 3 ? code : ['', '', terms.budgetCode ?? ''];
  const total = `${formatMoney(c.total)} (${moneyInWordsKz(c.total)})`;
  const registration = c.needsRegistration
    ? 'мемлекеттік қазынашылық аумақтық органында тіркелген'
    : 'қол қойылған';
  const startsOn = c.needsRegistration
    ? 'Тапсырыс беруші оны Қазақстан Республикасы Қаржы министрлігінің аумақтық мемлекеттік қазынашылық органында тіркегеннен кейін'
    : 'қол қойған күннен бастап';

  const values: Record<string, string> = {
    'Сәйкестендіру нөмірі': `Жүйедегі сәйкестендіргіш: ${c.id}`,
    'Тапсырыс берушінің өңірі': city(customer.region) || BLANK,
    'шарттың нөмірі': c.number,
    'шарттың күні': formatDate(c.contractDate),
    'Тапсырыс берушінің толық атауы': customer.name,
    'Тапсырыс берушінің негіздемесі': basis(customer.signatoryBasis),
    'Тапсырыс берушінің лауазымы': customer.signatoryPosition,
    'Тапсырыс берушінің ТАӘ (бар болса)': customer.signatoryName,
    'Өнім берушінің толық атауы': executor.name,
    'Өнім берушінің негіздемесі': basis(executor.signatoryBasis),
    'Өнім берушінің лауазымы': executor.signatoryPosition,
    'Өнім берушінің ТАӘ (бар болса)': executor.signatoryName,
    'қорытындылардың күні': d.protocolDate ? formatDate(d.protocolDate) : BLANK,
    'қорытындылардың нөмірі': d.protocolNumber || BLANK,
    'сатып алу тәсілі': METHODS[c.method],
    'Ерекшелік коды': specific || BLANK,
    '1-ерекшелік бойынша шарт мәнінің қысқаша сипаттамасы': c.subject,
    'сатып алу атауы': c.subject,
    'объектінің орналасқан жері': city(c.place),
    'Бас жобалаушының аты': terms.designer || BLANK,
    'шарттың сомасы': formatMoney(c.total),
    'Шарттың сомасы': formatMoney(c.total),
    'сома жазумен': moneyInWordsKz(c.total),
    'сәйкессіздіктерді жою мерзімі': `${terms.defectDays ?? 10} жұмыс күні`,
    'кепілдік мерзімі': `${c.warrantyMonths} ай`,
    'қолдану мерзімі': formatDate(c.validUntil),
    'күн саны': String(terms.suspensionDays ?? 30),
    'төлем шарты': 'жұмыстардың орындалу фактісі бойынша',
    'мемлекеттік қазынашылық аумақтық органында тіркелген/қол қойылған': registration,
    'Тапсырыс беруші оны Қазақстан Республикасы Қаржы министрлігінің аумақтық мемлекеттік қазынашылық органында тіркегеннен кейін/қол қойған күннен бастап': startsOn,
    'қамтамасыз ету сомасы': formatMoney(securityTotal),
    'жазумен қамтамасыз ету сомасы': moneyInWordsKz(securityTotal),
  };

  const unfilled = new Set<string>();
  const lines = template.body
    .filter((l) => !l.startsWith('ерекшелігі бойынша - <№'))
    .map((line) => {
      let out = line.replace(/></g, '> <');
      // Предмет один: после него вместо «;» ставится точка.
      if (out.includes('<1-ерекшелік')) out = out.replace(/;$/, '.');

      out = out
        .replace(/<оның ішінде ҚҚС(?:-ты)? <ҚҚС (?:сомасын|сомасы)> теңге> ?\/ ?<?ҚҚС(?:-сыз| есепке алмағанда)>?/g,
          c.vatRate ? `оның ішінде ҚҚС-ты ${formatMoney(vat)} теңге` : 'ҚҚС-сыз')
        .replace('(сома жазумен)', `(${moneyInWordsKz(c.total)})`)
        // Бюджетная строка: в форме суммы и коды оставлены пустыми местами.
        .replace(/Шарт бюджеттік бағдарламасы, кіші бағдарламасы, - (?:\(\) теңге ерекшелігі бойынша, теңге ?\/?|теңге ерекшелігі бойынша \(\), теңге>) ?<_____> жылы?(?:ға)? тіркеуге жатады\.?/,
          `Шарт ${program || BLANK} бюджеттік бағдарламасы, ${subprogram || BLANK} кіші бағдарламасы, ${specific || BLANK} ерекшелігі бойынша ${total} теңгеге ${c.contractDate.slice(0, 4)} жылға тіркеуге жатады.`)
        // Оговорка о демпинговой сумме не включается: антидемпинговые меры не применялись.
        .replace(/(<сомаға> теңгеге) ?4(?=,)/, '$1') // номер сноски из официального текста
        .replace(/,? ?<Сондай-ақ Заңның 13-бабына[^<>]*<[^<>]*>[^<>]*>(?: ?5(?=,))?/, '')
        .replace(/, теңгеге>? тең Заңның 13-бабына сәйкес соманы>(?: 5)?/, '')
        // Суммы обеспечения, оставленные без маркеров.
        .replace('(қамтамасыз ету сомасы жазумен) теңгені', `${formatMoney(securityTotal)} (${moneyInWordsKz(securityTotal)}) теңгені`)
        .replace('(қамтамасыз ету сомасы жазумен) құрайтын', `${formatMoney(securityTotal)} (${moneyInWordsKz(securityTotal)}) теңгені құрайтын`)
        .replace('сомасының теңгеге тең', `сомасының ${formatMoney(security.performance)} теңгеге тең`)
        .replace('және теңгеге тең', `және ${formatMoney(security.advance)} теңгеге тең`);

      // «<сомаға>» идёт по порядку: обеспечение исполнения, затем аванса.
      const amounts = [security.performance, security.advance];
      let i = 0;
      out = out.replace(/<сомаға>/g, () => formatMoney(amounts[Math.min(i++, 1)]));
      // «<сома>» в пунктах об оплате — это гарантийное удержание.
      out = out.replace(/<сома> ?/g, `${formatMoney(percentOf(c.total, c.retentionPercent))} теңге `);

      return out.replace(/<([^<>]*)>/g, (_, raw: string) => {
        const key = raw.trim().replace(/ ?\/ ?/g, '/');
        // Пустая черта — это либо срок действия договора, либо финансовый год.
        if (key === '_____') return line.includes('дейін қолданылады') ? formatDate(c.validUntil) : c.contractDate.slice(0, 4);
        const value = values[key];
        if (value === undefined || value === BLANK) unfilled.add(key);
        return value ?? BLANK;
      }).replace(/ {2,}/g, ' ');
    });

  return { title: template.title, appendix: template.appendix, lines, requisitesHeading: template.requisitesHeading, unfilled: [...unfilled] };
}

function requisites(party: Party, role: string, mark: string): string {
  const lines = [
    role,
    party.name,
    city(party.address),
    `${party.kind === 'LEGAL' ? 'БСН' : 'ЖСН'} ${party.binIin}`,
    `БСК ${party.bik || BLANK}`,
    `ЖСК ${party.iik || BLANK}`,
    party.bankName || BLANK,
    party.phone ? `Тел.: ${party.phone}` : '',
  ].filter(Boolean);
  const signer = mark ? `${party.signatoryPosition}\n${mark}` : `${party.signatoryPosition} ${party.signatoryName}`.trim();
  return `${lines.join('\n')}\n\n${signer}`;
}

export function contractBlocksKz(d: ContractDocData): Block[] {
  const { contract: c, customer, executor, items } = d;
  const filled = fillTemplateKz(d);
  const blocks: Block[] = [
    p(`Мемлекеттік сатып алуды жүзеге асыру қағидаларына ${filled.appendix}-қосымша`, { align: 'right', small: true }),
    { type: 'h', level: 1, text: filled.title },
  ];
  for (const line of filled.lines) {
    if (/^\d{1,2}\. [А-ЯЁӘҒҚҢӨҰҮҺІ][^.]{2,90}$/.test(line)) blocks.push({ type: 'h', level: 2, text: line });
    else blocks.push(p(line, { indent: true, align: 'justify' }));
  }
  blocks.push({ type: 'h', level: 2, text: filled.requisitesHeading });
  blocks.push({
    type: 'table', borderless: true, widths: [50, 50],
    rows: [[
      requisites(customer, 'Тапсырыс беруші', stamp(d.signatures ?? [], 'CUSTOMER', 'kk')),
      requisites(executor, c.kind === 'SERVICES' ? 'Өнім беруші' : 'Мердігер', stamp(d.signatures ?? [], 'EXECUTOR', 'kk')),
    ]],
  });

  blocks.push({ type: 'break' });
  blocks.push(p(`${formatDate(c.contractDate)} № ${c.number} шартқа 1-қосымша`, { align: 'right' }));
  blocks.push({ type: 'h', level: 1, text: 'Лоттар тізбесі және орындау шарттары' });
  blocks.push({
    type: 'table', header: 1, widths: [6, 40, 10, 12, 16, 16],
    rows: [
      ['№', 'Атауы', 'Өлшем бірлігі', 'Саны', 'Бірлік бағасы, теңге', 'Сомасы, теңге'],
      ...items.map((i, n) => [
        String(n + 1), i.name, i.unit,
        { text: formatQty(i.qty), align: 'right' as const },
        { text: formatMoney(i.price), align: 'right' as const },
        { text: formatMoney(lineAmount(i.qty, i.price)), align: 'right' as const },
      ]),
      [{ text: 'Жиыны', span: 5, bold: true }, { text: formatMoney(c.total), bold: true, align: 'right' }],
    ],
  });
  blocks.push(p(`Орындау орны: ${city(c.place)}.`));
  blocks.push(p(`Орындау мерзімі: ${formatDate(c.executionDeadline)} дейін (қоса алғанда).`));
  blocks.push(p(`Аванстық төлем: шарт сомасының ${c.advancePercent} %.`));

  blocks.push({ type: 'break' });
  blocks.push(p(`${formatDate(c.contractDate)} № ${c.number} шартқа 2-қосымша`, { align: 'right' }));
  blocks.push({ type: 'h', level: 1, text: 'Техникалық ерекшелік' });
  for (const line of (d.description || 'Техникалық ерекшелік лотқа жеке файлмен қоса беріледі.').split('\n')) {
    blocks.push(p(line, { align: 'justify' }));
  }
  return blocks;
}
