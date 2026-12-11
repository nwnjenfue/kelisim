/**
 * Проверка CMS-подписи НУЦ РК на сервере через NCANode (https://github.com/ncanode-kz/NCANode).
 * Алгоритмы ГОСТ проверяются библиотекой Kalkan внутри NCANode.
 * Данным из сертификата, присланным браузером, сервер не доверяет.
 */
import { AppError } from '../domain/errors';

export interface VerifiedSignature {
  iin: string;
  /** БИН есть только в сертификатах юридических лиц. */
  bin: string | null;
  fullName: string;
  organization: string;
  keyUsage: 'AUTH' | 'SIGN' | 'UNKNOWN';
  /** Полномочия из сертификата, например CEO (первый руководитель). */
  keyUser: string[];
  /** Подписанное содержимое. */
  data: Buffer;
}

interface NcaCertificate {
  valid?: boolean;
  keyUsage?: 'AUTH' | 'SIGN' | 'UNKNOWN';
  keyUser?: string[];
  subject?: { iin?: string; bin?: string; commonName?: string; lastName?: string; organization?: string };
  revocations?: { revoked?: boolean }[];
}

interface NcaVerify {
  valid?: boolean;
  message?: string;
  signers?: { certificates?: NcaCertificate[]; status?: string; subIndication?: string }[];
}

async function call<T>(path: string, body: unknown): Promise<T> {
  const base = process.env.NCANODE_URL ?? 'http://127.0.0.1:14579';
  let res: Response;
  try {
    res = await fetch(new URL(path, base), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new AppError('Сервис проверки ЭЦП (NCANode) недоступен. Подпись не принята. Обратитесь к администратору.');
  }
  if (!res.ok) throw new AppError('Сервис проверки ЭЦП отклонил подпись.');
  return (await res.json()) as T;
}

export function readVerification(response: NcaVerify): Omit<VerifiedSignature, 'data'> {
  if (response.valid !== true) {
    // Причину NCANode сообщает у подписанта; без неё пользователь не поймёт, что делать.
    const reason = response.signers?.[0]?.subIndication;
    if (reason === 'CERT_REVOKED') throw new AppError('Сертификат ЭЦП отозван.');
    if (reason === 'REVOCATION_DATA_MISSING') throw new AppError('Не удалось проверить отзыв сертификата: сервер НУЦ РК не ответил. Повторите позже.');
    if (reason === 'CHAIN_INCOMPLETE') throw new AppError('Сертификат выдан не НУЦ РК или нет корневых сертификатов для проверки.');
    throw new AppError('Подпись ЭЦП недействительна.');
  }
  if (response.signers?.length !== 1) throw new AppError('Ожидается ровно одна подпись.');
  const cert = response.signers[0].certificates?.find((c) => c.subject?.iin);
  if (!cert?.subject?.iin) throw new AppError('В сертификате нет ИИН. Нужен ключ НУЦ РК.');
  if (cert.valid !== true) throw new AppError('Сертификат ЭЦП недействителен или просрочен.');
  if (!cert.revocations?.length) throw new AppError('Не удалось проверить, не отозван ли сертификат.');
  if (cert.revocations.some((r) => r.revoked !== false)) throw new AppError('Сертификат ЭЦП отозван.');
  const strip = (v: string | undefined) => v?.replace(/^(IIN|BIN)/, '') ?? '';
  return {
    iin: strip(cert.subject.iin),
    bin: strip(cert.subject.bin) || null,
    fullName: [cert.subject.commonName, cert.subject.lastName].filter(Boolean).join(' '),
    organization: cert.subject.organization ?? '',
    keyUsage: cert.keyUsage ?? 'UNKNOWN',
    keyUser: cert.keyUser ?? [],
  };
}

export async function verifyCms(cms: string, expected: Buffer): Promise<VerifiedSignature> {
  if (!cms || cms.length > 200_000) throw new AppError('Пустая или слишком большая подпись.');
  const clean = cms.replace(/-----[^-]+-----|\s/g, '');
  const result = await call<NcaVerify>('/cms/verify', { cms: clean, revocationCheck: ['OCSP'] });
  const info = readVerification(result);
  const extracted = await call<{ data?: string }>('/cms/extract', { cms: clean });
  const data = Buffer.from(extracted.data ?? '', 'base64');
  if (!data.equals(expected)) throw new AppError('Подписано не то содержимое. Обновите страницу и подпишите заново.');
  return { ...info, data };
}

/**
 * Соответствует ли сертификат тому, кто подписывает: человеку, организации и полномочиям.
 * За юрлицо договор и акт подписывает первый руководитель или лицо с правом подписи;
 * эксперты надзора подписывают как сотрудники своей организации.
 */
export function assertSigner(
  v: Pick<VerifiedSignature, 'iin' | 'bin' | 'keyUsage' | 'keyUser'>,
  expected: { iin: string; partyKind: 'LEGAL' | 'INDIVIDUAL'; partyBin: string; needsAuthority: boolean },
): void {
  if (v.iin !== expected.iin) throw new AppError('ИИН в сертификате не совпадает с вашим.');
  if (expected.partyKind === 'LEGAL' && v.bin !== expected.partyBin) {
    throw new AppError('Подписать нужно ключом юридического лица с БИН вашей организации.');
  }
  if (expected.partyKind === 'INDIVIDUAL' && v.bin) throw new AppError('Подпишите личным ключом физического лица, а не ключом организации.');
  if (v.keyUsage === 'AUTH') throw new AppError('Для документов нужен ключ для подписи, а не ключ авторизации.');
  if (expected.partyKind === 'LEGAL' && expected.needsAuthority && !v.keyUser.some((k) => k === 'CEO' || k === 'CAN_SIGN')) {
    throw new AppError('За организацию подписывает первый руководитель или сотрудник с правом подписи.');
  }
}
