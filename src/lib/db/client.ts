import postgres from 'postgres';

export function createSql(url: string) {
  return postgres(url, {
    max: 10,
    onnotice: () => {},
    types: {
      bigint: postgres.BigInt,
      // Даты остаются строками YYYY-MM-DD, без сдвига часового пояса.
      date: { to: 1082, from: [1082], serialize: (v: string) => v, parse: (v: string) => v },
    },
    transform: { column: { from: postgres.toCamel, to: postgres.fromCamel } },
  });
}

export type Sql = ReturnType<typeof createSql>;

const globalForDb = globalThis as unknown as { __sql?: Sql; __sqlUrl?: string };

export function db(): Sql {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Не задан DATABASE_URL. Выполните: npm run db:setup');
  // Если адрес базы сменили в .env.local, переподключаемся без перезапуска сайта.
  if (!globalForDb.__sql || globalForDb.__sqlUrl !== url) {
    const old = globalForDb.__sql;
    globalForDb.__sql = createSql(url);
    globalForDb.__sqlUrl = url;
    if (old) void old.end({ timeout: 5 });
  }
  return globalForDb.__sql;
}
