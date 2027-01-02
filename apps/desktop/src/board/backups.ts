import { useSyncExternalStore } from 'react';

/** What lay on a board before it was written over. */
export interface Copy {
  key: string;
  /** Milliseconds since 1970. */
  made: number;
  /** Name of the board. */
  board: string;
  /** Its id in the catalogue. */
  id: string;
  /** hex: the program of an Arduino. bin: a stretch of the flash, from `at` on. files: files of a board with MicroPython. */
  what: 'hex' | 'bin' | 'files';
  at?: number;
  /** Bytes of the program in a hex, which as a text is much longer. */
  size?: number;
  files: { name: string; data: Uint8Array }[];
}

/** So many copies are kept, and so many bytes altogether. The oldest ones go first. */
export const COPIES_KEPT = { count: 30, bytes: 120_000_000 } as const;

const sizeOf = (copy: Copy): number => copy.files.reduce((n, f) => n + f.data.length, 0);

/** Copies that have to make room. The newest one always stays. */
export function tooMany(copies: readonly Copy[]): Copy[] {
  let bytes = 0;
  return [...copies].sort((a, b) => b.made - a.made).filter((c, i) => (bytes += sizeOf(c)) && i > 0 && (i >= COPIES_KEPT.count || bytes > COPIES_KEPT.bytes));
}

const NAME = 'copies';
let store: Promise<IDBDatabase | undefined> | undefined;
const openStore = (): Promise<IDBDatabase | undefined> =>
  (store ??= new Promise((done) => {
    try {
      const asked = indexedDB.open('coff-boards', 1);
      asked.onupgradeneeded = () => asked.result.createObjectStore(NAME, { keyPath: 'key' });
      asked.onerror = asked.onblocked = () => done(undefined);
      asked.onsuccess = () => done(asked.result);
    } catch {
      // Some browsers forbid it in a private window. Then a copy lasts as long as the window, and the page says so.
      done(undefined);
    }
  }));

interface State {
  /** The newest first. */
  copies: readonly Copy[];
  /** They are still there when the program is opened again. */
  lasting: boolean;
}
let state: State = { copies: [], lasting: true };
const listeners = new Set<() => void>();
const set = (next: Partial<State>): void => {
  state = { ...state, ...next };
  for (const l of listeners) l();
};
export const copiesNow = (): State => state;
export const useCopies = (): State =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  );

const sound = (c: Copy | undefined): c is Copy => typeof c?.key === 'string' && typeof c.made === 'number' && Array.isArray(c.files) && c.files.every((f) => typeof f?.name === 'string' && f.data instanceof Uint8Array);

let loaded: Promise<void> | undefined;
/** Reads what earlier windows kept. */
export const loadCopies = (): Promise<void> =>
  (loaded ??= openStore().then(
    (db) =>
      new Promise((done) => {
        if (!db) return (set({ lasting: false }), done());
        const asked = db.transaction(NAME).objectStore(NAME).getAll();
        asked.onerror = () => done();
        asked.onsuccess = () => {
          set({ copies: [...state.copies, ...(asked.result as Copy[]).filter(sound)].sort((a, b) => b.made - a.made) });
          done();
        };
      }),
  ));

/** False: it did not work, for example because the disk is full. */
async function write(change: (all: IDBObjectStore) => void): Promise<boolean> {
  const db = await openStore();
  if (!db) return false;
  try {
    const place = db.transaction(NAME, 'readwrite');
    change(place.objectStore(NAME));
    return await new Promise<boolean>((done) => {
      place.oncomplete = () => done(true);
      place.onabort = place.onerror = () => done(false);
    });
  } catch {
    return false;
  }
}

export async function keepCopy(copy: Omit<Copy, 'key' | 'made'>): Promise<Copy> {
  await loadCopies();
  const made = Date.now();
  const kept: Copy = { ...copy, made, key: `${made}-${Math.random().toString(36).slice(2, 8)}` };
  const copies = [kept, ...state.copies];
  const gone = new Set(tooMany(copies).map((c) => c.key));
  const lasting = await write((place) => {
    place.put(kept);
    for (const key of gone) place.delete(key);
  });
  set({ copies: copies.filter((c) => !gone.has(c.key)), lasting: state.lasting && lasting });
  return kept;
}

export async function dropCopy(key: string): Promise<void> {
  set({ copies: state.copies.filter((c) => c.key !== key) });
  await write((place) => place.delete(key));
}
