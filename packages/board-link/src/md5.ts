import { hexOf, le32, readLe32 } from './bytes.ts';

/** How far each step turns its number, and the numbers that are added. Both are written in RFC 1321. */
const TURNS = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const ADDED = Int32Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32));

/** The sum that the chips of Espressif say about their flash. The browser has no function for it: as a secret it is broken, as a check it is fine. */
export function md5(data: Uint8Array): string {
  const all = new Uint8Array((((data.length + 8) >> 6) + 1) * 64);
  all.set(data);
  all[data.length] = 0x80;
  all.set(le32((data.length * 8) >>> 0), all.length - 8);
  all.set(le32(Math.floor(data.length / 2 ** 29)), all.length - 4);
  let [a, b, c, d] = [0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476];
  const words = new Int32Array(16);
  for (let at = 0; at < all.length; at += 64) {
    for (let i = 0; i < 16; i++) words[i] = readLe32(all, at + i * 4);
    const [a0, b0, c0, d0] = [a, b, c, d];
    for (let i = 0; i < 64; i++) {
      const round = i >> 4;
      const mix = round === 0 ? (b & c) | (~b & d) : round === 1 ? (d & b) | (~d & c) : round === 2 ? b ^ c ^ d : c ^ (b | ~d);
      const from = round === 0 ? i : round === 1 ? (5 * i + 1) & 15 : round === 2 ? (3 * i + 5) & 15 : (7 * i) & 15;
      const sum = (a + mix + ADDED[i]! + words[from]!) | 0;
      const turn = TURNS[round * 4 + (i & 3)]!;
      [a, d, c, b] = [d, c, b, (b + ((sum << turn) | (sum >>> (32 - turn)))) | 0];
    }
    [a, b, c, d] = [(a + a0) | 0, (b + b0) | 0, (c + c0) | 0, (d + d0) | 0];
  }
  return hexOf([a, b, c, d].flatMap(le32)).toLowerCase();
}
