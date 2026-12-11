/**
 * Хранилище файлов. Сейчас — диск сервера; чтобы подключить S3-совместимое
 * хранилище, достаточно реализовать тот же интерфейс.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface Storage {
  put(key: string, bytes: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

function diskStorage(dir: string): Storage {
  const path = (key: string) => {
    if (!/^[a-f0-9]{16,64}$/.test(key)) throw new Error('Неверный ключ файла');
    return join(dir, key);
  };
  return {
    async put(key, bytes) {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await writeFile(path(key), bytes, { mode: 0o600, flag: 'wx' });
    },
    get: (key) => readFile(path(key)),
    remove: (key) => rm(path(key), { force: true }),
  };
}

export const storage = (): Storage => diskStorage(process.env.UPLOAD_DIR ?? join(process.cwd(), '.data', 'uploads'));
