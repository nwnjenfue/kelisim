/**
 * Сквозная проверка ЭЦП через настоящий NCANode: npm run eds:test
 *
 * Поднимает на этом компьютере тестовый удостоверяющий центр, сервер проверки отзыва
 * и отдельный NCANode, который им доверяет. Сертификаты оформлены как у НУЦ РК
 * (ИИН, БИН, полномочия), но на RSA и без юридической силы.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Clock, makeOrg, PDF, seedCalendar, testId, type Org } from '../scripts/lib/scenario';
import { createSql, type Sql } from '../src/lib/db/client';
import { parseMoney, parseQty } from '../src/lib/domain/money';
import { verifyCms } from '../src/lib/eds/verify';
import * as auth from '../src/lib/services/auth';
import { loadContract, updateDraft } from '../src/lib/services/contracts';
import { upload } from '../src/lib/services/documents';
import { awardLot, createLot, getLot, publishLot, submitApplication } from '../src/lib/services/lots';
import { listSignatures, sign, signingPayload } from '../src/lib/services/signing';

const base = resolve('.data/ncanode');
const jar = join(base, 'app', 'NCANode-3.5.1.jar');
const jre = join(base, 'jre');
const java = existsSync(jre) ? join(jre, readdirSync(jre)[0], 'Contents', 'Home', 'bin', 'java') : '';
const enabled = process.env.EDS_E2E === '1' && existsSync(jar) && existsSync(java);

const NCA_PORT = 14580;
const OCSP_PORT = 14581;
const PASSWORD = 'Test-only-1';
const OPENSSL = '/usr/bin/openssl';

type Kind = 'ceo' | 'employee' | 'auth';
const EKU: Record<Kind, string> = {
  ceo: 'emailProtection, 1.2.398.3.3.4.1.2, 1.2.398.3.3.4.1.2.1',
  employee: 'emailProtection, 1.2.398.3.3.4.1.2, 1.2.398.3.3.4.1.2.5',
  auth: 'clientAuth, 1.2.398.3.3.4.1.2, 1.2.398.3.3.4.1.2.1',
};

let dir: string;
let serial = 100;
const index: string[] = [];
const children: ChildProcess[] = [];
let caServer: Server;

const ssl = (...args: string[]) => execFileSync(OPENSSL, args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });

/** Выпускает ключ в формате PKCS#12 с полями, как у НУЦ РК. */
function issue(iin: string, bin: string, kind: Kind, revoked = false): string {
  const n = ++serial;
  const name = `u${n}`;
  const usage = kind === 'auth' ? 'digitalSignature, keyEncipherment' : 'digitalSignature, nonRepudiation';
  writeFileSync(join(dir, `${name}.ext`), `[usr]\nkeyUsage=critical, ${usage}\nextendedKeyUsage=${EKU[kind]}\nsubjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid\n`);
  ssl('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-utf8', '-keyout', `${name}.key`, '-out', `${name}.csr`,
    '-subj', `/CN=ТЕСТОВ ТЕСТ/serialNumber=IIN${iin}/O=ТОО Тест/OU=BIN${bin}`);
  ssl('x509', '-req', '-sha256', '-in', `${name}.csr`, '-CA', 'ca.crt', '-CAkey', 'ca.key', '-set_serial', String(n), '-days', '2',
    '-extfile', `${name}.ext`, '-extensions', 'usr', '-out', `${name}.crt`);
  ssl('pkcs12', '-export', '-inkey', `${name}.key`, '-in', `${name}.crt`, '-out', `${name}.p12`, '-passout', `pass:${PASSWORD}`);
  const serialHex = n.toString(16).toUpperCase().padStart(2, '0');
  index.push([revoked ? 'R' : 'V', '351231235959Z', revoked ? '250101000000Z' : '', serialHex, 'unknown', `/CN=${name}`].join('\t'));
  return readFileSync(join(dir, `${name}.p12`)).toString('base64');
}

/** То же, что делает NCALayer на компьютере пользователя: CMS с вложенными данными. */
async function nca(key: string, contentBase64: string): Promise<string> {
  const res = await fetch(`http://127.0.0.1:${NCA_PORT}/cms/sign`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ data: contentBase64, signers: [{ key, password: PASSWORD }], withTsp: false, detached: false }),
  });
  const body = (await res.json()) as { cms?: string; message?: string };
  if (!body.cms) throw new Error(`NCANode не подписал: ${body.message}`);
  return body.cms;
}

async function waitFor(url: string) {
  for (let i = 0; i < 90; i++) {
    try {
      await fetch(url, { signal: AbortSignal.timeout(1000) });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  throw new Error(`Нет ответа от ${url}`);
}

describe.skipIf(!enabled)('ЭЦП через настоящий NCANode', () => {
  let sql: Sql;
  const clock = new Clock(Date.now() - 5 * 86_400_000);
  let customer: Org, executor: Org;
  const keys = {} as Record<'customer' | 'executor' | 'revoked' | 'employee' | 'auth' | 'stranger', string>;
  let newcomer: { iin: string; bin: string; key: string };
  let contractId: number;

  beforeAll(async () => {
    sql = createSql(process.env.TEST_DATABASE_URL!);
    await sql.unsafe('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await sql.unsafe(readFileSync('src/lib/db/schema.sql', 'utf8'));
    await seedCalendar(sql);
    customer = await makeOrg(sql, clock, { name: 'ГУ «Тест»', director: 'Директор Заказчика', customer: true });
    executor = await makeOrg(sql, clock, { name: 'ТОО «Тест»', director: 'Директор Подрядчика', executor: true });

    dir = mkdtempSync(join(tmpdir(), 'goszakup-pki-'));
    writeFileSync(join(dir, 'ca.cnf'), '[req]\ndistinguished_name=dn\n[dn]\n[ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign,digitalSignature\nsubjectKeyIdentifier=hash\n');
    ssl('req', '-x509', '-sha256', '-newkey', 'rsa:2048', '-nodes', '-days', '3', '-keyout', 'ca.key', '-out', 'ca.crt', '-subj', '/CN=Local Test CA', '-config', 'ca.cnf', '-extensions', 'ca');

    const c = customer.director;
    const e = executor.director;
    keys.customer = issue(c.iin, customer.bin, 'ceo');
    keys.executor = issue(e.iin, executor.bin, 'ceo');
    keys.revoked = issue(c.iin, customer.bin, 'ceo', true);
    keys.employee = issue(c.iin, customer.bin, 'employee');
    keys.auth = issue(c.iin, customer.bin, 'auth');
    keys.stranger = issue(testId(), customer.bin, 'ceo');
    const iin = testId();
    const bin = testId();
    newcomer = { iin, bin, key: issue(iin, bin, 'ceo') };

    writeFileSync(join(dir, 'index.txt'), `${index.join('\n')}\n`);
    children.push(spawn(OPENSSL, ['ocsp', '-index', 'index.txt', '-port', String(OCSP_PORT), '-rsigner', 'ca.crt', '-rkey', 'ca.key', '-CA', 'ca.crt', '-ndays', '1'], { cwd: dir, stdio: 'ignore' }));

    const ca = readFileSync(join(dir, 'ca.crt'));
    caServer = createServer((_, res) => res.end(ca));
    await new Promise<void>((done) => caServer.listen(0, '127.0.0.1', done));
    const caPort = (caServer.address() as { port: number }).port;

    children.push(spawn(java, ['-jar', jar, '--server.address=127.0.0.1'], {
      cwd: dir,
      stdio: 'ignore',
      env: {
        ...process.env,
        NCANODE_PORT: String(NCA_PORT),
        NCANODE_CACHE_DIR: join(dir, 'cache'),
        NCANODE_CA_URL: `http://127.0.0.1:${caPort}/ca.crt`,
        NCANODE_OCSP_URL: `http://127.0.0.1:${OCSP_PORT}/`,
        NCANODE_CA_CRL_ENABLED: 'false',
        NCANODE_CRL_ENABLED: 'false',
      },
    }));
    await waitFor(`http://127.0.0.1:${NCA_PORT}/`);
    process.env.NCANODE_URL = `http://127.0.0.1:${NCA_PORT}`;

    const lotId = await createLot(c, {
      title: 'Покраска', description: '', kind: 'WORKS', method: 'PRICE_REQUEST', place: 'г. Астана', advancePercent: 0,
      offersDeadline: new Date(clock.now().getTime() + 86_400_000), executionDeadline: clock.plus(30),
      positions: [{ name: 'Покраска', unit: 'м²', qty: parseQty('10'), price: parseMoney('1000') }],
    });
    const [spec] = await sql<{ id: number }[]>`SELECT id FROM document_types WHERE title = 'Техническая спецификация'`;
    await upload(c, 'LOT', lotId, spec.id, 'spec.pdf', PDF);
    await publishLot(c, lotId);
    const { positions } = await getLot(e, lotId);
    await submitApplication(e, lotId, new Map([[positions[0].id, positions[0].price]]), '');
    clock.forward(2);
    contractId = await awardLot(c, lotId, { protocolNumber: 'П-1', reason: '' });
    const { contract } = await loadContract(sql, c, contractId);
    await updateDraft(c, contractId, {
      number: contract.number, validUntil: contract.validUntil, needsRegistration: false, warrantyMonths: 12, retentionPercent: 0,
      techBin: '', authorBin: '', budgetCode: '001/100/159', defectDays: 10, suspensionDays: 30, designer: '',
    });
  }, 180_000);

  afterAll(async () => {
    for (const child of children) child.kill();
    caServer?.close();
    await sql?.end();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  const attempt = async (key: string) => {
    const { content } = await signingPayload(customer.director, 'contract', contractId);
    return sign(customer.director, 'contract', contractId, { method: 'EDS', cms: await nca(key, content) });
  };

  it('читает ИИН, БИН и полномочия из подписи', async () => {
    const content = Buffer.from('проверка подписи').toString('base64');
    const v = await verifyCms(await nca(keys.customer, content), Buffer.from(content, 'base64'));
    expect(v).toMatchObject({ iin: customer.director.iin, bin: customer.bin, keyUsage: 'SIGN' });
    expect(v.keyUser).toContain('CEO');
  });

  it('отклоняет подпись другого текста и испорченную подпись', async () => {
    const cms = await nca(keys.customer, Buffer.from('один текст').toString('base64'));
    await expect(verifyCms(cms, Buffer.from('другой текст'))).rejects.toThrow(/не то содержимое/);
    await expect(verifyCms(`${cms.slice(0, -40)}AAAA${cms.slice(-36)}`, Buffer.from('один текст'))).rejects.toThrow(/недействительна|отклонил/);
  });

  it('не принимает отозванный сертификат', async () => {
    await expect(attempt(keys.revoked)).rejects.toThrow(/отозван/);
  });

  it('не принимает сотрудника без права подписи, ключ входа и чужой ИИН', async () => {
    await expect(attempt(keys.employee)).rejects.toThrow(/первый руководитель/);
    await expect(attempt(keys.auth)).rejects.toThrow(/авторизации/);
    await expect(attempt(keys.stranger)).rejects.toThrow(/ИИН/);
    expect((await loadContract(sql, customer.director, contractId)).contract.status).toBe('DRAFT');
  });

  it('договор подписывается обеими сторонами и вступает в силу', async () => {
    await attempt(keys.customer);
    const { content } = await signingPayload(executor.director, 'contract', contractId);
    await sign(executor.director, 'contract', contractId, { method: 'EDS', cms: await nca(keys.executor, content) });
    expect((await loadContract(sql, executor.director, contractId)).contract.status).toBe('ACTIVE');
    expect((await listSignatures(sql, 'contract', contractId)).map((s) => s.method)).toEqual(['EDS', 'EDS']);
  });

  it('вход по ЭЦП: одноразовая строка, повторно не принимается', async () => {
    const challenge = await auth.newChallenge(sql);
    const cms = await nca(keys.auth, challenge.content);
    const identity = await auth.identify(sql, challenge.nonce, cms);
    const membership = await auth.membershipForCertificate(sql, identity.iin, identity.bin);
    expect(membership.partyId).toBe(customer.partyId);
    await expect(auth.identify(sql, challenge.nonce, cms)).rejects.toThrow(/истекла/);
  });

  it('регистрация новой организации по сертификату', async () => {
    const challenge = await auth.newChallenge(sql);
    const identity = await auth.identify(sql, challenge.nonce, await nca(newcomer.key, challenge.content));
    const created = await auth.registerWithCertificate(sql, identity, { asCustomer: false, asExecutor: true });
    const [party] = await sql<{ binIin: string; name: string }[]>`SELECT bin_iin, name FROM parties WHERE id = ${created.partyId}`;
    expect(party).toMatchObject({ binIin: newcomer.bin, name: 'ТОО Тест' });
  });
});
