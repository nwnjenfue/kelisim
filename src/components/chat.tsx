'use client';

import { ArrowLeft, LifeBuoy, MessageCircle, Paperclip, Pin, PinOff, Send, Smile, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { STICKERS, stickerUrl, type StickerKind } from '@/lib/domain/stickers';
import type { ChatContract, ChatMessage, Conversation } from '@/lib/services/chat';

const REFRESH_MS = 4000;
const PREVIEWABLE = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
const ACCEPT = '.jpg,.jpeg,.png,.gif,.webp,.heic,.heif,.mp4,.mov,.webm,.pdf,.txt,.zip,.doc,.docx,.xls,.xlsx,.ppt,.pptx';

interface Chosen { kind: StickerKind; key: string; label: string; url: string }

const time = (value: string | null) =>
  value ? new Date(value).toLocaleString('ru-RU', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { cache: 'no-store', ...init });
  } catch {
    throw new Error('Нет связи с сервером.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? 'Не получилось. Обновите страницу.');
  return data as T;
}

function post<T>(fields: Record<string, string>, files: File[] = []): Promise<T> {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  for (const file of files) form.append('files', file);
  return api<T>('/api/messages', { method: 'POST', body: form });
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Не получилось.');

function FileChips({ files, onRemove }: { files: File[]; onRemove: (index: number) => void }) {
  return (
    <>
      {files.map((file, index) => (
        <span key={`${file.name}-${index}`} className="badge badge-brand max-w-full">
          <span className="truncate">{file.name}</span>
          <button type="button" onClick={() => onRemove(index)} aria-label={`Убрать ${file.name}`}><X size={12} /></button>
        </span>
      ))}
    </>
  );
}

function AttachButton({ onPick, label }: { onPick: (files: File[]) => void; label: string }) {
  return (
    <label className="btn btn-ghost cursor-pointer !px-3" title={label}>
      <Paperclip size={18} aria-hidden />
      <span className="sr-only">{label}</span>
      <input type="file" multiple accept={ACCEPT} className="sr-only" onChange={(e) => { onPick(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
    </label>
  );
}

function StickerPicker({ onPick }: { onPick: (chosen: Chosen) => void }) {
  return (
    <div className="absolute bottom-full left-0 z-20 mb-2 max-h-72 w-[min(20rem,calc(100vw-3rem))] overflow-y-auto rounded-3xl border border-[var(--line)] bg-[var(--surface)] p-3 shadow-2xl">
      {(['STICKER', 'GIF'] as const).map((kind) => (
        <div key={kind}>
          <p className="muted px-1 pb-1 text-xs font-semibold">{kind === 'GIF' ? 'Анимации' : 'Стикеры'}</p>
          <div className="mb-2 grid grid-cols-4 gap-1">
            {STICKERS[kind].map((sticker) => {
              const url = stickerUrl(sticker, kind);
              return (
                <button key={sticker.key} type="button" title={sticker.label} aria-label={sticker.label}
                  className="rounded-2xl p-1 hover:bg-[var(--surface-2)]"
                  onClick={() => onPick({ kind, key: sticker.key, label: sticker.label, url })}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt="" className="aspect-square w-full" />
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

function TicketDialog({ sourceId, onClose, onSent }: { sourceId: number; onClose: () => void; onSent: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await post({ action: 'ticket', sourceId: String(sourceId), subject, body }, files);
      onSent();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <dialog ref={ref} className="dialog" onClose={onClose} aria-label="Обращение в техподдержку">
      <form onSubmit={submit} className="grid gap-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">Позвать техподдержку</h2>
            <p className="muted mt-1 text-sm">Оператор сможет читать переписку этого чата. Вторая сторона увидит об этом запись.</p>
          </div>
          <button type="button" className="btn btn-ghost !w-10 !p-0" onClick={onClose} aria-label="Закрыть"><X size={18} /></button>
        </div>
        <input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Что случилось?" aria-label="Тема" maxLength={200} required />
        <textarea className="input" value={body} onChange={(e) => setBody(e.target.value)} placeholder="Опишите подробнее" aria-label="Описание" required />
        <div className="flex flex-wrap items-center gap-2">
          <AttachButton label="Приложить файлы" onPick={(more) => setFiles((old) => [...old, ...more].slice(0, 10))} />
          <FileChips files={files} onRemove={(i) => setFiles((old) => old.filter((_, n) => n !== i))} />
        </div>
        {error && <p className="note note-bad" role="alert">{error}</p>}
        <button className="btn btn-primary" disabled={busy}><LifeBuoy size={16} />{busy ? 'Отправляем…' : 'Отправить'}</button>
      </form>
    </dialog>
  );
}

function Bubble({ message }: { message: ChatMessage }) {
  if (message.system) {
    return <p className="note note-warn mx-auto max-w-[90%] text-center text-xs">{message.body}<span className="block opacity-70">{time(message.createdAt)}</span></p>;
  }
  return (
    <div className={`flex ${message.mine ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[85%] min-w-0 rounded-3xl px-4 py-2.5 ${message.mine ? 'rounded-br-lg bg-[var(--brand-soft)]' : 'rounded-bl-lg bg-[var(--surface-2)]'}`}>
        <p className="muted text-xs">
          <b>{message.mine ? 'Вы' : message.senderName}</b> · {message.senderSide}
          {message.senderRole && message.senderRole !== message.senderSide ? ` · ${message.senderRole}` : ''}
        </p>
        {message.body && <p className="mt-1 text-sm break-words whitespace-pre-wrap">{message.body}</p>}
        {message.media.map((m, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={i} src={m.url} alt={m.alt} className="mt-2 h-32 w-32" />
        ))}
        {message.files.map((file) => (
          <a key={file.id} href={`/api/messages/files/${file.id}`} className="link mt-2 block text-sm break-words">
            {PREVIEWABLE.has(file.mime) ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/api/messages/files/${file.id}?preview=1`} alt={file.filename} loading="lazy" className="max-h-64 max-w-full rounded-2xl" />
            ) : (
              <span className="flex items-center gap-2"><Paperclip size={15} className="shrink-0" />{file.filename}</span>
            )}
          </a>
        ))}
        <p className="muted mt-1 text-right text-[11px]">{time(message.createdAt)}</p>
      </div>
    </div>
  );
}

export function Chat({ kind, agent = false, initial, initialContracts }: {
  kind: 'CONTRACT' | 'SUPPORT';
  /** Оператор техподдержки. */
  agent?: boolean;
  initial: Conversation[];
  initialContracts: ChatContract[];
}) {
  const [list, setList] = useState(initial);
  const [contracts, setContracts] = useState(initialContracts);
  const [selected, setSelected] = useState<number | null>(null);
  /** Обращение, из которого оператор открыл чат договора. */
  const [cameFrom, setCameFrom] = useState<Conversation | null>(null);
  const [creating, setCreating] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [canWrite, setCanWrite] = useState(true);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [stickers, setStickers] = useState<Chosen[]>([]);
  const [picker, setPicker] = useState(false);
  const [ticket, setTicket] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  /** Ответы для уже закрытого диалога отбрасываются. */
  const active = useRef<number | null>(null);

  const current = list.find((c) => c.id === selected);
  const composing = creating || (selected !== null && canWrite);

  const loadList = useCallback(async () => {
    const data = await api<{ conversations: Conversation[]; contracts: ChatContract[] }>(`/api/messages?kind=${kind}`);
    setList(data.conversations);
    setContracts(data.contracts);
  }, [kind]);

  const loadThread = useCallback(async (id: number) => {
    const data = await api<{ messages: ChatMessage[]; canWrite: boolean }>(`/api/messages?conversationId=${id}`);
    if (active.current !== id) return;
    setMessages(data.messages);
    setCanWrite(data.canWrite);
  }, []);

  const open = useCallback((id: number | null) => {
    active.current = id;
    setSelected(id);
    setCreating(false);
    setMessages(null);
    setCanWrite(true);
    setBody('');
    setFiles([]);
    setStickers([]);
    setPicker(false);
    setError('');
    if (id !== null) loadThread(id).then(loadList).catch((e) => setError(errorText(e)));
  }, [loadThread, loadList]);

  // Новые сообщения подтягиваются сами, пока вкладка открыта.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.hidden) return;
      const id = active.current;
      (id === null ? loadList() : loadThread(id).then(loadList)).catch(() => {});
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [loadList, loadThread]);

  const lastId = messages?.at(-1)?.id;
  useEffect(() => {
    const box = scroller.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [lastId, selected]);

  const addFiles = (more: File[]) => setFiles((old) => [...old, ...more].slice(0, 10));

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    const fields = { body, stickers: JSON.stringify(stickers.map(({ kind: k, key }) => ({ kind: k, key }))) };
    try {
      if (creating) {
        const data = await post<{ conversationId: number }>({ ...fields, action: 'ticket', subject }, files);
        setSubject('');
        await loadList();
        open(data.conversationId);
      } else if (selected !== null) {
        await post({ ...fields, conversationId: String(selected) }, files);
        setBody('');
        setFiles([]);
        setStickers([]);
        setPicker(false);
        await loadThread(selected);
        await loadList();
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function startContract(contractId: number) {
    setError('');
    try {
      const data = await post<{ conversationId: number }>({ action: 'contract', contractId: String(contractId) });
      await loadList();
      open(data.conversationId);
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function pin(id: number) {
    try {
      await post({ action: 'pin', conversationId: String(id) });
      await loadList();
    } catch (e) {
      setError(errorText(e));
    }
  }

  function openSource(from: Conversation) {
    if (from.sourceId === null) return;
    setCameFrom(from);
    open(from.sourceId);
  }

  function back() {
    const from = cameFrom;
    setCameFrom(null);
    open(from?.id ?? null);
  }

  const threadOpen = selected !== null || creating;
  const title = current?.subject ?? (cameFrom ? `Чат по договору: ${cameFrom.subject}` : creating ? 'Новое обращение' : '');
  const subtitle = current?.counterpart ?? (cameFrom ? 'Только чтение' : '');

  return (
    <div className="grid gap-4 lg:grid-cols-[19rem_minmax(0,1fr)]">
      <aside className={`card min-w-0 !p-2 lg:max-h-[72vh] lg:overflow-y-auto ${threadOpen ? 'hidden lg:block' : ''}`}>
        <div className="flex items-center justify-between gap-2 px-2 py-1">
          <span className="text-sm font-bold">{kind === 'SUPPORT' ? 'Обращения' : 'Диалоги'}</span>
          {kind === 'SUPPORT' && !agent && (
            <button type="button" className="btn btn-soft" onClick={() => { open(null); setCreating(true); }}>Новое</button>
          )}
        </div>
        {!list.length && <p className="muted px-2 py-3 text-sm">{kind === 'SUPPORT' ? 'Обращений пока нет.' : 'Открытых чатов пока нет.'}</p>}
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-1">
          {list.map((c) => (
            <li key={c.id} className="min-w-0">
              <button type="button" onClick={() => { setCameFrom(null); open(c.id); }} aria-current={selected === c.id ? 'true' : undefined}
                className={`w-full rounded-2xl p-3 text-left ${selected === c.id ? 'bg-[var(--brand-soft)]' : 'hover:bg-[var(--surface-2)]'}`}>
                <span className="flex items-center gap-1.5 text-sm font-semibold">
                  {c.pinned && <Pin size={13} className="shrink-0 text-[var(--brand)]" aria-label="Закреплён" />}
                  <span className="min-w-0 flex-1 truncate">{c.subject}</span>
                  {c.unread > 0 && <span className="badge badge-brand">{c.unread}</span>}
                </span>
                <span className="muted block truncate text-xs">{c.counterpart}</span>
                {c.lastMessage && <span className="muted mt-1 block truncate text-xs">{c.lastMessage}</span>}
                {c.lastAt && <span className="muted block text-[11px]">{time(c.lastAt)}</span>}
              </button>
            </li>
          ))}
        </ul>
        {kind === 'CONTRACT' && contracts.length > 0 && (
          <div className="mt-2 border-t border-[var(--line)] pt-2">
            <p className="muted px-2 pb-1 text-xs font-semibold">Начать чат по договору</p>
            {contracts.map((c) => (
              <button key={c.id} type="button" onClick={() => void startContract(c.id)} className="flex w-full items-start gap-2 rounded-2xl px-3 py-2 text-left text-xs hover:bg-[var(--surface-2)]">
                <MessageCircle size={15} className="muted mt-0.5 shrink-0" aria-hidden />
                <span className="min-w-0"><span className="block truncate font-semibold">№ {c.number} · {c.subject}</span><span className="muted block truncate">{c.counterpart}</span></span>
              </button>
            ))}
          </div>
        )}
      </aside>

      <section
        className={`card flex h-[72vh] min-h-[28rem] min-w-0 flex-col !p-0 ${threadOpen ? '' : 'hidden lg:flex'}`}
        onDragOver={(e) => { if (composing) e.preventDefault(); }}
        onDrop={(e) => { if (!composing) return; e.preventDefault(); addFiles(Array.from(e.dataTransfer.files)); }}
      >
        {!threadOpen ? (
          <div className="grid flex-1 place-items-center p-6 text-center">
            <div>
              <MessageCircle size={32} className="mx-auto mb-2 text-[var(--brand)]" aria-hidden />
              <p className="font-bold">{kind === 'SUPPORT' ? 'Выберите обращение' : 'Выберите диалог'}</p>
              {kind === 'SUPPORT' && !agent && <p className="muted mt-1 text-sm">Или нажмите «Новое», чтобы написать в поддержку.</p>}
              {error && <p className="note note-bad mt-3" role="alert">{error}</p>}
            </div>
          </div>
        ) : (
          <>
            <header className="flex flex-wrap items-center gap-2 border-b border-[var(--line)] px-4 py-3">
              <button type="button" className={`btn btn-ghost !px-3 ${cameFrom ? '' : 'lg:hidden'}`} onClick={back} aria-label="Назад"><ArrowLeft size={17} /></button>
              <div className="min-w-0 flex-1">
                <h2 className="truncate font-bold">{title}</h2>
                <p className="muted truncate text-sm">{subtitle}</p>
              </div>
              {current && (
                <button type="button" className="btn btn-ghost !px-3" onClick={() => void pin(current.id)} title={current.pinned ? 'Открепить' : 'Закрепить'} aria-label={current.pinned ? 'Открепить чат' : 'Закрепить чат'}>
                  {current.pinned ? <PinOff size={17} /> : <Pin size={17} />}
                </button>
              )}
              {agent && current?.sourceId != null && (
                <button type="button" className="btn btn-soft" onClick={() => openSource(current)}>Чат договора</button>
              )}
              {kind === 'CONTRACT' && current && (
                <button type="button" className="btn btn-ghost" onClick={() => setTicket(true)}><LifeBuoy size={17} /><span className="hidden sm:inline">Техподдержка</span></button>
              )}
            </header>

            <div ref={scroller} className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
              {creating && <p className="muted text-center text-sm">Напишите тему и опишите проблему. Оператор ответит здесь же.</p>}
              {!creating && messages === null && !error && <p className="muted text-center text-sm">Загружаем…</p>}
              {messages?.length === 0 && <p className="muted text-center text-sm">Сообщений пока нет. Напишите первым.</p>}
              {messages?.map((m) => <Bubble key={m.id} message={m} />)}
            </div>

            {composing ? (
              <form onSubmit={submit} className="grid gap-2 border-t border-[var(--line)] p-3">
                {creating && <input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Тема обращения" aria-label="Тема обращения" maxLength={200} required />}
                {(files.length > 0 || stickers.length > 0) && (
                  <div className="flex flex-wrap items-center gap-2">
                    <FileChips files={files} onRemove={(i) => setFiles((old) => old.filter((_, n) => n !== i))} />
                    {stickers.map((s, i) => (
                      <button key={i} type="button" onClick={() => setStickers((old) => old.filter((_, n) => n !== i))} aria-label={`Убрать стикер «${s.label}»`} title="Убрать">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={s.url} alt={s.label} className="h-10 w-10" />
                      </button>
                    ))}
                  </div>
                )}
                <textarea
                  className="input !min-h-16" value={body} placeholder="Сообщение… (Enter — отправить, Shift+Enter — новая строка)" aria-label="Сообщение" maxLength={10000}
                  onChange={(e) => setBody(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !creating) { e.preventDefault(); void submit(); } }}
                  onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); addFiles(Array.from(e.clipboardData.files)); } }}
                />
                <div className="relative flex items-center gap-2">
                  <AttachButton label="Прикрепить фото, видео или файл" onPick={addFiles} />
                  <button type="button" className={`btn !px-3 ${picker ? 'btn-soft' : 'btn-ghost'}`} onClick={() => setPicker((v) => !v)} aria-expanded={picker} title="Стикеры" aria-label="Стикеры"><Smile size={18} /></button>
                  {picker && <StickerPicker onPick={(chosen) => { setStickers((old) => [...old, chosen].slice(0, 10)); setPicker(false); }} />}
                  <button className="btn btn-primary ml-auto" disabled={busy}><Send size={16} />{busy ? 'Отправляем…' : 'Отправить'}</button>
                </div>
                {error && <p className="note note-bad" role="alert">{error}</p>}
              </form>
            ) : (
              <p className="muted border-t border-[var(--line)] p-4 text-center text-sm">Этот чат открыт только для чтения.</p>
            )}
          </>
        )}
      </section>

      {ticket && selected !== null && (
        <TicketDialog sourceId={selected} onClose={() => setTicket(false)} onSent={() => { setTicket(false); void loadThread(selected); }} />
      )}
    </div>
  );
}
