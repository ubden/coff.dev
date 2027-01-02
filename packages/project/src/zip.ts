import { FILE_ROOM, isPath } from './files.ts';

/** A file, however it came here. */
export interface Loose {
  /** With the folders it lies in. */
  name: string;
  data: Uint8Array;
}

/** So much is taken out of an archive that may come from anywhere. */
export const ZIP_ROOM = { entries: 2000, file: 8_000_000, all: 24_000_000 } as const;

let table: Uint32Array | undefined;
/** CRC-32 as ZIP files and PNG pictures have it. */
export function crc32(bytes: Uint8Array): number {
  table ??= Uint32Array.from({ length: 256 }, (_, n) => {
    for (let bit = 0; bit < 8; bit++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
    return n >>> 0;
  });
  let sum = -1;
  for (const b of bytes) sum = (sum >>> 8) ^ table[(sum ^ b) & 255]!;
  return ~sum >>> 0;
}

/** A ZIP file. Its contents are only made smaller when somebody brings `press`, which does it with raw deflate. */
export function zip(files: ReadonlyMap<string, string | Uint8Array>, when = new Date(), press?: (bytes: Uint8Array) => Uint8Array): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const date = (Math.max(0, when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const pieces: Uint8Array[] = [];
  const list: Uint8Array[] = [];
  let at = 0;
  /** Numbers of 2 or 4 bytes, the small end first. */
  const record = (...fields: [value: number, size: 2 | 4][]): Uint8Array => {
    const bytes = new Uint8Array(fields.reduce((sum, [, size]) => sum + size, 0));
    const view = new DataView(bytes.buffer);
    let place = 0;
    for (const [value, size] of fields) {
      if (size === 2) view.setUint16(place, value, true);
      else view.setUint32(place, value, true);
      place += size;
    }
    return bytes;
  };
  const put = (...some: Uint8Array[]) => {
    for (const piece of some) {
      pieces.push(piece);
      at += piece.length;
    }
  };
  for (const [path, words] of files) {
    const [name, bytes] = [encoder.encode(path), typeof words === 'string' ? encoder.encode(words) : words];
    const small = press?.(bytes);
    const kept = small && small.length < bytes.length ? small : bytes;
    // Version 2.0, names in UTF-8, stored as it is or deflated.
    const about: [number, 2 | 4][] = [[20, 2], [0x800, 2], [kept === bytes ? 0 : 8, 2], [time, 2], [date, 2], [crc32(bytes), 4], [kept.length, 4], [bytes.length, 4], [name.length, 2], [0, 2]];
    list.push(record([0x02014b50, 4], [20, 2], ...about, [0, 2], [0, 2], [0, 2], [0, 4], [at, 4]), name);
    put(record([0x04034b50, 4], ...about), name, kept);
  }
  const start = at;
  put(...list);
  put(record([0x06054b50, 4], [0, 2], [0, 2], [files.size, 2], [files.size, 2], [at - start, 4], [start, 4], [0, 2]));
  const all = new Uint8Array(at);
  let place = 0;
  for (const piece of pieces) {
    all.set(piece, place);
    place += piece.length;
  }
  return all;
}

export const isZip = (data: Uint8Array): boolean => data[0] === 0x50 && data[1] === 0x4b && data[2] === 3 && data[3] === 4;

/** People pack a folder that they called `Ali's lamps, new`, and its files are good ones all the same. What begins with a point stays: it leads out of the archive or belongs to a tool. So does the letter of a drive. */
const tame = (path: string): string =>
  path.replace(/[^/]+(?=\/)/g, (folder) => (folder.startsWith('.') || /^[a-z]:$/i.test(folder) ? folder : folder.replace(/^[^\p{L}\p{N}_]|[^\p{L}\p{M}\p{N}_.+()@ -]+/gu, '_').slice(0, FILE_ROOM.letters).replace(/[. ]+$/, '')));

/**
 * Takes the files with a good name out of a ZIP file. `wanted` says which ones are of use, so that a big archive with a
 * small project in it opens too. Throws an Error when the archive is broken or its contents are too big.
 */
export async function unzip(data: Uint8Array, wanted: (name: string) => boolean = () => true): Promise<Loose[]> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  // The list of files is at the end, behind a comment of up to 64 KB.
  let end = data.length - 22;
  const first = Math.max(0, end - 0xffff);
  while (end >= first && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < first) throw new Error('structure');
  const out: Loose[] = [];
  const seen = new Set<string>();
  let [at, all] = [view.getUint32(end + 16, true), 0];
  for (let left = view.getUint16(end + 10, true); left > 0; left--) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('structure');
    const [flags, method, sum, size, name, extra, comment, start] = [view.getUint16(at + 8, true), view.getUint16(at + 10, true), view.getUint32(at + 16, true), view.getUint32(at + 20, true), view.getUint16(at + 28, true), view.getUint16(at + 30, true), view.getUint16(at + 32, true), view.getUint32(at + 42, true)];
    const path = tame(new TextDecoder().decode(data.subarray(at + 46, at + 46 + name)).replaceAll('\\', '/'));
    at += 46 + name + extra + comment;
    // No path that leads out of the archive, no folders, and nothing with a password.
    if (!isPath(path, FILE_ROOM.depth + 3) || seen.has(path.toLowerCase()) || !wanted(path)) continue;
    if (flags & 1 || (method !== 0 && method !== 8)) throw new Error('method');
    if (out.length === ZIP_ROOM.entries) throw new Error('too big');
    seen.add(path.toLowerCase());
    const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
    if (from + size > data.length) throw new Error('structure');
    const packed = data.slice(from, from + size);
    const bytes = method === 8 ? await limited(new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')), Math.min(ZIP_ROOM.file, ZIP_ROOM.all - all)) : packed;
    if ((all += bytes.length) > ZIP_ROOM.all || bytes.length > ZIP_ROOM.file) throw new Error('too big');
    if (sum && crc32(bytes) !== sum) throw new Error('structure');
    out.push({ name: path, data: bytes });
  }
  return out;
}

/** Everything that comes, as long as it is not more than `most` bytes. */
export async function limited(stream: ReadableStream<Uint8Array>, most: number): Promise<Uint8Array<ArrayBuffer>> {
  const reader = stream.getReader();
  const pieces: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    pieces.push(value);
    if ((total += value.length) <= most) continue;
    await reader.cancel().catch(() => undefined);
    throw new Error('too big');
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const p of pieces) (all.set(p, at), (at += p.length));
  return all;
}

/** The files of a project mostly lie in one folder of the archive. This one is not part of their names. */
export function withoutFolder(files: readonly Loose[], mark: RegExp): Loose[] {
  const folders = files.filter((f) => mark.test(f.name.split('/').at(-1)!)).map((f) => f.name.slice(0, f.name.lastIndexOf('/') + 1));
  const root = folders.sort((a, b) => a.split('/').length - b.split('/').length)[0] ?? '';
  return files.flatMap((f) => (f.name.startsWith(root) ? [{ ...f, name: f.name.slice(root.length) }] : []));
}

let letters: Map<string, number> | undefined;

/** A text as the bytes of a file, written the way the file was until now: with its mark at the start, its ends of lines and its letters. `before`: what is in the file. */
export function bytesLike(before: Uint8Array | undefined, text: string): Uint8Array<ArrayBuffer> {
  const was = before && textOf(before, true);
  if (was?.includes('\r\n')) text = text.replace(/\r?\n/g, '\r\n');
  const utf8 = (): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);
  if (!before || was === undefined) return utf8();
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(before);
    return before[0] === 0xef && before[1] === 0xbb && before[2] === 0xbf ? new Uint8Array([0xef, 0xbb, 0xbf, ...utf8()]) : utf8();
  } catch {
    // From an editor of the time before UTF-8. It was read as Turkish, but what was not touched keeps its bytes, whatever language it is in.
    letters ??= new Map(Array.from({ length: 256 }, (_, n) => [new TextDecoder('windows-1254').decode(new Uint8Array([n])), n]));
    const all = Array.from(text, (c) => letters!.get(c));
    return all.every((n) => n !== undefined) ? new Uint8Array(all) : utf8();
  }
}

/** The text of a file, or undefined when it is none. `old`: it may come from an editor of the time before UTF-8, as many libraries with a ° or an é in a comment do. */
export function textOf(data: Uint8Array, old = false): string | undefined {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
    return /[\0-\x08\x0e-\x1a\x1c-\x1f]/.test(text) ? undefined : text;
  } catch {
    // The letters of Western Europe and of Turkey. Only ð, þ and ý of Iceland would be others.
    const text = old ? new TextDecoder('windows-1254').decode(data) : '\0';
    return /[\0-\x08\x0e-\x1a\x1c-\x1f]/.test(text) ? undefined : text;
  }
}
