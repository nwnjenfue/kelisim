import type { Metadata } from 'next';
import Link from 'next/link';
import { testRegisterAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { EdsRegister } from '@/components/eds-forms';
import { testSigningAllowed } from '@/lib/eds/mode';

export const metadata: Metadata = { title: 'Регистрация' };
export const dynamic = 'force-dynamic';

export default function RegisterPage() {
  return (
    <main className="mx-auto grid max-w-2xl gap-4 p-4 py-10">
      <h1 className="text-3xl font-bold tracking-tight">Регистрация</h1>
      <section className="card">
        <h2 className="mb-3 text-lg font-bold">С помощью ЭЦП</h2>
        <EdsRegister />
      </section>

      {testSigningAllowed() && (
        <section className="card">
          <h2 className="text-lg font-bold">Тестовая регистрация</h2>
          <p className="muted mb-3 text-sm">Без ключа, только для разработки.</p>
          <ActionForm action={testRegisterAction} submit="Зарегистрировать" tone="soft">
            <label className="label">
              Тип
              <select name="kind" className="input">
                <option value="LEGAL">Юридическое лицо</option>
                <option value="INDIVIDUAL">Физическое лицо (ИП)</option>
              </select>
            </label>
            <label className="label">Название организации<input name="name" className="input" autoComplete="organization" /></label>
            <label className="label">БИН организации<input autoComplete="off" spellCheck={false} name="bin" className="input" inputMode="numeric" maxLength={12} /></label>
            <label className="label">ФИО<input name="fullName" className="input" autoComplete="name" required /></label>
            <label className="label">ИИН<input autoComplete="off" spellCheck={false} name="iin" className="input" inputMode="numeric" maxLength={12} required /></label>
            <div className="flex gap-4">
              <label className="check"><input type="checkbox" name="asCustomer" /> Заказчик</label>
              <label className="check"><input type="checkbox" name="asExecutor" defaultChecked /> Исполнитель</label>
            </div>
          </ActionForm>
        </section>
      )}
      <p className="text-sm"><Link href="/login" className="link">Вернуться ко входу</Link></p>
    </main>
  );
}
