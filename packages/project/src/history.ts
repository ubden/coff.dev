/** Undo and redo for values that are replaced as a whole. */
export interface History<T> {
  past: T[];
  now: T;
  future: T[];
}

const DEPTH = 200;

export const startHistory = <T>(now: T): History<T> => ({ past: [], now, future: [] });

export const record = <T>(h: History<T>, next: T): History<T> => (next === h.now ? h : { past: [...h.past, h.now].slice(-DEPTH), now: next, future: [] });

export function undo<T>(h: History<T>): History<T> {
  const last = h.past.at(-1);
  return last === undefined ? h : { past: h.past.slice(0, -1), now: last, future: [h.now, ...h.future] };
}

export function redo<T>(h: History<T>): History<T> {
  const [next, ...future] = h.future;
  return next === undefined ? h : { past: [...h.past, h.now], now: next, future };
}
