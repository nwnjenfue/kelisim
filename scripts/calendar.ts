// Заполняет производственный календарь в базе значениями по умолчанию.
import { createSql } from '../src/lib/db/client';
import { seedCalendar } from './lib/scenario';

const sql = createSql(process.env.DATABASE_URL!);
await seedCalendar(sql);
await sql.end();
