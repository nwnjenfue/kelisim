/** Управление невидимым Chrome по протоколу DevTools: без сторонних библиотек. */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Browser {
  private ws!: WebSocket;
  private next = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private chrome!: ChildProcess;
  private profile = mkdtempSync(join(tmpdir(), 'guide-chrome-'));

  static async open(port = 9333): Promise<Browser> {
    const b = new Browser();
    b.chrome = spawn(CHROME, [
      '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${b.profile}`,
      '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--lang=ru-RU', 'about:blank',
    ], { stdio: 'ignore' });
    let target: { webSocketDebuggerUrl: string } | undefined;
    for (let i = 0; i < 60 && !target; i++) {
      await sleep(500);
      try {
        const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as any[];
        target = list.find((t) => t.type === 'page');
      } catch {
        // Chrome ещё запускается
      }
    }
    if (!target) throw new Error('Chrome не запустился');
    b.ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      b.ws.onopen = resolve;
      b.ws.onerror = reject;
    });
    b.ws.onmessage = (event) => {
      const m = JSON.parse(String(event.data));
      const p = b.pending.get(m.id);
      if (!p) return;
      b.pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error.message));
      else p.resolve(m.result);
    };
    await b.send('Page.enable');
    await b.send('Runtime.enable');
    await b.send('DOM.enable');
    await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    return b;
  }

  send(method: string, params: object = {}): Promise<any> {
    const id = ++this.next;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  viewport(width: number, height: number, scale = 1.6, mobile = false) {
    return this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile });
  }

  async eval<T = unknown>(expression: string): Promise<T> {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}\n${expression}`);
    return r.result.value as T;
  }

  async until(expression: string, what: string, ms = 60_000) {
    const end = Date.now() + ms;
    for (;;) {
      try {
        if (await this.eval(expression)) return;
      } catch {
        // страница в этот момент перезагружается
      }
      if (Date.now() > end) throw new Error(`Не дождались: ${what}`);
      await sleep(250);
    }
  }

  async setFile(elementExpression: string, path: string) {
    const r = await this.send('Runtime.evaluate', { expression: elementExpression });
    await this.send('DOM.setFileInputFiles', { files: [path], objectId: r.result.objectId });
  }

  async capture(file: string, clip?: { x: number; y: number; width: number; height: number }) {
    const r = await this.send('Page.captureScreenshot', {
      format: 'jpeg', quality: 86, captureBeyondViewport: !!clip, ...(clip ? { clip: { ...clip, scale: 1 } } : {}),
    });
    writeFileSync(file, Buffer.from(r.data, 'base64'));
  }

  async close() {
    this.ws.close();
    this.chrome.kill();
    await sleep(500);
    rmSync(this.profile, { recursive: true, force: true });
  }
}

export { sleep };
