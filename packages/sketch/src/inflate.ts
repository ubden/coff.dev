// Unpacks gzip, zlib and bare deflate, all at once: the phone on the desk needs the page now and not a moment later.

/** More than this no page on a small board ever becomes. */
const MOST = 16_000_000;
/** How many more bits say the exact length, and where each group of lengths starts. */
const LENGTHS = groups([...Array<number>(8).fill(0), ...[1, 2, 3, 4, 5].flatMap((n) => [n, n, n, n]), 0], 3);
const WAYS = groups([0, 0, ...Array.from({ length: 14 }, (_, i) => [i, i]).flat()], 1);
/** The order in which the lengths of the codes for the codes come. */
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function groups(extra: readonly number[], first: number): (readonly [start: number, extra: number])[] {
  let at = first;
  return extra.map((n) => {
    const start = at;
    at += 1 << n;
    return [start, n] as const;
  });
}

/** Codes of different lengths: how many there are of each length, and what they mean in their order. */
interface Codes {
  counts: number[];
  signs: number[];
}
function codes(lengths: readonly number[]): Codes {
  const counts = Array<number>(16).fill(0);
  for (const n of lengths) counts[n]!++;
  counts[0] = 0;
  const signs = lengths.map((n, sign) => ({ n, sign })).filter((x) => x.n).sort((a, b) => a.n - b.n || a.sign - b.sign);
  return { counts, signs: signs.map((x) => x.sign) };
}
const FIXED = [codes(Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))), codes(Array<number>(30).fill(5))] as const;

class Broken extends Error {}

class Bits {
  at: number;
  private readonly from: Uint8Array;
  private box = 0;
  private count = 0;
  constructor(from: Uint8Array, at: number) {
    this.from = from;
    this.at = at;
  }
  byte(): number {
    if (this.at >= this.from.length) throw new Broken();
    return this.from[this.at++]!;
  }
  take(n: number): number {
    while (this.count < n) {
      this.box |= this.byte() << this.count;
      this.count += 8;
    }
    const out = this.box & ((1 << n) - 1);
    this.box >>>= n;
    this.count -= n;
    return out;
  }
  /** Goes on with a whole byte. */
  even(): void {
    this.box = this.count = 0;
  }
  sign({ counts, signs }: Codes): number {
    let [code, first, index] = [0, 0, 0];
    for (let n = 1; n < 16; n++) {
      code |= this.take(1);
      const count = counts[n]!;
      if (code - count < first) return signs[index + code - first]!;
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    throw new Broken();
  }
}

function unpack(from: Uint8Array, start: number): Uint8Array {
  const bits = new Bits(from, start);
  let out = new Uint8Array(Math.max(1024, from.length * 4));
  let n = 0;
  const room = (more: number): void => {
    if (n + more > MOST) throw new Broken();
    if (n + more <= out.length) return;
    const next = new Uint8Array(Math.max(out.length * 2, n + more));
    next.set(out);
    out = next;
  };
  for (let last = 0; !last; ) {
    last = bits.take(1);
    const kind = bits.take(2);
    if (kind === 3) throw new Broken();
    if (kind === 0) {
      bits.even();
      const length = bits.byte() | (bits.byte() << 8);
      bits.at += 2;
      room(length);
      for (let i = 0; i < length; i++) out[n++] = bits.byte();
      continue;
    }
    const [letters, ways] = kind === 1 ? FIXED : tables(bits);
    for (;;) {
      const sign = bits.sign(letters);
      if (sign === 256) break;
      if (sign < 256) {
        room(1);
        out[n++] = sign;
        continue;
      }
      const length = sign === 285 ? 258 : valueOf(bits, LENGTHS, sign - 257);
      const back = valueOf(bits, WAYS, bits.sign(ways));
      if (back > n) throw new Broken();
      room(length);
      for (let i = 0; i < length; i++, n++) out[n] = out[n - back]!;
    }
  }
  return out.slice(0, n);
}
function valueOf(bits: Bits, list: readonly (readonly [number, number])[], i: number): number {
  const group = list[i];
  if (!group) throw new Broken();
  return group[0] + bits.take(group[1]);
}
/** The codes of a block that brings its own. */
function tables(bits: Bits): readonly [Codes, Codes] {
  const [letters, ways, few] = [bits.take(5) + 257, bits.take(5) + 1, bits.take(4) + 4];
  const short = Array<number>(19).fill(0);
  for (let i = 0; i < few; i++) short[ORDER[i]!] = bits.take(3);
  const first = codes(short);
  const all: number[] = [];
  while (all.length < letters + ways) {
    const sign = bits.sign(first);
    if (sign < 16) all.push(sign);
    else {
      if (sign === 16 && !all.length) throw new Broken();
      const [value, times] = sign === 16 ? [all.at(-1)!, 3 + bits.take(2)] : sign === 17 ? [0, 3 + bits.take(3)] : [0, 11 + bits.take(7)];
      for (let i = 0; i < times; i++) all.push(value);
    }
  }
  return [codes(all.slice(0, letters)), codes(all.slice(letters, letters + ways))];
}

/** Where the packed part begins behind the words in front of it. */
function behind(b: Uint8Array): number {
  if (b[0] === 0x1f && b[1] === 0x8b) {
    const flags = b[3]!;
    let at = 10;
    if (flags & 4) at += 2 + (b[at]! | (b[at + 1]! << 8));
    for (const flag of [8, 16]) if (flags & flag) while (at < b.length && b[at++]);
    return at + (flags & 2 ? 2 : 0);
  }
  // zlib: the method, and a check over both bytes.
  return (b[0]! & 15) === 8 && ((b[0]! << 8) | b[1]!) % 31 === 0 ? 2 : 0;
}

/** Unpacks bytes, whichever of the three ways they were packed. Undefined: they are something else, or a part is missing. */
export function inflate(bytes: Uint8Array): Uint8Array | undefined {
  try {
    return bytes.length < 2 ? undefined : unpack(bytes, behind(bytes));
  } catch (e) {
    if (e instanceof Broken) return undefined;
    throw e;
  }
}
