import type { Metadata } from 'next';
import { RegistryPage } from '@/components/registry-page';

export const metadata: Metadata = { title: 'Исполнители' };

export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  return <RegistryPage type="executors" title="Исполнители" search={(await searchParams).q ?? ''} />;
}
