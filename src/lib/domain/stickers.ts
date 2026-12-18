/** Встроенные стикеры чата. Картинку всегда строит сервер, от браузера приходит только ключ. */
export type StickerKind = 'STICKER' | 'GIF';

export interface Sticker {
  key: string;
  emoji: string;
  label: string;
  background: string;
}

const s = (key: string, emoji: string, label: string, background: string): Sticker => ({ key, emoji, label, background });

export const STICKERS: Record<StickerKind, Sticker[]> = {
  STICKER: [
    s('love', '😍', 'Влюблённость', '#ffe4ef'), s('laugh', '😂', 'Смех', '#fff0c2'), s('like', '👍', 'Одобрение', '#e2f6d9'),
    s('heart', '❤️', 'Сердце', '#ffe1e1'), s('party', '🎉', 'Праздник', '#eee4ff'), s('deal', '🤝', 'Договорились', '#e1f1ff'),
    s('thanks', '🙏', 'Спасибо', '#fff0dc'), s('fire', '🔥', 'Огонь', '#ffe2cc'), s('done', '✅', 'Готово', '#dff7ea'),
    s('clap', '👏', 'Аплодисменты', '#fff4c7'), s('cool', '😎', 'Круто', '#e2edff'), s('rocket', '🚀', 'Вперёд', '#e9e2ff'),
  ],
  // «GIF» здесь — те же картинки с покачиванием.
  GIF: [
    s('party', '🎉', 'Празднуем', '#eee4ff'), s('laugh', '😂', 'Очень смешно', '#fff0c2'), s('hello', '👋', 'Привет', '#e1f1ff'),
    s('heart', '❤️', 'Любовь', '#ffe1e1'), s('like', '👍', 'Отлично', '#e2f6d9'), s('wow', '🤯', 'Вот это да', '#ffe2cc'),
    s('yay', '🥳', 'Ура', '#ffe4ef'),
  ],
};

export function findSticker(kind: string, key: string): Sticker | null {
  if (kind !== 'STICKER' && kind !== 'GIF') return null;
  return STICKERS[kind].find((x) => x.key === key) ?? null;
}

export function stickerUrl(sticker: Sticker, kind: StickerKind): string {
  const animation = kind === 'GIF'
    ? '<animateTransform attributeName="transform" type="rotate" values="-8 100 100;8 100 100;-8 100 100" dur="1s" repeatCount="indefinite"/>'
    : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200"><rect width="200" height="200" rx="48" fill="${sticker.background}"/><g>${animation}<text x="100" y="104" text-anchor="middle" dominant-baseline="middle" font-size="104" font-family="Apple Color Emoji, Segoe UI Emoji, sans-serif">${sticker.emoji}</text></g></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
