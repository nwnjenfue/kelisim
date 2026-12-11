// Запуск проверки ЭЦП (NCANode). Слушает только этот компьютер: у NCANode есть
// методы подписания, поэтому открывать его в сеть нельзя.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const base = join(dirname(fileURLToPath(import.meta.url)), '..', '.data', 'ncanode');
const jar = join(base, 'app', 'NCANode-3.5.1.jar');
const pidFile = join(base, 'ncanode.pid');
const log = join(base, 'ncanode.log');
const PORT = '14579';

/** NCANode 3.5 требует Java 25 или новее. */
function findJava() {
  const local = join(base, 'jre');
  const candidates = [
    ...(existsSync(local) ? readdirSync(local).map((d) => join(local, d, 'Contents', 'Home', 'bin', 'java')) : []),
    ...(process.env.JAVA_HOME ? [join(process.env.JAVA_HOME, 'bin', 'java')] : []),
    'java',
  ];
  for (const java of candidates) {
    try {
      const out = execFileSync(java, ['--version'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
      if (Number(out.match(/\s(\d+)(?:\.\d+)*/)?.[1]) >= 25) return java;
    } catch {
      // этой Java нет — пробуем следующую
    }
  }
  return null;
}

function alive(pid) {
  try {
    // Проверяем, что это всё ещё наш процесс, а не другой с тем же номером.
    return execFileSync('ps', ['-p', String(pid), '-o', 'command=']).toString().includes('NCANode');
  } catch {
    return false;
  }
}

const running = () => (existsSync(pidFile) && alive(Number(readFileSync(pidFile, 'utf8'))) ? Number(readFileSync(pidFile, 'utf8')) : null);

async function start() {
  if (!existsSync(jar)) throw new Error(`Не найден ${jar}. Скачайте релиз NCANode с GitHub (см. README).`);
  if (running()) return console.log('NCANode уже запущен.');
  const java = findJava();
  if (!java) throw new Error('Нужна Java 25 или новее (см. README).');
  mkdirSync(join(base, 'cache'), { recursive: true });
  const out = openSync(log, 'w');
  const child = spawn(java, ['-jar', jar, '--server.address=127.0.0.1'], {
    cwd: base,
    detached: true,
    stdio: ['ignore', out, out],
    env: { ...process.env, NCANODE_PORT: PORT, NCANODE_CACHE_DIR: join(base, 'cache') },
  });
  child.unref();
  writeFileSync(pidFile, String(child.pid));
  for (let i = 0; i < 90; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (!alive(child.pid)) throw new Error(`NCANode остановился при запуске. Журнал: ${log}`);
    try {
      await fetch(`http://127.0.0.1:${PORT}/`, { signal: AbortSignal.timeout(1000) });
      return console.log(`NCANode запущен: http://127.0.0.1:${PORT}`);
    } catch {
      // ещё загружается (первый запуск скачивает корневые сертификаты НУЦ)
    }
  }
  throw new Error(`NCANode не ответил за 90 секунд. Журнал: ${log}`);
}

function stop() {
  const pid = running();
  if (pid) process.kill(pid);
  rmSync(pidFile, { force: true });
  console.log(pid ? 'NCANode остановлен.' : 'NCANode не был запущен.');
}

const command = process.argv[2];
try {
  if (command === 'start') await start();
  else if (command === 'stop') stop();
  else throw new Error('Команды: start | stop');
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
