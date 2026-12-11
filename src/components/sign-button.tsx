'use client';

import { LoaderCircle, PenLine } from 'lucide-react';
import { useState, useTransition } from 'react';
import { signAction, signingPayloadAction } from '@/app/actions';
import { signWithNcaLayer } from '@/lib/eds/ncalayer';
import type { SignEntity } from '@/lib/services/signing';
import { ConfirmDialog } from './confirm-dialog';

export function SignButton({ entity, id, label, testAllowed }: { entity: SignEntity; id: number; label: string; testAllowed: boolean }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);

  const run = (method: 'EDS' | 'TEST') =>
    start(async () => {
      setError('');
      try {
        const payload = await signingPayloadAction(entity, id);
        if ('error' in payload) return setError(payload.error);
        const result = await signAction(
          entity,
          id,
          method === 'EDS'
            ? { method, cms: await signWithNcaLayer(payload.content, 'sign') }
            : { method, hash: payload.hash },
        );
        if (result?.error) setError(result.error);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Не удалось подписать. Повторите попытку.');
      }
    });

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run('EDS')}>
          {pending ? <LoaderCircle size={16} className="spin" aria-hidden /> : <PenLine size={16} aria-hidden />}
          {pending ? 'Подписание…' : `${label} ЭЦП`}
        </button>
        {testAllowed ? (
          <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => setAsking(true)}>
            Тестовая подпись
          </button>
        ) : null}
      </div>
      {error ? <p role="alert" className="note note-bad">{error}</p> : null}
      <ConfirmDialog
        open={asking}
        message={`${label}? Будет записана тестовая подпись без юридической силы.`}
        action={label}
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          run('TEST');
        }}
      />
    </div>
  );
}
