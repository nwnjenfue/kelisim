import { Paperclip } from 'lucide-react';
import { removeAttachmentAction, setAttachmentTypeAction, uploadAction } from '@/app/actions';
import { formatDate, kzDate } from '@/lib/domain/calendar';
import type { Ctx } from '@/lib/services/context';
import { ACCEPT, documentPanel, type Scope } from '@/lib/services/documents';
import { ActionForm } from './action-form';
import { Badge, Empty, Section } from './ui';

export async function DocumentsPanel({ ctx, scope, id, title = 'Документы' }: { ctx: Ctx; scope: Scope; id: number; title?: string }) {
  const d = await documentPanel(ctx, scope, id);
  const required = d.types.filter((t) => t.required);
  return (
    <Section title={title} hint={'PDF, JPG, PNG, DOCX, XLSX до 10\u00a0МБ'}>
      <div className="grid gap-3">
        {required.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {required.map((t) => {
              const done = d.files.some((f) => f.typeId === t.id);
              return (
                <li key={t.id}>
                  <Badge tone={done ? 'ok' : 'warn'}>{done ? '✓' : 'нужен'} {t.title}</Badge>
                </li>
              );
            })}
          </ul>
        )}
        {d.files.length === 0 && <Empty>Файлов пока нет.</Empty>}
        {d.files.map((f) => (
          <div key={f.id} className="card-soft flex flex-wrap items-center justify-between gap-2 !p-3">
            <div className="min-w-0">
              <a className="link flex items-center gap-1.5 break-all" href={`/api/files/${f.id}`}>
                <Paperclip size={14} aria-hidden /> {f.filename}
              </a>
              <p className="muted text-xs">
                {f.typeTitle ?? 'Без типа'} · {f.partyName} · {formatDate(kzDate(f.createdAt))} · {Math.max(1, Math.round(f.size / 1024))} КБ
              </p>
            </div>
            {d.canUpload && !f.typeId && f.partyId === ctx.partyId && d.uploadable.length > 0 && (
              <ActionForm action={setAttachmentTypeAction} hidden={{ attachmentId: f.id }} submit="Указать тип" tone="soft" className="flex w-full flex-wrap items-center gap-2">
                <select name="typeId" className="input !w-auto min-w-48 flex-1" aria-label={`Тип документа: ${f.filename}`}>
                  {d.uploadable.map((t) => (
                    <option key={t.id} value={t.id}>{t.title}</option>
                  ))}
                </select>
              </ActionForm>
            )}
            {d.canDelete && f.partyId === ctx.partyId && (
              <ActionForm action={removeAttachmentAction} hidden={{ attachmentId: f.id }} submit="Удалить" tone="danger" className="" confirm={`Удалить файл ${f.filename}?`} />
            )}
          </div>
        ))}
        {d.canUpload && (
          <ActionForm action={uploadAction} hidden={{ scope, entityId: id }} submit="Загрузить" tone="soft" className="grid gap-3 sm:grid-cols-2" reset>
            <label className="label">
              Тип документа
              <select name="typeId" className="input">
                {d.uploadable.map((t) => (
                  <option key={t.id} value={t.id}>{t.title}{t.required ? ' *' : ''}</option>
                ))}
                <option value="">Другой документ</option>
              </select>
            </label>
            <label className="label">Файл<input type="file" name="file" accept={ACCEPT} className="input" required /></label>
          </ActionForm>
        )}
      </div>
    </Section>
  );
}
