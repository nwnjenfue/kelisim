import type { Metadata } from 'next';
import { Chat } from '@/components/chat';
import { PageHead } from '@/components/ui';
import { listConversations } from '@/lib/services/chat';
import { requireCtx } from '@/lib/session';

export const metadata: Metadata = { title: 'Техподдержка' };

export default async function SupportPage() {
  const ctx = await requireCtx();
  const agent = ctx.role === 'SUPPORT';
  const conversations = await listConversations(ctx, 'SUPPORT');
  return (
    <>
      <PageHead title="Техподдержка" subtitle={agent ? 'Обращения пользователей' : 'Опишите проблему, оператор ответит в этом обращении'} />
      <Chat kind="SUPPORT" agent={agent} initial={conversations} initialContracts={[]} />
    </>
  );
}
