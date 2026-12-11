/** Описание документа, из которого строятся и Word-файл, и печатная страница. */

export type Align = 'left' | 'center' | 'right' | 'justify';

export interface Cell {
  text: string;
  span?: number;
  bold?: boolean;
  align?: Align;
}

export type Block =
  | { type: 'p'; text: string; align?: Align; bold?: boolean; indent?: boolean; small?: boolean }
  | { type: 'h'; text: string; level: 1 | 2 }
  | { type: 'table'; rows: (Cell | string)[][]; widths: number[]; header?: number; borderless?: boolean }
  | { type: 'break' };

export interface Doc {
  title: string;
  filename: string;
  landscape?: boolean;
  blocks: Block[];
}

export const p = (text: string, extra: Partial<Extract<Block, { type: 'p' }>> = {}): Block => ({ type: 'p', text, ...extra });
export const cell = (c: Cell | string): Cell => (typeof c === 'string' ? { text: c } : c);
