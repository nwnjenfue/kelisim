'use client';

import { Plus, X } from 'lucide-react';
import { useRef, useState } from 'react';

export function PositionsEditor() {
  const next = useRef(1);
  const [rows, setRows] = useState<number[]>([0]);
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-bold">Позиции лота</legend>
      {rows.map((id, i) => (
        <div key={id} className="card-soft grid gap-2 sm:grid-cols-[1fr_6rem_8rem_10rem_auto] sm:items-end">
          <label className="label">Наименование работы<input name="p_name" className="input" required /></label>
          <label className="label">Ед. изм.<input name="p_unit" className="input" placeholder="м², шт…" required /></label>
          <label className="label">Количество<input name="p_qty" className="input" inputMode="decimal" required /></label>
          <label className="label">Цена за ед., ₸<input name="p_price" className="input" inputMode="decimal" required /></label>
          <button
            type="button"
            className="btn btn-ghost !px-3"
            aria-label={`Удалить позицию ${i + 1}`}
            disabled={rows.length === 1}
            onClick={() => setRows(rows.filter((r) => r !== id))}
          >
            <X size={16} aria-hidden />
          </button>
        </div>
      ))}
      <div>
        <button type="button" className="btn btn-soft" onClick={() => setRows([...rows, next.current++])}>
          <Plus size={16} aria-hidden /> Добавить позицию
        </button>
      </div>
    </fieldset>
  );
}
