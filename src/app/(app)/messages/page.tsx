import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Chat } from '@/components/chat';
import { PageHead } from '@/components/ui';
import { chatContracts, listConversations } from '@/lib/services/chat';
import { requireCtx } from '@/lib/session';

export const metadata: Metadata = { title: 'Сообщения' };

export default async function MessagesPage() {
  const ctx = await requireCtx();
  if (ctx.role === 'SUPPORT') redirect('/support');
  const [conversations, contracts] = await Promise.all([listConversations(ctx, 'CONTRACT'), chatContracts(ctx)]);
  return (
    <>
      <PageHead title="Сообщения" subtitle="Переписка заказчика и исполнителя по договорам" />
      <Chat kind="CONTRACT" initial={conversations} initialContracts={contracts} />
    </>
  );
}
