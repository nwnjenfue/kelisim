// Создаёт учётную запись оператора техподдержки. Другим способом эту роль получить нельзя.
// Запуск: SUPPORT_IIN=123456789012 SUPPORT_NAME="Имя Фамилия" npm run support:create
import { db } from '../src/lib/db/client';

const iin = process.env.SUPPORT_IIN?.trim() ?? '';
const name = process.env.SUPPORT_NAME?.trim() || 'Оператор технической поддержки';
const bin = process.env.SUPPORT_BIN?.trim() || '999999999999';
const PARTY = 'Техническая поддержка';
if (!/^\d{12}$/.test(iin) || !/^\d{12}$/.test(bin)) {
  throw new Error('Укажите SUPPORT_IIN и, при необходимости, SUPPORT_BIN (12 цифр).');
}

const sql = db();
await sql.begin(async (t) => {
  const [found] = await t<{ id: number; name: string }[]>`SELECT id, name FROM parties WHERE bin_iin = ${bin}`;
  // Чужую организацию с тем же БИН не трогаем.
  if (found && !found.name.startsWith(PARTY)) throw new Error(`БИН ${bin} уже занят организацией «${found.name}».`);
  const party = found ?? (await t<{ id: number }[]>`INSERT INTO parties (kind, bin_iin, name) VALUES ('LEGAL', ${bin}, ${PARTY}) RETURNING id`)[0];
  const [user] = await t<{ id: number }[]>`INSERT INTO users (iin, full_name) VALUES (${iin}, ${name})
    ON CONFLICT (iin) DO UPDATE SET full_name = EXCLUDED.full_name RETURNING id`;
  await t`INSERT INTO memberships (user_id, party_id, role) VALUES (${user.id}, ${party.id}, 'SUPPORT')
    ON CONFLICT (user_id, party_id) DO UPDATE SET role = 'SUPPORT', active = true`;
});
console.log(`Учётная запись техподдержки готова: ${name}.`);
await sql.end();
