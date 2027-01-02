import { useSyncExternalStore } from 'react';

/** The window for models of makers: closed, open for a new part, or for the part with this name in the project. */
type Window = { part?: string } | null;

let here: Window = null;
const listeners = new Set<() => void>();
const set = (next: Window): void => {
  here = next;
  for (const l of listeners) l();
};

export const openModel = (part?: string): void => set(part === undefined ? {} : { part });
export const closeModel = (): void => set(null);
export const useModelWindow = (): Window =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => here,
  );
