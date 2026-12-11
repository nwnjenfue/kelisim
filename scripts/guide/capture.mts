/**
 * Проходит весь путь «регистрация → договор исполнен» кнопками, как разные люди,
 * и сохраняет скриншоты для инструкции. Работает только с отдельной базой goszakup_guide.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { makeIik, withCheckDigit } from '../../src/lib/domain/ids';
import { Browser, sleep } from './browser.mts';

const SITE = 'http://127.0.0.1:3102';
const root = resolve(import.meta.dirname, '../..');
const out = join(root, '.data/guide/shots');
const dbUrl = process.env.DATABASE_URL!;
if (!dbUrl?.endsWith('/goszakup_guide')) throw new Error('Нужна отдельная база goszakup_guide.');
const sql = (q: string) =>
  execFileSync('psql', ['-w', '-Atc', q, dbUrl]).toString().trim();

// Каждый прогон начинается с пустой базы инструкции.
sql('SET client_min_messages = warning; DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
execFileSync('psql', ['-w', '-q', '-v', 'ON_ERROR_STOP=1', '-1', '-f', join(root, 'src/lib/db/schema.sql'), dbUrl]);
execFileSync(process.execPath, ['--import', 'tsx', join(root, 'scripts/calendar.ts')], { cwd: root, env: process.env });

let counter = 0;
const id = () => {
  for (;;) {
    const v = withCheckDigit(`8${String(++counter).padStart(10, '0')}`);
    if (v) return v;
  }
};

const org = {
  customer: { name: 'ГУ «Пример: отдел образования»', bin: id() },
  executor: { name: 'ТОО «Пример Строй»', bin: id() },
  supervisor: { name: 'ТОО «Пример Надзор»', bin: id() },
};
const man = {
  customer: { fio: 'Алиев Марат', iin: id() },
  acceptor: { fio: 'Нурланова Айгерим', iin: id() },
  executor: { fio: 'Ким Сергей', iin: id() },
  manager: { fio: 'Омарова Дана', iin: id() },
  foreman: { fio: 'Жаксылыков Ерлан', iin: id() },
  accountant: { fio: 'Петрова Ольга', iin: id() },
  supervisor: { fio: 'Беков Руслан', iin: id() },
  inspector: { fio: 'Садыкова Алия', iin: id() },
};

const file = (name: string) => {
  const path = join(root, '.data/guide', name);
  writeFileSync(path, '%PDF-1.4\n% пример документа для инструкции\n');
  return path;
};
const dayPlus = (n: number) => new Date(Date.now() + 5 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);

const b = await Browser.open();
await b.viewport(1180, 900);
// Помощники внутри страницы.
await b.send('Page.addScriptToEvaluateOnNewDocument', {
  source: `window.G = {
    norm: (t) => (t || '').replace(/\\s+/g, ' ').trim(),
    sec(title) { return [...document.querySelectorAll('section')].find((s) => G.norm(s.querySelector('h2')?.textContent) === title); },
    btn(text, rootEl) { return [...(rootEl || document).querySelectorAll('button, a.btn, summary')].find((x) => G.norm(x.textContent) === text); },
    el(name, rootEl) { return (rootEl || document).querySelector(['input', 'select', 'textarea'].map((t) => t + '[name="' + name + '"]').join()); },
    set(name, value, rootEl) {
      const e = typeof name === 'string' ? G.el(name, rootEl) : name;
      if (!e) throw new Error('нет поля ' + name);
      if (e.type === 'checkbox') { if (e.checked !== !!value) e.click(); return; }
      const proto = e instanceof HTMLTextAreaElement ? HTMLTextAreaElement : e instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
      Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(e, value);
      e.dispatchEvent(new Event('input', { bubbles: true }));
      e.dispatchEvent(new Event('change', { bubbles: true }));
    },
    option(name, part, rootEl) {
      const s = G.el(name, rootEl);
      const o = [...s.options].find((x) => x.text.includes(part));
      if (!o) throw new Error('нет варианта ' + part);
      G.set(s, o.value);
    },
    mark(list) {
      list.filter(Boolean).forEach((e, i) => {
        const r = e.getBoundingClientRect();
        const box = document.createElement('div');
        box.className = 'guide-mark';
        Object.assign(box.style, { position: 'absolute', left: r.left + scrollX - 6 + 'px', top: r.top + scrollY - 6 + 'px', width: r.width + 12 + 'px', height: r.height + 12 + 'px', border: '3px solid #f97316', borderRadius: '18px', pointerEvents: 'none', zIndex: 9999 });
        if (list.length > 1) {
          const n = document.createElement('span');
          n.textContent = String(i + 1);
          Object.assign(n.style, { position: 'absolute', right: '-12px', top: '-12px', width: '24px', height: '24px', borderRadius: '12px', background: '#f97316', color: '#fff', font: '700 13px/24px system-ui', textAlign: 'center' });
          box.appendChild(n);
        }
        document.body.appendChild(box);
      });
    },
    unmark() { document.querySelectorAll('.guide-mark').forEach((x) => x.remove()); },
    rect(list, pad) {
      const rs = list.filter(Boolean).map((e) => e.getBoundingClientRect());
      const x1 = Math.max(0, Math.min(...rs.map((r) => r.left)) - pad);
      const y1 = Math.max(0, Math.min(...rs.map((r) => r.top)) + scrollY - pad);
      const x2 = Math.max(...rs.map((r) => r.right)) + pad;
      const y2 = Math.max(...rs.map((r) => r.bottom)) + scrollY + pad;
      return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
    },
  };`,
});

const ready = `document.readyState === 'complete' && !!window.G && !!document.querySelector('h1')`;
const idle = async () => {
  await sleep(500);
  await b.until(`![...document.querySelectorAll('button')].some((x) => /Выполняется|Подписание…/.test(x.textContent))`, 'завершения действия');
  await sleep(900);
};
async function go(path: string) {
  await b.send('Page.navigate', { url: SITE + path });
  await sleep(500);
  await b.until(ready, path);
  await sleep(700);
}

/** Скриншот: area — список элементов (рамка по ним), marks — что обвести. */
async function shot(name: string, area?: string, marks?: string) {
  // Убираем фокус и сообщения с прошлого шага из поля зрения.
  await b.eval(`document.activeElement?.blur()`);
  if (marks) await b.eval(`G.mark([${marks}])`);
  const clip = area ? await b.eval<{ x: number; y: number; width: number; height: number }>(`G.rect([${area}], 14)`) : undefined;
  await sleep(150);
  await b.capture(join(out, `${name}.jpg`), clip);
  await b.eval(`G.unmark()`);
  console.log('снято', name);
}

async function press(expression: string) {
  await b.eval(`(() => { const e = ${expression}; if (!e) throw new Error('нет кнопки'); e.click(); })()`);
  await idle();
}
/** Кнопка с окном подтверждения. */
async function pressConfirm(expression: string) {
  await b.eval(`(() => { const e = ${expression}; if (!e) throw new Error('нет кнопки'); e.click(); })()`);
  await b.until(`!!document.querySelector('dialog[open]')`, 'окна подтверждения');
  await b.eval(`[...document.querySelector('dialog[open]').querySelectorAll('button')].pop().click()`);
  await idle();
}
const sign = () => pressConfirm(`G.btn('Тестовая подпись')`);
const errors = async () => {
  const list = await b.eval<string[]>(`[...document.querySelectorAll('.note-bad')].map((x) => x.textContent)`);
  if (list.length) throw new Error(`Ошибка на экране: ${list.join('; ')}`);
};

async function logout() {
  await b.eval(`document.querySelector('button[aria-label="Выйти"]')?.click()`);
  await b.until(`location.pathname === '/login' && !!document.querySelector('h1')`, 'выхода');
  await sleep(500);
}
async function login(name: string) {
  await go('/login');
  if (await b.eval(`location.pathname !== '/login'`)) {
    await logout();
  }
  await b.eval(`G.option('account', ${JSON.stringify(name)})`);
  await b.eval(`G.el('account').closest('form').querySelector('button[type=submit]').click()`);
  await b.until(`location.pathname === '/' && !!document.querySelector('main h1')`, `входа ${name}`);
  await sleep(700);
}
async function relogin(name: string) {
  if (await b.eval(`!!document.querySelector('button[aria-label="Выйти"]')`)) await logout();
  await login(name);
}

async function register(o: { name: string; bin: string }, p: { fio: string; iin: string }, customer: boolean, executor: boolean, picture?: string) {
  await go('/register');
  const set = (n: string, v: unknown) => b.eval(`G.set(${JSON.stringify(n)}, ${JSON.stringify(v)})`);
  await set('name', o.name);
  await set('bin', o.bin);
  await set('fullName', p.fio);
  await set('iin', p.iin);
  await set('asCustomer', customer);
  await set('asExecutor', executor);
  if (picture) await shot(picture, `G.sec('С помощью ЭЦП') || document.querySelector('main section')`, `G.btn('Зарегистрироваться с ЭЦП')`);
  await b.eval(`G.btn('Зарегистрировать').click()`);
  await b.until(`location.pathname === '/settings' && !!document.querySelector('main h1')`, 'регистрации');
  await sleep(900);
}

let account = 0;
async function requisites(vat: boolean, signatory: string, picture?: string) {
  const values: Record<string, unknown> = {
    address: 'г. Астана, ул. Абая, 10', region: 'г. Астана', phone: '+7 701 000 00 00', email: 'info@example.kz',
    iik: makeIik('125', `KZT${String(++account).padStart(10, '0')}`), bik: 'DEMOKZKA', bankName: 'АО «Пример Банк»',
    signatoryName: signatory, vatPayer: vat,
  };
  for (const [n, v] of Object.entries(values)) await b.eval(`G.set(${JSON.stringify(n)}, ${JSON.stringify(v)}, G.sec('Реквизиты'))`);
  if (picture) await shot(picture, `G.sec('Реквизиты')`, `G.btn('Сохранить реквизиты')`);
  await press(`G.btn('Сохранить реквизиты')`);
  await errors();
}
async function member(p: { fio: string; iin: string }, role: string) {
  await b.eval(`G.set('iin', '${p.iin}', G.sec('Сотрудники и роли')); G.set('fullName', ${JSON.stringify(p.fio)}, G.sec('Сотрудники и роли')); G.set('role', '${role}', G.sec('Сотрудники и роли'))`);
}
async function addMember(p: { fio: string; iin: string }, role: string) {
  await member(p, role);
  await press(`G.btn('Выдать или изменить доступ')`);
  await errors();
}

// ═══ Этап 1. Регистрация и подготовка ═══
await go('/login');
await shot('01-login', `document.querySelector('main section')`, `[...document.querySelectorAll('main a')].find((a) => a.textContent.trim() === 'Регистрация')`);
await register(org.customer, man.customer, true, false, '02-register');
await requisites(false, man.customer.fio, '03-requisites');
await member(man.acceptor, 'ACCEPTOR');
await shot('04-member', `G.sec('Сотрудники и роли')`, `G.btn('Выдать или изменить доступ')`);
await press(`G.btn('Выдать или изменить доступ')`);
await logout();

await register(org.executor, man.executor, false, true);
await requisites(true, man.executor.fio);
await addMember(man.manager, 'MANAGER');
await addMember(man.foreman, 'FOREMAN');
await addMember(man.accountant, 'ACCOUNTANT');
await go('/settings');
await shot('05-team', `G.sec('Сотрудники и роли').querySelector('.table-wrap')`);
await logout();

await register(org.supervisor, man.supervisor, false, true);
await addMember(man.inspector, 'SUPERVISOR');
await logout();

// ═══ Этап 2. Лот ═══
await login(man.customer.fio);
await go('/lots/new');
const deadline = new Date(Date.now() + 5 * 3_600_000 + 3 * 86_400_000).toISOString().slice(0, 16);
for (const [n, v] of Object.entries({
  title: 'Ремонт кровли и фасада школы № 1', kind: 'SMR', method: 'PRICE_REQUEST', place: 'г. Астана, ул. Школьная, 5',
  offersDeadline: deadline, executionDeadline: dayPlus(90), advancePercent: '30',
  description: 'Замена кровельного покрытия и покраска фасада. Материалы подрядчика.',
})) await b.eval(`G.set(${JSON.stringify(n)}, ${JSON.stringify(v)})`);
await press(`G.btn('Добавить позицию')`);
const rows = [['Ремонт кровли', 'м²', '500', '12000'], ['Покраска фасада', 'м²', '800', '4000']];
for (const [i, r] of rows.entries()) {
  for (const [k, n] of ['p_name', 'p_unit', 'p_qty', 'p_price'].entries()) {
    await b.eval(`G.set(document.querySelectorAll('[name=${n}]')[${i}], ${JSON.stringify(r[k])})`);
  }
}
await shot('06-newlot', `document.querySelector('main')`, `G.btn('Сохранить черновик')`);
await b.eval(`G.btn('Сохранить черновик').click()`);
await b.until(`/\\/lots\\/\\d+$/.test(location.pathname) && !!document.querySelector('main h1')`, 'создания лота');
await sleep(900);
const lot = await b.eval<string>(`location.pathname`);

await b.eval(`G.option('typeId', 'Техническая спецификация', G.sec('Документы лота'))`);
await b.setFile(`G.sec('Документы лота').querySelector('input[type=file]')`, file('tehnicheskaya-specifikaciya.pdf'));
await shot('07-lot-document', `G.sec('Документы лота')`, `G.sec('Документы лота').querySelector('input[type=file]').closest('label'), G.btn('Загрузить')`);
await press(`G.btn('Загрузить')`);
await go(lot);
await shot('08-publish', `G.sec('Управление лотом')`, `G.btn('Опубликовать')`);
await press(`G.btn('Опубликовать')`);
await errors();

// ═══ Этап 3. Заявка ═══
await relogin(man.manager.fio);
await go('/lots');
await shot('09-lots', `document.querySelector('main')`, `[...document.querySelectorAll('main a')].find((a) => a.textContent.includes('Ремонт кровли'))`);
await go(lot);
await b.eval(`G.set(document.querySelectorAll('input[name=price]')[0], '11500'); G.set(document.querySelectorAll('input[name=price]')[1], '3900')`);
await shot('10-apply', `G.sec('Подать заявку')`, `G.btn('Отправить заявку')`);
await press(`G.btn('Отправить заявку')`);
await errors();

await relogin(man.customer.fio);
await go(lot);
await shot('11-sealed', `G.sec('Заявки')`);
// Для инструкции «перематываем» время: приём заявок окончен.
sql(`UPDATE lots SET offers_deadline = now() - interval '1 minute'`);
await go(lot);
await b.eval(`G.set('protocolNumber', 'П-15')`);
await shot('12-award', `G.btn('Определить победителя и сформировать договор').closest('.card-soft')`, `G.btn('Определить победителя и сформировать договор')`);
await b.eval(`G.btn('Определить победителя и сформировать договор').click()`);
await b.until(`!!document.querySelector('dialog[open]')`, 'подтверждения');
await b.eval(`window.scrollTo(0, 0)`);
await shot('13-confirm', `document.querySelector('dialog[open]')`);
await b.eval(`[...document.querySelector('dialog[open]').querySelectorAll('button')].pop().click()`);
await b.until(`/\\/contracts\\/\\d+$/.test(location.pathname) && !!document.querySelector('main h1')`, 'создания договора');
await sleep(900);
const contract = await b.eval<string>(`location.pathname`);

// ═══ Этап 4. Договор ═══
await shot('14-contract', `document.querySelector('main header'), document.querySelector('main dl')`);
await shot('15-blockers', `G.sec('Подписание')`);
const terms = `G.sec('Условия проекта договора')`;
await b.eval(`G.set('budgetCode', '261/011/159', ${terms}); G.set('designer', 'ТОО «Пример Проект»', ${terms}); G.set('techBin', '${org.supervisor.bin}', ${terms})`);
await shot('16-terms', terms, `G.el('budgetCode'), G.el('techBin'), G.btn('Сохранить условия')`);
await press(`G.btn('Сохранить условия')`);
await errors();
await go(contract);
await shot('17-sign-customer', `G.sec('Подписание')`, `G.btn('Подписать ЭЦП'), G.btn('Тестовая подпись')`);
await sign();
await errors();

await relogin(man.executor.fio);
await shot('18-executor-home', `document.querySelector('main')`, `G.sec('Ваши действия').querySelector('li a')`);
await go(contract);
await shot('19-sign-executor', `G.sec('Подписание')`, `G.btn('Подписать ЭЦП')`);
await sign();
await errors();

// ═══ Этап 5. Обеспечение и аванс ═══
await relogin(man.accountant.fio);
await go(`${contract}?tab=finance`);
const securities = `G.sec('Обеспечение договора')`;
await b.eval(`G.set(${securities}.querySelectorAll('input[name=docNumber]')[0], 'БГ-101')`);
await shot('20-security', securities, `G.btn('Отметить как внесённое', ${securities})`);
for (let i = 0; i < 2; i++) {
  await b.eval(`(() => { const f = ${securities}.querySelectorAll('form')[${i}]; G.set('docNumber', 'БГ-10${i + 1}', f); f.querySelector('button[type=submit]').click(); })()`);
  await idle();
}
await relogin(man.customer.fio);
await go(`${contract}?tab=finance`);
await shot('21-security-confirm', securities, `G.btn('Подтвердить поступление')`);
await press(`G.btn('Подтвердить поступление')`);
await press(`G.btn('Подтвердить поступление')`);
await go(`${contract}?tab=finance`);
const payments = `G.sec('Платежи')`;
await b.eval(`${payments}.querySelector('details').open = true; G.set('docNumber', 'ПП-501', ${payments})`);
await shot('22-advance', payments, `G.btn('Записать оплату')`);
await press(`G.btn('Записать оплату')`);
await errors();

// ═══ Этап 6. Работы ═══
await relogin(man.manager.fio);
await go(`${contract}?tab=works`);
const plan = `G.sec('Календарный график')`;
await b.eval(`G.set('name', 'Кровля', ${plan}); G.set('startDate', '${dayPlus(0)}', ${plan}); G.set('endDate', '${dayPlus(30)}', ${plan})`);
await shot('23-stage', plan, `G.btn('Добавить этап')`);
await press(`G.btn('Добавить этап')`);
await b.eval(`G.set('name', 'Фасад', ${plan}); G.set('startDate', '${dayPlus(20)}', ${plan}); G.set('endDate', '${dayPlus(60)}', ${plan})`);
await press(`G.btn('Добавить этап')`);

const record = `G.sec('Записать выполненный объём')`;
await relogin(man.foreman.fio);
await go(`${contract}?tab=works`);
await b.eval(`G.set('qty', '300', ${record}); G.set('note', 'Южный скат кровли', ${record})`);
await shot('24-progress', record, `G.btn('Записать')`);
await press(`G.btn('Записать')`);
await errors();

await relogin(man.inspector.fio);
await go(`${contract}?tab=works`);
await shot('25-review', `G.sec('Журнал работ')`, `G.btn('Сохранить решение')`);
await press(`G.btn('Сохранить решение')`);
await errors();

// ═══ Этап 7. Акт ═══
await relogin(man.manager.fio);
await go(`${contract}?tab=acts`);
await shot('26-create-act', `G.sec('Сформировать акт')`, `G.btn('Сформировать акт')`);
await b.eval(`G.btn('Сформировать акт').click()`);
await b.until(`/\\/acts\\/\\d+$/.test(location.pathname) && !!document.querySelector('main h1')`, 'акта');
await sleep(900);
const act = await b.eval<string>(`location.pathname`);
const attach = `G.sec('Приложения к акту')`;
await b.setFile(`${attach}.querySelector('input[type=file]')`, file('otchet-vnutristranovaya-cennost.pdf'));
await shot('27-act-attach', attach, `${attach}.querySelector('input[type=file]').closest('label'), G.btn('Загрузить')`);
await press(`G.btn('Загрузить')`);
await errors();

await relogin(man.inspector.fio);
await go(act);
await shot('28-act-supervisor', `G.sec('Подписи')`, `G.btn('Подтвердить ЭЦП')`);
await sign();
await errors();

await relogin(man.executor.fio);
await go(act);
await shot('29-act-send', `G.sec('Подписи')`, `G.btn('Подписать и отправить ЭЦП')`);
await sign();
await errors();

await relogin(man.acceptor.fio);
await go(act);
await shot('30-act-review', `document.querySelector('main header'), document.querySelector('main .note-warn'), document.querySelector('main dl')`);
await shot('31-act-reject', `G.sec('Мотивированный отказ'), G.sec('Дополнительное изучение')`, `G.btn('Отказать в принятии'), G.btn('Уведомить исполнителя')`);

await relogin(man.customer.fio);
// Пока акт ждёт подписи, на «Сроках» и в телефоне есть живые задачи.
await go('/calendar');
await shot('42-calendar', `document.querySelector('main header'), G.sec('Ваши действия'), G.sec('Ожидаем другую сторону')`);
await b.viewport(390, 780, 2, true);
await go('/');
await b.capture(join(out, '44-phone.jpg'));
await b.viewport(1180, 900);
await go(act);
await shot('32-settlement', `G.sec('Расчёт к перечислению')`);
await shot('33-act-accept', `G.sec('Подписи')`, `G.btn('Принять и подписать ЭЦП')`);
await sign();
await errors();

await relogin(man.accountant.fio);
await go(act);
const invoice = `G.sec('Электронный счёт-фактура')`;
await b.eval(`G.set('esfNumber', 'ЭСФ-000125', ${invoice})`);
await shot('34-invoice', invoice, `G.btn('Сохранить', ${invoice})`);
await press(`G.btn('Сохранить', ${invoice})`);
await errors();

await relogin(man.customer.fio);
await go(`${contract}?tab=finance`);
await b.eval(`${payments}.querySelector('details').open = true; G.set('docNumber', 'ПП-512', ${payments})`);
await shot('35-pay', payments, `G.btn('Записать оплату')`);
await press(`G.btn('Записать оплату')`);
await errors();

// ═══ Документы ═══
await go(act.replace('/acts/', '/print/act/'));
await shot('36-print-act', `document.querySelector('.no-print'), document.querySelector('article')`);
await go(contract.replace('/contracts/', '/print/contract/'));
await b.capture(join(out, '37-print-contract.jpg'), { x: 100, y: 0, width: 980, height: 900 });

await go(`${contract}?tab=amendments`);
await shot('38-amendments', `G.sec('Подготовить соглашение').querySelector('select').closest('label'), G.sec('Дополнительные соглашения')`);

// ═══ Этап 8. Завершение: остаток работ, приёмка объекта, расчёт ═══
await relogin(man.foreman.fio);
for (const [position, qty] of [['Ремонт кровли', '200'], ['Покраска фасада', '800']]) {
  await go(`${contract}?tab=works`);
  await b.eval(`G.option('itemId', '${position}', ${record}); G.set('qty', '${qty}', ${record})`);
  await press(`G.btn('Записать')`);
  await errors();
}
await relogin(man.inspector.fio);
await go(`${contract}?tab=works`);
while (await b.eval(`!!G.btn('Сохранить решение')`)) {
  await press(`G.btn('Сохранить решение')`);
  await go(`${contract}?tab=works`);
}
await relogin(man.manager.fio);
await go(`${contract}?tab=acts`);
await b.eval(`G.btn('Сформировать акт').click()`);
await b.until(`/\\/acts\\/\\d+$/.test(location.pathname) && !!document.querySelector('main h1')`, 'второго акта');
await sleep(900);
const last = await b.eval<string>(`location.pathname`);
await b.setFile(`${attach}.querySelector('input[type=file]')`, file('otchet-vc-2.pdf'));
await press(`G.btn('Загрузить')`);
await relogin(man.inspector.fio);
await go(last);
await sign();
await relogin(man.executor.fio);
await go(last);
await sign();
await relogin(man.customer.fio);
await go(last);
await sign();
await errors();

await go(`${contract}?tab=finance`);
await shot('39-commission', `G.sec('Приёмка объекта в эксплуатацию')`, `G.btn('Объект принят')`);
await press(`G.btn('Объект принят')`);
await errors();
for (let i = 0; i < 3; i++) {
  await go(`${contract}?tab=finance`);
  if (!(await b.eval(`!!${payments}.querySelector('details')`))) break;
  await b.eval(`${payments}.querySelector('details').open = true; G.set('docNumber', 'ПП-6${i}', ${payments}.querySelector('details'))`);
  await press(`G.btn('Записать оплату')`);
  await errors();
}
await go(`${contract}?tab=finance`);
await shot('40-completed', `document.querySelector('main header'), document.querySelector('main dl')`);

// ═══ Что есть ещё ═══
await go('/executors');
await shot('41-registry', `document.querySelector('main')`);
await go(`${contract}?tab=history`);
await b.eval(`document.querySelectorAll('.long-list > li').forEach((li) => (li.style.contentVisibility = 'visible'))`);
await sleep(400);
await shot('43-history', `document.querySelector('main header'), [...document.querySelectorAll('main ol.long-list > li')].slice(0, 6).pop()`);
const status = sql(`SELECT status FROM contracts`);
console.log('Итоговый статус договора:', status);
if (status !== 'COMPLETED') throw new Error('Договор не дошёл до статуса «Исполнен»');
await b.close();
