import { requireCtx } from '@/lib/session';
import { registry } from '@/lib/services/parties';
import { Empty, PageHead, Table } from './ui';

export async function RegistryPage({ type, title, search }: { type: 'customers' | 'executors'; title: string; search: string }) {
  const ctx = await requireCtx();
  const rows = await registry(ctx, type, search);
  return (
    <>
      <PageHead title={title} subtitle={`Реестр зарегистрированных в системе. Найдено: ${rows.length}.`} />
      <form className="card flex flex-wrap items-end gap-2 !p-3" role="search">
        <label className="label min-w-56 flex-1">
          Поиск по названию или ИИН/БИН
          <input type="search" name="q" defaultValue={search} className="input" autoComplete="off" />
        </label>
        <button className="btn btn-soft">Найти</button>
      </form>
      {rows.length === 0 ? (
        <Empty>Ничего не найдено.</Empty>
      ) : (
        <Table
          head={['Наименование', 'ИИН/БИН', 'Тип', 'Адрес и контакты', 'Договоров', 'В работе']}
          numeric={[4, 5]}
          rows={rows.map((r) => [
            <b key="n">{r.name}</b>,
            <span key="b" className="tabular-nums">{r.binIin}</span>,
            r.kind === 'LEGAL' ? 'Юрлицо' : 'Физлицо',
            <span key="a" className="muted text-sm break-words">{[r.address, r.phone, r.email].filter(Boolean).join(' · ') || '—'}</span>,
            r.contracts,
            r.activeContracts,
          ])}
        />
      )}
    </>
  );
}
