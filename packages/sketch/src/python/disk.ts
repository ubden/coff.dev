import { Lasting } from '../lasting.ts';
import type { World } from '../machine.ts';
import type { Net } from '../net.ts';

/** Bytes that the file system of a board holds. The rest of the flash belongs to MicroPython. */
const ROOM: Record<string, number> = { rp2040: 1_441_792, esp32: 2_097_152, esp8266: 3_145_728, linux: 33_554_432 };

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

  /** Names of everything on it, with the bytes of each file. */
  list(): { name: string; size: number }[] {
    return [...this.files].map(([name, f]) => ({ name, size: f.data.length })).sort((a, b) => (a.name < b.name ? -1 : 1));
  }
  read(path: string): Uint8Array | undefined {
    return this.files.get(path)?.data;
  }
  time(path: string): number {
    return this.files.get(path)?.time ?? 0;
  }
  /** False when it does not fit any more. */
  write(path: string, data: Uint8Array, time = 0): boolean {
    if (this.used - (this.files.get(path)?.data.length ?? 0) + data.length > this.room) return false;
    this.files.set(path, { data, time });
    this.version++;
    return true;
  }
  remove(path: string): boolean {
    this.version++;
    return this.files.delete(path);
  }

  isFolder(path: string): boolean {
    return path === '' || this.folders.has(path);
  }
  addFolder(path: string): void {
    this.folders.add(path);
    this.version++;
  }
  removeFolder(path: string): void {
    this.folders.delete(path);
    this.version++;
  }
  /** Names directly in a folder. */
  inside(path: string): string[] {
    const from = path ? `${path}/` : '';
    return [...this.files.keys(), ...this.folders].filter((n) => n.startsWith(from) && n !== path && !n.slice(from.length).includes('/')).map((n) => n.slice(from.length)).sort();
  }
  rename(from: string, to: string): void {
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

  /** Files are kept in blocks of 4096 bytes. */
  get used(): number {
    let n = 8192;
    for (const f of this.files.values()) n += Math.ceil(f.data.length / 4096) * 4096;
    return n;
  }

  /** The files of the project that lie on it, as they were when they were put there. */
  private readonly put = new Map<string, string>();
  /**
   * Puts the program on it, as `main.py`, and the files that belong to it. A list or a log that the program has written
   * into since then stays as it is, until somebody changes it in the project. False when they do not fit.
   */
  program(source: string, more: ReadonlyMap<string, string> = new Map()): boolean {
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
    const there = moduleIn(name, folder, (p) => this.files.has(p), (p) => this.folders.has(p), !!this.home);
    return there && { ...there, source: new TextDecoder().decode(this.read(there.path)), ...(!this.files.has(there.path) && { bare: true }) };
  }
}

/** The files belong to a board on a desk, not to its program. */
const disks = new Lasting<Disk>();

/** The files of a board, for those who show them. `net`: the network of its desk, `rig.net`. A board that never ran Python has none. */
export const diskAt = (net: Net, uid: string): Disk | undefined => disks.find(net, uid);

/** The files of the board that a program runs on. */
export const diskOf = (board: World): Disk => disks.of(board, () => new Disk(ROOM[board.chip.family] ?? ROOM['rp2040']!, board.chip.family === 'linux' ? 'home/pi/' : ''));
