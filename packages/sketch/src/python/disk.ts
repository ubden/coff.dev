import type { Disk as Card } from '../devices/store-files.ts';
import { Lasting } from '../lasting.ts';
import { fromBytes, toBytes } from '../lex.ts';
import type { World } from '../machine.ts';
import type { Net } from '../net.ts';
import { OS_ERROR, raise } from './value.ts';

/** Bytes that the file system of a board holds. The rest of the flash belongs to MicroPython. */
const ROOM: Record<string, number> = { microbit: 30_000, rp2040: 1_441_792, esp32: 2_097_152, esp8266: 3_145_728, linux: 33_554_432 };

interface File {
  data: Uint8Array;
  /** Seconds since 2000 or 1970, as the clock of the board stood when it was written. */
  time: number;
}

/** Modules that are in Python itself. A file with such a name is never read: MicroPython, and Python 3 with those that it has open before the program starts. */
const INSIDE = [new Set(['sys', 'gc', 'micropython', 'builtins', 'math', 'errno']), new Set('_thread abc array atexit binascii builtins codecs errno fcntl gc io itertools math os select stat sys time zlib'.split(' '))] as const;
export const isInside = (name: string, three: boolean): boolean => INSIDE[three ? 1 : 0].has(name.split('.')[0]!);

/**
 * Where `import name` finds something in a folder. In MicroPython a folder comes before a file with the same name,
 * in Python 3 (`three`) only one with an `__init__.py` does.
 */
export function moduleIn(name: string, folder: string, isFile: (path: string) => boolean, isFolder: (path: string) => boolean, three = false): { path: string; folder?: string } | undefined {
  const path = (folder && `${folder}/`) + name.replaceAll('.', '/');
  const file = isFile(`${path}.py`) ? { path: `${path}.py` } : undefined;
  if (file && three && !isFile(`${path}/__init__.py`)) return file;
  return isFolder(path) ? { path: `${path}/__init__.py`, folder: path } : file;
}

/** What `..tones` means in a module. Undefined when it leads out of the package. `isPackage`: the module is the `__init__.py` of a folder. */
export function absolute(path: string, module: string, isPackage: boolean): string | undefined {
  const dots = /^\.*/.exec(path)![0].length;
  if (!dots) return path;
  const parts = module.split('.');
  parts.splice(parts.length - (dots - 1) - (isPackage ? 0 : 1));
  if (!parts.length || dots - (isPackage ? 1 : 0) > module.split('.').length) return undefined;
  return [...parts, ...(path.length > dots ? [path.slice(dots)] : [])].join('.');
}

/** A memory card that a program has hung into a folder. */
export interface Mount {
  /** Its files. Raises an error when the card is gone. */
  files(): Card;
  /** Bits in a second on its wires. */
  hertz: number;
  /** What the program gave to `mount`. */
  by: unknown;
  readonly?: boolean;
}

/** The files of a board. They stay when the program starts again. */
export class Disk {
  /** Full names without the first stroke: `data/log.csv`. */
  private readonly files = new Map<string, File>();
  private readonly folders = new Set<string>();
  readonly room: number;
  /** The folder of the program: empty, or `home/pi/` on a Raspberry Pi. */
  readonly home: string;
  /** Goes up with every change, for those who show the files. */
  version = 0;

  constructor(room: number, home = '') {
    this.room = room;
    this.home = home;
    if (home) for (const folder of ['home', 'home/pi', 'tmp']) this.folders.add(folder);
  }

  /** `/data/../log.csv` becomes `log.csv`. */
  static path(name: string, folder = ''): string {
    const out: string[] = [];
    for (const p of (name.startsWith('/') ? name : `${folder}/${name}`).split('/')) {
      if (p === '..') out.pop();
      else if (p && p !== '.') out.push(p);
    }
    return out.join('/');
  }

  /** Memory cards by the names of their folders. They are gone when the program starts again. */
  readonly mounts = new Map<string, Mount>();
  /** The card on which something lies. */
  mounted(path: string): Mount | undefined {
    return this.mounts.size ? this.mounts.get(path.split('/', 1)[0]!) : undefined;
  }
  /** Its files and the way to this one. A card keeps the names as bytes. */
  private on(path: string, changes = false): [card: Card, path: string] | undefined {
    const mount = this.mounted(path);
    if (!mount) return undefined;
    if (changes && mount.readonly) raise(OS_ERROR, 30);
    return [mount.files(), toBytes(path.slice(path.split('/', 1)[0]!.length) || '/')];
  }
  /** Bytes that there are, and how many of them are taken. */
  space(path: string): { room: number; used: number } {
    const [card] = this.on(path) ?? [];
    return card ?? this;
  }

  /** Whether this file came from the project, with the program. */
  isGiven = (path: string): boolean => this.put.has(path);

  /** Names of everything on it, with the bytes of each file. */
  list(): { name: string; size: number }[] {
    return [...this.files].map(([name, f]) => ({ name, size: f.data.length })).sort((a, b) => (a.name < b.name ? -1 : 1));
  }
  read(path: string): Uint8Array | undefined {
    const on = this.on(path);
    if (on) return on[0].read(on[1]);
    return this.files.get(path)?.data;
  }
  time(path: string): number {
    return this.files.get(path)?.time ?? 0;
  }
  /** False when it does not fit any more. */
  write(path: string, data: Uint8Array, time = 0): boolean {
    const on = this.on(path, true);
    if (on) return on[0].write(on[1], data);
    if (this.used - (this.files.get(path)?.data.length ?? 0) + data.length > this.room) return false;
    this.files.set(path, { data, time });
    this.version++;
    return true;
  }
  remove(path: string): boolean {
    const on = this.on(path, true);
    if (on) return on[0].remove(on[1]);
    this.version++;
    return this.files.delete(path);
  }

  isFolder(path: string): boolean {
    const on = this.on(path);
    return path === '' || (on ? on[1] === '/' || !!on[0].find(on[1])?.inside : this.folders.has(path));
  }
  addFolder(path: string): void {
    const on = this.on(path, true);
    if (on) return void on[0].make(on[1], true);
    this.folders.add(path);
    this.version++;
  }
  removeFolder(path: string): void {
    const on = this.on(path, true);
    if (on) return void on[0].drop(on[1]);
    this.folders.delete(path);
    this.version++;
  }
  /** Names directly in a folder. */
  inside(path: string): string[] {
    const on = this.on(path);
    if (on) return on[0].inside(on[0].find(on[1])!).map((e) => fromBytes(e.name));
    const from = path ? `${path}/` : '';
    return [...this.files.keys(), ...this.folders, ...this.mounts.keys()].filter((n) => n.startsWith(from) && n !== path && !n.slice(from.length).includes('/')).map((n) => n.slice(from.length)).sort();
  }
  rename(from: string, to: string): void {
    const on = this.on(from, true);
    if (on) return void on[0].rename(on[1], this.on(to)![1]);
    for (const [name, f] of [...this.files]) {
      if (name !== from && !name.startsWith(`${from}/`)) continue;
      this.files.delete(name);
      this.files.set(to + name.slice(from.length), f);
    }
    for (const name of [...this.folders]) {
      if (name !== from && !name.startsWith(`${from}/`)) continue;
      this.folders.delete(name);
      this.folders.add(to + name.slice(from.length));
    }
    this.version++;
  }

  /** Files are kept in blocks of 4096 bytes, and of 128 where there is little room. */
  get used(): number {
    const block = this.room < 100_000 ? 128 : 4096;
    let n = 2 * block;
    for (const f of this.files.values()) n += Math.ceil(f.data.length / block) * block;
    return n;
  }

  /** The files of the project that lie on it, as they were when they were put there. */
  private readonly put = new Map<string, string>();
  /**
   * Puts the program on it, as `main.py`, and the files that belong to it. A list or a log that the program has written
   * into since then stays as it is, until somebody changes it in the project. False when they do not fit.
   */
  program(source: string, more: ReadonlyMap<string, string> = new Map()): boolean {
    this.mounts.clear();
    const all = [['main.py', source] as const, ...more].map(([path, text]) => [this.home + path, text] as const);
    const names = new Set(all.map(([path]) => path));
    for (const path of this.put.keys()) if (!names.has(path)) {
      this.put.delete(path);
      this.remove(path);
    }
    return all.every(([path, text]) => {
      if (this.put.get(path) === text && !path.endsWith('.py')) return true;
      const data = new TextEncoder().encode(text);
      const there = this.files.get(path);
      this.put.set(path, text);
      if (there?.data.length === data.length && there.data.every((b, i) => b === data[i])) return true;
      const parts = path.split('/');
      for (let i = 1; i < parts.length; i++) this.folders.add(parts.slice(0, i).join('/'));
      return this.write(path, data);
    });
  }

  /** A file that `import name` finds in this folder: `name.py`, or a folder with this name. That may have no `__init__.py`, and is `bare` then. */
  module(name: string, folder = this.home.slice(0, -1)): { path: string; source: string; folder?: string; bare?: boolean } | undefined {
    const there = moduleIn(name, folder, (p) => !!this.read(p), (p) => this.isFolder(p), !!this.home);
    return there && { ...there, source: new TextDecoder().decode(this.read(there.path)), ...(!this.read(there.path) && { bare: true }) };
  }
}

/** The files belong to a board on a desk, not to its program. */
const disks = new Lasting<Disk>();

/** The files of a board, for those who show them. `net`: the network of its desk, `rig.net`. A board that never ran Python has none. */
export const diskAt = (net: Net, uid: string): Disk | undefined => disks.find(net, uid);

/** The files of the board that a program runs on. */
export const diskOf = (board: Pick<World, 'net' | 'uid' | 'chip'>): Disk => disks.of(board, () => new Disk(ROOM[board.chip.family] ?? ROOM['rp2040']!, board.chip.family === 'linux' ? 'home/pi/' : ''));
