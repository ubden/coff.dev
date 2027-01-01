import { useSyncExternalStore } from 'react';
import { readRoom, type Room } from './cm-room.ts';

/** What the code window remembers while it is closed. */

/** An editor as it was left: undo steps, folded blocks, breakpoints and where the cursor stood. */
export interface Kept {
  text: string;
  state: unknown;
  stops: readonly number[];
  top: number;
}

/** More programs than this are never open in one sitting. */
const MOST = 40;
const kept = new Map<string, Kept>();

export const keptAs = (key: string): Kept | undefined => kept.get(key);
export function keep(key: string, what: Kept): void {
  kept.delete(key);
  kept.set(key, what);
  if (kept.size > MOST) kept.delete(kept.keys().next().value!);
}

const KEY = 'coff.code';
const listeners = new Set<() => void>();
let room = readRoom(globalThis.localStorage?.getItem(KEY) ?? null);

/** Changes how the window is shared. It is the same the next time. */
export function setRoom(change: Partial<Room>): void {
  room = { ...room, ...change };
  try {
    localStorage.setItem(KEY, JSON.stringify(room));
  } catch {
    // Storage can be full or switched off. Then it holds until the window is closed.
  }
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const useRoom = (): Room => useSyncExternalStore(subscribe, () => room, () => room);
