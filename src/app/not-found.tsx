import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="mx-auto grid min-h-screen max-w-md content-center gap-3 p-4 text-center">
      <h1 className="text-2xl font-bold">Не найдено</h1>
      <p className="muted">Такой записи нет или у вашей организации нет к ней доступа.</p>
      <p><Link href="/" className="btn btn-primary">На главную</Link></p>
    </main>
  );
}
