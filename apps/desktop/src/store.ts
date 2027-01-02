import type { Look } from '@coff/canvas';
import { isOwn, OWN, type Item, type Lang, type Text } from '@coff/catalog';
import { addStep, BrokenChip, emptyProject, fromWokwi, fromWokwiFolder, goBack, goOn, leftOut, lostEnds, quietly, readProject, readWokwi, startLanes, wokwiFolderItems, wokwiItems, writeProject, type Items, type Lanes, type Project, type StepLane, type WokwiFolder } from '@coff/project';
import { LIBRARIES, runsSketches, speaksPython, withChips } from '@coff/sketch';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { entries, load } from 'virtual:catalogue';
import { keepHands, showReport } from './arrivals.ts';
import { readArrival, type Arrival } from './arrive.ts';
import { chipArrival } from './chip-file.ts';
import { itemsFor, picturesRead } from './chip-items.ts';
import { bringFilm, forgetFilms } from './films.ts';
import { host } from './host/host.ts';
import { packed, unpacked } from './pack.ts';
import { parseRoute, routeHash, type Route } from './route.ts';
import { dressWindow } from './shell.ts';
import { markSaved } from './tabs.ts';
import { CHIPS } from './texts-chips.ts';
import { SHARE } from './texts-share.ts';
import { T } from './texts.ts';
import { shutWays } from './ways.ts';

export { routeHash, type Route };

export interface SavedProject {
  id: string;
  /** Milliseconds since 1970. */
  changed: number;
  project: Project;
}

interface State {
  lang: Lang;
  look: Look;
  route: Route;
  items: Items;
  /** Project on the desk and its undo steps, those of the circuit and those of the programs apart. */
  id: string;
  history: Lanes;
  recent: SavedProject[];
  /** Parts the user ticked as their own, by `needKey`. */
  owned: ReadonlySet<string>;
  /** Buzzers and speakers can be heard. */
  sound: boolean;
  notice: Notice | null;
}

export interface Notice {
  text: Text;
  /** Something the user can do about it. */
  act?: { label: Text; run: () => void };
}

const KEY = { lang: 'coff.lang', look: 'coff.look', recent: 'coff.projects', open: 'coff.open', owned: 'coff.owned', sound: 'coff.sound', restart: 'coff.restart' };

function stored<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}

/** Says whether it worked: storage can be full or switched off. */
function keep(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** Read again each time, because a second window may have saved something meanwhile. */
const storedProjects = (): SavedProject[] => unpacked(stored<SavedProject[]>(KEY.recent, [])).filter((p) => Array.isArray(p?.project?.items));

const storedOwned = (): ReadonlySet<string> => {
  const list = stored<unknown>(KEY.owned, []);
  return new Set(Array.isArray(list) ? list.filter((k) => typeof k === 'string') : []);
};

/** The project that was on the desk before this window was loaded again, or before the program was updated. */
function leftOpen(): { id: string; project: Project } | null {
  // All windows of an editor have the same memory, and each has its own file.
  if (host) return null;
  try {
    const restarted = localStorage.getItem(KEY.restart);
    localStorage.removeItem(KEY.restart);
    const { id, project } = JSON.parse(restarted ?? sessionStorage.getItem(KEY.open) ?? 'null') as { id: string; project: Project };
    if (typeof id !== 'string') return null;
    const open = { id, project: readProject(JSON.stringify(project), []) };
    if (restarted && open.project.items.length) window.history.replaceState(null, '', routeHash({ screen: 'desk' }));
    return open;
  } catch {
    return null;
  }
}

const newId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, '0')).join('');

/** A page that leads here can ask for its own language: "?lang=tr". It is kept, and the address is clean again. */
function askedLang(): Lang | null {
  const lang = new URLSearchParams(location.search).get('lang');
  if (lang !== 'tr' && lang !== 'en') return null;
  keep(KEY.lang, lang);
  window.history.replaceState(null, '', location.pathname + location.hash);
  return lang;
}

const before = leftOpen();
let state: State = {
  lang: askedLang() ?? stored<Lang | null>(KEY.lang, null) ?? host?.lang ?? (navigator.language.toLowerCase().startsWith('tr') ? 'tr' : 'en'),
  look: host?.look ?? (stored<unknown>(KEY.look, null) === 'light' ? 'light' : 'dark'),
  route: parseRoute(location.hash),
  items: new Map(),
  id: before?.id ?? newId(),
  history: startLanes(before?.project ?? emptyProject('')),
  recent: storedProjects(),
  owned: storedOwned(),
  sound: stored<unknown>(KEY.sound, true) !== false,
  notice: null,
};
const listeners = new Set<() => void>();

/** Items of the catalogue that were loaded. The chips of the project on the desk come on top of them in `state.items`. */
let loaded: Items = new Map();
function set(next: Partial<State>): void {
  state = { ...state, ...next };
  state.items = itemsFor(loaded, state.history.now, state.lang, () => set({}));
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Calls after every change of anything in here. */
export const watch = subscribe;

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
document.documentElement.dataset.look = state.look;
dressWindow(state.look);

export const go = (route: Route): void => {
  location.hash = routeHash(route);
};

export function setLang(lang: Lang): void {
  keep(KEY.lang, lang);
  document.documentElement.lang = lang;
  set({ lang });
}

export function setSound(sound: boolean): void {
  keep(KEY.sound, sound);
  set({ sound });
}

export function setLook(look: Look): void {
  keep(KEY.look, look);
  document.documentElement.dataset.look = look;
  dressWindow(look);
  set({ look });
}

export const say = (text: Text | null, act?: Notice['act']): void => set({ notice: text && { text, ...(act ? { act } : {}) } });

// Catalogue

const loading = new Map<string, Promise<Item | undefined>>();

export function loadItem(id: string): Promise<Item | undefined> {
  if (isOwn(id)) return picturesRead(loaded, state.history.now).then(() => state.items.get(id));
  let p = loading.get(id);
  if (!p) {
    // A file can name anything, also something that every object has, such as "constructor".
    p = (Object.hasOwn(load, id) ? load[id] : undefined)?.().then((m) => {
      loaded = new Map(loaded).set(id, m.default);
      set({});
      return m.default;
    }) ?? Promise.resolve(undefined);
    loading.set(id, p);
    // What did not arrive can be asked for again.
    p.catch(() => loading.delete(id));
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

export function own(key: string, yes: boolean): void {
  const owned = new Set(storedOwned());
  if (yes) owned.add(key);
  else owned.delete(key);
  keep(KEY.owned, [...owned]);
  set({ owned });
}

// Projects

/** Something was changed since the project was opened. Only such projects are worth keeping. */
let dirty = false;

/** Changes the project. Steps with the same `group` in a row become one undo step. What is typed in the code window has its steps there. */
export function edit(project: Project, group = ''): void {
  turn(addStep(state.history, project, group, group.startsWith('code.')));
}

/** Changes the project without a step: what a board or a card saved while it ran. */
export const keepQuietly = (project: Project): void => turn(quietly(state.history, project));

const turn = (history: Lanes): void => {
  if (history === state.history) return;
  set({ history });
  saveSoon();
};
export const undoStep = (lane: StepLane = 'circuit', times = 1): void => turn(goBack(state.history, lane, times));
export const redoStep = (lane: StepLane = 'circuit', times = 1): void => turn(goOn(state.history, lane, times));

let timer = 0;
export function saveSoon(): void {
  dirty = true;
  clearTimeout(timer);
  timer = window.setTimeout(saveNow, 400);
}

function saveNow(): void {
  clearTimeout(timer);
  const project = state.history.now;
  try {
    sessionStorage.setItem(KEY.open, JSON.stringify({ id: state.id, project }));
  } catch {
    // Only needed when the window is loaded again.
  }
  // While a new version is installed the desk can still be changed. The copy for the next start has to keep up.
  if (hasRestart()) keep(KEY.restart, { id: state.id, project });
  const known = storedProjects();
  if (!dirty || (!project.items.length && !known.some((r) => r.id === state.id))) return;
  const recent = [{ id: state.id, changed: Date.now(), project }, ...known.filter((r) => r.id !== state.id)];
  if (keep(KEY.recent, packed(recent))) dirty = false;
  else say(T.notSaved);
  set({ recent });
}
// The editors hand over their last letters first. Listeners of a window run in the order in which they came, also those with `capture`.
window.addEventListener('pagehide', () => {
  window.dispatchEvent(new Event('coff:leaving'));
  saveNow();
});

/** Puts the work away before the program closes for an update. The next start opens it again. Throws when there is no room for it. */
export function keepForRestart(): void {
  saveNow();
  if (dirty && state.history.now.items.length) throw new Error('not saved');
  keep(KEY.restart, { id: state.id, project: state.history.now });
}

const hasRestart = (): boolean => {
  try {
    return localStorage.getItem(KEY.restart) !== null;
  } catch {
    return false;
  }
};

/** The program stays open after all. Without this the next start would open an old copy. */
export function forgetRestart(): void {
  try {
    localStorage.removeItem(KEY.restart);
  } catch {
    // Nothing was put away either.
  }
}

window.addEventListener('storage', (e) => {
  if (e.key === KEY.recent) set({ recent: storedProjects() });
  if (e.key === KEY.owned) set({ owned: storedOwned() });
});

/** `note` is shown once the desk is there, because a change of page clears the last one. */
export async function openProject(project: Project, id = newId(), note?: Text): Promise<void> {
  // The last letters of an editor and the last words of a memory card still belong to the old one.
  window.dispatchEvent(new Event('coff:leaving'));
  saveNow();
  shutWays();
  const wanted = [...new Set(project.items.map((i) => i.item))];
  const found = await Promise.all(wanted.map((i) => (isOwn(i) ? withChips(loaded, project).get(i) : loadItem(i))));
  const missing = wanted.filter((_, i) => !found[i]);
  set({ id, history: startLanes(project), notice: null });
  markSaved(id, project);
  dirty = false;
  go({ screen: 'desk' });
  const chips = missing.filter(isOwn).map((i) => i.slice(OWN.length)).join(', ');
  if (chips) note = { tr: CHIPS.gone.tr.replace('{}', chips), en: CHIPS.gone.en.replace('{}', chips) };
  else if (missing.length) note = { tr: `${T.missingItems.tr}: ${missing.join(', ')}`, en: `${T.missingItems.en}: ${missing.join(', ')}` };
  note ??= lostEnds(project, withChips(loaded, project))[0]?.text;
  if (note) setTimeout(say, 50, note);
}

let swapWanted = false;
/** The desk asks for another board as soon as the next circuit is open. */
export const wantSwap = (): void => {
  swapWanted = true;
};
/** Says once whether it should ask. */
export const takeSwap = (): boolean => {
  const was = swapWanted;
  swapWanted = false;
  return was;
};

export const newProject = (): Promise<void> => openProject(emptyProject(''));

/** A circuit written as text, ours or Wokwi's, with its items loaded. */
export async function circuitIn(text: string): Promise<Project> {
  const diagram = readWokwi(text);
  if (diagram) {
    await Promise.all(wokwiItems(diagram).map(loadItem));
    return fromWokwi(diagram, state.items).project;
  }
  const project = readProject(text);
  await Promise.all(project.items.map((i) => loadItem(i.item)));
  return project;
}

export async function openFile(file: File): Promise<boolean> {
  try {
    await openArrival((await chipArrival(file, state.lang)) ?? (await readArrival(file, file.name)));
    return true;
  } catch (e) {
    if (e instanceof BrokenChip) return say(e.words()), true;
    if ((e as Error).message === 'too big') return say(SHARE.tooBig), true;
    return false;
  }
}

/** Puts something that came from outside onto the desk. */
export async function openArrival({ project, folder, name, apart, broken, film }: Arrival): Promise<void> {
  if (folder) return openWokwi(folder, name);
  if (!project) return;
  // The same file opened again is the same project.
  const text = writeProject(project);
  const same = storedProjects().find((r) => writeProject(r.project) === text);
  await openProject(project, same?.id, apart ? SHARE.apart : broken && leftOut(broken));
  if (!same) saveSoon();
  if (film) void bringFilm(state.id, film);
}

async function openWokwi(folder: WokwiFolder, name: string): Promise<void> {
  await Promise.all(wokwiFolderItems(folder).map(loadItem));
  const brought = fromWokwiFolder(folder, state.items, name === 'diagram' ? 'Wokwi' : name, { runs: runsSketches, speaks: speaksPython, headers: Object.keys(LIBRARIES) });
  if (!brought.project.items.length) return say(brought.unknown.length ? T.wokwiNothing : SHARE.empty);
  const id = newId();
  keepHands(id, new Map(Object.entries(brought.hands)));
  const told = brought.unknown.length || brought.lost || brought.notes.length || brought.scenarios.length || brought.libraries.some((l) => l.state !== 'built');
  await openProject(brought.project, id, told ? undefined : SHARE.opened);
  if (told) showReport({ id, brought });
  saveSoon();
}

export function forget(id: string): void {
  const films = forgetFilms(id);
  const known = storedProjects();
  const gone = known.find((r) => r.id === id);
  const recent = known.filter((r) => r.id !== id);
  keep(KEY.recent, packed(recent));
  if (id === state.id) {
    clearTimeout(timer);
    dirty = false;
    set({ id: newId(), history: startLanes(emptyProject('')) });
  }
  set({ recent });
  if (gone)
    say(T.projectRemoved, {
      label: T.undo,
      run: () => {
        const back = [...storedProjects(), gone].sort((a, b) => b.changed - a.changed);
        keep(KEY.recent, packed(back));
        set({ recent: back, notice: null });
        films();
      },
    });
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
