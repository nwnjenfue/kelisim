'use client';

import { Building2, CalendarClock, ClipboardCheck, FileSignature, HardHat, LayoutDashboard, LifeBuoy, MessageCircle, Package, Settings, Wallet } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';

const LINKS = [
  { href: '/', label: 'Обзор', icon: LayoutDashboard },
  { href: '/lots', label: 'Лоты и заявки', icon: Package },
  { href: '/contracts', label: 'Договоры', icon: FileSignature },
  { href: '/acts', label: 'Акты (АВР)', icon: ClipboardCheck },
  { href: '/finance', label: 'Финансы', icon: Wallet },
  { href: '/calendar', label: 'Сроки', icon: CalendarClock },
  { href: '/messages', label: 'Сообщения', icon: MessageCircle },
  { href: '/support', label: 'Техподдержка', icon: LifeBuoy },
  { href: '/customers', label: 'Заказчики', icon: Building2 },
  { href: '/executors', label: 'Исполнители', icon: HardHat },
  { href: '/settings', label: 'Организация', icon: Settings },
];

export function Nav({ supportOnly = false }: { supportOnly?: boolean }) {
  const path = usePathname();
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const nav = ref.current;
    const active = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    // Прокручиваем только саму ленту меню, а не страницу.
    if (nav && active) nav.scrollLeft = active.offsetLeft - nav.offsetLeft - 8;
  }, [path]);

  return (
    <nav ref={ref} aria-label="Основное меню" className="no-scrollbar flex gap-1 overflow-x-auto overscroll-x-contain sm:flex-wrap sm:overflow-visible lg:flex-col lg:flex-nowrap">
      {LINKS.filter(({ href }) => !supportOnly || href === '/support').map(({ href, label, icon: Icon }) => {
        const active = href === '/' ? path === '/' : path.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? 'page' : undefined}
            className={`flex items-center gap-3 rounded-full px-4 py-2.5 text-sm font-semibold whitespace-nowrap ${
              active ? 'bg-[var(--brand-soft)] text-[var(--brand-strong)]' : 'muted hover:bg-[var(--surface-2)]'
            }`}
          >
            <Icon size={18} aria-hidden />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
