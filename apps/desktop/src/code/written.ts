import type { Item } from '@coff/catalog';
import { boardOf, runsLinux, speaksChip, speaksPython, type Language } from '@coff/sketch';

/** What the program of a board can be written in, and what was written before in another language. */

/** The languages to choose from. A compiled program is only there when somebody has opened one. A circuit from elsewhere can have MicroPython on a board that does not know it. */
export function languagesOf(item: Item, now: Language, kept: boolean): Language[] {
  if (runsLinux(item)) return [now];
  return ['arduino', ...(speaksPython(item) || now === 'python' ? (['python'] as const) : []), ...(speaksChip(boardOf(item)) ? (['assembly'] as const) : []), ...(now === 'compiled' || kept ? (['compiled'] as const) : [])];
}

/** What is kept: a language, or a program for ESP-IDF, which is C++ as well but has another shape than one for Arduino. */
export type Written = Language | 'idf';

/** For the chip itself: nothing in it is a sketch or Python, so much of what helps with those does not fit. */
export const forChip = (language: Language): boolean => language === 'assembly' || language === 'compiled';

const KEY = 'coff.written';
/** As long as the page is open, every language keeps what was written in it, also when the page is loaded again. */
const before = stored();
function stored(): Map<string, string> {
  try {
    const list: unknown = JSON.parse(globalThis.sessionStorage?.getItem(KEY) ?? '[]');
    return new Map(Array.isArray(list) ? list.filter((e): e is [string, string] => Array.isArray(e) && e.length === 2 && e.every((v) => typeof v === 'string')) : []);
  } catch {
    return new Map();
  }
}
function store(words: string): boolean {
  try {
    sessionStorage.setItem(KEY, words);
    return true;
  } catch {
    return false;
  }
}
/** More than a few hundred programs are never changed in one sitting. */
const MOST = 200;
export const keptIn = (key: string, language: Written): string | undefined => before.get(`${key}.${language}`);
export function keepIn(key: string, language: Written, code: string): void {
  before.delete(`${key}.${language}`);
  before.set(`${key}.${language}`, code);
  if (before.size > MOST) before.delete(before.keys().next().value!);
  // Without room for all of it nothing old may come back in its place.
  if (!store(JSON.stringify([...before]))) store('[]');
}
