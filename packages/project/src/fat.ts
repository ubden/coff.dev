import { isCardPath } from './card.ts';
import type { Loose } from './zip.ts';

/**
 * Images of memory cards, byte for byte as a card reader copies them. The format is the one of the "FAT32 File System
 * Specification" of Microsoft (version 1.03), which describes FAT12 and FAT16 too, with long names.
 */

export type Kind = 'FAT12' | 'FAT16' | 'FAT32';

export interface CardImage {
  kind: Kind;
  /** Bytes that the card can hold. */
  room: number;
  files: Loose[];
  /** Files that were left out, because there are too many or they are too big. */
  over: number;
}

const SECTOR = 512;
/** So much is taken out of an image, and the longest image that is written. */
export const IMAGE_ROOM = { files: 1000, bytes: 32 * 1024 * 1024, depth: 8, table: 32 * 1024 * 1024, most: 128 * 1024 * 1024 } as const;
/** An entry in a folder: 32 bytes. */
const ENTRY = 32;
const FOLDER = 0x10;
const LABEL = 0x08;
const LONG = 0x0f;
/** Letters of a long name in one entry, by their places. */
const PLACES = [1, 3, 5, 7, 9, 14, 16, 18, 20, 22, 24, 28, 30];

// ---- Reading ----

/** Opens the image of a card. It is read in pieces, so it may be as big as a real card. Throws an Error when it is none. */
export async function readImage(image: Blob): Promise<CardImage> {
  const read = async (at: number, length: number): Promise<DataView> => {
    if (at < 0 || length < 0 || at + length > image.size) throw new Error('structure');
    return new DataView(await image.slice(at, at + length).arrayBuffer());
  };
  let start = 0;
  let boot = await read(0, SECTOR);
  if (boot.getUint16(510, true) !== 0xaa55) throw new Error('structure');
  if (!isVolume(boot)) {
    // A list of partitions comes first. The one that begins first is the one of the card.
    const starts = [0, 1, 2, 3].map((i) => ({ kind: boot.getUint8(446 + i * 16 + 4), first: boot.getUint32(446 + i * 16 + 8, true) })).filter((p) => p.kind && p.first).sort((a, b) => a.first - b.first);
    if (!starts.length) throw new Error('structure');
    start = starts[0]!.first * SECTOR;
    boot = await read(start, SECTOR);
    if (!isVolume(boot)) throw new Error('structure');
  }
  const sector = boot.getUint16(11, true);
  const block = boot.getUint8(13) * sector;
  const [reserved, copies, entries] = [boot.getUint16(14, true), boot.getUint8(16), boot.getUint16(17, true)];
  const sectors = boot.getUint16(19, true) || boot.getUint32(32, true);
  const table = boot.getUint16(22, true) || boot.getUint32(36, true);
  const top = start + (reserved + copies * table) * sector;
  const data = top + Math.ceil((entries * ENTRY) / sector) * sector;
  const blocks = Math.floor((start + sectors * sector - data) / block);
  if (!(blocks > 0)) throw new Error('structure');
  // The number of blocks alone tells which of the three it is.
  const kind: Kind = blocks < 4085 ? 'FAT12' : blocks < 65_525 ? 'FAT16' : 'FAT32';
  const length = Math.min(table * sector, Math.ceil(((blocks + 2) * { FAT12: 1.5, FAT16: 2, FAT32: 4 }[kind])));
  if (length > IMAGE_ROOM.table) throw new Error('too big');
  const chain = await read(start + reserved * sector, length);
  const next = (n: number): number => {
    if (kind === 'FAT32') return chain.getUint32(n * 4, true) & 0x0fffffff;
    if (kind === 'FAT16') return chain.getUint16(n * 2, true);
    const pair = chain.getUint8(Math.floor(n * 1.5)) | (chain.getUint8(Math.floor(n * 1.5) + 1) << 8);
    return n % 2 ? pair >> 4 : pair & 0xfff;
  };
  /** The bytes of a file or a folder, block after block. */
  const follow = async (first: number, most: number): Promise<Uint8Array> => {
    const out = new Uint8Array(most);
    let at = 0;
    for (let n = first; at < most; n = next(n)) {
      if (n < 2 || n >= blocks + 2) break;
      const part = Math.min(block, most - at);
      out.set(new Uint8Array((await read(data + (n - 2) * block, part)).buffer), at);
      at += part;
    }
    return out.subarray(0, at);
  };
  /** A folder does not know its length. */
  const folder = async (first: number): Promise<Uint8Array> => {
    let count = 0;
    for (let n = first; n >= 2 && n < blocks + 2 && count * block < 2 * 1024 * 1024; n = next(n)) count++;
    return follow(first, count * block);
  };

  const out: CardImage = { kind, room: blocks * block, files: [], over: 0 };
  let taken = 0;
  // A folder that is inside of itself would be walked through for ever.
  const seen = new Set<number>();
  const walk = async (bytes: Uint8Array, before: string, depth: number): Promise<void> => {
    for (const e of entriesOf(bytes)) {
      const name = before + e.name;
      if (e.folder) {
        if (depth < IMAGE_ROOM.depth && e.first >= 2 && !seen.has(e.first) && seen.add(e.first)) await walk(await folder(e.first), `${name}/`, depth + 1);
        continue;
      }
      if (!isCardPath(name) || out.files.length >= IMAGE_ROOM.files || taken + e.size > IMAGE_ROOM.bytes) {
        out.over++;
        continue;
      }
      const bytes = e.size ? await follow(e.first, e.size) : new Uint8Array(0);
      if (bytes.length < e.size) throw new Error('structure');
      taken += e.size;
      out.files.push({ name, data: bytes });
    }
  };
  await walk(kind === 'FAT32' ? await folder(boot.getUint32(44, true)) : new Uint8Array((await read(top, entries * ENTRY)).buffer), '', 0);
  return out;
}

/** Does a card begin with this, and not with a list of partitions? */
function isVolume(boot: DataView): boolean {
  const [sector, blocks, copies] = [boot.getUint16(11, true), boot.getUint8(13), boot.getUint8(16)];
  return [512, 1024, 2048, 4096].includes(sector) && blocks > 0 && (blocks & (blocks - 1)) === 0 && (copies === 1 || copies === 2) && boot.getUint16(14, true) > 0;
}

interface Found {
  name: string;
  folder: boolean;
  first: number;
  size: number;
}

function* entriesOf(bytes: Uint8Array): Generator<Found> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let long: string[] = [];
  let sum = -1;
  for (let at = 0; at + ENTRY <= bytes.length; at += ENTRY) {
    const mark = view.getUint8(at);
    if (mark === 0) return;
    const about = view.getUint8(at + 11);
    if (mark === 0xe5) long = [];
    else if ((about & 0x3f) === LONG) {
      if (mark & 0x40) long = [];
      if (!long.length) sum = view.getUint8(at + 13);
      long.unshift(PLACES.map((p) => view.getUint16(at + p, true)).filter((c, i, all) => c !== 0xffff && !all.slice(0, i + 1).includes(0)).map((c) => String.fromCharCode(c)).join(''));
      if (long.length > 20) long = [];
    } else {
      const short = bytes.subarray(at, at + 11);
      const whole = long.length && sum === checksum(short) ? long.join('') : undefined;
      long = [];
      if (about & LABEL || mark === 0x2e) continue;
      const lower = view.getUint8(at + 12);
      const word = (from: number, to: number, small: number): string => {
        const text = String.fromCharCode(...short.subarray(from, to)).trimEnd();
        return lower & small ? text.toLowerCase() : text;
      };
      const [first, last] = [word(0, 8, 8).replace(/^\x05/, '\xe5'), word(8, 11, 16)];
      yield { name: whole ?? (last ? `${first}.${last}` : first), folder: !!(about & FOLDER), first: (view.getUint16(at + 20, true) << 16) | view.getUint16(at + 26, true), size: view.getUint32(at + 28, true) };
    }
  }
}

/** Ties a long name to its short one. */
const checksum = (short: Uint8Array): number => short.reduce((sum, c) => (((sum & 1) << 7) + (sum >> 1) + c) & 255, 0);

// ---- Writing ----

interface Node {
  name: string;
  data?: Uint8Array;
  inside: Node[];
}

/** Bytes of an image with these files: as small as a card can be, twice as much as is needed. */
export function sizeOf(files: readonly Loose[], kind: 'FAT16' | 'FAT32'): number {
  const wanted = files.reduce((sum, f) => sum + Math.ceil(f.data.length / 4096) * 4096 + 4096, 0) * 2;
  // FAT32 begins at 65,525 blocks.
  let size = (kind === 'FAT32' ? 64 : 8) * 1024 * 1024;
  while (size < wanted) size *= 2;
  return size;
}

/** Makes the image of a card with these files. Throws an Error when they do not fit. */
export function writeImage(files: readonly Loose[], kind: 'FAT16' | 'FAT32' = 'FAT16', when = new Date(), size = sizeOf(files, kind)): Uint8Array<ArrayBuffer> {
  if (size > IMAGE_ROOM.most) throw new Error('too big');
  const root: Node = { name: '', inside: [] };
  for (const f of files) {
    const words = f.name.split('/');
    let here = root;
    for (const word of words.slice(0, -1)) {
      let next = here.inside.find((n) => n.name.toUpperCase() === word.toUpperCase());
      if (!next) here.inside.push((next = { name: word, inside: [] }));
      here = next;
    }
    here.inside.push({ name: words.at(-1)!, data: f.data, inside: [] });
  }

  const wide = kind === 'FAT32';
  const sectors = size / SECTOR;
  // Blocks of one sector up to 64 MB for FAT32. FAT16 has 65,524 of them at most.
  let each = 1;
  while (sectors / each > (wide ? 500_000 : 60_000)) each *= 2;
  const reserved = wide ? 32 : 1;
  const entries = wide ? 0 : 512;
  const flat = (entries * ENTRY) / SECTOR;
  const bytes = wide ? 4 : 2;
  const table = Math.ceil(((sectors - reserved - flat) / each + 2) * bytes / SECTOR);
  const top = reserved + 2 * table;
  const block = each * SECTOR;
  const blocks = Math.floor((sectors - top - flat) / each);
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  const letters = (at: number, text: string) => out.set(new TextEncoder().encode(text), at);

  const boot = (at: number): void => {
    out.set([0xeb, wide ? 0x58 : 0x3c, 0x90], at);
    letters(at + 3, 'MSDOS5.0');
    view.setUint16(at + 11, SECTOR, true);
    view.setUint8(at + 13, each);
    view.setUint16(at + 14, reserved, true);
    view.setUint8(at + 16, 2);
    view.setUint16(at + 17, entries, true);
    if (!wide && sectors < 65_536) view.setUint16(at + 19, sectors, true);
    else view.setUint32(at + 32, sectors, true);
    view.setUint8(at + 21, 0xf8);
    view.setUint16(at + 24, 63, true);
    view.setUint16(at + 26, 255, true);
    if (wide) {
      view.setUint32(at + 36, table, true);
      view.setUint32(at + 44, 2, true);
      view.setUint16(at + 48, 1, true);
      view.setUint16(at + 50, 6, true);
    } else view.setUint16(at + 22, table, true);
    const more = at + (wide ? 64 : 36);
    view.setUint8(more, 0x80);
    view.setUint8(more + 2, 0x29);
    view.setUint32(more + 3, Math.floor(when.getTime() / 1000) >>> 0, true);
    letters(more + 7, 'COFFCARD   ');
    letters(more + 18, wide ? 'FAT32   ' : 'FAT16   ');
    view.setUint16(at + 510, 0xaa55, true);
  };
  boot(0);

  let free = 2;
  const chain = (n: number, value: number): void => {
    for (const copy of [0, 1]) {
      const at = (reserved + copy * table) * SECTOR + n * bytes;
      if (wide) view.setUint32(at, value, true);
      else view.setUint16(at, value & 0xffff, true);
    }
  };
  const last = wide ? 0x0fffffff : 0xffff;
  chain(0, wide ? 0x0ffffff8 : 0xfff8);
  chain(1, last);
  /** Room for so many bytes in blocks after each other. Gives the first one, 0 for an empty file. */
  const take = (length: number): number => {
    const count = Math.ceil(length / block);
    if (!count) return 0;
    if (free + count > blocks + 2) throw new Error('too big');
    const first = free;
    for (let i = 0; i < count; i++) chain(first + i, i === count - 1 ? last : first + i + 1);
    free += count;
    return first;
  };
  const placeOf = (n: number): number => (top + flat) * SECTOR + (n - 2) * block;

  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const date = (Math.max(0, when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const entry = (at: number, short: Uint8Array | string, about: number, first: number, length: number): void => {
    if (typeof short === 'string') letters(at, short);
    else out.set(short, at);
    view.setUint8(at + 11, about);
    for (const [place, value] of [[14, time], [16, date], [18, date], [20, first >>> 16], [22, time], [24, date], [26, first & 0xffff]] as const) view.setUint16(at + place, value, true);
    view.setUint32(at + 28, length, true);
  };
  /** Entries that a name takes: one for the short name, and one for every 13 letters of a long one. */
  const takes = (n: Node): number => 1 + (isPlain(n.name) ? 0 : Math.ceil(n.name.length / 13));

  const fill = (node: Node, start: number, room: number, own: number, above: number): void => {
    let at = start;
    if (own) {
      entry(at, '.          ', FOLDER, own, 0);
      entry(at + ENTRY, '..         ', FOLDER, above, 0);
      at += 2 * ENTRY;
    } else {
      entry(at, 'COFFCARD   ', LABEL, 0, 0);
      at += ENTRY;
    }
    // Names that fit as they are come first, or another file could take one of them away.
    const used = new Set(node.inside.filter((n) => fits(n.name)).map((n) => lettersOf(n.name)));
    for (const n of node.inside) {
      if (at + takes(n) * ENTRY > start + room) throw new Error('too big');
      const short = shortOf(n.name, used);
      const sum = checksum(short);
      for (let part = takes(n) - 1; part > 0; part--, at += ENTRY) {
        const words = [...n.name.slice((part - 1) * 13, part * 13).split('').map((c) => c.charCodeAt(0)), 0];
        view.setUint8(at, part | (part === takes(n) - 1 ? 0x40 : 0));
        view.setUint8(at + 11, LONG);
        view.setUint8(at + 13, sum);
        PLACES.forEach((p, i) => view.setUint16(at + p, words[i] ?? 0xffff, true));
      }
      if (n.data) {
        const first = take(n.data.length);
        if (first) out.set(n.data, placeOf(first));
        entry(at, short, 0x20, first, n.data.length);
      } else {
        const length = Math.ceil(((2 + n.inside.reduce((all, x) => all + takes(x), 0) + 1) * ENTRY) / block) * block;
        const first = take(length);
        entry(at, short, FOLDER, first, 0);
        fill(n, placeOf(first), length, first, own);
      }
      at += ENTRY;
    }
  };
  if (wide) {
    const length = Math.ceil(((root.inside.reduce((all, x) => all + takes(x), 0) + 2) * ENTRY) / block) * block;
    fill(root, placeOf(take(length)), length, 0, 0);
    // The sheet with the number of free blocks, and a copy of the first sectors.
    for (const at of [SECTOR, 7 * SECTOR]) {
      view.setUint32(at, 0x41615252, true);
      view.setUint32(at + 484, 0x61417272, true);
      view.setUint32(at + 488, blocks + 2 - free, true);
      view.setUint32(at + 492, free, true);
      view.setUint32(at + 508, 0xaa550000, true);
    }
    boot(6 * SECTOR);
  } else fill(root, top * SECTOR, entries * ENTRY, 0, 0);
  return out;
}

const SHORT = /^[A-Z0-9!#$%&'()@^_`{}~-]$/;
/** A name that fits into eight letters and three, all of them large. */
const isPlain = (name: string): boolean => {
  const m = /^([^.]{1,8})(?:\.([^.]{1,3}))?$/.exec(name);
  return !!m && [...name.replace('.', '')].every((c) => SHORT.test(c));
};
/** Small letters fit too: "log.txt" is LOG.TXT for a program that reads short names only, as the library SD of Arduino does. */
const fits = (name: string): boolean => /^[\x21-\x7e]+$/.test(name) && isPlain(name.toUpperCase());

/** The eleven letters of a short name, without the point. */
function lettersOf(name: string, tail = ''): string {
  const dot = name.lastIndexOf('.');
  const clean = (text: string): string => [...text.toUpperCase()].filter((c) => c !== ' ' && c !== '.').map((c) => (SHORT.test(c) ? c : '_')).join('');
  const [first, last] = [clean(dot > 0 ? name.slice(0, dot) : name), dot > 0 ? clean(name.slice(dot + 1)).slice(0, 3) : ''];
  return (first.slice(0, 8 - tail.length) + tail).padEnd(8) + last.padEnd(3);
}

/** The short name of a file. One that does not fit gets a number that is not taken yet: "temperature.csv" is TEMPER~1.CSV. */
function shortOf(name: string, used: Set<string>): Uint8Array {
  let short = lettersOf(name);
  if (!fits(name)) {
    let n = 1;
    while (used.has((short = lettersOf(name, `~${n}`)))) n++;
    used.add(short);
  }
  return new TextEncoder().encode(short);
}
