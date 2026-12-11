/** Сбор данных для документов с проверкой доступа. */
import { actLines, actSettlement, loadAct } from '../services/acts';
import { loadAmendment } from '../services/amendments';
import { loadContract } from '../services/contracts';
import { fail, type Ctx } from '../services/context';
import { getParty } from '../services/parties';
import { listSignatures } from '../services/signing';
import { actDoc, type ActDocData } from './act';
import { amendmentDoc } from './amendment';
import { contractDoc, type ContractDocData } from './contract';
import type { Doc } from './model';

export async function contractData(ctx: Ctx, id: number): Promise<ContractDocData> {
  const { contract } = await loadContract(ctx.sql, ctx, id);
  const [[lot], customer, executor, items, signatures] = await Promise.all([
    ctx.sql<{ protocolNumber: string; protocolDate: string | null; description: string }[]>`
      SELECT protocol_number, protocol_date, description FROM lots WHERE id = ${contract.lotId}`,
    getParty(ctx.sql, contract.customerId),
    getParty(ctx.sql, contract.executorId),
    ctx.sql<{ name: string; unit: string; qty: bigint; price: bigint }[]>`
      SELECT name, unit, qty, price FROM contract_items WHERE contract_id = ${id} ORDER BY id`,
    listSignatures(ctx.sql, 'contract', id),
  ]);
  return { contract, customer, executor, items, signatures, ...lot };
}

export async function actData(ctx: Ctx, id: number): Promise<ActDocData> {
  const { act, contract } = await loadAct(ctx.sql, ctx, id);
  const settled = () =>
    act.status === 'SIGNED'
      ? { advanceOffset: act.advanceOffset, retention: act.retention, penalty: act.penalty, payable: act.payable }
      : act.status === 'REJECTED' || act.status === 'CANCELLED'
        ? { advanceOffset: 0n, retention: 0n, penalty: 0n, payable: 0n }
        : actSettlement(ctx.sql, contract, act);
  const [[totals], settlement, files, customer, executor, lines, amendments, signatures] = await Promise.all([
    ctx.sql<{ advance: bigint; paid: bigint; acted: bigint }[]>`
      SELECT
        COALESCE((SELECT sum(paid) FROM payments WHERE contract_id = ${contract.id} AND kind = 'ADVANCE'), 0)::bigint AS advance,
        COALESCE((SELECT sum(paid) FROM payments WHERE contract_id = ${contract.id}), 0)::bigint AS paid,
        COALESCE((SELECT sum(amount) FROM acts WHERE contract_id = ${contract.id} AND status = 'SIGNED' AND number < ${act.number}), 0)::bigint AS acted`,
    settled(),
    ctx.sql<{ filename: string }[]>`SELECT filename FROM attachments WHERE scope = 'ACT' AND entity_id = ${id} ORDER BY id`,
    getParty(ctx.sql, contract.customerId),
    getParty(ctx.sql, contract.executorId),
    actLines(ctx.sql, id),
    ctx.sql<{ number: number; appliedOn: string | null }[]>`
      SELECT number, applied_on FROM amendments WHERE contract_id = ${contract.id} AND status = 'APPLIED' ORDER BY number`,
    listSignatures(ctx.sql, 'act', id),
  ]);
  return {
    act, contract, customer, executor, lines, settlement, amendments, signatures,
    advancePaid: totals.advance,
    paidTotal: totals.paid,
    previouslyActed: totals.acted,
    attachments: files.map((f) => f.filename),
  };
}

export async function buildDocument(ctx: Ctx, type: string, id: number): Promise<Doc> {
  if (type === 'contract') return contractDoc(await contractData(ctx, id));
  if (type === 'act') return actDoc(await actData(ctx, id));
  if (type === 'amendment') {
    const { amendment, contract } = await loadAmendment(ctx.sql, ctx, id);
    return amendmentDoc({
      amendment,
      contract,
      customer: await getParty(ctx.sql, contract.customerId),
      executor: await getParty(ctx.sql, contract.executorId),
      signatures: await listSignatures(ctx.sql, 'amendment', id),
    });
  }
  fail('Неизвестный тип документа.');
}
