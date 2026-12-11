import Link from 'next/link';
import type { ReactNode } from 'react';

export type Tone = 'default' | 'brand' | 'ok' | 'warn' | 'bad';

export function Badge({ tone = 'default', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`badge ${tone === 'default' ? '' : `badge-${tone}`}`}>{children}</span>;
}

const STATUS_TONE: Record<string, Tone> = {
  PUBLISHED: 'brand', AWARDED: 'ok', CANCELLED: 'default',
  SUBMITTED: 'brand', WON: 'ok', LOST: 'default', WITHDRAWN: 'default',
  AWAITING_EXECUTOR: 'warn', AWAITING_REGISTRATION: 'warn', ACTIVE: 'brand', COMPLETED: 'ok', TERMINATED: 'bad',
  SENT: 'warn', EXTENDED: 'warn', SIGNED: 'ok', REJECTED: 'bad', ACCEPTED: 'ok',
};

export function Status({ value, labels }: { value: string; labels: Record<string, string> }) {
  return <Badge tone={STATUS_TONE[value]}>{labels[value] ?? value}</Badge>;
}

export function PageHead({ title, subtitle, children }: { title: ReactNode; subtitle?: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-tight break-words">{title}</h1>
        {subtitle && <p className="muted mt-1 text-sm">{subtitle}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}

export function Section({ title, hint, actions, children, id }: { title: string; hint?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className="card" id={id}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-bold">{title}</h2>
          {hint && <p className="muted mt-0.5 text-sm">{hint}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="card-soft muted text-center text-sm">{children}</p>;
}

export function Table({ head, rows, numeric = [] }: { head: ReactNode[]; rows: ReactNode[][]; numeric?: number[] }) {
  const cls = (i: number) => (numeric.includes(i) ? 'num' : undefined);
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>{head.map((h, i) => <th key={i} scope="col" className={cls(i)}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r}>{row.map((c, i) => <td key={i} className={cls(i)}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="label">
      <span>{label}</span>
      {children}
      {hint && <span className="text-xs font-normal">{hint}</span>}
    </label>
  );
}

export function Facts({ items }: { items: [string, ReactNode][] }) {
  // Четыре карточки встают ровно по две или по четыре, без одинокой в ряду.
  const columns = items.length === 4 ? 'grid-cols-2 xl:grid-cols-4' : 'sm:grid-cols-2 lg:grid-cols-3';
  return (
    <dl className={`grid gap-3 ${columns}`}>
      {items.map(([k, v]) => (
        <div key={k} className="card-soft min-w-0">
          <dt className="muted text-xs font-semibold">{k}</dt>
          <dd className="mt-1 font-semibold break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Progress({ value, total }: { value: bigint; total: bigint }) {
  const pct = total > 0n ? Number((value * 1000n) / total) / 10 : 0;
  return (
    <div className="flex items-center gap-2">
      <div className="bar min-w-20 flex-1" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <i style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
      <span className="muted w-12 text-right text-xs tabular-nums">{pct.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%</span>
    </div>
  );
}

/** Этапы сквозного процесса: заявка → договор → работа → акт → оплата. */
export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  const done = current >= steps.length;
  return (
    <>
      <div className="card-soft !p-3 sm:hidden">
        <p className="mb-2 text-sm font-semibold">
          {done ? 'Все этапы пройдены' : `Этап ${current + 1} из ${steps.length}: ${steps[current]}`}
        </p>
        <div className="bar" aria-hidden>
          <i style={{ width: `${(Math.min(current, steps.length) / steps.length) * 100}%` }} />
        </div>
      </div>
      <ol className="hidden flex-wrap gap-2 sm:flex">
        {steps.map((s, i) => (
          <li
            key={s}
            aria-current={i === current ? 'step' : undefined}
            className={`badge ${i < current ? 'badge-ok' : i === current ? 'badge-brand' : ''} !px-3 !py-1.5`}
          >
            <span aria-hidden>{i < current ? '✓' : i + 1}</span> {s}
          </li>
        ))}
      </ol>
    </>
  );
}

export function Tabs({ base, current, tabs }: { base: string; current: string; tabs: [string, string][] }) {
  return (
    <nav aria-label="Разделы" className="flex flex-wrap gap-1 rounded-3xl border border-[var(--line)] bg-[var(--surface)] p-1">
      {tabs.map(([key, label]) => (
        <Link
          key={key}
          href={`${base}?tab=${key}`}
          aria-current={key === current ? 'page' : undefined}
          className={`rounded-full px-4 py-2 text-sm font-semibold whitespace-nowrap ${key === current ? 'bg-[var(--brand-soft)] text-[var(--brand-strong)]' : 'muted'}`}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
