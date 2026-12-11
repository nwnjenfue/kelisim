'use client';

import { KeyRound } from 'lucide-react';
import { useState, useTransition } from 'react';
import { challengeAction, edsLoginAction, edsRegisterAction } from '@/app/actions';
import { signWithNcaLayer } from '@/lib/eds/ncalayer';

function useEds() {
  const [pending, start] = useTransition();
  const [error, setError] = useState('');
  const run = (send: (nonce: string, cms: string) => Promise<{ error?: string } | null>) =>
    start(async () => {
      setError('');
      try {
        const challenge = await challengeAction();
        const cms = await signWithNcaLayer(challenge.content, 'auth');
        const result = await send(challenge.nonce, cms);
        if (result?.error) setError(result.error);
      } catch (e) {
        // Перенаправление после успешного входа Next.js оформляет как исключение.
        if (e && typeof e === 'object' && 'digest' in e) throw e;
        setError(e instanceof Error ? e.message : 'Не удалось войти.');
      }
    });
  return { pending, error, run };
}

export function EdsLogin() {
  const { pending, error, run } = useEds();
  return (
    <div className="grid gap-3">
      <button type="button" className="btn btn-primary !min-h-12" disabled={pending} onClick={() => run(edsLoginAction)}>
        <KeyRound size={18} aria-hidden />
        {pending ? 'Ожидание NCALayer…' : 'Войти с ЭЦП'}
      </button>
      <p className="muted text-sm">
        Физлицо входит личным ключом, организация — ключом юридического лица. Нужен запущенный NCALayer.
      </p>
      {error && <p role="alert" className="note note-bad">{error}</p>}
    </div>
  );
}

export function EdsRegister() {
  const { pending, error, run } = useEds();
  const [asCustomer, setCustomer] = useState(false);
  const [asExecutor, setExecutor] = useState(true);
  return (
    <div className="grid gap-3">
      <fieldset className="flex flex-wrap gap-4">
        <legend className="muted mb-1 text-sm font-semibold">Кем вы будете в системе</legend>
        <label className="check"><input type="checkbox" checked={asCustomer} onChange={(e) => setCustomer(e.target.checked)} /> Заказчик</label>
        <label className="check"><input type="checkbox" checked={asExecutor} onChange={(e) => setExecutor(e.target.checked)} /> Исполнитель</label>
      </fieldset>
      <button
        type="button"
        className="btn btn-primary !min-h-12"
        disabled={pending || (!asCustomer && !asExecutor)}
        onClick={() => run((nonce, cms) => edsRegisterAction(nonce, cms, { asCustomer, asExecutor }))}
      >
        <KeyRound size={18} aria-hidden />
        {pending ? 'Ожидание NCALayer…' : 'Зарегистрироваться с ЭЦП'}
      </button>
      <p className="muted text-sm">ИИН, БИН, ФИО и название берутся из сертификата: вручную их вводить не нужно.</p>
      {error && <p role="alert" className="note note-bad">{error}</p>}
    </div>
  );
}
