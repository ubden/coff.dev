import { FILM_ROOM, Filming, FilmReader, packFilm, unpackFilm, type Film, type Items, type Picture, type PinSource, type PinState, type Project } from '@coff/project';
import { useSyncExternalStore } from 'react';
import type { Run } from './run.ts';

/** Recordings that stay with a project, and on this computer altogether. The oldest ones go first. */
export const FILMS_KEPT = { project: 8, all: 40 } as const;

/** A recording in the list. */
export interface KeptFilm {
  key: string;
  /** Desk it belongs to. */
  id: string;
  name: string;
  made: number;
  seconds: number;
  /** Made short, as it stands in a saved page. */
  packed: string;
}

// ---- where they are kept

const NAME = 'films';
let store: Promise<IDBDatabase | undefined> | undefined;
const openStore = (): Promise<IDBDatabase | undefined> =>
  (store ??= new Promise((done) => {
    try {
      const asked = indexedDB.open('coff-films', 1);
      asked.onupgradeneeded = () => asked.result.createObjectStore(NAME, { keyPath: 'key' });
      asked.onerror = asked.onblocked = () => done(undefined);
      asked.onsuccess = () => done(asked.result);
    } catch {
      // Some browsers forbid it in a private window. Then a recording lasts as long as the window.
      done(undefined);
    }
  }));

/** Everything that is known in this window, also when nothing can be stored. */
let known: Promise<Map<string, KeptFilm>> | undefined;
const all = (): Promise<Map<string, KeptFilm>> =>
  (known ??= openStore().then(
    (db) =>
      new Promise((done) => {
        const map = new Map<string, KeptFilm>();
        if (!db) return done(map);
        const asked = db.transaction(NAME).objectStore(NAME).getAll();
        asked.onerror = () => done(map);
        asked.onsuccess = () => {
          for (const f of asked.result as KeptFilm[]) if (typeof f?.key === 'string' && typeof f.packed === 'string') map.set(f.key, f);
          done(map);
        };
      }),
  ));

async function write(change: (all: IDBObjectStore) => void): Promise<void> {
  const db = await openStore();
  if (!db) return;
  try {
    const place = db.transaction(NAME, 'readwrite');
    change(place.objectStore(NAME));
    // A full disk only means that the recording is gone with the window.
    await new Promise<void>((done) => (place.oncomplete = place.onabort = place.onerror = () => done()));
  } catch {
    // The same.
  }
}

/** Recordings that have to make room for a new one of this desk. */
export function toDrop(films: readonly KeptFilm[], id: string): KeptFilm[] {
  const old = [...films].sort((a, b) => a.made - b.made);
  const own = old.filter((f) => f.id === id);
  const gone = own.slice(0, Math.max(0, own.length - FILMS_KEPT.project));
  const left = old.filter((f) => !gone.includes(f));
  return [...gone, ...left.slice(0, Math.max(0, left.length - FILMS_KEPT.all))];
}

export async function keepFilm(id: string, film: Film): Promise<KeptFilm> {
  const films = await all();
  const kept: KeptFilm = { key: `${id}/${film.made}`, id, name: film.name, made: film.made, seconds: film.frames / film.rate, packed: await packFilm(film) };
  films.set(kept.key, kept);
  const gone = toDrop([...films.values()], id);
  for (const { key } of gone) films.delete(key);
  await write((place) => {
    place.put(kept);
    for (const { key } of gone) place.delete(key);
  });
  tell();
  return kept;
}

/** Returns what puts it back. */
export async function dropFilm(key: string): Promise<() => void> {
  const films = await all();
  const gone = films.get(key);
  films.delete(key);
  if (state.playing?.key === key) closeFilm();
  await write((place) => place.delete(key));
  tell();
  return () => void (gone && bringBack([gone]));
}

async function bringBack(gone: readonly KeptFilm[]): Promise<void> {
  const films = await all();
  for (const f of gone) films.set(f.key, f);
  await write((place) => gone.forEach((f) => place.put(f)));
  tell();
}

/** A project that is forgotten takes its recordings with it. Returns what puts them back. */
export function forgetFilms(id: string): () => void {
  const gone = all().then(async (films) => {
    const own = [...films.values()].filter((f) => f.id === id);
    for (const { key } of own) films.delete(key);
    if (own.length) await write((place) => own.forEach(({ key }) => place.delete(key)));
    return own;
  });
  return () => void gone.then(bringBack);
}

/** The newest first. */
export const filmsOf = async (id: string): Promise<KeptFilm[]> => [...(await all()).values()].filter((f) => f.id === id).sort((a, b) => b.made - a.made);

/** A recording that came along in a saved page. */
export async function bringFilm(id: string, packed: string): Promise<void> {
  const film = await unpackFilm(packed);
  if (film && !(await filmsOf(id)).some((f) => f.made === film.made)) await keepFilm(id, film);
}

// ---- what happens right now

/** A recording that is played back. For the drawing it is a source of values as a running circuit is. */
export class FilmPlay implements PinSource {
  readonly kind = 'simulation';
  readonly key: string;
  readonly reader: FilmReader;
  playing = false;
  private exact = 0;
  private before = 0;
  private timer = 0;
  private readonly watchers = new Set<() => void>();

  constructor(key: string, film: Film) {
    this.key = key;
    this.reader = new FilmReader(film);
  }

  get film(): Film {
    return this.reader.film;
  }
  get frame(): number {
    return this.reader.frame;
  }

  read = (uid: string, pin: string): PinState | undefined => this.reader.read(uid, pin);
  screen = (uid: string): Picture | undefined => this.reader.screen(uid);
  turn = (uid: string): number | undefined => this.reader.turn(uid);
  lean = (uid: string): readonly [number, number] | undefined => this.reader.lean(uid);
  wire = (id: string): number | undefined => this.reader.wire(id);
  burnt = (uid: string): boolean => this.reader.burnt(uid);
  subscribe = (changed: () => void): (() => void) => (this.watchers.add(changed), () => this.watchers.delete(changed));

  /** Goes to a moment and stays there, or goes on from there while it plays. */
  seek(frame: number): void {
    this.exact = this.reader.frame = Math.max(0, Math.min(this.film.frames, Math.round(frame)));
    this.told();
  }

  play(): void {
    if (this.playing) return;
    if (this.frame >= this.film.frames) this.seek(0);
    this.playing = true;
    this.before = performance.now();
    this.timer = requestAnimationFrame(this.step);
    this.told();
  }

  pause(): void {
    cancelAnimationFrame(this.timer);
    this.playing = false;
    this.told();
  }

  private readonly step = (now: number): void => {
    this.exact = Math.min(this.film.frames, this.exact + (Math.max(0, now - this.before) / 1000) * this.film.rate);
    this.before = now;
    const frame = Math.floor(this.exact);
    if (frame !== this.reader.frame) {
      this.reader.frame = frame;
      this.told();
    }
    if (this.exact >= this.film.frames) this.pause();
    else this.timer = requestAnimationFrame(this.step);
  };

  private told(): void {
    for (const w of this.watchers) w();
  }
}

/** Writes a recording while the circuit runs. The time of a pause does not count. */
class Camera {
  readonly id: string;
  seconds = 0;
  private readonly run: Run;
  private readonly filming: Filming;
  private readonly timer: number;
  private readonly refresh: () => void;
  private before = performance.now();

  constructor(id: string, run: Run, project: Project, items: Items, name: string) {
    this.id = id;
    this.run = run;
    const boards = project.items.filter((p) => items.get(p.item)?.kind === 'board').map((p) => p.uid);
    // The circuit gives out new values for each picture, and a recording has one source.
    let now = run.moment;
    this.refresh = () => (now = run.moment);
    const source: PinSource = { ...run.source, read: (uid, pin) => now.read(uid, pin), wire: (id) => now.wire?.(id) };
    this.filming = new Filming(project, items, source, () => boards.map((uid) => [uid, run.controller(uid)?.text ?? ''] as const), name);
    this.filming.shoot(0);
    this.timer = window.setInterval(this.look, 1000 / FILM_ROOM.rate);
  }

  private readonly look = (): void => {
    const now = performance.now();
    if (!this.run.paused) this.seconds += (now - this.before) / 1000;
    this.before = now;
    this.refresh();
    if (!this.filming.shoot(this.seconds)) void finishFilm();
    else tell();
  };

  end(): Film {
    window.clearInterval(this.timer);
    return this.filming.film;
  }
}

interface State {
  /** The panel is open. */
  open: boolean;
  camera: Camera | null;
  playing: FilmPlay | null;
  /** Rises with every change of the list. */
  version: number;
}

let state: State = { open: false, camera: null, playing: null, version: 0 };
const listeners = new Set<() => void>();
const set = (next: Partial<State>): void => {
  state = { ...state, ...next };
  for (const l of listeners) l();
};
const tell = (): void => set({ version: state.version + 1 });
export const useFilms = (): State =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  );

export const openFilms = (open: boolean): void => {
  if (!open) (closeFilm(), void finishFilm(false));
  set({ open });
};

export function startFilm(id: string, run: Run, project: Project, items: Items, name: string): void {
  closeFilm();
  state.camera?.end();
  set({ open: true, camera: new Camera(id, run, project, items, name) });
}

/** The end of a recording: it goes into the list and can be watched at once. */
export async function finishFilm(show = true): Promise<void> {
  const { camera } = state;
  if (!camera) return;
  const film = camera.end();
  set({ camera: null });
  if (!film.frames) return;
  const kept = await keepFilm(camera.id, film);
  if (show && state.open && !state.camera) set({ playing: new FilmPlay(kept.key, film) });
}

export async function watchFilm({ key, packed }: KeptFilm): Promise<boolean> {
  const film = await unpackFilm(packed);
  if (!film) return false;
  closeFilm();
  set({ playing: new FilmPlay(key, film) });
  return true;
}

export function closeFilm(): void {
  state.playing?.pause();
  if (state.playing) set({ playing: null });
}

