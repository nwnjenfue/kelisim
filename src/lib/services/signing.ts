import { createHash } from 'node:crypto';
import { testSigningAllowed } from '../eds/mode';
import { assertSigner, verifyCms } from '../eds/verify';
import { addCalendarTerm, addWorkingDays, formatDate } from '../domain/calendar';
import { tenge } from '../domain/money';
import { RULES } from '../domain/rules';
import { assertTransition } from '../domain/status';
import { actLines, actSettlement, loadAct, missingActDocuments } from './acts';
import { applyAmendment, loadAmendment } from './amendments';
import { activateContract, completeIfDone, loadContract, signingBlockers, SIDE_LABEL, type Contract, type Side } from './contracts';
import { audit, fail, loadCalendar, require_, today, tx, type Ctx, type Tx } from './context';
import { getParty } from './parties';

export type SignEntity = 'contract' | 'act' | 'amendment';
export type Proof = { method: 'EDS'; cms: string } | { method: 'TEST'; hash: string };

export interface SignatureRow {
  side: Side;
  signerName: string;
  signerIin: string;
  method: 'EDS' | 'TEST';
  contentHash: string;
  signedAt: Date;
}

export const listSignatures = (t: Tx | Ctx['sql'], entity: SignEntity, id: number) =>
  t<SignatureRow[]>`SELECT side, signer_name, signer_iin, method, content_hash, signed_at
    FROM signatures WHERE entity = ${entity} AND entity_id = ${id} ORDER BY signed_at, id`;

/** Однозначное представление документа: ключи отсортированы, числа bigint записаны строками. */
export function canonical(value: unknown): string {
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

async function partyStamp(t: Tx, id: number) {
  const p = await getParty(t, id);
  return { binIin: p.binIin, name: p.name, address: p.address, iik: p.iik, bik: p.bik };
}

async function contractContent(t: Tx, c: Contract) {
  const items = await t`SELECT name, unit, qty, price FROM contract_items WHERE contract_id = ${c.id} ORDER BY id`;
  const supervisor = async (id: number | null) => (id ? (await getParty(t, id)).binIin : null);
  return {
    document: 'Договор о государственных закупках',
    id: c.id,
    number: c.number,
    date: c.contractDate,
    kind: c.kind,
    subject: c.subject,
    place: c.place,
    customer: await partyStamp(t, c.customerId),
    executor: await partyStamp(t, c.executorId),
    total: c.total,
    vatRate: c.vatRate,
    advancePercent: c.advancePercent,
    retentionPercent: c.retentionPercent,
    executionDeadline: c.executionDeadline,
    validUntil: c.validUntil,
    warrantyMonths: c.warrantyMonths,
    needsRegistration: c.needsRegistration,
    terms: { ...c.terms },
    techSupervisor: await supervisor(c.techSupervisorId),
    authorSupervisor: await supervisor(c.authorSupervisorId),
    items: items.map((i) => ({ ...i })),
  };
}

interface Prepared {
  side: Side;
  content: string;
  contractId: number;
  apply: () => Promise<void>;
}

/**
 * Проверяет, может ли текущий пользователь подписать документ именно сейчас,
 * и готовит подписываемое содержимое вместе с действием после подписи.
 */
async function prepare(t: Tx, ctx: Ctx, entity: SignEntity, id: number): Promise<Prepared> {
  if (entity === 'contract') {
    require_(ctx, 'contract.sign');
    const { contract, side } = await loadContract(t, ctx, id, true);
    const content = canonical(await contractContent(t, contract));
    if (side === 'CUSTOMER' && contract.status === 'DRAFT') {
      const blockers = await signingBlockers(t, contract);
      if (blockers.length) fail(blockers.join(' '));
      return {
        side, content, contractId: id,
        apply: async () => {
          assertTransition('contract', contract.status, 'AWAITING_EXECUTOR');
          const cal = await loadCalendar(t);
          await t`UPDATE contracts SET status = 'AWAITING_EXECUTOR', sent_on = ${today(ctx)} WHERE id = ${id}`;
          await audit(t, ctx, `Договор подписан заказчиком. Исполнителю подписать до ${formatDate(addWorkingDays(today(ctx), RULES.executorSignWorkingDays, cal))}`, { contractId: id });
        },
      };
    }
    if (side === 'EXECUTOR' && contract.status === 'AWAITING_EXECUTOR') {
      const [first] = await t<{ contentHash: string }[]>`SELECT content_hash FROM signatures WHERE entity = 'contract' AND entity_id = ${id} AND side = 'CUSTOMER'`;
      if (first?.contentHash !== sha256(content)) fail('Реквизиты или условия изменились после подписи заказчика. Свяжитесь с заказчиком.');
      return {
        side, content, contractId: id,
        apply: async () => {
          await audit(t, ctx, 'Договор подписан исполнителем', { contractId: id });
          if (contract.needsRegistration) {
            await t`UPDATE contracts SET status = 'AWAITING_REGISTRATION' WHERE id = ${id}`;
          } else {
            await activateContract(t, ctx, contract);
          }
        },
      };
    }
    fail('Сейчас ваша подпись по договору не требуется.');
  }

  if (entity === 'act') {
    const { act, contract, side } = await loadAct(t, ctx, id, true);
    if (contract.status !== 'ACTIVE') fail('Договор не в работе.');
    const lines = await actLines(t, id);
    const base = {
      document: 'Акт выполненных работ',
      id: act.id,
      number: act.number,
      contract: { id: contract.id, number: contract.number, date: contract.contractDate },
      periodFrom: act.periodFrom,
      periodTo: act.periodTo,
      externalNumber: act.externalNumber,
      amount: act.amount,
      lines: lines.map((l) => ({ name: l.name, unit: l.unit, qty: l.qty, price: l.price, amount: l.amount })),
    };

    if ((side === 'TECH' || side === 'AUTHOR') && act.status === 'DRAFT') {
      require_(ctx, 'progress.review');
      return {
        side, content: canonical(base), contractId: contract.id,
        apply: () => audit(t, ctx, `Акт № ${act.number} подтверждён: ${SIDE_LABEL[side]}`, { contractId: contract.id }),
      };
    }

    if (side === 'EXECUTOR' && act.status === 'DRAFT') {
      require_(ctx, 'act.sign');
      const missing = await missingActDocuments(t, contract, id);
      if (missing.length) fail(`Приложите обязательные документы: ${missing.join('; ')}.`);
      const signed = await listSignatures(t, 'act', id);
      for (const [required, who] of [[contract.techSupervisorId, 'TECH'], [contract.authorSupervisorId, 'AUTHOR']] as const) {
        if (contract.kind === 'SMR' && required && !signed.some((s) => s.side === who)) {
          fail(`Сначала акт должен подписать: ${SIDE_LABEL[who]}.`);
        }
      }
      return {
        side, content: canonical(base), contractId: contract.id,
        apply: async () => {
          assertTransition('act', act.status, 'SENT');
          const cal = await loadCalendar(t);
          const deadline = addWorkingDays(today(ctx), RULES.actReviewWorkingDays, cal);
          await t`UPDATE acts SET status = 'SENT', sent_on = ${today(ctx)}, review_deadline = ${deadline} WHERE id = ${id}`;
          await audit(t, ctx, `Акт № ${act.number} подписан и направлен заказчику. Рассмотреть до ${formatDate(deadline)}`, { contractId: contract.id });
        },
      };
    }

    if (side === 'CUSTOMER' && (act.status === 'SENT' || act.status === 'EXTENDED')) {
      require_(ctx, 'act.sign');
      const s = await actSettlement(t, contract, act);
      const content = canonical({ ...base, sentOn: act.sentOn, advanceOffset: s.advanceOffset, retention: s.retention, penalty: s.penalty, payable: s.payable });
      return {
        side, content, contractId: contract.id,
        apply: async () => {
          assertTransition('act', act.status, 'SIGNED');
          const cal = await loadCalendar(t);
          const signedOn = today(ctx);
          await t`UPDATE acts SET status = 'SIGNED', signed_on = ${signedOn}, signed_at = ${ctx.now()},
            advance_offset = ${s.advanceOffset}, retention = ${s.retention}, payable = ${s.payable} WHERE id = ${id}`;
          if (s.payable > 0n) {
            await t`INSERT INTO payments (contract_id, act_id, kind, amount, due_date)
              VALUES (${contract.id}, ${id}, 'ACT', ${s.payable}, ${addCalendarTerm(signedOn, RULES.paymentCalendarDays, cal)})`;
          }
          // Невыплаченный к приёмке аванс больше не платится: иначе получилась бы переплата сверх актов.
          await t`DELETE FROM payments WHERE contract_id = ${contract.id} AND kind = 'ADVANCE' AND paid = 0`;
          await t`UPDATE payments SET amount = paid, paid_on = COALESCE(paid_on, ${signedOn})
            WHERE contract_id = ${contract.id} AND kind = 'ADVANCE' AND paid < amount`;
          await audit(t, ctx, `Акт № ${act.number} подписан заказчиком. К перечислению ${tenge(s.payable)}`, { contractId: contract.id });
          await completeIfDone(t, ctx, contract.id);
        },
      };
    }
    fail('Сейчас ваша подпись по акту не требуется.');
  }

  require_(ctx, 'contract.sign');
  const { amendment, contract, side } = await loadAmendment(t, ctx, id);
  const content = canonical({
    document: 'Дополнительное соглашение',
    id: amendment.id,
    number: amendment.number,
    contract: { id: contract.id, number: contract.number, date: contract.contractDate },
    ground: amendment.ground,
    description: amendment.description,
    oldTotal: amendment.oldTotal,
    newTotal: amendment.newTotal,
    oldDeadline: amendment.oldDeadline,
    newDeadline: amendment.newDeadline,
    changes: amendment.changes,
  });
  const customerTurn = side === 'CUSTOMER' && amendment.status === 'AWAITING_CUSTOMER';
  const executorTurn = side === 'EXECUTOR' && amendment.status === 'AWAITING_EXECUTOR';
  if (!customerTurn && !executorTurn) fail('Сейчас ваша подпись по соглашению не требуется.');
  return {
    side: side!, content, contractId: contract.id,
    apply: async () => {
      if (customerTurn) {
        await t`UPDATE amendments SET status = 'AWAITING_EXECUTOR' WHERE id = ${id}`;
        await audit(t, ctx, `Соглашение № ${amendment.number} подписано заказчиком`, { contractId: contract.id });
      } else {
        await applyAmendment(t, ctx, amendment, contract);
      }
    },
  };
}

/** Что именно будет подписано (для браузера). */
export async function signingPayload(ctx: Ctx, entity: SignEntity, id: number) {
  return tx(ctx, async (t) => {
    const p = await prepare(t, ctx, entity, id);
    return { content: Buffer.from(p.content, 'utf8').toString('base64'), hash: sha256(p.content) };
  });
}

export async function sign(ctx: Ctx, entity: SignEntity, id: number, proof: Proof): Promise<void> {
  await tx(ctx, async (t) => {
    const p = await prepare(t, ctx, entity, id);
    const hash = sha256(p.content);
    let signerName = ctx.userName;

    if (proof.method === 'EDS') {
      const v = await verifyCms(proof.cms, Buffer.from(p.content, 'utf8'));
      const party = await getParty(t, ctx.partyId);
      assertSigner(v, {
        iin: ctx.iin,
        partyKind: party.kind,
        partyBin: party.binIin,
        needsAuthority: p.side === 'CUSTOMER' || p.side === 'EXECUTOR',
      });
      signerName = v.fullName || ctx.userName;
    } else {
      if (!testSigningAllowed()) fail('Тестовая подпись отключена. Используйте ЭЦП.');
      if (proof.hash !== hash) fail('Документ изменился. Обновите страницу и проверьте его снова.');
    }

    await t`INSERT INTO signatures (entity, entity_id, side, user_id, party_id, method, content_hash, content, cms, signer_name, signer_iin, signed_at)
      VALUES (${entity}, ${id}, ${p.side}, ${ctx.userId}, ${ctx.partyId}, ${proof.method}, ${hash}, ${p.content},
              ${proof.method === 'EDS' ? proof.cms : null}, ${signerName}, ${ctx.iin}, ${ctx.now()})`;
    await p.apply();
  });
}
