// Writes a picture as a JPEG file: baseline, colours at half the size, with the tables that ITU-T T.81 gives as an example in its annex K.

const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
const LIGHT = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const COLOR = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, ...Array<number>(32).fill(99)];

const hex = (text: string): number[] => text.match(/../g)!.map((b) => parseInt(b, 16));
/** How many codes there are of each length, and what they stand for. */
const CODES = {
  lightFirst: [hex('00010501010101010100000000000000'), hex('000102030405060708090a0b')],
  colorFirst: [hex('00030101010101010101010000000000'), hex('000102030405060708090a0b')],
  lightRest: [
    hex('0002010303020403050504040000017d'),
    hex('01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa'),
  ],
  colorRest: [
    hex('00020102040403040705040400010277'),
    hex('0001020311040521310612415107617113223281081442 91a1b1c109233352f0156272d10a162434e125f11718191a262728292a35363738393a434445464748494a535455565758595a636465666768696a737475767778797a82838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9fa'.replaceAll(' ', '')),
  ],
} as const;

type Book = { bits: Uint16Array; size: Uint8Array };
function bookOf([counts, values]: readonly [readonly number[], readonly number[]]): Book {
  const book: Book = { bits: new Uint16Array(256), size: new Uint8Array(256) };
  let code = 0;
  let k = 0;
  counts.forEach((n, i) => {
    for (let j = 0; j < n; j++, k++, code++) [book.bits[values[k]!], book.size[values[k]!]] = [code, i + 1];
    code <<= 1;
  });
  return book;
}
const BOOKS = { lightFirst: bookOf(CODES.lightFirst), colorFirst: bookOf(CODES.colorFirst), lightRest: bookOf(CODES.lightRest), colorRest: bookOf(CODES.colorRest) };

/** The waves of a block, one row for each: cos((2x + 1) u pi / 16), with their share of the whole. */
const WAVES = Float32Array.from({ length: 64 }, (_, i) => (i < 8 ? Math.SQRT1_2 : 1) * 0.5 * Math.cos((((2 * (i % 8) + 1) * (i >> 3)) * Math.PI) / 16));

/** `quality`: 1 to 100, as most programs count it. `rgb`: three bytes for each dot. */
export function jpeg(width: number, height: number, rgb: ArrayLike<number>, quality: number, gray = false): Uint8Array {
  const q = Math.max(1, Math.min(100, Math.round(quality)));
  const scale = q < 50 ? 5000 / q : 200 - 2 * q;
  const table = (base: readonly number[]) => Uint8Array.from(base, (v) => Math.max(1, Math.min(255, Math.floor((v * scale + 50) / 100))));
  const [light, color] = [table(LIGHT), table(COLOR)];

  let out = new Uint8Array(Math.max(2048, (width * height) >> 2));
  let n = 0;
  const put = (b: number): void => {
    if (n === out.length) {
      const more = new Uint8Array(out.length * 2);
      more.set(out);
      out = more;
    }
    out[n++] = b;
  };
  const part = (mark: number, bytes: readonly number[]): void => [0xff, mark, (bytes.length + 2) >> 8, (bytes.length + 2) & 255, ...bytes].forEach(put);
  const zigzag = (t: Uint8Array) => ZIGZAG.map((i) => t[i]!);
  [0xff, 0xd8].forEach(put);
  part(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  part(0xdb, [0, ...zigzag(light), ...(gray ? [] : [1, ...zigzag(color)])]);
  part(0xc0, [8, height >> 8, height & 255, width >> 8, width & 255, ...(gray ? [1, 1, 0x11, 0] : [3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1])]);
  const books = gray ? ([[0x00, 'lightFirst'], [0x10, 'lightRest']] as const) : ([[0x00, 'lightFirst'], [0x10, 'lightRest'], [0x01, 'colorFirst'], [0x11, 'colorRest']] as const);
  part(0xc4, books.flatMap(([id, name]) => [id, ...CODES[name][0], ...CODES[name][1]]));
  part(0xda, [...(gray ? [1, 1, 0] : [3, 1, 0, 2, 0x11, 3, 0x11]), 0, 63, 0]);

  let held = 0;
  let count = 0;
  const bits = (v: number, size: number): void => {
    for (let i = size - 1; i >= 0; i--) {
      held = (held << 1) | ((v >> i) & 1);
      if (++count < 8) continue;
      put(held);
      if (held === 0xff) put(0);
      [held, count] = [0, 0];
    }
  };
  const number = (v: number, book: Book, run: number): void => {
    const size = 32 - Math.clz32(Math.abs(v));
    const code = (run << 4) | size;
    bits(book.bits[code]!, book.size[code]!);
    if (size) bits(v < 0 ? v + (1 << size) - 1 : v, size);
  };

  const spot = new Float32Array(64);
  const half = new Float32Array(64);
  const block = (t: Uint8Array, last: number, first: Book, rest: Book): number => {
    for (let y = 0; y < 8; y++)
      for (let u = 0; u < 8; u++) {
        let sum = 0;
        for (let x = 0; x < 8; x++) sum += spot[y * 8 + x]! * WAVES[u * 8 + x]!;
        half[y * 8 + u] = sum;
      }
    let run = 0;
    let base = last;
    for (let k = 0; k < 64; k++) {
      const at = ZIGZAG[k]!;
      const [u, v] = [at & 7, at >> 3];
      let sum = 0;
      for (let y = 0; y < 8; y++) sum += half[y * 8 + u]! * WAVES[v * 8 + y]!;
      const value = Math.round(sum / t[at]!);
      if (!k) {
        number(value - last, first, 0);
        base = value;
      } else if (!value) run++;
      else {
        for (; run > 15; run -= 16) bits(rest.bits[0xf0]!, rest.size[0xf0]!);
        number(value, rest, run);
        run = 0;
      }
    }
    if (run) bits(rest.bits[0]!, rest.size[0]!);
    return base;
  };

  const at = (x: number, y: number): number => (Math.min(y, height - 1) * width + Math.min(x, width - 1)) * 3;
  const gleam = (i: number): number => 0.299 * rgb[i]! + 0.587 * rgb[i + 1]! + 0.114 * rgb[i + 2]! - 128;
  let [last, lastBlue, lastRed] = [0, 0, 0];
  const lightAt = (x: number, y: number): void => {
    for (let i = 0; i < 64; i++) spot[i] = gleam(at(x + (i & 7), y + (i >> 3)));
    last = block(light, last, BOOKS.lightFirst, BOOKS.lightRest);
  };
  if (gray) for (let y = 0; y < height; y += 8) for (let x = 0; x < width; x += 8) lightAt(x, y);
  else
    for (let y = 0; y < height; y += 16)
      for (let x = 0; x < width; x += 16) {
        for (const [dx, dy] of [[0, 0], [8, 0], [0, 8], [8, 8]] as const) lightAt(x + dx, y + dy);
        const colors = (red: number, green: number, blue: number): void => {
          for (let i = 0; i < 64; i++) {
            let sum = 0;
            for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
              const p = at(x + (i & 7) * 2 + dx, y + (i >> 3) * 2 + dy);
              sum += red * rgb[p]! + green * rgb[p + 1]! + blue * rgb[p + 2]!;
            }
            spot[i] = sum / 4;
          }
        };
        colors(-0.168736, -0.331264, 0.5);
        lastBlue = block(color, lastBlue, BOOKS.colorFirst, BOOKS.colorRest);
        colors(0.5, -0.418688, -0.081312);
        lastRed = block(color, lastRed, BOOKS.colorFirst, BOOKS.colorRest);
      }
  if (count) bits((1 << (8 - count)) - 1, 8 - count);
  [0xff, 0xd9].forEach(put);
  return out.slice(0, n);
}
