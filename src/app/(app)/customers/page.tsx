import type { Metadata } from 'next';
import { RegistryPage } from '@/components/registry-page';

export const metadata: Metadata = { title: 'Заказчики' };

export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  return <RegistryPage type="customers" title="Заказчики" search={(await searchParams).q ?? ''} />;
}
