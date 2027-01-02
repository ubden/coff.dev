import { useSyncExternalStore } from 'react';

// The window for real boards is big, and most people never open it. This little part is all that the rest of the program loads.

/** What somebody wants from the window. Nothing of it happens by itself. */
export interface Wish {
  /** A board on the desk. */
  uid?: string;
  /** once: a program runs without being stored. save: it is stored. look: what is on the board. */
  what?: 'once' | 'save' | 'look';
}

let wish: Wish | null = null;
const listeners = new Set<() => void>();
const set = (next: Wish | null): void => {
  wish = next;
  for (const l of listeners) l();
};

export const openBoard = (wanted: Wish = {}): void => set(wanted);
export const closeBoard = (): void => set(null);
export const useBoardDoor = (): Wish | null =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => wish,
  );
