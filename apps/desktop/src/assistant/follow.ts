import { aroundCircuit, joined, readProject, writeProject, type Project } from '@coff/project';
import { ask, installed } from '../shell.ts';

/** What to do when the desk and the file are compared with what both of them were the last time they agreed. */
export type Turn =
  /** Nobody changed anything. */
  | 'rest'
  /** Only the desk changed: it goes into the file. */
  | 'write'
  /** Only the file changed: it goes onto the desk. */
  | 'take'
  /** Both changed, and to the same. */
  | 'agree'
  /** Both changed, and differently: the person decides. */
  | 'ask'
  /** The file is no circuit right now. Somebody may be in the middle of writing it. */
  | 'wait';

export function whoWins(before: string, desk: string, file: string | undefined): Turn {
  if (file === undefined) return 'wait';
  if (desk === file) return desk === before ? 'rest' : 'agree';
  if (file === before) return 'write';
  return desk === before ? 'take' : 'ask';
}

/** Folders with the programs of a circuit that are files of their own. The circuit alone is not all of it then. */
const programsOf = (text: string): readonly string[] => aroundCircuit(text.replace(/^\uFEFF/, '')).programs;

/** A circuit as one text, however it was written before. Undefined: this is no circuit, or its programs lie somewhere else. */
export function plain(text: string): string | undefined {
  try {
    return programsOf(text).length ? undefined : writeProject(readProject(text.replace(/^\uFEFF/, '')));
  } catch {
    return undefined;
  }
}

/** One file on the disk. */
export interface Followed {
  name: string;
  /** What people call it, when its name alone says nothing. */
  shown?: string;
  /** Where it lies. A browser does not tell. */
  path?: string;
  /** Its text. Undefined when nobody wrote into it since the last time. */
  read(): Promise<string | undefined>;
  write(text: string): Promise<void>;
  /** Programs of the circuit that are not there or cannot be read. */
  lost?(): readonly string[];
  /** Milliseconds between two looks. A file whose owner tells of every change costs nothing to look at. */
  pace?: number;
}

/** Nothing was written, because the file was changed since it was read. The next look sees what it is now. */
export class Newer extends Error {}

/** The desk, as much of it as this needs. */
export interface Table {
  /** Changes when another project is opened. */
  id(): string;
  project(): Project;
  /** Reads a circuit and brings everything that it needs. */
  load(text: string): Promise<Project>;
  /** Opens it as a project of its own. */
  open(project: Project): Promise<void>;
  /** Puts it in the place of the one that is there, as one undo step. `apart`: never as one with the step before. */
  put(project: Project, apart?: boolean): void;
}

export interface Following {
  name: string;
  path?: string;
  /**
   * `both`: the desk and the file changed at once, see `takeFile` and `keepDesk`. `broken`: the file is no circuit.
   * `gone`: it cannot be read. `unwritten`: it cannot be written.
   */
  state: 'calm' | 'both' | 'broken' | 'gone' | 'unwritten';
  /** How often the desk was renewed out of the file. */
  taken: number;
  /** With `broken`: programs that are missing. */
  lost?: readonly string[];
}

/** Milliseconds between two looks. */
const LOOK = 500;
/** Milliseconds after which the desk is written even though it is still being changed. */
const PATIENCE = 3000;
/** Milliseconds until something that could not be written is tried again, when nothing was changed meanwhile. */
const REST = 5000;
/** Looks that may go wrong before the person hears of it. Files are often away or half written for a moment. */
const MISSES = 6;

const sameList = (a: readonly string[] = [], b: readonly string[] = []): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** Keeps the desk and a file the same, whoever changes one of them. */
export class Follower {
  now: Following | null = null;
  private readonly table: Table;
  private readonly listeners = new Set<() => void>();
  private file: Followed | undefined;
  /** The project that was opened with it. The file is not for any other. */
  private id = '';
  /** What desk and file were when they last agreed. */
  private before = '';
  /** What the file is, as written there and as one text. */
  private raw = '';
  private there: string | undefined;
  /** What the desk was at the last look, and since when it differs from the file. */
  private seen: { project: Project; text: string } | undefined;
  private lately = '';
  private since: number | undefined;
  /** What could not be written, and when to try it again. */
  private failed: { text: string; until: number } | undefined;
  /** Somebody is about to close the window. */
  private hurry = false;
  private misses = 0;
  private busy = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(table: Table) {
    this.table = table;
    // The timers of a page in the background are slow. Whoever comes back wants to see what is new.
    globalThis.document?.addEventListener('visibilitychange', () => void (document.hidden || this.look()));
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  private set(next: Following | null): void {
    const { now } = this;
    if (now && next && now.state === next.state && now.taken === next.taken && now.name === next.name && sameList(now.lost, next.lost)) return;
    this.now = next;
    for (const l of this.listeners) l();
  }

  private say(state: Following['state'], taken = this.now?.taken ?? 0): void {
    if (!this.now) return;
    const { lost: _, ...rest } = this.now;
    const lost = state === 'broken' ? this.file?.lost?.() : undefined;
    this.set({ ...rest, state, taken, ...(lost?.length && { lost }) });
  }

  /** Opens the circuit in this file and follows it. `false`: there is none in it. */
  async open(file: Followed): Promise<boolean> {
    let project: Project;
    let text: string | undefined;
    try {
      text = await file.read();
      if (text === undefined || plain(text) === undefined) return false;
      project = await this.table.load(text);
    } catch {
      return false;
    }
    this.stop();
    await this.table.open(project);
    this.begin(file, text);
    return true;
  }

  /** Follows a file that was just written from the desk. `before`: when another circuit is in it, what both were the last time they agreed. */
  begin(file: Followed, text: string, before?: string): void {
    this.stop();
    this.file = file;
    this.id = this.table.id();
    this.raw = text;
    this.there = plain(text) ?? '';
    this.before = before ?? this.there;
    this.set({ name: file.shown ?? file.name, ...(file.path !== undefined && { path: file.path }), state: 'calm', taken: 0 });
    this.again();
  }

  stop(): void {
    clearTimeout(this.timer);
    this.file = undefined;
    this.seen = this.since = this.failed = undefined;
    this.lately = '';
    this.misses = 0;
    this.set(null);
  }

  private again(): void {
    clearTimeout(this.timer);
    if (this.file) this.timer = setTimeout(() => void this.look(), this.file.pace ?? LOOK);
  }

  /** Writes at once what still waits for a calm moment. */
  flush(): Promise<void> {
    this.hurry = this.file !== undefined;
    return this.look();
  }

  private get desk(): string {
    const project = this.table.project();
    if (this.seen?.project !== project) this.seen = { project, text: plain(writeProject(project)) ?? '' };
    return this.seen.text;
  }

  /** Compares desk and file once, and does what follows from it. */
  async look(at = performance.now()): Promise<void> {
    const { file } = this;
    if (!file || this.busy) return;
    if (this.table.id() !== this.id) return this.stop();
    this.busy = true;
    try {
      do {
        const { hurry } = this;
        this.hurry = false;
        await this.compare(file, at, hurry);
      } while (this.hurry && this.file === file);
    } finally {
      this.busy = false;
      if (this.file === file) this.again();
    }
  }

  private async compare(file: Followed, at: number, hurry: boolean): Promise<void> {
    try {
      const text = await file.read();
      if (text !== undefined) {
        this.raw = text;
        this.there = plain(text);
        this.misses = 0;
      }
    } catch {
      if (++this.misses >= MISSES) this.say('gone');
      return;
    }
    // Somebody opened another project or stopped it meanwhile.
    if (this.file !== file || this.table.id() !== this.id) return;
    const { desk } = this;
    const turn = whoWins(this.before, desk, this.there);
    if (turn !== 'write') this.since = undefined;
    if (turn === 'wait') {
      if (++this.misses >= MISSES) this.say('broken');
      return;
    }
    this.misses = 0;
    if (turn === 'ask') {
      const all = this.join(desk);
      return all === undefined ? this.say('both') : this.take(file, desk, all);
    }
    if (turn === 'take') return this.take(file, desk);
    if (turn === 'write') {
      const calm = hurry || desk === this.lately;
      this.lately = desk;
      this.since ??= at;
      if (!calm && at - this.since < (file.pace === undefined ? PATIENCE : PATIENCE / 3)) return this.now?.state === 'unwritten' ? undefined : this.say('calm');
      if (!hurry && this.failed?.text === desk && at < this.failed.until) return;
      try {
        await file.write(desk);
      } catch (e) {
        if (e instanceof Newer) return;
        this.failed = { text: desk, until: at + REST };
        return this.say('unwritten');
      }
      this.failed = undefined;
      this.raw = this.there = desk;
      this.since = undefined;
    }
    this.before = desk;
    this.say('calm');
  }

  /** Desk and file as one, when each of them was changed in another place. */
  private join(desk: string): string | undefined {
    try {
      const all = joined(readProject(this.before), readProject(desk), readProject(this.there!));
      return all && writeProject(all);
    } catch {
      return undefined;
    }
  }

  private async take(file: Followed, desk: string, text = this.raw): Promise<void> {
    const { there } = this;
    const project = await this.load(text);
    if (!project) return;
    // The parts took their time. If the person did something on the desk meanwhile, the next look asks.
    if (this.file !== file || this.table.id() !== this.id || this.desk !== desk) return;
    this.table.put(project);
    this.before = there!;
    this.say('calm', this.now!.taken + 1);
  }

  /** The circuit of the file with its parts. The next look tries again when one of them did not arrive. */
  private async load(raw: string): Promise<Project | undefined> {
    try {
      return await this.table.load(raw.replace(/^\uFEFF/, ''));
    } catch {
      this.say('broken');
      return undefined;
    }
  }

  /** Both changed: the desk becomes what is in the file. What was on the desk is one undo step away. */
  async takeFile(): Promise<void> {
    if (this.now?.state !== 'both' || !this.file || this.there === undefined) return;
    await this.take(this.file, this.desk);
  }

  /** Both changed: the file becomes what is on the desk. What was in the file is one undo step away. */
  async keepDesk(): Promise<void> {
    const { file, there, raw } = this;
    if (this.now?.state !== 'both' || !file || there === undefined) return;
    const other = await this.load(raw);
    if (!other || this.file !== file || this.table.id() !== this.id) return;
    const mine = this.table.project();
    this.table.put(other, true);
    this.table.put(mine, true);
    this.before = there;
    this.lately = this.desk;
    this.say('calm');
    await this.look();
  }
}

// ---- Where files come from ----

interface Handle extends FileSystemFileHandle {
  requestPermission?(wish: { mode: 'readwrite' }): Promise<PermissionState>;
}
type Picker = (options: Record<string, unknown>) => Promise<Handle | Handle[]>;
const picker = (name: 'showOpenFilePicker' | 'showSaveFilePicker'): Picker | undefined => (globalThis as unknown as Record<string, Picker | undefined>)[name];

const KIND = { types: [{ description: 'Coff.dev', accept: { 'application/json': ['.coff'] } }], id: 'coff' };

/** Some browsers do not let a page follow a file. The installed program always can. */
export const canFollow = (): boolean => installed() || (!!picker('showOpenFilePicker') && !!picker('showSaveFilePicker'));

/** A file that a page may use after the person chose it. */
export function pageFile(handle: Handle): Followed {
  let stamp = '';
  let apart: readonly string[] = [];
  return {
    name: handle.name,
    lost: () => apart,
    async read() {
      const file = await handle.getFile();
      const now = `${file.lastModified} ${file.size}`;
      if (now === stamp) return undefined;
      const text = await file.text();
      stamp = now;
      apart = programsOf(text);
      return text;
    },
    async write(text) {
      const to = await handle.createWritable();
      await to.write(text);
      await to.close();
    },
  };
}

/** A path as people know it. Windows puts something in front of a real one. */
export const readable = (path: string): string => path.replace(/^\\\\\?\\(UNC\\)?/, (_, share) => (share ? '\\\\' : ''));
export const lastOf = (path: string): string => path.split(/[\\/]/).at(-1)!;

/** A file that the window of the installed program holds, see src-tauri/src/follow.rs. */
export function shellFile(path: string): Followed {
  let stamp = '';
  let apart: readonly string[] = [];
  return {
    name: lastOf(path),
    path: readable(path),
    lost: () => apart,
    async read() {
      const seen = await ask<{ text: string; stamp: string } | null>('follow_read', { path, stamp });
      if (!seen) return undefined;
      stamp = seen.stamp;
      apart = programsOf(seen.text);
      return seen.text;
    },
    write: (text) => ask('follow_write', { path, text }),
  };
}

/** The person closed the question, which is no mistake. */
export const closed = (e: unknown): null => {
  if ((e as Error)?.name === 'AbortError') return null;
  throw e;
};

/** Asks for a file. `null`: the person does not want one. `at`: how the installed program goes on with the place of it. */
export async function chooseFile(at: (path: string) => Followed = shellFile): Promise<Followed | null> {
  if (installed()) {
    const path = await ask<string | null>('follow_open');
    return path === null ? null : at(path);
  }
  const picked = await picker('showOpenFilePicker')!(KIND).catch(closed);
  const handle = picked && (Array.isArray(picked) ? picked[0]! : picked);
  if (!handle) return null;
  // Asked now, because a page may only ask right after a click.
  if (handle.requestPermission && (await handle.requestPermission({ mode: 'readwrite' })) !== 'granted') return null;
  return pageFile(handle);
}

/** Asks where a new file should go and writes this into it. */
export async function chooseNew(name: string, text: string): Promise<Followed | null> {
  if (installed()) {
    const path = await ask<string | null>('follow_new', { name, text });
    return path === null ? null : shellFile(path);
  }
  const picked = await picker('showSaveFilePicker')!({ ...KIND, suggestedName: name }).catch(closed);
  if (!picked || Array.isArray(picked)) return null;
  const file = pageFile(picked);
  await file.write(text);
  return file;
}
