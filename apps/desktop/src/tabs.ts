import { useSyncExternalStore } from 'react';
import type { Project } from '@coff/project';
import type { OpenFile } from './program.ts';

// Which files have no tab because somebody closed them, and which of them changed since the project was saved. A file that is closed is still there.

const KEY = 'coff.tabs';
/** Boards that are remembered. */
const MOST = 60;
const MOST_NAMES = 120;

type Closed = Readonly<Record<string, readonly string[]>>;

/** What was kept from the last time. */
export function readClosed(json: string | null): Closed {
  try {
    const all = (JSON.parse(json ?? '{}') ?? {}) as Record<string, unknown>;
    if (typeof all !== 'object' || Array.isArray(all)) return {};
    return Object.fromEntries(Object.entries(all).slice(-MOST).flatMap(([key, names]) => (Array.isArray(names) ? [[key, names.filter((n): n is string => typeof n === 'string').slice(0, MOST_NAMES)]] : [])));
  } catch {
    return {};
  }
}

let closed = readClosed(globalThis.localStorage?.getItem(KEY) ?? null);
const listeners = new Set<() => void>();

/** `key`: project and board. */
export function setClosed(key: string, names: readonly string[]): void {
  const { [key]: _, ...rest } = closed;
  closed = names.length ? Object.fromEntries([...Object.entries(rest), [key, names] as const].slice(-MOST)) : rest;
  try {
    localStorage.setItem(KEY, JSON.stringify(closed));
  } catch {
    // Storage can be full or switched off. Then it holds until the window is closed.
  }
  for (const l of listeners) l();
}

const NONE: readonly string[] = [];
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const useClosed = (key: string): readonly string[] => useSyncExternalStore(subscribe, () => closed[key] ?? NONE, () => NONE);

// Saved or not

const saved = new Map<string, Project>();

/** The project is the same as its file now. */
export function markSaved(id: string, project: Project): void {
  saved.delete(id);
  saved.set(id, project);
  if (saved.size > MOST) saved.delete(saved.keys().next().value!);
}

/** The files of a board that changed since the project was opened or saved as a file. */
export function changedFiles(id: string, project: Project, uid: string): ReadonlySet<OpenFile> {
  const was = saved.get(id);
  const out = new Set<OpenFile>();
  if (!was) {
    markSaved(id, project);
    return out;
  }
  if (was === project) return out;
  const [before, now] = [was, project].map((p) => p.items.find((i) => i.uid === uid));
  if (!now || now === before) return out;
  if ((before?.code ?? '') !== (now.code ?? '')) out.add(undefined);
  for (const f of now.files ?? []) if (before?.files?.find((b) => b.name === f.name)?.text !== f.text) out.add(f.name);
  return out;
}

/** The files that stand in the two halves of the window with the program. `null` as the second one is the program itself. */
export interface Open {
  file?: OpenFile;
  pair?: string | null | undefined;
}
const opened = new Map<string, Open>();
/** What was open when the window with this program was last there, for when it comes back. */
export const lastOpen = (key: string): Open => opened.get(key) ?? {};
export const noteOpen = (key: string, open: Open): void => void opened.set(key, open);
