import type { Picture } from '@coff/project';
import { crc32, deflateSync, inflateSync } from 'node:zlib';

const HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const chunk = (kind: string, data: Buffer): Buffer => {
  const body = Buffer.concat([Buffer.from(kind, 'latin1'), data]);
  const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, sum]);
};

export type Dots = Pick<Picture, 'width' | 'height' | 'pixels'>;

/** A picture as a PNG file. `times`: every dot becomes a square of this many. */
export function toPng({ width, height, pixels }: Dots, times = 1): Buffer {
  const row = 1 + width * times * 4;
  const lines = Buffer.alloc(row * height * times);
  for (let y = 0; y < height; y++) {
    const start = y * times * row;
    for (let x = 0; x < width * times; x++) {
      const from = (y * width + Math.floor(x / times)) * 4;
      for (let c = 0; c < 4; c++) lines[start + 1 + x * 4 + c] = pixels[from + c]!;
    }
    for (let i = 1; i < times; i++) lines.copy(lines, start + i * row, start, start + row);
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width * times, 0);
  head.writeUInt32BE(height * times, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([HEAD, chunk('IHDR', head), chunk('IDAT', deflateSync(lines)), chunk('IEND', Buffer.alloc(0))]);
}

/** Reads a PNG with 8 bits for each color, the kind that most programs write. Undefined: another kind, or no PNG. */
export function fromPng(file: Buffer): Dots | undefined {
  if (file.length < 33 || !file.subarray(0, 8).equals(HEAD)) return undefined;
  const [width, height] = [file.readUInt32BE(16), file.readUInt32BE(20)];
  const [bits, colors, , , woven] = file.subarray(24, 29);
  const size = colors === 6 ? 4 : colors === 2 ? 3 : 0;
  if (bits !== 8 || !size || woven || width * height > 1 << 24) return undefined;
  const data: Buffer[] = [];
  for (let at = 8; at + 8 <= file.length; ) {
    const length = file.readUInt32BE(at);
    if (file.toString('latin1', at + 4, at + 8) === 'IDAT') data.push(file.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const row = width * size;
  let lines: Buffer;
  try {
    lines = inflateSync(Buffer.concat(data), { maxOutputLength: (row + 1) * height });
  } catch {
    return undefined;
  }
  if (lines.length < (row + 1) * height) return undefined;
  const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
  const [now, before] = [new Uint8Array(row), new Uint8Array(row)];
  for (let y = 0; y < height; y++) {
    const kind = lines[y * (row + 1)]!;
    for (let x = 0; x < row; x++) {
      const [left, up, corner] = [x < size ? 0 : now[x - size]!, before[x]!, x < size ? 0 : before[x - size]!];
      const guess = left + up - corner;
      const [a, b, c] = [Math.abs(guess - left), Math.abs(guess - up), Math.abs(guess - corner)];
      const add = kind === 1 ? left : kind === 2 ? up : kind === 3 ? (left + up) >> 1 : kind === 4 ? (a <= b && a <= c ? left : b <= c ? up : corner) : 0;
      now[x] = lines[y * (row + 1) + 1 + x]! + add;
    }
    for (let x = 0; x < width; x++) for (let c = 0; c < size; c++) pixels[(y * width + x) * 4 + c] = now[x * size + c]!;
    before.set(now);
  }
  return { width, height, pixels };
}

/** The difference between two colors that eyes notice, out of 255. */
const NOTICED = 24;

/** Percent of the dots that differ. Undefined: the pictures do not have the same size. */
export function differs(a: Dots, b: Dots): number | undefined {
  if (a.width !== b.width || a.height !== b.height) return undefined;
  let other = 0;
  // What is see-through has no color.
  const seen = (p: Uint8ClampedArray, i: number, c: number) => (p[i + c]! * p[i + 3]!) / 255;
  for (let i = 0; i < a.pixels.length; i += 4) if ([0, 1, 2].some((c) => Math.abs(seen(a.pixels, i, c) - seen(b.pixels, i, c)) > NOTICED) || Math.abs(a.pixels[i + 3]! - b.pixels[i + 3]!) > NOTICED) other++;
  return (100 * other) / (a.pixels.length / 4);
}
