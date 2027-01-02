// The squares of a QR code, after the standard ISO/IEC 18004: the smallest repair level (L), one of 40 sizes.

/** Bytes for repairs in each block, and how many blocks there are, by version (table 9 of the standard). */
const REPAIR = [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30];
const BLOCKS = [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25];
const SIGNS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

/** Lines on which the small squares for finding the way lie. */
function marks(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  return [6, ...Array.from({ length: count - 1 }, (_, i) => version * 4 + 10 - (count - 2 - i) * step)];
}
/** Squares that are free for the text and its repairs, in bytes. */
function room(version: number): number {
  const count = version === 1 ? 0 : Math.floor(version / 7) + 2;
  const size = version * 4 + 17;
  const taken = 3 * 64 + 31 + 2 * (size - 16) + (count ? (count * count - 3) * 25 - (count - 2) * 10 : 0) + (version > 6 ? 36 : 0);
  return (size * size - taken) >> 3;
}

/** Multiplies in the field of 256 numbers in which the repairs are counted. */
function times(a: number, b: number): number {
  let r = 0;
  for (; b; b >>= 1, a = (a << 1) ^ (a & 128 ? 0x11d : 0)) if (b & 1) r ^= a;
  return r;
}
function repairs(data: readonly number[], count: number): number[] {
  const by = Array.from({ length: count }, (_, i) => Number(i === count - 1));
  for (let i = 0, root = 1; i < count; i++, root = times(root, 2)) for (let j = 0; j < count; j++) by[j] = times(by[j]!, root) ^ (by[j + 1] ?? 0);
  const rest = new Array<number>(count).fill(0);
  for (const b of data) {
    const first = b ^ rest.shift()!;
    rest.push(0);
    by.forEach((v, j) => (rest[j]! ^= times(v, first)));
  }
  return rest;
}

/** The text in bits, as numbers, as capital letters or as bytes, whatever is the shortest. */
function packed(text: string, version: number): number[] | undefined {
  const bits: number[] = [];
  const add = (value: number, count: number): void => {
    for (let i = count - 1; i >= 0; i--) bits.push((value >> i) & 1);
  };
  const long = version < 10 ? 0 : version < 27 ? 1 : 2;
  const pieces = (n: number): string[] => text.match(new RegExp(`[^]{1,${n}}`, 'g')) ?? [];
  if (/^\d*$/.test(text)) {
    [add(1, 4), add(text.length, [10, 12, 14][long]!)];
    for (const p of pieces(3)) add(Number(p), p.length * 3 + 1);
  } else if ([...text].every((c) => SIGNS.includes(c))) {
    [add(2, 4), add(text.length, [9, 11, 13][long]!)];
    for (const p of pieces(2)) add([...p].reduce((n, c) => n * 45 + SIGNS.indexOf(c), 0), p.length * 5 + 1);
  } else {
    [add(4, 4), add(text.length, long ? 16 : 8)];
    for (const c of text) add(c.charCodeAt(0) & 255, 8);
  }
  const most = (room(version) - REPAIR[version]! * BLOCKS[version]!) * 8;
  if (bits.length > most || text.length > 2953) return undefined;
  add(0, Math.min(4, most - bits.length));
  add(0, -bits.length & 7);
  const bytes = Array.from({ length: bits.length / 8 }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((n, b) => n * 2 + b, 0));
  for (let fill = 0xec; bytes.length < most / 8; fill ^= 0xec ^ 0x11) bytes.push(fill);
  return bytes;
}

/** Blocks with their repairs, one byte of each in turn. */
function mixed(bytes: readonly number[], version: number): number[] {
  const [count, extra] = [BLOCKS[version]!, REPAIR[version]!];
  const long = bytes.length % count;
  const least = Math.floor(bytes.length / count);
  let at = 0;
  const blocks = Array.from({ length: count }, (_, i) => bytes.slice(at, (at += least + Number(i >= count - long))));
  const fixes = blocks.map((b) => repairs(b, extra));
  const turn = (lists: readonly (readonly number[])[], length: number): number[] => Array.from({ length }, (_, i) => lists.flatMap((l) => (i < l.length ? [l[i]!] : []))).flat();
  return [...turn(blocks, least + 1), ...turn(fixes, extra)];
}

const MASKS: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => !((x + y) % 2), (_x, y) => !(y % 2), (x) => !(x % 3), (x, y) => !((x + y) % 3),
  (x, y) => !((Math.floor(x / 3) + Math.floor(y / 2)) % 2), (x, y) => !(((x * y) % 2) + ((x * y) % 3)), (x, y) => !((((x * y) % 2) + ((x * y) % 3)) % 2), (x, y) => !((((x + y) % 2) + ((x * y) % 3)) % 2),
];
/** How hard a pattern is to read: long lines, blocks, what looks like a corner, and much more of one color. */
function trouble(at: (x: number, y: number) => number, size: number): number {
  let [sum, dark] = [0, 0];
  for (const look of [at, (x: number, y: number) => at(y, x)])
    for (let y = 0; y < size; y++) {
      let [run, seen] = [0, 0];
      for (let x = 0; x < size; x++) {
        run = x && look(x, y) === look(x - 1, y) ? run + 1 : 1;
        if (run >= 5) sum += run === 5 ? 3 : 1;
        seen = ((seen << 1) | look(x, y)) & 0x7ff;
        if (x > 9 && (seen === 0x5d || seen === 0x5d0)) sum += 40;
      }
    }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      dark += at(x, y);
      if (x && y && at(x, y) === at(x - 1, y) && at(x, y) === at(x, y - 1) && at(x, y) === at(x - 1, y - 1)) sum += 3;
    }
  return sum + Math.max(0, Math.ceil(Math.abs((dark * 20) / (size * size) - 10)) - 1) * 10;
}

/** One byte for each square, 1 is dark. `text`: a letter for each byte. Nothing when it does not fit into this version. */
export function qrCode(text: string, version: number): { size: number; dark: Uint8Array } | undefined {
  const bytes = packed(text, version);
  if (!bytes) return undefined;
  const size = version * 4 + 17;
  const [dark, fixed] = [new Uint8Array(size * size), new Uint8Array(size * size)];
  const put = (x: number, y: number, on: boolean | number): void => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    [dark[y * size + x], fixed[y * size + x]] = [Number(on), 1];
  };
  for (let i = 0; i < size; i++) [put(6, i, !(i & 1)), put(i, 6, !(i & 1))];
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]] as const)
    for (let y = -4; y < 5; y++) for (let x = -4; x < 5; x++) put(cx + x, cy + y, ![2, 4].includes(Math.max(Math.abs(x), Math.abs(y))));
  const list = marks(version);
  const last = list.length - 1;
  for (const [i, cx] of list.entries())
    for (const [j, cy] of list.entries())
      if (!((!i && !j) || (!i && j === last) || (i === last && !j))) for (let y = -2; y < 3; y++) for (let x = -2; x < 3; x++) put(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
  if (version > 6) {
    let rest = version;
    for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >> 11) * 0x1f25);
    const bits = (version << 12) | rest;
    for (let i = 0; i < 18; i++) [put(size - 11 + (i % 3), Math.floor(i / 3), (bits >> i) & 1), put(Math.floor(i / 3), size - 11 + (i % 3), (bits >> i) & 1)];
  }
  const sign = (mask: number): void => {
    const data = 8 | mask;
    let rest = data;
    for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >> 9) * 0x537);
    const bits = ((data << 10) | rest) ^ 0x5412;
    const on = (i: number): number => (bits >> i) & 1;
    for (let i = 0; i < 6; i++) put(8, i, on(i));
    [put(8, 7, on(6)), put(8, 8, on(7)), put(7, 8, on(8))];
    for (let i = 9; i < 15; i++) put(14 - i, 8, on(i));
    for (let i = 0; i < 8; i++) put(size - 1 - i, 8, on(i));
    for (let i = 8; i < 15; i++) put(8, size - 15 + i, on(i));
    put(8, size - 8, 1);
  };
  sign(0);
  const all = mixed(bytes, version);
  let n = 0;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right = 5;
    for (let k = 0; k < size; k++)
      for (const x of [right, right - 1]) {
        const y = ((right + 1) & 2) === 0 ? size - 1 - k : k;
        if (fixed[y * size + x]) continue;
        dark[y * size + x] = ((all[n >> 3] ?? 0) >> (7 - (n & 7))) & 1;
        n++;
      }
  }
  const turn = (mask: number): void => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y * size + x] && MASKS[mask]!(x, y)) dark[y * size + x]! ^= 1;
  };
  const marksOf = MASKS.map((_, mask) => {
    [sign(mask), turn(mask)];
    const bad = trouble((x, y) => dark[y * size + x]!, size);
    turn(mask);
    return bad;
  });
  const best = marksOf.indexOf(Math.min(...marksOf));
  [sign(best), turn(best)];
  return { size, dark };
}
