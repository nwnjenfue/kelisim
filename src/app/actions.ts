'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect, unstable_rethrow } from 'next/navigation';
import type { FormState } from '@/components/action-form';
import { db } from '@/lib/db/client';
import { AppError } from '@/lib/domain/errors';
import { parseMoney, parseQty } from '@/lib/domain/money';
import type { Role } from '@/lib/domain/roles';
import type { ContractKind, ProcurementMethod } from '@/lib/domain/rules';
import { testSigningAllowed } from '@/lib/eds/mode';
import { allow, isLocalHost } from '@/lib/rate-limit';
import { currentCtx, endSession, requireCtx, startSession } from '@/lib/session';
import * as acts from '@/lib/services/acts';
import * as amendments from '@/lib/services/amendments';
import * as auth from '@/lib/services/auth';
import * as contracts from '@/lib/services/contracts';
import type { Ctx } from '@/lib/services/context';
import * as documents from '@/lib/services/documents';
import * as lots from '@/lib/services/lots';
import * as parties from '@/lib/services/parties';
import * as payments from '@/lib/services/payments';
import * as signing from '@/lib/services/signing';
import * as works from '@/lib/services/works';

const str = (f: FormData, key: string) => String(f.get(key) ?? '').trim();
const list = (f: FormData, key: string) => f.getAll(key).map((v) => String(v).trim());
const on = (f: FormData, key: string) => f.get(key) === 'on';

function int(f: FormData, key: string): number {
  const n = Number(str(f, key));
  if (!Number.isInteger(n)) throw new AppError('Некорректное число.');
  return n;
}

function message(e: unknown): string {
  unstable_rethrow(e);
  if (e instanceof AppError) return e.message;
  console.error(e);
  return 'Не удалось выполнить действие. Обновите страницу и попробуйте ещё раз.';
}

/** Общая обёртка: проверка входа, понятные ошибки, обновление страниц. */
function action(fn: (ctx: Ctx, f: FormData) => Promise<string | void>) {
  return async (_: FormState, f: FormData): Promise<FormState> => {
    try {
      const ctx = await requireCtx();
      const ok = await fn(ctx, f);
      revalidatePath('/', 'layout');
      return { ok: ok || 'Сохранено.' };
    } catch (e) {
      return { error: message(e) };
    }
  };
}

// ── Лоты и заявки ────────────────────────────────────────────────

export const createLotAction = action(async (ctx, f) => {
  const names = list(f, 'p_name');
  const units = list(f, 'p_unit');
  const qty = list(f, 'p_qty');
  const price = list(f, 'p_price');
  const positions = names
    .map((name, i) => ({ name, unit: units[i], qty: qty[i], price: price[i] }))
    .filter((p) => p.name || p.qty || p.price)
    .map((p) => ({ name: p.name, unit: p.unit, qty: parseQty(p.qty), price: parseMoney(p.price) }));
  const id = await lots.createLot(ctx, {
    title: str(f, 'title'),
    description: str(f, 'description'),
    kind: str(f, 'kind') as ContractKind,
    method: str(f, 'method') as ProcurementMethod,
    place: str(f, 'place'),
    advancePercent: int(f, 'advancePercent'),
    // Время в форме — по Казахстану (UTC+5).
    offersDeadline: new Date(`${str(f, 'offersDeadline')}:00+05:00`),
    executionDeadline: str(f, 'executionDeadline'),
    positions,
  });
  redirect(`/lots/${id}`);
});

export const publishLotAction = action(async (ctx, f) => {
  await lots.publishLot(ctx, int(f, 'lotId'));
  return 'Лот опубликован.';
});

export const cancelLotAction = action(async (ctx, f) => {
  await lots.cancelLot(ctx, int(f, 'lotId'));
  return 'Лот отменён.';
});

export const submitApplicationAction = action(async (ctx, f) => {
  const ids = list(f, 'position').map(Number);
  const values = list(f, 'price');
  await lots.submitApplication(ctx, int(f, 'lotId'), new Map(ids.map((id, i) => [id, parseMoney(values[i])])), str(f, 'comment'));
  return 'Заявка подана.';
});

export const withdrawApplicationAction = action(async (ctx, f) => {
  await lots.withdrawApplication(ctx, int(f, 'lotId'));
  return 'Заявка отозвана.';
});

export const awardLotAction = action(async (ctx, f) => {
  const contractId = await lots.awardLot(ctx, int(f, 'lotId'), {
    applicationId: f.get('applicationId') ? int(f, 'applicationId') : undefined,
    protocolNumber: str(f, 'protocolNumber'),
    reason: str(f, 'reason'),
  });
  redirect(`/contracts/${contractId}`);
});

// ── Договор ──────────────────────────────────────────────────────

export const updateDraftAction = action(async (ctx, f) => {
  await contracts.updateDraft(ctx, int(f, 'contractId'), {
    number: str(f, 'number'),
    validUntil: str(f, 'validUntil'),
    needsRegistration: on(f, 'needsRegistration'),
    warrantyMonths: int(f, 'warrantyMonths'),
    retentionPercent: int(f, 'retentionPercent'),
    techBin: str(f, 'techBin'),
    authorBin: str(f, 'authorBin'),
    budgetCode: str(f, 'budgetCode'),
    defectDays: int(f, 'defectDays'),
    suspensionDays: int(f, 'suspensionDays'),
    designer: str(f, 'designer'),
  });
});

export const registerTreasuryAction = action(async (ctx, f) => {
  await contracts.registerInTreasury(ctx, int(f, 'contractId'));
  return 'Договор вступил в силу.';
});

export const provideSecurityAction = action(async (ctx, f) => {
  await contracts.provideSecurity(ctx, int(f, 'securityId'), str(f, 'method'), str(f, 'docNumber'));
});

export const confirmSecurityAction = action(async (ctx, f) => {
  await contracts.confirmSecurity(ctx, int(f, 'securityId'));
});

export const returnSecurityAction = action(async (ctx, f) => {
  await contracts.returnSecurity(ctx, int(f, 'securityId'));
});

export const addSubcontractAction = action(async (ctx, f) => {
  await contracts.addSubcontract(ctx, int(f, 'contractId'), {
    name: str(f, 'name'),
    binIin: str(f, 'binIin'),
    amount: parseMoney(str(f, 'amount')),
    scope: str(f, 'scope'),
  });
});

export const commissionAction = action(async (ctx, f) => {
  await contracts.commissionObject(ctx, int(f, 'contractId'), str(f, 'date'));
});

export const terminateAction = action(async (ctx, f) => {
  await contracts.terminateContract(ctx, int(f, 'contractId'), str(f, 'ground'), str(f, 'note'));
  return 'Договор расторгнут.';
});

export const createAmendmentAction = action(async (ctx, f) => {
  const ids = list(f, 'item').map(Number);
  const qty = list(f, 'qty');
  const price = list(f, 'price');
  await amendments.createAmendment(ctx, int(f, 'contractId'), {
    ground: str(f, 'ground'),
    description: str(f, 'description'),
    newDeadline: str(f, 'newDeadline') || null,
    items: new Map(ids.map((id, i) => [id, { qty: parseQty(qty[i]), price: parseMoney(price[i]) }])),
  });
  return 'Соглашение подготовлено. Подпишите его.';
});

export const cancelAmendmentAction = action(async (ctx, f) => {
  await amendments.cancelAmendment(ctx, int(f, 'amendmentId'));
});

// ── Работы ───────────────────────────────────────────────────────

export const addStageAction = action(async (ctx, f) => {
  await works.addStage(ctx, int(f, 'contractId'), { name: str(f, 'name'), startDate: str(f, 'startDate'), endDate: str(f, 'endDate') });
});

export const finishStageAction = action(async (ctx, f) => {
  await works.finishStage(ctx, int(f, 'stageId'));
});

export const addProgressAction = action(async (ctx, f) => {
  await works.addProgress(ctx, int(f, 'contractId'), {
    itemId: int(f, 'itemId'),
    stageId: str(f, 'stageId') ? int(f, 'stageId') : null,
    qty: parseQty(str(f, 'qty')),
    workDate: str(f, 'workDate'),
    note: str(f, 'note'),
  });
  return 'Объём записан.';
});

export const reviewProgressAction = action(async (ctx, f) => {
  await works.reviewProgress(ctx, int(f, 'progressId'), str(f, 'decision') === 'accept', str(f, 'note'));
});

// ── Акты и оплата ────────────────────────────────────────────────

export const createActAction = action(async (ctx, f) => {
  const ids = list(f, 'item').map(Number);
  const qty = list(f, 'qty');
  const quantities = new Map<number, bigint>();
  ids.forEach((id, i) => {
    if (qty[i]) quantities.set(id, parseQty(qty[i]));
  });
  const actId = await acts.createAct(ctx, int(f, 'contractId'), {
    periodFrom: str(f, 'periodFrom'),
    periodTo: str(f, 'periodTo'),
    externalNumber: str(f, 'externalNumber'),
    quantities,
  });
  redirect(`/acts/${actId}`);
});

export const cancelActAction = action(async (ctx, f) => {
  await acts.cancelAct(ctx, int(f, 'actId'));
  return 'Черновик отменён.';
});

export const setPenaltyAction = action(async (ctx, f) => {
  await acts.setPenalty(ctx, int(f, 'actId'), parseMoney(str(f, 'penalty')));
});

export const extendActAction = action(async (ctx, f) => {
  await acts.extendReview(ctx, int(f, 'actId'), str(f, 'reason'));
});

export const rejectActAction = action(async (ctx, f) => {
  await acts.rejectAct(ctx, int(f, 'actId'), str(f, 'reason'));
  return 'Отказ направлен исполнителю.';
});

export const setInvoiceAction = action(async (ctx, f) => {
  await acts.setInvoice(ctx, int(f, 'actId'), str(f, 'esfNumber'), str(f, 'esfDate'));
});

export const recordPaymentAction = action(async (ctx, f) => {
  await payments.recordPayment(ctx, int(f, 'paymentId'), {
    amount: parseMoney(str(f, 'amount')),
    paidOn: str(f, 'paidOn'),
    docNumber: str(f, 'docNumber'),
  });
});

// ── Документы ────────────────────────────────────────────────────

export const uploadAction = action(async (ctx, f) => {
  const file = f.get('file');
  if (!(file instanceof File) || !file.size) throw new AppError('Выберите файл.');
  if (file.size > documents.MAX_FILE_BYTES) throw new AppError('Размер файла: до 10 МБ.');
  await documents.upload(
    ctx,
    str(f, 'scope') as documents.Scope,
    int(f, 'entityId'),
    str(f, 'typeId') ? int(f, 'typeId') : null,
    file.name,
    Buffer.from(await file.arrayBuffer()),
  );
  return 'Файл загружен.';
});

export const setAttachmentTypeAction = action(async (ctx, f) => {
  await documents.setAttachmentType(ctx, int(f, 'attachmentId'), int(f, 'typeId'));
  return 'Тип указан.';
});

export const removeAttachmentAction = action(async (ctx, f) => {
  await documents.removeAttachment(ctx, int(f, 'attachmentId'));
});

export const addDocumentTypeAction = action(async (ctx, f) => {
  await documents.addDocumentType(ctx, {
    title: str(f, 'title'),
    scope: str(f, 'scope') as documents.Scope,
    kind: str(f, 'kind') || null,
    required: on(f, 'required'),
    uploader: str(f, 'uploader') as 'ANY' | 'CUSTOMER' | 'EXECUTOR',
  });
  return 'Тип документа добавлен.';
});

export const disableDocumentTypeAction = action(async (ctx, f) => {
  await documents.disableDocumentType(ctx, int(f, 'typeId'));
});

// ── Организация ──────────────────────────────────────────────────

export const updatePartyAction = action(async (ctx, f) => {
  await parties.updateParty(ctx, {
    name: str(f, 'name'),
    address: str(f, 'address'),
    phone: str(f, 'phone'),
    email: str(f, 'email'),
    iik: str(f, 'iik'),
    bik: str(f, 'bik'),
    bankName: str(f, 'bankName'),
    vatPayer: on(f, 'vatPayer'),
    signatoryName: str(f, 'signatoryName'),
    signatoryPosition: str(f, 'signatoryPosition'),
    signatoryBasis: str(f, 'signatoryBasis'),
    region: str(f, 'region'),
    asCustomer: on(f, 'asCustomer'),
    asExecutor: on(f, 'asExecutor'),
  });
});

export const saveMemberAction = action(async (ctx, f) => {
  await parties.saveMember(ctx, {
    iin: str(f, 'iin'),
    fullName: str(f, 'fullName'),
    role: str(f, 'role') as Role,
    active: on(f, 'active'),
  });
});

// ── Подписание ───────────────────────────────────────────────────

export async function signingPayloadAction(entity: signing.SignEntity, id: number) {
  try {
    return await signing.signingPayload(await requireCtx(), entity, id);
  } catch (e) {
    return { error: message(e) };
  }
}

export async function signAction(entity: signing.SignEntity, id: number, proof: signing.Proof): Promise<FormState> {
  try {
    await signing.sign(await requireCtx(), entity, id, proof);
    revalidatePath('/', 'layout');
    return { ok: 'Подписано.' };
  } catch (e) {
    return { error: message(e) };
  }
}

// ── Вход и регистрация ───────────────────────────────────────────

/** Не более 20 попыток в минуту с одного адреса на действия без входа. */
async function throttle(what: string) {
  const h = await headers();
  const address = h.get('x-forwarded-for')?.split(',')[0].trim() ?? 'local';
  if (!allow(`${what}:${address}`, 20, 60_000)) throw new AppError('Слишком много попыток. Подождите минуту и повторите.');
}

async function requireTestMode() {
  const host = (await headers()).get('host');
  if (!testSigningAllowed() || !isLocalHost(host)) throw new AppError('Тестовый режим доступен только на этом компьютере при разработке.');
}

export async function challengeAction() {
  await throttle('challenge');
  return auth.newChallenge(db());
}

export async function edsLoginAction(nonce: string, cms: string): Promise<FormState> {
  try {
    await throttle('login');
    const identity = await auth.identify(db(), nonce, cms);
    const m = await auth.membershipForCertificate(db(), identity.iin, identity.bin);
    await startSession(m.userId, m.partyId, 'EDS');
  } catch (e) {
    return { error: message(e) };
  }
  redirect('/');
}

export async function edsRegisterAction(nonce: string, cms: string, roles: { asCustomer: boolean; asExecutor: boolean }): Promise<FormState> {
  try {
    await throttle('register');
    const identity = await auth.identify(db(), nonce, cms);
    const created = await auth.registerWithCertificate(db(), identity, roles);
    await startSession(created.userId, created.partyId, 'EDS');
  } catch (e) {
    return { error: message(e) };
  }
  redirect('/settings');
}

export async function testLoginAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await requireTestMode();
    await throttle('test-login');
    const [iin, partyId] = str(f, 'account').split(':');
    const found = (await auth.membershipsByIin(db(), iin)).find((m) => m.partyId === Number(partyId));
    if (!found) throw new AppError('Выберите пользователя.');
    await startSession(found.userId, found.partyId, 'TEST');
  } catch (e) {
    return { error: message(e) };
  }
  redirect('/');
}

export async function testRegisterAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await requireTestMode();
    await throttle('test-register');
    const legal = str(f, 'kind') === 'LEGAL';
    const iin = str(f, 'iin');
    const created = await parties.register(
      db(),
      {
        kind: legal ? 'LEGAL' : 'INDIVIDUAL',
        binIin: legal ? str(f, 'bin') : iin,
        name: legal ? str(f, 'name') : str(f, 'fullName'),
        asCustomer: on(f, 'asCustomer'),
        asExecutor: on(f, 'asExecutor'),
      },
      { iin, fullName: str(f, 'fullName') },
    );
    await startSession(created.userId, created.partyId, 'TEST');
  } catch (e) {
    return { error: message(e) };
  }
  redirect('/settings');
}

export async function switchPartyAction(f: FormData) {
  const ctx = await currentCtx();
  if (!ctx) redirect('/login');
  const found = (await auth.membershipsByIin(ctx.sql, ctx.iin)).find((m) => m.partyId === Number(f.get('partyId')));
  // Вход по ЭЦП привязан к сертификату конкретной организации: для другой нужен новый вход.
  if (found && ctx.authMethod === 'TEST') {
    await endSession();
    await startSession(found.userId, found.partyId, 'TEST');
  }
  redirect('/');
}

export async function logoutAction() {
  await endSession();
  redirect('/login');
}
