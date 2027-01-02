import { cardBytes, sameCard, type CardFile } from '@coff/project';
import { readable, toBytes } from '../lex.ts';
import { handOver, Lasting } from '../lasting.ts';
import type { World } from '../machine.ts';
import type { Rig } from '../rig.ts';
import type { Device } from './device.ts';
import { savedBy } from './store-kept.ts';

/** Files of a card or a board, as the screen shows them. A path starts with "/". */
export interface Files {
  /** Goes up whenever something changes. */
  readonly version: number;
  /** Bytes that are taken, and how many there are. */
  readonly used: number;
  readonly room: number;
  /** Every file, folders after each other. */
  list(): { path: string; size: number }[];
  read(path: string): Uint8Array | undefined;
  /** Puts a file there, in place of an old one with this name. False: it does not fit or the name does not work. */
  write(path: string, bytes: Uint8Array): boolean;
  remove(path: string): boolean;
}

/** What a part or a board keeps without power. */
export interface Stored {
  files?: Files | undefined;
  /** Every byte of a memory chip. */
  cells?: Uint8Array | undefined;
  /** Small values that a program keeps by their names. */
  values?: { name: string; value: string }[] | undefined;
}

/** A file or a folder. */
export interface Entry {
  name: string;
  /** What is in it, when it is a folder. */
  inside?: Map<string, Entry>;
  /** Room for the bytes, mostly longer than the file. */
  bytes: Uint8Array;
  /** Bytes of the file as the list of files says. What was written since the last close() or flush() is not in it. */
  size: number;
  /** Something was written that the list of files does not know yet. */
  loose?: boolean;
}

export interface Shape {
  room: number;
  /** A file takes whole blocks. */
  block: number;
  /** Blocks that are taken before there is any file. */
  taken: number;
  /** "a.txt" and "A.TXT" are the same file. */
  caseless?: boolean;
  /** There are no folders: "/" is a letter like any other. */
  flat?: boolean;
  /** The longest name. */
  longest: number;
}

/** So much stays in the memory of the computer. A card holds more, but no trial fills it. */
const MOST = 32 * 1024 * 1024;

/** A place for files, the same for memory cards and for the flash of a board. */
export class Disk implements Files {
  version = 0;
  readonly shape: Shape;
  /** Called before the screen looks, so that whoever writes can put things in order. */
  tidy: (() => void) | undefined;
  private root = new Map<string, Entry>();

  constructor(shape: Shape) {
    this.shape = shape;
  }

  get room(): number {
    return this.shape.room;
  }
  get used(): number {
    const { block, taken } = this.shape;
    let blocks = taken;
    for (const { entry } of this.each()) blocks += entry.inside ? 1 : Math.ceil(entry.size / block);
    return blocks * block;
  }

  /** The words of a path without empty ones: "/logs/a.txt" is logs and a.txt. */
  private words(path: string): string[] {
    const clean = path.replace(/^\/+/, '');
    return this.shape.flat ? [clean].filter(Boolean) : clean.split('/').filter(Boolean);
  }
  private key = (name: string): string => (this.shape.caseless ? name.toUpperCase() : name);

  private folder(words: readonly string[]): Map<string, Entry> | undefined {
    let here: Map<string, Entry> | undefined = this.root;
    for (const word of words) here = this.at(here, word)?.inside;
    return here;
  }
  private at(folder: Map<string, Entry> | undefined, name: string): Entry | undefined {
    if (!folder) return undefined;
    const found = folder.get(this.key(name));
    // Old programs know a file with a long name by its short one.
    return found ?? (this.shape.caseless && name.includes('~') ? [...folder.values()].find((e) => shortName(e, folder) === name.toUpperCase()) : undefined);
  }

  /** A file or a folder. The path "/" is the first folder. */
  find(path: string): Entry | undefined {
    const words = this.words(path);
    if (!words.length) return { name: '/', inside: this.root, bytes: NONE, size: 0 };
    return this.at(this.folder(words.slice(0, -1)), words.at(-1)!);
  }

  /** What is in a folder, in the order in which it came. */
  inside(folder: Entry): Entry[] {
    return [...(folder.inside?.values() ?? [])];
  }
  /** The name of eight letters, a point and three, as the SD library of the Arduino boards sees it. */
  short(entry: Entry, path: string): string {
    return shortName(entry, this.folder(this.words(path).slice(0, -1)));
  }

  /** Makes an empty file or a folder. Undefined: the folder around it is missing, or the name does not work. */
  make(path: string, isFolder = false): Entry | undefined {
    const words = this.words(path);
    const name = words.at(-1);
    const folder = this.folder(words.slice(0, -1));
    if (!name || !folder || name.length > this.shape.longest || (isFolder && this.shape.flat) || this.at(folder, name)) return undefined;
    const entry: Entry = { name, bytes: NONE, size: 0, ...(isFolder && { inside: new Map() }) };
    folder.set(this.key(name), entry);
    this.version++;
    return entry;
  }

  /** Takes a file or an empty folder away. */
  drop(path: string): boolean {
    const words = this.words(path);
    const folder = this.folder(words.slice(0, -1));
    const entry = words.length ? this.at(folder, words.at(-1)!) : undefined;
    if (!entry || entry.inside?.size) return false;
    folder!.delete(this.key(entry.name));
    this.version++;
    return true;
  }

  rename(from: string, to: string): boolean {
    const entry = this.find(from);
    if (!entry || entry.name === '/' || this.find(to)) return false;
    const next = this.make(to, !!entry.inside && !this.shape.flat);
    if (!next) return false;
    Object.assign(next, { ...entry, name: next.name });
    const words = this.words(from);
    this.folder(words.slice(0, -1))!.delete(this.key(entry.name));
    return true;
  }

  /** Puts bytes into a file from `at` on. Gives how many found room. `end`: how long the file is by now. */
  put(entry: Entry, at: number, bytes: ArrayLike<number>, end: number): number {
    const free = Math.min(this.room - this.used, MOST - this.held) + Math.ceil(entry.size / this.shape.block) * this.shape.block;
    const count = Math.max(0, Math.min(bytes.length, free - at));
    if (at + count > entry.bytes.length) {
      const longer = new Uint8Array(Math.max(64, at + count, entry.bytes.length * 2));
      longer.set(entry.bytes.subarray(0, end));
      entry.bytes = longer;
    }
    for (let i = 0; i < count; i++) entry.bytes[at + i] = bytes[i]!;
    if (count) entry.loose = true;
    return count;
  }
  private get held(): number {
    let sum = 0;
    for (const { entry } of this.each()) sum += entry.size;
    return sum;
  }

  /** The list of files learns how long a file is. */
  save(entry: Entry, size: number): void {
    entry.loose = false;
    entry.size = size;
    this.version++;
  }

  clear(): void {
    this.root = new Map();
    this.version++;
  }

  private *each(folder = this.root, before = '/'): Iterable<{ path: string; entry: Entry }> {
    for (const entry of folder.values()) {
      yield { path: before + entry.name, entry };
      if (entry.inside) yield* this.each(entry.inside, `${before}${entry.name}/`);
    }
  }

  // For the screen

  list(): { path: string; size: number }[] {
    this.tidy?.();
    return [...this.each()].flatMap(({ path, entry }) => (entry.inside ? [] : [{ path, size: entry.size }]));
  }
  read(path: string): Uint8Array | undefined {
    this.tidy?.();
    const entry = this.find(path);
    return entry && !entry.inside ? entry.bytes.slice(0, entry.size) : undefined;
  }
  write(path: string, bytes: Uint8Array): boolean {
    const old = this.find(path);
    if (old?.inside) return false;
    const entry = old ?? this.make(path);
    if (!entry) return false;
    const before = { bytes: entry.bytes, size: entry.size };
    Object.assign(entry, { bytes: NONE, size: 0 });
    if (this.put(entry, 0, bytes, 0) < bytes.length) {
      // Half a file helps nobody.
      if (old) Object.assign(entry, before, { loose: false });
      else this.drop(path);
      return false;
    }
    this.save(entry, bytes.length);
    return true;
  }
  remove(path: string): boolean {
    return this.drop(path);
  }
}
const NONE = new Uint8Array(0);

/** Eight letters, a point and three. The letters are those that FAT allows in short names. */
export const isShort = (name: string): boolean => /^[A-Z0-9!#$%&'()@^_`{}~-]{1,8}(\.[A-Z0-9!#$%&'()@^_`{}~-]{0,3})?$/i.test(name);

/** The second name that a computer gives a file with a long one: "temperature.csv" is also "TEMPER~1.CSV". */
function shortName(entry: Entry, folder: Map<string, Entry> | undefined): string {
  if (isShort(entry.name)) return entry.name.toUpperCase();
  const parts = (name: string): [string, string] => {
    const dot = name.lastIndexOf('.');
    const clean = (text: string, most: number) => text.toUpperCase().replace(/[ .]/g, '').replace(/[^A-Z0-9!#$%&'()@^_`{}~-]/g, '_').slice(0, most);
    return dot > 0 ? [clean(name.slice(0, dot), 6), clean(name.slice(dot + 1), 3)] : [clean(name, 6), ''];
  };
  const [first, last] = parts(entry.name);
  const alike = [...(folder?.values() ?? [])].filter((e) => !isShort(e.name) && parts(e.name).join('.') === `${first}.${last}`);
  return `${first}~${Math.max(0, alike.indexOf(entry)) + 1}${last && `.${last}`}`;
}

/** Puts files with their folders on a card. Gives the names of those that found no place. */
export function lay(disk: Disk, files: readonly { name: string; data: Uint8Array }[]): string[] {
  return files.flatMap(({ name, data }) => {
    // A program writes a name with the letters of its own text, and those are bytes.
    const words = toBytes(name.normalize('NFC')).split('/');
    for (let i = 1; i < words.length; i++) disk.make(`/${words.slice(0, i).join('/')}`, true);
    return disk.write(`/${words.join('/')}`, data) ? [] : [name];
  });
}

/** A card comes with the files that the project keeps for it. */
export function stock(device: Device, stored: readonly CardFile[] | undefined): void {
  const { files } = device as Device & { files?: unknown };
  if (stored && files instanceof Disk) lay(files, stored.map((f) => ({ name: f.name, data: cardBytes(f) })));
}

/** A value that the ESP32 keeps in the part of its flash that is called NVS. */
export interface Kept {
  type: 'I8' | 'U8' | 'I16' | 'U16' | 'I32' | 'U32' | 'I64' | 'U64' | 'STR' | 'BLOB';
  value: number | string | number[];
  /** As the screen shows it. */
  text: string;
}

/** The ways in which the flash of a board can keep files. */
export type Format = 'spiffs' | 'littlefs' | 'fat';

/** The flash of a board. It survives a reset and also a new program. */
export class Flash {
  /** Files, from the moment on at which a program asks for them. */
  disk: Disk | undefined;
  /** The way in which the files are kept. Undefined: nobody has formatted it yet. */
  format: Format | undefined;
  /** Values by name, in groups that have a name too. */
  readonly groups = new Map<string, Map<string, Kept>>();
  /** Files that another language keeps on this board, for example MicroPython. */
  other: Files | undefined;
  /** What the project kept. It lies there as soon as a program opens the area for files in the same way. */
  parked: { format: Format; files: { name: string; data: Uint8Array }[] } | undefined;

  /** The area for files, made ready in this way. */
  prepare(format: Format, shape: Shape): Disk {
    const { parked } = this;
    this.disk = new Disk(shape);
    this.format = format;
    this.parked = undefined;
    if (parked?.format === format) lay(this.disk, parked.files);
    return this.disk;
  }
}

const flashes = new Lasting<Flash>();

/** The flash of a board. */
export const flashOf = (board: Pick<World, 'net' | 'uid'>): Flash => flashes.of(board, () => new Flash());

/** What a part or a board keeps without power, for the screen. Undefined: nothing, or nobody has asked for it yet. */
export function storedIn(thing: Device | World): Stored | undefined {
  if ('site' in thing) {
    const { files, cells } = thing as Device & Stored;
    return files || cells ? { files, cells } : undefined;
  }
  const { disk, other, groups } = flashOf(thing);
  const values = [...groups].flatMap(([group, all]) => [...all].map(([name, { text }]) => ({ name: readable(`${group} / ${name}`), value: readable(text) })));
  return disk || other || values.length ? { files: other ?? disk, ...(values.length && { values }) } : undefined;
}

/** The power was off for a while: a new desk gets what its boards, cards and memory chips had stored on the old one. */
export function keepStored(from: Rig, to: Rig): void {
  handOver(from.net, to.net);
  const before = new Map([...from.wiring.all()].map(({ device }) => [device.site.uid, device as Device & Stored]));
  // Where the project keeps what is saved, it has come out of the project already. Only what was too much for the project is still on the old one.
  const kept = new Set(
    to.bench.project.items.flatMap((p) => {
      const was = p.keeps && savedBy(from, p.uid);
      if (!p.keeps || (was && was.over && sameCard(was.kept, p.kept) && (!was.stored || sameCard(was.stored, p.stored)))) return [];
      return [p.uid];
    }),
  );
  for (const p of to.bench.project.items) if (p.keeps && !kept.has(p.uid)) to.stocked.add(p.uid);
  for (const { device } of to.wiring.all()) {
    const old = before.get(device.site.uid);
    if (kept.has(to.wiring.homeOf(device.site.uid)) || !old || old.site.item.id !== device.site.item.id) continue;
    const now = device as Device & { files?: Files; cells?: Uint8Array };
    if (old.cells) now.cells?.set(old.cells);
    if (old.files) now.files = old.files;
    now.resume(old);
  }
}
