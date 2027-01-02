import { data, float, int, kind, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { bare, Class, hinted, Instance, MEMORY_ERROR, NOT_IMPLEMENTED, raise, Tuple, TYPE_ERROR, VALUE_ERROR, type Value } from '../value.ts';
import { rowsOf } from './letters.ts';
import { ARROWS, CLOCKS, PICTURES } from './pictures.ts';

/** Pictures for the lights of the micro:bit. A light has a brightness from 0, which is off, to 9. */
export const BRIGHTEST = 9;
export const SIDE = 5;
/** More does not fit into the memory of the board. */
const MOST = 20_000;

export class Picture extends Instance {
  readonly w: number;
  readonly h: number;
  /** Row after row. */
  readonly dots: Uint8Array;
  /** One that came with the board: it cannot be drawn on. */
  readonly fixed: boolean;
  constructor(w: number, h: number, dots = new Uint8Array(w * h), fixed = false, cls: Class = IMAGE) {
    super(cls);
    this.w = w;
    this.h = h;
    this.dots = dots;
    this.fixed = fixed;
  }
  at(x: number, y: number): number {
    return x >= 0 && y >= 0 && x < this.w && y < this.h ? this.dots[y * this.w + x]! : 0;
  }
  /** Another picture of this size, with the brightness of each light worked out again. */
  map(f: (bright: number, x: number, y: number) => number): Picture {
    return new Picture(this.w, this.h, this.dots.map((v, i) => f(v, i % this.w, Math.floor(i / this.w))));
  }
  /** The rows, as the program writes them down. */
  get rows(): string[] {
    return Array.from({ length: this.h }, (_, y) => `${Array.from(this.dots.subarray(y * this.w, (y + 1) * this.w)).join('')}:`);
  }
}

const made = (m: Runner, w: number, h: number): Picture => {
  if (w < 0 || h < 0) raise(VALUE_ERROR, 'size cannot be negative');
  if (w * h > MOST) hinted(MEMORY_ERROR, `${w} x ${h} ışıklık bir resim kartın belleğine sığmaz.`, `A picture of ${w} x ${h} lights does not fit into the memory of the board.`, `memory allocation failed, allocating ${w * h} bytes`);
  m.take(16 + Math.ceil((w * h) / 2));
  return new Picture(w, h);
};

const drawn = (rows: readonly string[], fixed = false): Picture => new Picture(rows[0]!.length, rows.length, Uint8Array.from(rows.join(''), (c) => (c === '#' ? BRIGHTEST : 0)), fixed);
/** A letter, a number or a sign. */
export const letter = (sign: string): Picture => drawn(rowsOf(sign));

/** Reads rows of digits such as '09090:99999:09990'. Short rows go on in the dark. */
function parsed(m: Runner, text: string): Picture {
  const wrong = /[^0-9 :\n]/.exec(text)?.[0];
  if (wrong !== undefined) hinted(VALUE_ERROR, `Resim yazısında "${wrong}" olamaz. Her ışık 0 ile 9 arasında bir rakamdır, satırların arasına iki nokta konur: Image("09090:99999:99999:09990:00900")`, `"${wrong}" cannot stand in the text of a picture. Each light is a digit from 0 to 9, with a colon between the rows: Image("09090:99999:99999:09990:00900")`, 'unexpected character in Image definition');
  const rows = text.split(/[:\n]/);
  // The colon behind the last row may stand there or not.
  if (!rows.at(-1)) rows.pop();
  const out = made(m, Math.max(0, ...rows.map((r) => r.length)), rows.length);
  rows.forEach((r, y) => Array.from(r, (c, x) => (out.dots[y * out.w + x] = Number(c))));
  return out;
}

const place = (p: Picture, x: Value, y: Value): number => {
  const [a, b] = [int(x), int(y)];
  if (a < 0 || b < 0) raise(VALUE_ERROR, 'index cannot be negative');
  if (a >= p.w || b >= p.h) hinted(VALUE_ERROR, `Bu resimde (${a}, ${b}) ışığı yok: ${p.w} x ${p.h} ışığı var ve saymak 0'dan başlar.`, `This picture has no light (${a}, ${b}): it has ${p.w} x ${p.h} of them, and counting starts at 0.`, 'index too large');
  return b * p.w + a;
};
/** A brightness that the program has written. */
export const bright = (v: Value): number => {
  const n = int(v);
  return n >= 0 && n <= BRIGHTEST ? n : hinted(VALUE_ERROR, `Parlaklık 0 ile 9 arasında bir sayıdır, ${n} verildi.`, `The brightness is a number from 0 to 9, but ${n} was given.`, 'brightness out of bounds');
};
const open = (p: Picture): void => {
  if (p.fixed) hinted(TYPE_ERROR, 'Kartla gelen resimler değiştirilemez. Önce kopyasını al: resim = Image.HEART.copy()', 'The pictures that come with the board cannot be changed. Copy it first: picture = Image.HEART.copy()', 'image cannot be modified (try copying first)');
};

/** Copies a piece of a picture into another one. What lies outside of the first is dark. */
function blit(from: Picture, to: Picture, x: number, y: number, w: number, h: number, atX: number, atY: number): void {
  const source = from.dots.slice();
  for (let j = Math.max(0, -atY); j < h && atY + j < to.h; j++)
    for (let i = Math.max(0, -atX); i < w && atX + i < to.w; i++) {
      const [a, b] = [x + i, y + j];
      to.dots[(atY + j) * to.w + atX + i] = a >= 0 && b >= 0 && a < from.w && b < from.h ? source[b * from.w + a]! : 0;
    }
}
function piece(m: Runner, p: Picture, x: number, y: number, w: number, h: number): Picture {
  const out = made(m, Math.max(0, w), Math.max(0, h));
  blit(p, out, x, y, out.w, out.h, 0, 0);
  return out;
}

const both = (m: Runner, p: Picture, v: Value, f: (a: number, b: number) => number): Value => {
  const other = bare(v);
  if (!(other instanceof Picture)) return NOT_IMPLEMENTED;
  if (other.w !== p.w || other.h !== p.h) hinted(VALUE_ERROR, `Yalnız aynı büyüklükteki resimler toplanır: biri ${p.w} x ${p.h}, öteki ${other.w} x ${other.h}.`, `Only pictures of the same size can be added: one has ${p.w} x ${p.h} lights, the other ${other.w} x ${other.h}.`, 'images must be the same size');
  m.took(40);
  return p.map((a, x, y) => Math.max(0, Math.min(BRIGHTEST, f(a, other.at(x, y)))));
};
const dimmed = (m: Runner, p: Picture, by: number): Picture => {
  if (by < 0) raise(VALUE_ERROR, 'brightness multiplier must not be negative');
  m.took(60);
  return p.map((a) => Math.min(BRIGHTEST, Math.trunc(a * by + 0.5)));
};

const TABLE: Table = {
  'width()': (_: Runner, p: Picture) => p.w,
  'height()': (_: Runner, p: Picture) => p.h,
  'get_pixel(x, y, /)': (_: Runner, p: Picture, x: Value, y: Value) => p.dots[place(p, x, y)]!,
  'set_pixel(x, y, value, /)': (_: Runner, p: Picture, x: Value, y: Value, v: Value) => {
    open(p);
    const at = place(p, x, y);
    p.dots[at] = bright(v);
  },
  'shift_left(n, /)': (m: Runner, p: Picture, n: Value) => piece(m, p, int(n), 0, p.w, p.h),
  'shift_right(n, /)': (m: Runner, p: Picture, n: Value) => piece(m, p, -int(n), 0, p.w, p.h),
  'shift_up(n, /)': (m: Runner, p: Picture, n: Value) => piece(m, p, 0, int(n), p.w, p.h),
  'shift_down(n, /)': (m: Runner, p: Picture, n: Value) => piece(m, p, 0, -int(n), p.w, p.h),
  'crop(x, y, w, h, /)': (m: Runner, p: Picture, x: Value, y: Value, w: Value, h: Value) => piece(m, p, int(x), int(y), int(w), int(h)),
  'copy()': (m: Runner, p: Picture) => piece(m, p, 0, 0, p.w, p.h),
  'invert()': (m: Runner, p: Picture) => (m.took(40), p.map((v) => BRIGHTEST - v)),
  'fill(value, /)': (_: Runner, p: Picture, v: Value) => {
    open(p);
    p.dots.fill(bright(v));
  },
  'blit(src, x, y, w, h, xdest=None, ydest=None, /)': (_: Runner, p: Picture, src: Value, x: Value, y: Value, w: Value, h: Value, atX: Value, atY: Value) => {
    open(p);
    const from = bare(src);
    if (!(from instanceof Picture)) return raise(TYPE_ERROR, 'expecting an image');
    if ((atX === null) !== (atY === null)) raise(TYPE_ERROR, 'must specify both offsets');
    if (int(w) < 0 || int(h) < 0) raise(VALUE_ERROR, 'size cannot be negative');
    blit(from, p, int(x), int(y), int(w), int(h), atX === null ? 0 : int(atX), atY === null ? 0 : int(atY));
    return null;
  },
  '__add__(other, /)': (m: Runner, p: Picture, v: Value) => both(m, p, v, (a, b) => a + b),
  '__sub__(other, /)': (m: Runner, p: Picture, v: Value) => both(m, p, v, (a, b) => a - b),
  '__mul__(other, /)': (m: Runner, p: Picture, v: Value) => dimmed(m, p, float(v)),
  '__truediv__(other, /)': (m: Runner, p: Picture, v: Value) => dimmed(m, p, 1 / float(v)),
  '__repr__()': (_: Runner, p: Picture) => `Image('${p.rows.join('')}')`,
  '__str__()': (_: Runner, p: Picture) => `Image(\n    '${p.rows.join("'\n    '")}'\n)`,
};

export const IMAGE: Class = kind(
  'MicroBitImage(text=..., height=..., buffer=..., /)',
  (m: Runner, _: Class, text: Value, height: Value, buffer: Value) => {
    m.took(20);
    if (typeof text === 'symbol') return made(m, SIDE, SIDE);
    if (typeof height === 'symbol') {
      const s = bare(text);
      if (typeof s !== 'string') return hinted(TYPE_ERROR, 'Image(...) içine bir yazı yaz: Image("09090:99999:99999:09990:00900"). Boş bir resim için iki sayı yaz: Image(5, 5)', 'Write a text in Image(...): Image("09090:99999:99999:09990:00900"). Two numbers give an empty picture: Image(5, 5)', 'Image(s) takes a string');
      return s.length === 1 && s <= '\x7f' ? letter(s) : parsed(m, s);
    }
    const out = made(m, int(text), int(height));
    if (typeof buffer === 'symbol') return out;
    const bytes = data(buffer);
    if (bytes.length !== out.dots.length) hinted(VALUE_ERROR, `${out.w} x ${out.h} ışık için ${out.dots.length} sayı gerekir, ${bytes.length} sayı verildi.`, `${out.w} x ${out.h} lights need ${out.dots.length} numbers, but ${bytes.length} were given.`, 'image data is incorrect size');
    bytes.forEach((v, i) => (out.dots[i] = Math.min(v, BRIGHTEST)));
    return out;
  },
  TABLE,
);

for (const [name, text] of Object.entries(PICTURES)) IMAGE.attrs.set(name, drawn(text.split(' '), true));
for (const [name, list] of [['ALL_CLOCKS', CLOCKS], ['ALL_ARROWS', ARROWS]] as const) IMAGE.attrs.set(name, new Tuple(list.map((one) => IMAGE.attrs.get(one))));
