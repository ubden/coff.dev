/** The cipher AES as in FIPS 197, with keys of 16, 24 or 32 bytes, on blocks of 16 bytes. */

/** Doubles a byte in the field that AES counts in. */
const twice = (b: number): number => ((b << 1) ^ (b & 128 ? 0x11b : 0)) & 255;
const times = (a: number, b: number): number => {
  let sum = 0;
  for (; b; b >>= 1, a = twice(a)) if (b & 1) sum ^= a;
  return sum;
};
/** Another byte for every byte, and the way back. */
const [THERE, BACK] = (() => {
  const there = new Uint8Array(256);
  const back = new Uint8Array(256);
  // p goes through all bytes but 0 by multiplying with 3, and q is always 1 / p.
  let [p, q] = [1, 1];
  do {
    p ^= twice(p);
    q ^= q << 1;
    q ^= q << 2;
    q = (q ^ (q << 4)) & 255;
    if (q & 128) q ^= 9;
    const turned = [0, 1, 2, 3, 4].reduce((sum, n) => sum ^ ((q << n) | (q >> (8 - n))), 0) & 255;
    there[p] = turned ^ 0x63;
  } while (p !== 1);
  there[0] = 0x63;
  there.forEach((v, i) => (back[v] = i));
  return [there, back];
})();

/** One key for every round, 16 bytes each. */
function rounds(key: Uint8Array): Uint8Array {
  const n = key.length;
  const all = new Uint8Array(16 * (n / 4 + 7));
  all.set(key);
  for (let i = n, more = 1; i < all.length; i += 4) {
    let word = [...all.subarray(i - 4, i)];
    if (i % n === 0) {
      word = [1, 2, 3, 0].map((k) => THERE[word[k]!]!);
      word[0]! ^= more;
      more = twice(more);
    } else if (n > 24 && i % n === 16) word = word.map((b) => THERE[b]!);
    for (let k = 0; k < 4; k++) all[i + k] = all[i + k - n]! ^ word[k]!;
  }
  return all;
}

/** Mixes the four columns of a block with these four factors. */
function mix(b: Uint8Array, by: readonly number[]): void {
  for (let c = 0; c < 16; c += 4) {
    const old = [...b.subarray(c, c + 4)];
    for (let r = 0; r < 4; r++) b[c + r] = old.reduce((sum, v, k) => sum ^ times(v, by[(k - r + 4) % 4]!), 0);
  }
}

export class Aes {
  private readonly keys: Uint8Array;
  private readonly last: number;
  constructor(key: Uint8Array) {
    this.keys = rounds(key);
    this.last = this.keys.length / 16 - 1;
  }
  private add(b: Uint8Array, round: number): void {
    for (let i = 0; i < 16; i++) b[i]! ^= this.keys[16 * round + i]!;
  }
  /** Locks one block. */
  lock(block: Uint8Array): Uint8Array {
    let b = block.slice();
    this.add(b, 0);
    for (let n = 1; n <= this.last; n++) {
      // Row r moves r places to the left.
      b = b.map((_, i) => THERE[b[(i + 4 * (i % 4)) % 16]!]!);
      if (n < this.last) mix(b, [2, 3, 1, 1]);
      this.add(b, n);
    }
    return b;
  }
  /** And opens it. */
  open(block: Uint8Array): Uint8Array {
    let b = block.slice();
    for (let n = this.last; n > 0; n--) {
      this.add(b, n);
      if (n < this.last) mix(b, [14, 11, 13, 9]);
      b = b.map((_, i) => BACK[b[(i + 12 * (i % 4)) % 16]!]!);
    }
    this.add(b, 0);
    return b;
  }
}
