// Извлекает типовые договоры из официального текста Правил № 687 (reference/adilet).
// Запуск: npm run templates
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = JSON.parse(readFileSync(join(root, 'reference', 'adilet', 'V2400035238.json'), 'utf8')).document;

const ENTITIES = { nbsp: ' ', lt: '<', gt: '>', quot: '"', amp: '&', ndash: '–', mdash: '—', laquo: '«', raquo: '»' };
const decode = (s) =>
  s.replace(/&(#\d+|\w+);/g, (m, e) => (e[0] === '#' ? String.fromCodePoint(Number(e.slice(1))) : ENTITIES[e] ?? m));

const toLines = (html) =>
  html
    .replace(/<\/?(p|h3|br|table|tr|article)\b[^>]*>/g, '\n')
    .replace(/<[a-z\/][^>]*>/gi, '')
    .split('\n')
    .map((l) => decode(l).replace(/\s+/g, ' ').trim())
    .filter(Boolean);
const lines = toLines(source.text_content);

const TEMPLATES = {
  SMR: { title: 'Типовой договор о государственных закупках строительно-монтажных работ', appendix: '39' },
  WORKS: { title: 'Типовой договор о государственных закупках работ, не связанных со строительством', appendix: '41' },
  SERVICES: { title: 'Типовой договор о государственных закупках услуг', appendix: '42' },
};

const skip = (l) => /^Сноска\./.test(l) || /^<№[^>]*>\s*\*?$/.test(l) || /^Примечание/.test(l) || /^\* Не допускается/.test(l);

// Номера сносок в исходном тексте набраны обычными цифрами.
const clean = (l) =>
  l
    .replace(/(теңге|[Уу]слуг|>)\d{1,2}(?=[.,;:)]| |$)/g, '$1')
    .replace(/ \d{1,2}, \d{1,2}(?=\.)/g, '')
    // «аванса2.» — сноска перед знаком препинания; «приложению1» — пропущенный пробел.
    .replace(/(?<=[а-яё]{3})\d{1,2}(?=[.,;:]|$)/g, '')
    .replace(/(?<=приложению)(?=\d)/g, ' ');

const out = join(root, 'src', 'lib', 'documents', 'templates');
mkdirSync(out, { recursive: true });

for (const [kind, t] of Object.entries(TEMPLATES)) {
  const start = lines.findIndex((l) => l === t.title);
  if (start < 0) throw new Error(`Не найден шаблон: ${t.title}`);
  const end = lines.findIndex((l, i) => i > start && /^(\d+\.\s*)?Реквизиты Сторон/.test(l));
  if (end < 0) throw new Error(`Не найден конец шаблона: ${t.title}`);
  const body = lines.slice(start + 1, end).filter((l) => !skip(l)).map(clean);
  writeFileSync(
    join(out, `${kind}.json`),
    JSON.stringify({ title: t.title, appendix: t.appendix, revision: source.updated_at?.slice(0, 10), requisitesHeading: lines[end], body }, null, 1),
  );
  console.log(kind, 'абзацев:', body.length, '| конец:', lines[end]);
}

// Казахские формы из официального казахского текста тех же Правил.
const kzSource = JSON.parse(readFileSync(join(root, 'reference', 'adilet', 'V2400035238.kaz.json'), 'utf8')).document;
const kzLines = toLines(kzSource.text_content);
const KZ_TITLES = {
  SMR: 'Құрылыс-монтаж жұмыстарын мемлекеттік сатып алу туралы үлгілік шарт',
  WORKS: 'Құрылыспен байланысты емес жұмыстарды мемлекеттік сатып алу туралы үлгілік шарт',
  SERVICES: 'Көрсетілетін қызметтерді мемлекеттік сатып алу туралы үлгілік шарт',
};
const kzSkip = (l) => /^Ескерту\./.test(l) || /^Ескертпе/.test(l) || /^\* Тапсырыс берушінің/.test(l) || /^<№[^>]*>\s*\*?$/.test(l) || l === '<Жаңа абзац>';
// Номера сносок: «аванс2.», «1-қосымша5», «теңгеге4».
const kzClean = (l) => l.replace(/(?<=[а-яёәғқңөұүһі>]{3}|теңгеге|>)\d{1,2}(?=[.,;:]| |$)/g, '').replace(/ \d{1,2},\s?\d{1,2}(?=\.)/g, '');

for (const [kind, title] of Object.entries(KZ_TITLES)) {
  const start = kzLines.findIndex((l) => l === title);
  if (start < 0) throw new Error(`Не найден казахский шаблон: ${title}`);
  const end = kzLines.findIndex((l, i) => i > start && /^(\d+\.\s*)?Тараптардың (деректемелері|реквизиттері)/.test(l));
  if (end < 0) throw new Error(`Не найден конец казахского шаблона: ${title}`);
  const body = kzLines.slice(start + 1, end).filter((l) => !kzSkip(l)).map(kzClean);
  writeFileSync(
    join(out, `${kind}.kz.json`),
    JSON.stringify({ title, appendix: TEMPLATES[kind].appendix, revision: kzSource.updated_at?.slice(0, 10), requisitesHeading: kzLines[end], body }, null, 1),
  );
  console.log(kind, 'KZ абзацев:', body.length, '| конец:', kzLines[end]);
}
