import { describe, expect, it } from 'vitest';
import { qrCode } from '../src/libraries/qr-code.ts';

// A small reader that knows nothing of the writer: it goes the way that the standard (ISO/IEC 18004) describes for a
// camera, and it counts the repairs again.

const MASK = [(y: number, x: number) => (y + x) % 2, (y: number) => y % 2, (_y: number, x: number) => x % 3, (y: number, x: number) => (y + x) % 3, (y: number, x: number) => ((y >> 1) + Math.trunc(x / 3)) % 2, (y: number, x: number) => ((y * x) % 2) + ((y * x) % 3), (y: number, x: number) => (((y * x) % 2) + ((y * x) % 3)) % 2, (y: number, x: number) => (((y + x) % 2) + ((y * x) % 3)) % 2];
/** The fifteen squares beside the corner for level L, by mask, as the standard lists them. */
const SIGNS = ['111011111000100', '111001011110011', '111110110101010', '111100010011101', '110011000101111', '110001100011000', '110110001000001', '110100101110110'];
const EXP: number[] = [];
for (let i = 0, v = 1; i < 255; i++, v = v & 128 ? ((v << 1) ^ 0x11d) & 255 : v << 1) EXP.push(v);
const LOG = new Map(EXP.map((v, i) => [v, i]));

function read(code: { size: number; dark: Uint8Array }, blocks: number, repairs: number, small: readonly number[]): string {
  const { size, dark } = code;
  const at = (x: number, y: number): number => dark[y * size + x]!;
  const sign = [0, 1, 2, 3, 4, 5, 7, 8].map((x) => at(x, 8)).concat([7, 5, 4, 3, 2, 1, 0].map((y) => at(8, y))).join('');
  const second = [1, 2, 3, 4, 5, 6, 7].map((n) => at(8, size - n)).concat([8, 7, 6, 5, 4, 3, 2, 1].map((n) => at(size - n, 8))).join('');
  expect(second).toBe(sign);
  const mask = SIGNS.indexOf(sign);
  expect(mask).toBeGreaterThanOrEqual(0);
  const near = (x: number, y: number): boolean =>
    small.some((cy) => small.some((cx) => Math.abs(x - cx) < 3 && Math.abs(y - cy) < 3 && !(cx < 9 && cy < 9) && !(cx < 9 && cy > size - 9) && !(cx > size - 9 && cy < 9)));
  const taken = (x: number, y: number): boolean => x === 6 || y === 6 || (x < 9 && y < 9) || (x < 9 && y > size - 9) || (x > size - 9 && y < 9) || near(x, y) || (size > 44 && ((x < 6 && y > size - 12) || (y < 6 && x > size - 12)));
  const bits: number[] = [];
  let up = true;
  for (let x = size - 1; x > 0; x -= x === 8 ? 3 : 2, up = !up)
    for (let k = 0; k < size; k++) for (const col of [x, x - 1]) {
      const y = up ? size - 1 - k : k;
      if (!taken(col, y)) bits.push(at(col, y) ^ Number(MASK[mask]!(y, col) === 0));
    }
  const bytes = Array.from({ length: bits.length >> 3 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).join(''), 2));
  const data = bytes.length - blocks * repairs;
  const least = Math.trunc(data / blocks);
  const short = blocks - (data % blocks);
  const lists: number[][] = Array.from({ length: blocks }, () => []);
  let n = 0;
  for (let i = 0; i <= least; i++) for (let b = 0; b < blocks; b++) if (i < least || b >= short) lists[b]!.push(bytes[n++]!);
  for (let i = 0; i < repairs; i++) for (let b = 0; b < blocks; b++) lists[b]!.push(bytes[n++]!);
  // Every block, read as one long number, is zero at each of the places that the repairs were made for.
  for (const list of lists) for (let r = 0; r < repairs; r++) expect(list.reduce((sum, b) => (sum ? EXP[(LOG.get(sum)! + r) % 255]! : 0) ^ b, 0)).toBe(0);
  const text = lists.flatMap((l) => l.slice(0, -repairs)).map((b) => b.toString(2).padStart(8, '0')).join('');
  const version = (size - 17) / 4;
  let p = 4;
  const take = (count: number): number => parseInt(text.slice(p, (p += count)), 2);
  const mode = parseInt(text.slice(0, 4), 2);
  const count = take(mode === 1 ? (version < 10 ? 10 : 12) : mode === 2 ? (version < 10 ? 9 : 11) : version < 10 ? 8 : 16);
  if (mode === 4) return Array.from({ length: count }, () => String.fromCharCode(take(8))).join('');
  const letters = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
  let out = '';
  while (out.length < count) {
    const left = count - out.length;
    if (mode === 1) out += String(take([0, 4, 7, 10][Math.min(3, left)]!)).padStart(Math.min(3, left), '0');
    else if (left === 1) out += letters[take(6)]!;
    else {
      const v = take(11);
      out += letters[Math.trunc(v / 45)]! + letters[v % 45]!;
    }
  }
  return out;
}

describe('the squares of a QR code', () => {
  it.each([
    ['HELLO WORLD', 1, 1, 7, []],
    ['0123456789', 1, 1, 7, []],
    ['https://example.com', 2, 1, 10, [6, 18]],
    ['a'.repeat(134), 6, 2, 18, [6, 34]],
    ['Seven. '.repeat(22), 7, 2, 20, [6, 22, 38]],
    ['b'.repeat(271), 10, 4, 18, [6, 28, 50]],
  ] as const)('%s can be read again', (text, version, blocks, repairs, small) => {
    const code = qrCode(text, version)!;
    expect(code.size).toBe(17 + 4 * version);
    expect(read(code, blocks, repairs, small)).toBe(text);
  });

  it('has room for as many letters as the standard says', () => {
    for (const [version, most] of [[1, 17], [2, 32], [3, 53], [4, 78], [5, 106], [6, 134], [7, 154], [10, 271], [20, 858], [32, 1952], [40, 2953]] as const) {
      expect(qrCode('x'.repeat(most), version)).toBeDefined();
      expect(qrCode('x'.repeat(most + 1), version)).toBeUndefined();
    }
  });
});
