import { runsLinux, type Language } from '@coff/sketch';
import type { Item } from '@coff/catalog';
import type { Speech } from '@coff/tiles';
import { useSyncExternalStore } from 'react';
import { startsIn } from '../code/start.ts';

/** How a program is looked at: as blocks, as text, or both next to each other. It is the same the next time, and a lesson may ask for another one. */
export type View = 'tiles' | 'code' | 'both';
export const VIEWS: readonly View[] = ['tiles', 'code', 'both'];

const KEY = 'coff.view';
export const readView = (kept: string | null): View => VIEWS.find((v) => v === kept) ?? 'code';

let view = readView(globalThis.localStorage?.getItem(KEY) ?? null);
/** A lesson asked for this, for as long as its project is open. */
let asked: { id: string; view: View } | undefined;
const listeners = new Set<() => void>();
const tell = (): void => {
  for (const l of listeners) l();
};

export const viewNow = (id: string): View => (asked && asked.id === id ? asked.view : view);

/** What a person chooses counts from now on. */
export function setView(to: View): void {
  [view, asked] = [to, undefined];
  try {
    localStorage.setItem(KEY, to);
  } catch {
    // Storage can be full or switched off. Then it holds until the window is closed.
  }
  tell();
}

/** What a lesson asks for changes nothing for the other programs. */
export function askView(id: string, to: View): void {
  asked = { id, view: to };
  tell();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const useView = (id: string): View => useSyncExternalStore(subscribe, () => viewNow(id), () => viewNow(id));

/** How the program of a board is written, in the words of the blocks. Undefined: there are no blocks for it. */
export function speechOf(item: Item, language: Language, file?: string): Speech | undefined {
  if (file !== undefined && !/\.(?:h|hpp|cpp|cc|c|ino|py)$/i.test(file)) return undefined;
  if (language === 'python') return runsLinux(item) ? 'pi' : startsIn(item) === 'python' ? 'microbit' : 'python';
  return language === 'assembly' || language === 'compiled' ? undefined : 'arduino';
}
