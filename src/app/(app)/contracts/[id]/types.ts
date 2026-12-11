import type { Contract, Side } from '@/lib/services/contracts';
import type { Ctx } from '@/lib/services/context';
import type { Party } from '@/lib/services/parties';

export interface TabProps {
  ctx: Ctx;
  contract: Contract;
  side: Side;
  customer: Party;
  executor: Party;
}
