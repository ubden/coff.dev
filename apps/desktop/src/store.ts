import type { Item, Lang, Text } from '@coff/catalog';
import { emptyProject, readProject, record, redo, startHistory, undo, type History, type Items, type Project } from '@coff/project';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { entries, load } from 'virtual:catalogue';
import { parseRoute, routeHash, type Route } from './route.ts';

export { routeHash, type Route };

export interface SavedProject {
  id: string;
  /** Milliseconds since 1970. */
  changed: number;
  project: Project;
}

interface State {
  lang: Lang;
  route: Route;
  items: Items;
  /** Project on the desk and its undo steps. */
  id: string;
  history: History<Project>;
  recent: SavedProject[];
  notice: Text | null;
}

const KEEP = 24;
const KEY = { lang: 'coff.lang', recent: 'coff.projects' };

function stored<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}

function keep(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage is full or switched off; the project itself is still open.
  }
}

const newId = (): string => crypto.randomUUID().slice(0, 8);

let state: State = {
  lang: stored<Lang | null>(KEY.lang, null) ?? (navigator.language.toLowerCase().startsWith('tr') ? 'tr' : 'en'),
  route: parseRoute(location.hash),
  items: new Map(),
  id: newId(),
  history: startHistory(emptyProject('')),
  recent: stored<SavedProject[]>(KEY.recent, []).filter((p) => Array.isArray(p?.project?.items)),
  notice: null,
};
const listeners = new Set<() => void>();

function set(next: Partial<State>): void {
  state = { ...state, ...next };
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useApp<T>(select: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => select(state));
}

export const app = () => state;

/** Text in the language of the user. */
export function useText(): (t: Text) => string {
  const lang = useApp((s) => s.lang);
  return useCallback((t: Text) => t[lang], [lang]);
}

window.addEventListener('hashchange', () => set({ route: parseRoute(location.hash), notice: null }));
document.documentElement.lang = state.lang;

export const go = (route: Route): void => {
  location.hash = routeHash(route);
};

export function setLang(lang: Lang): void {
  keep(KEY.lang, lang);
  document.documentElement.lang = lang;
  set({ lang });
}

export const say = (notice: Text | null): void => set({ notice });

// Catalogue

const loading = new Map<string, Promise<Item | undefined>>();

export function loadItem(id: string): Promise<Item | undefined> {
  let p = loading.get(id);
  if (!p) {
    p = load[id]?.().then((m) => {
      set({ items: new Map(state.items).set(id, m.default) });
      return m.default;
    }) ?? Promise.resolve(undefined);
    loading.set(id, p);
  }
  return p;
}

export function useItem(id: string | undefined): Item | undefined {
  const item = useApp((s) => (id ? s.items.get(id) : undefined));
  useEffect(() => {
    if (id && !item) void loadItem(id);
  }, [id, item]);
  return item;
}

/** All boards, loaded; used to compare a part with each of them. */
export function useBoards(): Item[] {
  const items = useApp((s) => s.items);
  const ids = entries.filter((e) => e.kind === 'board').map((e) => e.id);
  useEffect(() => ids.forEach((id) => void loadItem(id)), [ids.length]);
  return ids.flatMap((id) => items.get(id) ?? []);
}

// Projects

/** Changes the project. Steps with the same `group` in a row become one undo step. */
let lastGroup = '';
export function edit(project: Project, group = ''): void {
  if (project === state.history.now) return;
  const joinsLast = group !== '' && group === lastGroup;
  lastGroup = group;
  set({ history: joinsLast ? { ...state.history, now: project, future: [] } : record(state.history, project) });
  saveSoon();
}

export const undoStep = (): void => {
  lastGroup = '';
  set({ history: undo(state.history) });
  saveSoon();
};
export const redoStep = (): void => {
  lastGroup = '';
  set({ history: redo(state.history) });
  saveSoon();
};

let timer = 0;
function saveSoon(): void {
  clearTimeout(timer);
  timer = window.setTimeout(saveNow, 400);
}

function saveNow(): void {
  clearTimeout(timer);
  const project = state.history.now;
  if (!project.items.length && !state.recent.some((r) => r.id === state.id)) return;
  const recent = [{ id: state.id, changed: Date.now(), project }, ...state.recent.filter((r) => r.id !== state.id)].slice(0, KEEP);
  keep(KEY.recent, recent);
  set({ recent });
}
window.addEventListener('pagehide', saveNow);

export async function openProject(project: Project, id = newId()): Promise<void> {
  saveNow();
  lastGroup = '';
  const wanted = [...new Set(project.items.map((i) => i.item))];
  const found = await Promise.all(wanted.map(loadItem));
  const missing = wanted.filter((_, i) => !found[i]);
  set({ id, history: startHistory(project) });
  go({ screen: 'desk' });
  if (missing.length) setTimeout(() => say({ tr: `Bu projedeki bazı parçalar katalogda yok: ${missing.join(', ')}`, en: `Some parts of this project are not in the catalogue: ${missing.join(', ')}` }), 50);
}

export const newProject = (): Promise<void> => openProject(emptyProject(''));

export async function openFile(file: File): Promise<boolean> {
  try {
    await openProject(readProject(await file.text()));
    return true;
  } catch {
    return false;
  }
}

export function forget(id: string): void {
  const recent = state.recent.filter((r) => r.id !== id);
  keep(KEY.recent, recent);
  set({ recent });
}

/** Loads whatever the project needs and says when all of it is there. */
export function useProjectReady(): boolean {
  const { project, items } = { project: useApp((s) => s.history.now), items: useApp((s) => s.items) };
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const missing = [...new Set(project.items.map((i) => i.item))].filter((id) => !items.has(id) && !failed.has(id));
  const key = missing.join();
  useEffect(() => {
    for (const id of missing) void loadItem(id).then((item) => !item && setFailed((f) => new Set(f).add(id)));
  }, [key]);
  return missing.length === 0;
}
