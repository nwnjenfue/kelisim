// Локальная база проекта: отдельный кластер PostgreSQL в .data/pg на порту 54329.
// Системный PostgreSQL не затрагивается.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const data = join(root, '.data', 'pg');
const envFile = join(root, '.env.local');
const PORT = '54329';

// Локальный кластер проекта (порт 54329) хранит тестовую базу; его пароль берём из TEST_DATABASE_URL.
const pgEnv = () => {
  const url = new URL(readEnv().TEST_DATABASE_URL);
  return { ...process.env, PGPASSWORD: decodeURIComponent(url.password), LC_ALL: 'en_US.UTF-8' };
};

// Рабочая база может лежать на другом сервере (например, в PostgreSQL из pgAdmin): подключаемся по DATABASE_URL.
const target = () => {
  const url = new URL(readEnv().DATABASE_URL);
  return {
    env: { ...process.env, PGPASSWORD: decodeURIComponent(url.password) },
    args: ['-w', '-q', '-v', 'ON_ERROR_STOP=1', '-h', url.hostname, '-p', url.port || '5432', '-U', decodeURIComponent(url.username), '-d', url.pathname.slice(1)],
  };
};

function readEnv() {
  return Object.fromEntries(
    readFileSync(envFile, 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i), l.slice(i + 1)];
    }),
  );
}

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });
const running = () => spawnSync('pg_ctl', ['-D', data, 'status']).status === 0;
const psql = (db, args) =>
  run('psql', ['-w', '-q', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', PORT, '-U', 'goszakup', '-d', db, ...args], { env: pgEnv() });

function init() {
  if (existsSync(join(data, 'PG_VERSION'))) return;
  mkdirSync(data, { recursive: true, mode: 0o700 });
  const password = randomBytes(24).toString('hex');
  const pwfile = join(root, '.data', 'pwfile');
  writeFileSync(pwfile, password, { mode: 0o600 });
  run('initdb', ['-D', data, '-U', 'goszakup', '--auth=scram-sha-256', `--pwfile=${pwfile}`, '-E', 'UTF8', '--locale=en_US.UTF-8'], { env: { ...process.env, LC_ALL: 'en_US.UTF-8' } });
  rmSync(pwfile);
  writeFileSync(join(data, 'postgresql.auto.conf'), `listen_addresses = '127.0.0.1'\nport = ${PORT}\nunix_socket_directories = ''\n`);
  writeFileSync(
    envFile,
    [
      `DATABASE_URL=postgres://goszakup:${password}@127.0.0.1:${PORT}/goszakup`,
      `TEST_DATABASE_URL=postgres://goszakup:${password}@127.0.0.1:${PORT}/goszakup_test`,
      '# test — тестовый вход без ключа (только для разработки); eds — только настоящая ЭЦП',
      'EDS_MODE=test',
      'NCANODE_URL=http://127.0.0.1:14579',
      '',
    ].join('\n'),
    { mode: 0o600 },
  );
}

function start() {
  if (running()) return;
  run('pg_ctl', ['-D', data, '-l', join(root, '.data', 'pg.log'), '-w', 'start'], { env: { ...process.env, LC_ALL: 'en_US.UTF-8' } });
}

function ensureDatabase(name) {
  const out = execFileSync('psql', ['-w', '-At', '-h', '127.0.0.1', '-p', PORT, '-U', 'goszakup', '-d', 'postgres', '-c', `SELECT 1 FROM pg_database WHERE datname='${name}'`], { env: pgEnv() }).toString().trim();
  if (out !== '1') run('createdb', ['-w', '-h', '127.0.0.1', '-p', PORT, '-U', 'goszakup', name], { env: pgEnv() });
}

function applySchema(name) {
  const has = execFileSync('psql', ['-w', '-At', '-h', '127.0.0.1', '-p', PORT, '-U', 'goszakup', '-d', name, '-c', "SELECT to_regclass('public.parties') IS NOT NULL"], { env: pgEnv() }).toString().trim();
  if (has !== 't') psql(name, ['-1', '-f', join(root, 'src', 'lib', 'db', 'schema.sql')]);
}

const calendar = () =>
  run(process.execPath, ['--env-file=.env.local', '--import', 'tsx', 'scripts/calendar.ts'], { cwd: root });

// Миграции нужны только базам, созданным раньше; все они безопасны при повторном запуске.
function migrate() {
  const { env, args } = target();
  const dir = join(root, 'scripts', 'migrations');
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    run('psql', [...args, '-1', '-f', join(dir, file)], { env: { ...env, PGOPTIONS: '-c client_min_messages=warning' } });
  }
}

const command = process.argv[2];
if (command === 'setup') {
  init(); start(); ensureDatabase('goszakup'); ensureDatabase('goszakup_test'); applySchema('goszakup'); calendar();
  console.log('База готова.');
} else if (command === 'start') {
  start();
} else if (command === 'stop') {
  if (running()) run('pg_ctl', ['-D', data, '-w', 'stop']);
} else if (command === 'reset') {
  const { env, args } = target();
  run('psql', [...args, '-c', 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'], { env });
  run('psql', [...args, '-1', '-f', join(root, 'src', 'lib', 'db', 'schema.sql')], { env });
  calendar();
  rmSync(join(root, '.data', 'uploads'), { recursive: true, force: true });
  console.log('База очищена.');
} else if (command === 'migrate') {
  migrate();
  console.log('Миграции применены.');
} else {
  console.error('Команды: setup | start | stop | reset | migrate');
  process.exit(1);
}
