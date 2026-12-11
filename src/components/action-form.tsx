'use client';

import { LoaderCircle } from 'lucide-react';
import { useActionState, useEffect, useRef, useState, type ReactNode } from 'react';
import { ConfirmDialog } from './confirm-dialog';

export type FormState = { error?: string; ok?: string } | null;
export type FormAction = (state: FormState, data: FormData) => Promise<FormState>;

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/** Форма с серверным действием: блокирует повторную отправку и показывает результат. */
export function ActionForm({
  action,
  children,
  submit,
  tone = 'primary',
  className = 'grid gap-3',
  hidden = {},
  confirm,
  reset = false,
  warnUnsaved = false,
}: {
  action: FormAction;
  children?: ReactNode;
  submit: string;
  tone?: 'primary' | 'soft' | 'ghost' | 'danger';
  className?: string;
  hidden?: Record<string, string | number>;
  confirm?: string;
  reset?: boolean;
  /** Предупредить при уходе со страницы с незаконченной длинной формой. */
  warnUnsaved?: boolean;
}) {
  const [state, run, pending] = useActionState(action, null);
  const [asking, setAsking] = useState(false);
  const [dirty, setDirty] = useState(false);
  const ref = useRef<HTMLFormElement>(null);
  const kept = useRef<FormData | null>(null);
  const confirmed = useRef(false);
  const errorRef = useRef<HTMLParagraphElement>(null);

  // React очищает форму после действия; при ошибке возвращаем введённое.
  useEffect(() => {
    const form = ref.current;
    const data = kept.current;
    if (!form || !data || !state) return;
    if (state.error) errorRef.current?.focus();
    if (state.ok && reset) return;
    const seen = new Map<string, number>();
    for (const el of Array.from(form.elements) as Control[]) {
      if (!el.name || el.disabled || el.type === 'file' || el.type === 'hidden') continue;
      if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
        el.checked = data.getAll(el.name).includes(el.value);
        continue;
      }
      // Поля с одинаковым именем (позиции) восстанавливаются по порядку.
      const index = seen.get(el.name) ?? 0;
      seen.set(el.name, index + 1);
      const value = data.getAll(el.name)[index];
      if (typeof value === 'string') el.value = value;
    }
  }, [state, reset]);

  useEffect(() => {
    if (!warnUnsaved || !dirty || pending) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [warnUnsaved, dirty, pending]);

  return (
    <form
      ref={ref}
      action={(data) => {
        kept.current = data;
        setDirty(false);
        run(data);
      }}
      onChange={warnUnsaved ? () => setDirty(true) : undefined}
      onSubmit={(e) => {
        if (confirm && !confirmed.current) {
          e.preventDefault();
          setAsking(true);
        }
        confirmed.current = false;
      }}
      className={className}
    >
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {children}
      {state?.error ? (
        <p ref={errorRef} tabIndex={-1} role="alert" className="note note-bad col-span-full">{state.error}</p>
      ) : null}
      {state?.ok ? <p role="status" className="note note-ok col-span-full">{state.ok}</p> : null}
      <div className="col-span-full">
        <button type="submit" className={`btn btn-${tone}`} disabled={pending}>
          {pending ? <LoaderCircle size={16} className="spin" aria-hidden /> : null}
          {pending ? 'Выполняется…' : submit}
        </button>
      </div>
      {confirm ? (
        <ConfirmDialog
          open={asking}
          message={confirm}
          // Длинную подпись кнопки в окне заменяем короткой, чтобы кнопки стояли в одну строку.
          action={submit.length > 22 ? 'Подтвердить' : submit}
          danger={tone === 'danger'}
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            confirmed.current = true;
            ref.current?.requestSubmit();
          }}
        />
      ) : null}
    </form>
  );
}
