'use client';

import { TriangleAlert } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';

/** Скруглённое окно подтверждения на нативном <dialog>: фокус и Escape работают сами. */
export function ConfirmDialog({
  open,
  message,
  action,
  danger = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  message: string;
  action: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog ref={ref} className="dialog" aria-labelledby={title} onClose={() => open && onCancel()}>
      <div className="flex items-start gap-3">
        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${danger ? 'bg-[var(--bad-soft)] text-[var(--bad)]' : 'bg-[var(--brand-soft)] text-[var(--brand-strong)]'}`}>
          <TriangleAlert size={20} aria-hidden />
        </span>
        <p id={title} className="pt-2 text-base font-semibold break-words">{message}</p>
      </div>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>Отмена</button>
        <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={onConfirm}>{action}</button>
      </div>
    </dialog>
  );
}
