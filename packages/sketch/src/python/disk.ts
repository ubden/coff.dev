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

  /** Puts the program on it, as `main.py`. */
  program(source: string): void {
    const data = new TextEncoder().encode(source);
    const there = this.files.get(`${this.home}main.py`);
    if (!there || there.data.length !== data.length || there.data.some((b, i) => b !== data[i])) this.write(`${this.home}main.py`, data);
  }

  /** A file that `import name` finds: `name.py`, or the folder of a library. */
  module(name: string): { path: string; source: string } | undefined {
    const file = this.home + name.replaceAll('.', '/');
    for (const path of [`${file}.py`, `${file}/__init__.py`, `lib/${file}.py`, `lib/${file}/__init__.py`]) {
      const data = this.read(path);
      if (data) return { path, source: new TextDecoder().decode(data) };
    }
    return undefined;
  }
}

/** The files belong to a board on a desk, not to its program. */
const disks = new Lasting<Disk>();

/** The files of a board, for those who show them. `net`: the network of its desk, `rig.net`. A board that never ran Python has none. */
export const diskAt = (net: Net, uid: string): Disk | undefined => disks.find(net, uid);

/** The files of the board that a program runs on. */
export const diskOf = (board: World): Disk => disks.of(board, () => new Disk(ROOM[board.chip.family] ?? ROOM['rp2040']!, board.chip.family === 'linux' ? 'home/pi/' : ''));
