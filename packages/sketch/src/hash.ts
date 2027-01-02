/** Sums over a text that nobody can turn around. */

/** The first 32 bits behind the point of a root of a prime number, which SHA-2 takes for its tables. */
const primes = (n: number): number[] => {
  const out: number[] = [];
  for (let p = 2; out.length < n; p++) if (out.every((q) => p % q)) out.push(p);
  return out;
};
const behind = (p: number, cube: boolean): number => {
  // With whole numbers, because 53 bits are too few to be sure of the last one.
  const want = BigInt(p) << (cube ? 96n : 64n);
  let [low, high] = [0n, 1n << 40n];
  while (low < high) {
    const mid = (low + high + 1n) >> 1n;
    if ((cube ? mid * mid * mid : mid * mid) <= want) low = mid;
    else high = mid - 1n;
  }
  return Number(low & 0xffffffffn);
};
let tables: { k: number[]; h: number[] } | undefined;
const turn = (x: number, n: number): number => (x >>> n) | (x << (32 - n));
/** The message with a one, zeros and its length in bits behind it. */
const filled = (d: Uint8Array, little: boolean): DataView => {
  const out = new DataView(new ArrayBuffer((((d.length + 8) >> 6) + 1) << 6));
  new Uint8Array(out.buffer).set(d);
  out.setUint8(d.length, 0x80);
  out.setBigUint64(out.byteLength - 8, BigInt(d.length) * 8n, little);
  return out;
};
const wordsOf = (h: readonly number[], little: boolean): Uint8Array => {
  const v = new DataView(new ArrayBuffer(h.length * 4));
  h.forEach((x, i) => v.setUint32(i * 4, x >>> 0, little));
  return new Uint8Array(v.buffer);
};
/** FIPS 180-4 */
export function sha256(d: Uint8Array): Uint8Array {
  tables ??= { k: primes(64).map((p) => behind(p, true)), h: primes(8).map((p) => behind(p, false)) };
  const h = [...tables.h];
  const v = filled(d, false);
  const w = new Int32Array(64);
  for (let at = 0; at < v.byteLength; at += 64) {
    for (let i = 0; i < 64; i++) {
      if (i < 16) w[i] = v.getInt32(at + i * 4);
      else {
        const [a, b] = [w[i - 15]!, w[i - 2]!];
        w[i] = w[i - 16]! + (turn(a, 7) ^ turn(a, 18) ^ (a >>> 3)) + w[i - 7]! + (turn(b, 17) ^ turn(b, 19) ^ (b >>> 10));
      }
    }
    let [a, b, c, e4, e, f, g, x] = h as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const t1 = (x + (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) + ((e & f) ^ (~e & g)) + tables.k[i]! + w[i]!) | 0;
      const t2 = ((turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      [x, g, f, e, e4, c, b, a] = [g, f, e, (e4 + t1) | 0, c, b, a, (t1 + t2) | 0];
    }
    [a, b, c, e4, e, f, g, x].forEach((n, i) => (h[i] = (h[i]! + n) | 0));
  }
  return wordsOf(h, false);
}
/** FIPS 180-4 */
export function sha1(d: Uint8Array): Uint8Array {
  const h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const v = filled(d, false);
  const w = new Int32Array(80);
  for (let at = 0; at < v.byteLength; at += 64) {
    for (let i = 0; i < 80; i++) w[i] = i < 16 ? v.getInt32(at + i * 4) : turn(w[i - 3]! ^ w[i - 8]! ^ w[i - 14]! ^ w[i - 16]!, 31);
    let [a, b, c, e, f] = h as [number, number, number, number, number];
    for (let i = 0; i < 80; i++) {
      const [mix, k] = i < 20 ? [(b & c) | (~b & e), 0x5a827999] : i < 40 ? [b ^ c ^ e, 0x6ed9eba1] : i < 60 ? [(b & c) | (b & e) | (c & e), 0x8f1bbcdc] : [b ^ c ^ e, 0xca62c1d6];
      const t = (turn(a, 27) + mix + f + k + w[i]!) | 0;
      [f, e, c, b, a] = [e, c, turn(b, 2), a, t];
    }
    [a, b, c, e, f].forEach((n, i) => (h[i] = (h[i]! + n) | 0));
  }
  return wordsOf(h, false);
}
/** RFC 1321 */
export function md5(d: Uint8Array): Uint8Array {
  const h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  const v = filled(d, true);
  const by = [[7, 12, 17, 22], [5, 9, 14, 20], [4, 11, 16, 23], [6, 10, 15, 21]];
  for (let at = 0; at < v.byteLength; at += 64) {
    let [a, b, c, e] = h as [number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const round = i >> 4;
      const [mix, g] = [[(b & c) | (~b & e), i], [(e & b) | (~e & c), (5 * i + 1) % 16], [b ^ c ^ e, (3 * i + 5) % 16], [c ^ (b | ~e), (7 * i) % 16]][round] as [number, number];
      const x = (a + mix + Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) + v.getInt32(at + g * 4, true)) | 0;
      [a, e, c, b] = [e, c, b, (b + turn(x, 32 - by[round]![i % 4]!)) | 0];
    }
    [a, b, c, e].forEach((n, i) => (h[i] = (h[i]! + n) | 0));
  }
  return wordsOf(h, true);
}

/** RFC 2104 with SHA-256: shows that somebody knows a secret without sending it. */
export function hmac256(key: Uint8Array, message: Uint8Array): Uint8Array {
  const k = new Uint8Array(64);
  k.set(key.length > 64 ? sha256(key) : key);
  const round = (by: number, rest: Uint8Array) => {
    const all = new Uint8Array(64 + rest.length);
    k.forEach((b, i) => (all[i] = b ^ by));
    all.set(rest, 64);
    return sha256(all);
  };
  return round(0x5c, round(0x36, message));
}
