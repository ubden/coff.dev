/** Small helpers for bytes. Numbers of more than one byte say in their name which end comes first. */

export const le16 = (n: number): number[] => [n & 255, (n >> 8) & 255];
export const be16 = (n: number): number[] => [(n >> 8) & 255, n & 255];
export const le32 = (n: number): number[] => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
export const be32 = (n: number): number[] => le32(n).reverse();

export const readLe16 = (b: Uint8Array, at: number): number => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
export const readLe32 = (b: Uint8Array, at: number): number => (readLe16(b, at) | (readLe16(b, at + 2) << 16)) >>> 0;

/** `0x10000` or `1E950F`. */
export const hex = (n: number, digits = 0): string => n.toString(16).toUpperCase().padStart(digits, '0');
export const hexOf = (bytes: ArrayLike<number>, between = ''): string => Array.from(bytes, (b) => hex(b, 2)).join(between);
export const address = (n: number): string => `0x${n.toString(16)}`;

export const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/** The place of the first byte that is not the same, or -1. */
export function differsAt(a: Uint8Array, b: Uint8Array): number {
  for (let i = 0; i < a.length || i < b.length; i++) if (a[i] !== b[i]) return i;
  return -1;
}

export function join(parts: readonly ArrayLike<number>[]): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}

/** The same bytes, made longer with 0xFF up to a multiple of `step`. That is what empty flash holds. */
export function padded(bytes: Uint8Array, step: number): Uint8Array {
  const room = Math.ceil(bytes.length / step) * step;
  if (room === bytes.length) return bytes;
  const out = new Uint8Array(room).fill(0xff);
  out.set(bytes);
  return out;
}

/** Where `words` begins in `bytes`, or -1. */
export function indexOf(bytes: Uint8Array, words: ArrayLike<number>, from = 0): number {
  outer: for (let i = from; i + words.length <= bytes.length; i++) {
    for (let k = 0; k < words.length; k++) if (bytes[i + k] !== words[k]) continue outer;
    return i;
  }
  return -1;
}

const utf8 = new TextDecoder();
export const wordsOf = (bytes: Uint8Array): string => utf8.decode(bytes);
export const bytesOf = (words: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(words);
/** One byte for each sign, for words of a protocol. */
export const ascii = (words: string): number[] => Array.from(words, (c) => c.charCodeAt(0) & 255);
/** Signs of a field with a fixed length. It ends at the first zero. Anything that is no plain sign is left out. */
export const fixedWords = (bytes: Uint8Array): string => {
  const end = bytes.indexOf(0);
  return Array.from(end < 0 ? bytes : bytes.subarray(0, end), (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '')).join('').trim();
};
