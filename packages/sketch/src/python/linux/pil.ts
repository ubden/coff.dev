import { FACES, letterIn, type Face } from '../../libraries/faces.ts';
import { computer, field, float, int, kind, text, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { bare, Bytes, Class, Float, hinted, INDEX_ERROR, Instance, isInt, OS_ERROR, raise, Tuple, TYPE_ERROR, typeOf, VALUE_ERROR, type Value } from '../value.ts';
import { strerror } from './errors.ts';
import { place } from './system.ts';

/**
 * Pillow, as far as a small display needs it: Image, ImageDraw, ImageFont and ImageColor. Names, defaults and the meaning of corners
 * come from https://pillow.readthedocs.io. The letters are our own drawing in the size that the font has.
 */

type Mode = '1' | 'L' | 'RGB' | 'RGBA';
const BANDS: Record<Mode, number> = { '1': 1, L: 1, RGB: 3, RGBA: 4 };
type Ink = readonly number[];

export class Picture extends Instance {
  readonly mode: Mode;
  readonly width: number;
  readonly height: number;
  readonly bytes: Uint8Array;
  constructor(mode: Mode, width: number, height: number, ink?: Ink) {
    super(IMAGE);
    this.mode = mode;
    this.width = width;
    this.height = height;
    this.bytes = new Uint8Array(width * height * BANDS[mode]);
    if (ink?.some((v) => v)) for (let i = 0; i < this.bytes.length; i++) this.bytes[i] = ink[i % ink.length]!;
  }
  get bands(): number {
    return BANDS[this.mode];
  }
  set(x: number, y: number, ink: Ink): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const { bands } = this;
    for (let k = 0; k < bands; k++) this.bytes[(y * this.width + x) * bands + k] = ink[k]!;
  }
  get(x: number, y: number): number[] {
    const at = (y * this.width + x) * this.bands;
    return Array.from(this.bytes.subarray(at, at + this.bands));
  }
  fill(x: number, y: number, w: number, h: number, ink: Ink): void {
    for (let j = Math.max(0, y); j < Math.min(this.height, y + h); j++) for (let i = Math.max(0, x); i < Math.min(this.width, x + w); i++) this.set(i, j, ink);
  }
  /** A new picture whose points come from somewhere in this one. */
  mapped(width: number, height: number, from: (x: number, y: number) => readonly [number, number]): Picture {
    const p = new Picture(this.mode, width, height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const [a, b] = from(x, y);
        if (a >= 0 && b >= 0 && a < this.width && b < this.height) p.set(x, y, this.get(a, b));
      }
    }
    return p;
  }
}
const valueOf = (p: Picture, ink: Ink): Value => (p.bands === 1 ? ink[0]! : new Tuple([...ink]));
/** The weights of ITU-R 601, which Pillow names for turning colours into grey. */
const grey = ([r, g, b]: Ink): number => Math.floor((r! * 299 + g! * 587 + b! * 114) / 1000);

// ---- colours

const COLORS: Record<string, number> = { black: 0, white: 0xffffff, red: 0xff0000, lime: 0x00ff00, green: 0x008000, blue: 0x0000ff, yellow: 0xffff00, cyan: 0x00ffff, aqua: 0x00ffff, magenta: 0xff00ff, fuchsia: 0xff00ff, orange: 0xffa500, purple: 0x800080, pink: 0xffc0cb, brown: 0xa52a2a, gray: 0x808080, grey: 0x808080, silver: 0xc0c0c0, navy: 0x000080, teal: 0x008080, olive: 0x808000, maroon: 0x800000, gold: 0xffd700, violet: 0xee82ee, indigo: 0x4b0082, turquoise: 0x40e0d0, salmon: 0xfa8072, tomato: 0xff6347, darkgreen: 0x006400, darkblue: 0x00008b, darkred: 0x8b0000, lightblue: 0xadd8e6, lightgreen: 0x90ee90, lightgray: 0xd3d3d3, lightgrey: 0xd3d3d3, darkgray: 0xa9a9a9, darkgrey: 0xa9a9a9 };
function colorOf(name: string): number[] {
  const words = name.toLowerCase();
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(words)?.[1];
  if (hex) return hex.length < 6 ? [...hex].map((c) => parseInt(c + c, 16)) : hex.match(/../g)!.map((h) => parseInt(h, 16));
  const list = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(words);
  if (list) return list.slice(1, 4).map(Number);
  const c = COLORS[words];
  return c === undefined ? raise(VALUE_ERROR, `unknown color specifier: '${name}'`) : [c >> 16, (c >> 8) & 255, c & 255];
}
const clip = (n: number): number => Math.max(0, Math.min(255, n));
/** A colour for a picture: a number, a tuple or a name. */
function inkOf(m: Runner, mode: Mode, v: Value): Ink {
  const o = bare(v);
  const bands = BANDS[mode];
  let c: number[];
  if (typeof o === 'string') c = colorOf(o);
  else if (o instanceof Float || isInt(o)) {
    const n = Math.trunc(float(o));
    if (bands === 1) return [clip(n)];
    c = [n & 255, (n >> 8) & 255, (n >> 16) & 255];
  } else {
    const items = m.items(o) as Value[] | undefined;
    if (!items) return raise(TYPE_ERROR, 'color must be int or tuple');
    if (bands === 1) return items.length === 1 ? [clip(int(items[0]!))] : hinted(TYPE_ERROR, `Bu resim tek renklidir (kip "${mode}"). Renk bir sayıdır: siyah 0, beyaz 255.`, `This picture has one colour (mode "${mode}"). Its colour is one number: 0 for black, 255 for white.`, 'color must be int or single-element tuple');
    if (items.length < 3) raise(TYPE_ERROR, 'color must be int, or tuple of one, three or four elements');
    c = items.map((x) => clip(int(x)));
  }
  if (bands === 1) return [grey(c)];
  return bands === 3 ? c.slice(0, 3) : [c[0]!, c[1]!, c[2]!, c[3] ?? 255];
}

// ---- points and boxes

const pair = (m: Runner, v: Value): [number, number] => {
  const list = m.items(v) as Value[] | undefined;
  return list?.length === 2 ? [float(list[0]!), float(list[1]!)] : raise(VALUE_ERROR, 'coordinate list must contain exactly 2 coordinates');
};
/** `[x, y, x, y]` or `[(x, y), (x, y)]`. */
function points(m: Runner, v: Value): [number, number][] {
  const list = (m.items(v) as Value[] | undefined) ?? raise(TYPE_ERROR, 'argument must be sequence');
  if (list.length && m.items(list[0]!)) return list.map((p) => pair(m, p));
  if (list.length % 2) raise(VALUE_ERROR, 'wrong number of coordinates');
  return Array.from({ length: list.length / 2 }, (_, i) => [float(list[2 * i]!), float(list[2 * i + 1]!)]);
}
function box(m: Runner, v: Value): [number, number, number, number] {
  const list = points(m, v);
  if (list.length !== 2) raise(TYPE_ERROR, 'coordinate list must contain exactly 2 coordinates');
  const [[a, b], [c, d]] = list as [[number, number], [number, number]];
  if (c < a) hinted(VALUE_ERROR, `Önce sol üst köşe, sonra sağ alt köşe yazılır. Burada sağ köşe (${c}) soldakinden (${a}) küçük.`, `First the top left corner, then the bottom right one. Here the right one (${c}) is smaller than the left one (${a}).`, 'x1 must be greater than or equal to x0');
  if (d < b) hinted(VALUE_ERROR, `Önce sol üst köşe, sonra sağ alt köşe yazılır. Burada alt köşe (${d}) üsttekinden (${b}) küçük.`, `First the top left corner, then the bottom right one. Here the lower one (${d}) is smaller than the upper one (${b}).`, 'y1 must be greater than or equal to y0');
  return [Math.round(a), Math.round(b), Math.round(c), Math.round(d)];
}
const sizeOf = (m: Runner, v: Value): [number, number] => {
  const list = m.items(v) as Value[] | undefined;
  if (list?.length !== 2) raise(VALUE_ERROR, 'Size must be a sequence of length 2');
  const [w, h] = [int(list![0]!), int(list![1]!)];
  if (w < 0 || h < 0) raise(VALUE_ERROR, 'Width and height must be >= 0');
  if (w * h > 4e6) hinted(VALUE_ERROR, `${w} x ${h} nokta Coff için çok büyük. Resmi ekran kadar yap: Image.new("1", (128, 64))`, `${w} by ${h} dots is too much for Coff. Make the picture as big as the display: Image.new("1", (128, 64))`, 'image is too large');
  return [w, h];
};
const modeOf = (v: Value): Mode => (Object.hasOwn(BANDS, String(v)) ? (String(v) as Mode) : hinted(VALUE_ERROR, `Coff'ta bir resmin kipi "1", "L", "RGB" ya da "RGBA" olur, "${String(v)}" değil.`, `In Coff a picture has the mode "1", "L", "RGB" or "RGBA", not "${String(v)}".`, 'unrecognized image mode'));
const picture = (v: Value): Picture => {
  const o = bare(v);
  return o instanceof Picture ? o : raise(TYPE_ERROR, `'${typeOf(v).name}' object is not an image`);
};

function converted(p: Picture, mode: Mode, dither: boolean): Picture {
  const q = new Picture(mode, p.width, p.height);
  if (mode === '1' && p.mode !== '1') {
    // Points in between are spread over their neighbours, as Floyd and Steinberg do it.
    const left = Float64Array.from({ length: p.width * p.height }, (_, i) => (p.bands === 1 ? p.bytes[i]! : grey(p.get(i % p.width, Math.floor(i / p.width)))));
    for (let y = 0; y < p.height; y++) {
      for (let x = 0; x < p.width; x++) {
        const i = y * p.width + x;
        const v = left[i]! > (dither ? 128 : 127) ? 255 : 0;
        q.bytes[i] = v;
        if (!dither) continue;
        const off = left[i]! - v;
        for (const [dx, dy, share] of [[1, 0, 7], [-1, 1, 3], [0, 1, 5], [1, 1, 1]] as const) if (x + dx >= 0 && x + dx < p.width && y + dy < p.height) left[i + dx + dy * p.width]! += (off * share) / 16;
      }
    }
    return q;
  }
  for (let y = 0; y < p.height; y++) {
    for (let x = 0; x < p.width; x++) {
      const c = p.get(x, y);
      const full = p.mode === '1' ? [c[0] ? 255 : 0] : c;
      q.set(x, y, q.bands === 1 ? [full.length > 1 ? grey(full) : full[0]!] : full.length > 1 ? [...full.slice(0, 3), full[3] ?? 255] : [full[0]!, full[0]!, full[0]!, 255]);
    }
  }
  return q;
}

class Access extends Instance {
  readonly of: Picture;
  constructor(of: Picture) {
    super(ACCESS);
    this.of = of;
  }
}
const inside = (m: Runner, p: Picture, v: Value): [number, number] => {
  const [x, y] = pair(m, v).map(Math.trunc) as [number, number];
  const at: [number, number] = [x < 0 ? x + p.width : x, y < 0 ? y + p.height : y];
  return at[0] >= 0 && at[1] >= 0 && at[0] < p.width && at[1] < p.height ? at : hinted(INDEX_ERROR, `(${x}, ${y}) noktası resmin dışında. Resim ${p.width} x ${p.height}, saymak 0'dan başlar.`, `The point (${x}, ${y}) lies outside. The picture has ${p.width} by ${p.height} points, counting starts at 0.`, 'image index out of range');
};
const ACCESS = kind('PixelAccess', undefined, {
  '__getitem__(xy)': (m: Runner, a: Access, v: Value) => valueOf(a.of, a.of.get(...inside(m, a.of, v))),
  '__setitem__(xy, color)': (m: Runner, a: Access, v: Value, c: Value) => a.of.set(...inside(m, a.of, v), inkOf(m, a.of.mode, c)),
});
const FLIPS = { FLIP_LEFT_RIGHT: 0, FLIP_TOP_BOTTOM: 1, ROTATE_90: 2, ROTATE_180: 3, ROTATE_270: 4, TRANSPOSE: 5, TRANSVERSE: 6 };
const RESAMPLE = { NEAREST: 0, LANCZOS: 1, BILINEAR: 2, BICUBIC: 3, BOX: 4, HAMMING: 5 };
const IMAGE: Class = kind('Image', undefined, {
  __module__: 'PIL.Image',
  size: field((_, p: Picture) => new Tuple([p.width, p.height])),
  width: field((_, p: Picture) => p.width),
  height: field((_, p: Picture) => p.height),
  mode: field((_, p: Picture) => p.mode),
  '__repr__()': (_: Runner, p: Picture) => `<PIL.Image.Image image mode=${p.mode} size=${p.width}x${p.height} at 0x7F8A2C10>`,
  '__enter__()': (_: Runner, p: Picture) => p,
  '__exit__(*args)': () => null,
  'close()': () => null,
  'load()': (_: Runner, p: Picture) => new Access(p),
  'copy()': (_: Runner, p: Picture) => p.mapped(p.width, p.height, (x, y) => [x, y]),
  'getpixel(xy)': (m: Runner, p: Picture, v: Value) => valueOf(p, p.get(...inside(m, p, v))),
  'putpixel(xy, value)': (m: Runner, p: Picture, v: Value, c: Value) => p.set(...inside(m, p, v), inkOf(m, p.mode, c)),
  'tobytes()': (_: Runner, p: Picture) => {
    if (p.mode !== '1') return new Bytes(p.bytes.slice());
    const line = (p.width + 7) >> 3;
    const out = new Uint8Array(line * p.height);
    p.bytes.forEach((v, i) => v && (out[Math.floor(i / p.width) * line + ((i % p.width) >> 3)]! |= 0x80 >> (i % p.width & 7)));
    return new Bytes(out);
  },
  'getbbox(*, alpha_only=True)': (_: Runner, p: Picture) => {
    let [a, b, c, d] = [p.width, p.height, 0, 0];
    for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) if (p.get(x, y).some((v) => v)) [a, b, c, d] = [Math.min(a, x), Math.min(b, y), Math.max(c, x + 1), Math.max(d, y + 1)];
    return c ? new Tuple([a, b, c, d]) : null;
  },
  'convert(mode=None, matrix=None, dither=3)': (m: Runner, p: Picture, mode: Value, _matrix: Value, dither: Value) => (m.took(p.width * p.height * 0.01), converted(p, mode === null ? 'RGB' : modeOf(mode), dither !== null && int(dither) !== 0)),
  'resize(size, resample=None, box=None, reducing_gap=None)': (m: Runner, p: Picture, size: Value) => {
    const [w, h] = sizeOf(m, size);
    return p.mapped(w, h, (x, y) => [Math.floor(((x + 0.5) * p.width) / w), Math.floor(((y + 0.5) * p.height) / h)]);
  },
  'rotate(angle, resample=0, expand=False, center=None, translate=None, fillcolor=None)': (m: Runner, p: Picture, angle: Value, _how: Value, expand: Value) => {
    const turn = (((float(angle) % 360) + 360) % 360 / 180) * Math.PI;
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    const { width: w, height: h } = p;
    const [nw, nh] = m.truth(expand) ? [Math.ceil(Math.abs(w * cos) + Math.abs(h * sin) - 1e-6), Math.ceil(Math.abs(w * sin) + Math.abs(h * cos) - 1e-6)] : [w, h];
    return p.mapped(nw, nh, (x, y) => {
      const [a, b] = [x + 0.5 - nw / 2, y + 0.5 - nh / 2];
      return [Math.floor(a * cos - b * sin + w / 2 + 1e-9), Math.floor(a * sin + b * cos + h / 2 + 1e-9)];
    });
  },
  'transpose(method)': (_: Runner, p: Picture, how: Value) => {
    const { width: w, height: h } = p;
    switch (int(how)) {
      case 0: return p.mapped(w, h, (x, y) => [w - 1 - x, y]);
      case 1: return p.mapped(w, h, (x, y) => [x, h - 1 - y]);
      case 2: return p.mapped(h, w, (x, y) => [w - 1 - y, x]);
      case 3: return p.mapped(w, h, (x, y) => [w - 1 - x, h - 1 - y]);
      case 4: return p.mapped(h, w, (x, y) => [y, h - 1 - x]);
      case 5: return p.mapped(h, w, (x, y) => [y, x]);
      default: return p.mapped(h, w, (x, y) => [w - 1 - y, h - 1 - x]);
    }
  },
  'crop(box=None)': (m: Runner, p: Picture, v: Value) => {
    if (v === null) return p;
    const [a, b, c, d] = (m.items(v) as Value[]).map(int) as [number, number, number, number];
    return p.mapped(Math.max(0, c - a), Math.max(0, d - b), (x, y) => [x + a, y + b]);
  },
  'paste(im, box=None, mask=None)': (m: Runner, p: Picture, from: Value, where: Value, mask: Value) => {
    const spot = where === null ? [0, 0] : (m.items(where) as Value[]).map(int);
    const [x, y] = spot as [number, number];
    const other = bare(from) instanceof Picture ? converted(picture(from), p.mode, true) : undefined;
    const ink = other ? undefined : inkOf(m, p.mode, from);
    const [w, h] = other ? [other.width, other.height] : [(spot[2] ?? p.width) - x, (spot[3] ?? p.height) - y];
    const through = mask === null ? undefined : picture(mask);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        if (through) {
          const c = through.get(i, j);
          if (c[c.length === 4 ? 3 : 0]! < 128) continue;
        }
        p.set(x + i, y + j, ink ?? other!.get(i, j));
      }
    }
  },
  'save(fp, format=None, **params)': (m: Runner) => m.world.note('pil save', "Coff resim dosyası yazmaz, save(...) bir şey yapmaz. Resmi görmek için bir ekrana gönder: oled.image(resim) ve oled.show()", 'Coff writes no picture files, so save(...) does nothing. Send the picture to a display to see it: oled.image(picture) and oled.show()'),
  'show(title=None)': (m: Runner) => m.world.note('pil show', "Coff'ta Raspberry Pi'nin masaüstü yoktur, show() pencere açmaz. Resmi bir ekrana gönder: oled.image(resim) ve oled.show()", 'In Coff the Raspberry Pi has no desktop, so show() opens no window. Send the picture to a display: oled.image(picture) and oled.show()'),
});
const UNIDENTIFIED = new Class('UnidentifiedImageError', [OS_ERROR], new Map([['__module__', 'PIL']]));
const same = (m: Runner, a: Value, b: Value): Picture[] => [converted(picture(a), 'L', false), converted(picture(b), 'L', false)].map((p) => (m.took(1), p));
computer('PIL', { __version__: '11.1.0', UnidentifiedImageError: UNIDENTIFIED });
computer('PIL.Image', {
  Image: IMAGE,
  ...RESAMPLE, ...FLIPS, ANTIALIAS: 1,
  Resampling: kind('Resampling', undefined, RESAMPLE),
  Transpose: kind('Transpose', undefined, FLIPS),
  'new(mode, size, color=0)': (m: Runner, mode: Value, size: Value, color: Value) => {
    const [w, h] = sizeOf(m, size);
    const how = modeOf(mode);
    return new Picture(how, w, h, color === null ? undefined : inkOf(m, how, color === 0 && how === 'RGBA' ? new Tuple([0, 0, 0, 0]) : color));
  },
  "open(fp, mode='r', formats=None)": (m: Runner, file: Value) => {
    const name = typeof bare(file) === 'string' ? text(file) : String(place(m, file));
    if (!m.disk.read(place(m, file))) hinted(OS_ERROR, `"${name}" adında bir resim yok. Coff'ta programın diskinde resim dosyası bulunmaz. Resmi ImageDraw ile çiz.`, `There is no picture called "${name}". In Coff the disk of the program has no picture files. Draw the picture with ImageDraw.`, 2, strerror(2), name);
    return hinted(UNIDENTIFIED, 'Coff resim dosyalarını açamaz. Resmi ImageDraw ile çiz.', 'Coff cannot open picture files. Draw the picture with ImageDraw.', `cannot identify image file '${name}'`);
  },
});
computer('PIL.ImageColor', { 'getrgb(color)': (_: Runner, c: Value) => new Tuple(colorOf(text(c))), 'getcolor(color, mode)': (m: Runner, c: Value, mode: Value) => ((ink) => (ink.length === 1 ? ink[0]! : new Tuple([...ink])))(inkOf(m, modeOf(mode), c)) });
computer('PIL.ImageOps', {
  'invert(image)': (_: Runner, v: Value) => {
    const p = picture(v);
    const q = new Picture(p.mode, p.width, p.height);
    p.bytes.forEach((b, i) => (q.bytes[i] = 255 - (p.mode === '1' && b ? 255 : b)));
    return q;
  },
  'mirror(image)': (_: Runner, v: Value) => ((p) => p.mapped(p.width, p.height, (x, y) => [p.width - 1 - x, y]))(picture(v)),
  'flip(image)': (_: Runner, v: Value) => ((p) => p.mapped(p.width, p.height, (x, y) => [x, p.height - 1 - y]))(picture(v)),
});
computer('PIL.ImageChops', {
  'difference(image1, image2)': (m: Runner, a: Value, b: Value) => {
    const [p, q] = same(m, a, b) as [Picture, Picture];
    const r = new Picture('L', p.width, p.height);
    p.bytes.forEach((v, i) => (r.bytes[i] = Math.abs(v - (q.bytes[i] ?? 0))));
    return r;
  },
});

// ---- letters

/** DejaVu Sans is a tenth wider than Helvetica, whose widths our drawing has. */
const wider = (f: Face, by: number): Face => ({ ...f, widths: f.widths.map((w) => w * by) });
/** How far a font goes above and below its line, as shares of its size. */
interface Reach {
  up: number;
  down: number;
}
const DEJAVU: Reach = { up: 0.928, down: 0.236 };
const LIBERATION: Reach = { up: 0.905, down: 0.212 };
class Font extends Instance {
  readonly face: Face;
  readonly reach: Reach;
  readonly size: number;
  readonly names: readonly [string, string];
  constructor(face: Face, reach: Reach, size: number, names: readonly [string, string]) {
    super(FONT);
    this.face = face;
    this.reach = reach;
    this.size = size;
    this.names = names;
  }
  get up(): number {
    return Math.ceil(this.reach.up * this.size);
  }
  get down(): number {
    return Math.ceil(this.reach.down * this.size);
  }
  /** Points of a line of text: how far right of its start and above its line. */
  *dots(words: string): Iterable<readonly [x: number, up: number, length: number]> {
    let x = 0;
    for (const c of words) {
      const { step, runs } = letterIn(this.face, c, this.size);
      for (const [a, up, length] of runs) yield [x + a, up, length];
      x += step;
    }
  }
  long(words: string): number {
    return [...words].reduce((sum, c) => sum + letterIn(this.face, c, this.size).step, 0);
  }
  /** Left, top, right and bottom from the top of the line. */
  box(words: string): [number, number, number, number] {
    let [a, b, c, d] = [Infinity, Infinity, 0, -Infinity];
    for (const [x, up, length] of this.dots(words)) [a, b, c, d] = [Math.min(a, x), Math.min(b, this.up - 1 - up), Math.max(c, x + length), Math.max(d, this.up - up)];
    return c ? [Math.min(a, 0) || Math.max(0, a), b, c, d] : [0, 0, this.long(words), 0];
  }
}
const four = (v: readonly number[]): Tuple => new Tuple([...v]);
const FONT: Class = kind('FreeTypeFont', undefined, {
  __module__: 'PIL.ImageFont',
  size: field((_, f: Font) => f.size),
  "getbbox(text, mode='', *args, **kwargs)": (_: Runner, f: Font, words: Value) => four(f.box(text(words))),
  "getlength(text, mode='', *args, **kwargs)": (_: Runner, f: Font, words: Value) => new Float(f.long(text(words))),
  'getmetrics()': (_: Runner, f: Font) => new Tuple([f.up, f.down]),
  'getname()': (_: Runner, f: Font) => new Tuple([...f.names]),
  'font_variant(font=None, size=None, **kwargs)': (_: Runner, f: Font, _font: Value, size: Value) => new Font(f.face, f.reach, size === null ? f.size : float(size), f.names),
});
/** The font without a file. A size gives the same one larger. */
const plain = (size: number): Font => new Font(FACES['FreeSans']!, { up: 0.96, down: 0.24 }, size, ['Aileron', 'Regular']);
/** The fonts of Raspberry Pi OS, by their names. */
function fontFor(m: Runner, name: string, size: number): Font {
  const file = name.split('/').at(-1)!.replace(/\.[to]tf$/i, '');
  const known = /^(DejaVuSansMono|DejaVuSans|DejaVuSerif|LiberationSans|LiberationSerif|LiberationMono|FreeSans|FreeSerif|FreeMono)(Condensed)?(?:-?(Bold)?(Oblique|Italic)?|-Regular)$/i.exec(file);
  if (!known) hinted(OS_ERROR, `"${name}" yazı tipi yok. Raspberry Pi'de hazır olan bir tanesini yaz: ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", ${size}). Hiç dosya istemeyen yol: ImageFont.load_default(${size})`, `There is no font "${name}". Use one that a Raspberry Pi has: ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", ${size}). Without any file: ImageFont.load_default(${size})`, 'cannot open resource');
  const [, family = '', , bold, slant] = known!;
  const kindOf = /mono/i.test(family) ? 'FreeMono' : /serif/i.test(family) ? 'FreeSerif' : 'FreeSans';
  const tilt = slant ? (kindOf === 'FreeSerif' ? 'Italic' : 'Oblique') : '';
  const face = FACES[`${kindOf}${bold ? 'Bold' : ''}${tilt}`]!;
  const dejavu = /^dejavu/i.test(family);
  m.world.note('pil font', "Coff harfleri kendisi çizer. Boyları gerçek yazı tipi gibidir, biçimleri ve enleri biraz farklıdır.", 'Coff draws the letters itself. They are as tall as those of the real font, but look a little different.');
  return new Font(dejavu && kindOf !== 'FreeMono' ? wider(face, 1.1) : kindOf === 'FreeMono' ? { ...face, tall: 0.73, thick: bold ? 0.14 : 0.085 } : face, dejavu ? DEJAVU : LIBERATION, size, [family, [bold && 'Bold', slant].filter(Boolean).join(' ') || 'Book']);
}
const sizes = (v: Value): number => ((n) => (n > 0 ? n : raise(VALUE_ERROR, `font size must be greater than 0, not ${n}`)))(float(v));
computer('PIL.ImageFont', {
  FreeTypeFont: FONT,
  "truetype(font=None, size=10, index=0, encoding='', layout_engine=None)": (m: Runner, name: Value, size: Value) => fontFor(m, typeof bare(name) === 'string' ? text(name) : raise(TYPE_ERROR, 'expected a file name'), sizes(size)),
  'load_default(size=None)': (_: Runner, size: Value) => plain(size === null ? 10 : sizes(size)),
});

// ---- drawing

class Draw extends Instance {
  readonly im: Picture;
  font: Font | undefined;
  constructor(im: Picture) {
    super(DRAW);
    this.im = im;
  }
  /** Fills lines of points that `inside` accepts. */
  area([a, b, c, d]: readonly [number, number, number, number], ink: Ink, inside: (x: number, y: number) => boolean): void {
    for (let y = Math.max(0, b); y <= Math.min(this.im.height - 1, d); y++) for (let x = Math.max(0, a); x <= Math.min(this.im.width - 1, c); x++) if (inside(x, y)) this.im.set(x, y, ink);
  }
  /** An oval between two corners, whole or a ring of so many points, and only between two angles with the clock from three o'clock. */
  oval([a, b, c, d]: readonly [number, number, number, number], ink: Ink, ring: number | undefined, angles?: readonly [number, number], cut?: 'chord'): void {
    const [cx, cy, rx, ry] = [(a + c) / 2, (b + d) / 2, (c - a + 1) / 2, (d - b + 1) / 2];
    const within = (x: number, y: number, r: number, s: number) => r > 0 && s > 0 && ((x - cx) / r) ** 2 + ((y - cy) / s) ** 2 <= 1;
    const [from = 0, to = 360] = angles ?? [];
    const span = to - from >= 360 ? 360 : (((to - from) % 360) + 360) % 360;
    const [p, q] = [from, to].map((t) => [cx + rx * Math.cos((t * Math.PI) / 180), cy + ry * Math.sin((t * Math.PI) / 180)] as const) as [readonly [number, number], readonly [number, number]];
    this.area([a, b, c, d], ink, (x, y) => {
      if (!within(x, y, rx, ry) || (ring !== undefined && within(x, y, rx - ring, ry - ring))) return false;
      if (span >= 360) return true;
      if (cut) return ((q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])) * -1 >= -1e-9;
      const angle = (Math.atan2((y - cy) / ry, (x - cx) / rx) * 180) / Math.PI;
      return (((angle - from) % 360) + 360) % 360 <= span;
    });
  }
  line(from: readonly [number, number], to: readonly [number, number], ink: Ink, width: number): void {
    let [x, y] = from.map(Math.round) as [number, number];
    const [x2, y2] = to.map(Math.round) as [number, number];
    const [dx, dy] = [Math.abs(x2 - x), -Math.abs(y2 - y)];
    if (width > 1) {
      const long = Math.hypot(x2 - x, y2 - y) || 1;
      const [ux, uy] = [(x2 - x) / long, (y2 - y) / long];
      const half = width / 2;
      const [sx, sy] = [x, y];
      return this.area([Math.floor(Math.min(x, x2) - half), Math.floor(Math.min(y, y2) - half), Math.ceil(Math.max(x, x2) + half), Math.ceil(Math.max(y, y2) + half)], ink, (px, py) => {
        const along = (px - sx) * ux + (py - sy) * uy;
        const off = (px - sx) * uy - (py - sy) * ux;
        return along >= -0.5 && along <= long + 0.5 && off > -half - 1e-6 && off <= half - (width % 2 ? 0 : 1e-6);
      });
    }
    const [sx, sy] = [Math.sign(x2 - x), Math.sign(y2 - y)];
    let off = dx + dy;
    // Far outside there is nothing to see.
    for (let n = 0; n < 20_000; n++) {
      this.im.set(x, y, ink);
      if (x === x2 && y === y2) return;
      const twice = 2 * off;
      if (twice >= dy) {
        off += dy;
        x += sx;
      }
      if (twice <= dx) {
        off += dx;
        y += sy;
      }
    }
  }
  shape(list: readonly (readonly [number, number])[], ink: Ink): void {
    const ys = list.map((p) => p[1]);
    for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(this.im.height - 1, Math.max(...ys)); y++) {
      const cuts: number[] = [];
      list.forEach(([x1, y1], i) => {
        const [x2, y2] = list[(i + 1) % list.length]!;
        if (y1 <= y !== y2 <= y) cuts.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1));
      });
      cuts.sort((p, q) => p - q);
      for (let i = 0; i + 1 < cuts.length; i += 2) this.im.fill(Math.round(cuts[i]!), y, Math.round(cuts[i + 1]!) - Math.round(cuts[i]!) + 1, 1, ink);
    }
  }
}
/** Without a colour Pillow draws in white. */
const pen = (m: Runner, d: Draw, v: Value): Ink => (v === null ? new Array<number>(4).fill(255) : inkOf(m, d.im.mode, v));
const drawing = (m: Runner, n: number): void => m.took(20 + n * 0.02);
const fontOf = (d: Draw, v: Value, size: Value): Font => {
  if (v !== null) return bare(v) instanceof Font ? (bare(v) as Font) : hinted(TYPE_ERROR, 'font bir yazı tipi ister: font = ImageFont.load_default()', 'font wants a font: font = ImageFont.load_default()', `'${typeOf(v).name}' object is not a font`);
  return size !== null ? plain(sizes(size)) : (d.font ??= plain(10));
};
interface Layout {
  lines: { words: string; x: number; y: number }[];
  bounds: [number, number, number, number];
}
/** Where the lines of a text stand. The anchor says which point of it `x` and `y` are. */
function layout(f: Font, words: string, [x, y]: readonly [number, number], anchor: Value, spacing: number, align: string): Layout {
  const a = anchor === null ? 'la' : String(anchor);
  if (!/^[lmr][amsbdt]$/.test(a)) raise(VALUE_ERROR, 'anchor must be a 2 character string');
  const rows = words.split('\n');
  const step = f.box('A')[3] + spacing;
  const long = Math.max(...rows.map((r) => f.long(r)));
  const tall = f.up + f.down;
  const all = rows.length === 1 ? f.box(words) : undefined;
  const high = (rows.length - 1) * step;
  const top = y - { a: 0, t: all?.[1] ?? 0, m: tall / 2 + high / 2, s: f.up, b: (all?.[3] ?? tall) + high, d: tall + high }[a[1] as 'a']!;
  const left = x - { l: 0, m: long / 2, r: long }[a[0] as 'l']!;
  const lines = rows.map((r, i) => ({ words: r, x: Math.round(left + (align === 'center' ? (long - f.long(r)) / 2 : align === 'right' ? long - f.long(r) : 0)), y: Math.round(top + i * step) }));
  let bounds: Layout['bounds'] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const l of lines) {
    const [p, q, r, s] = f.box(l.words);
    if (l.words) bounds = [Math.min(bounds[0], l.x + p), Math.min(bounds[1], l.y + q), Math.max(bounds[2], l.x + r), Math.max(bounds[3], l.y + s)];
  }
  return { lines, bounds: bounds[0] === Infinity ? [x, y, x, y] : bounds };
}
const TEXT = "(xy, text, fill=None, font=None, anchor=None, spacing=4, align='left', direction=None, features=None, language=None, stroke_width=0, stroke_fill=None, embedded_color=False, font_size=None)";
const BOUNDS = "(xy, text, font=None, anchor=None, spacing=4, align='left', direction=None, features=None, language=None, stroke_width=0, embedded_color=False, font_size=None)";
const wordsOf = (v: Value): string => (typeof bare(v) === 'string' ? text(v) : hinted(TYPE_ERROR, 'Yazılacak şey bir metin olmalı. Sayıyı önce çevir: str(sayi) ya da f"{sayi}"', 'What is drawn has to be a text. Turn a number into one first: str(number) or f"{number}"', `expected string or buffer, got ${typeOf(v).name}`));
const write = (m: Runner, d: Draw, xy: Value, v: Value, fill: Value, font: Value, anchor: Value, spacing: Value, align: Value, ...rest: Value[]): void => {
  const f = fontOf(d, font, rest[6] ?? null);
  const ink = pen(m, d, fill);
  const words = wordsOf(v);
  drawing(m, words.length * 400);
  for (const l of layout(f, words, pair(m, xy), anchor, float(spacing), String(align)).lines) for (const [x, up, length] of f.dots(l.words)) d.im.fill(l.x + x, l.y + f.up - 1 - up, length, 1, ink);
};
const bounds = (m: Runner, d: Draw, xy: Value, v: Value, font: Value, anchor: Value, spacing: Value, align: Value, ...rest: Value[]): Value => four(layout(fontOf(d, font, rest[5] ?? null), wordsOf(v), pair(m, xy), anchor, float(spacing), String(align)).bounds);
/** Filled and with an edge, as most shapes are drawn. */
const both = (m: Runner, d: Draw, fill: Value, outline: Value, width: Value, inner: (ink: Ink) => void, edge: (ink: Ink, width: number) => void): void => {
  drawing(m, 500);
  if (fill !== null) inner(pen(m, d, fill));
  if (outline !== null || fill === null) if (int(width) > 0) edge(pen(m, d, outline), int(width));
};
const shape = (m: Runner, d: Draw, list: [number, number][], fill: Value, outline: Value, width: Value): void => both(m, d, fill, outline, width, (ink) => {
  d.shape(list, ink);
  list.forEach((p, i) => d.line(p, list[(i + 1) % list.length]!, ink, 1));
}, (ink, w) => list.forEach((p, i) => d.line(p, list[(i + 1) % list.length]!, ink, w)));
const slice = (cut?: 'chord') => (m: Runner, d: Draw, xy: Value, start: Value, end: Value, fill: Value, outline: Value, width: Value) => {
  const b = box(m, xy);
  const angles = [float(start), float(end)] as const;
  both(m, d, fill, outline, width, (ink) => d.oval(b, ink, undefined, angles, cut), (ink, w) => d.oval(b, ink, w, angles, cut));
};
const methods: Table = {
  __module__: 'PIL.ImageDraw',
  font: field((_, d: Draw) => (d.font ??= plain(10)), (_, d: Draw, v) => void (d.font = fontOf(d, v, null))),
  fontmode: field((_, d: Draw) => (d.im.mode === '1' ? '1' : 'L'), () => undefined),
  'getfont()': (_: Runner, d: Draw) => (d.font ??= plain(10)),
  'point(xy, fill=None)': (m: Runner, d: Draw, xy: Value, fill: Value) => {
    const list = points(m, xy);
    drawing(m, list.length);
    for (const [x, y] of list) d.im.set(Math.round(x), Math.round(y), pen(m, d, fill));
  },
  'line(xy, fill=None, width=1, joint=None)': (m: Runner, d: Draw, xy: Value, fill: Value, width: Value) => {
    const list = points(m, xy);
    drawing(m, 200 * list.length);
    for (let i = 0; i + 1 < list.length; i++) d.line(list[i]!, list[i + 1]!, pen(m, d, fill), int(width));
  },
  'rectangle(xy, fill=None, outline=None, width=1)': (m: Runner, d: Draw, xy: Value, fill: Value, outline: Value, width: Value) => {
    const [a, b, c, e] = box(m, xy);
    both(m, d, fill, outline, width, (ink) => d.im.fill(a, b, c - a + 1, e - b + 1, ink), (ink, w) => d.area([a, b, c, e], ink, (x, y) => x < a + w || x > c - w || y < b + w || y > e - w));
  },
  'rounded_rectangle(xy, radius=0, fill=None, outline=None, width=1, *, corners=None)': (m: Runner, d: Draw, xy: Value, radius: Value, fill: Value, outline: Value, width: Value) => {
    const [a, b, c, e] = box(m, xy);
    const r = Math.min(float(radius), (c - a) / 2, (e - b) / 2);
    const within = (x: number, y: number, by: number) => {
      const s = Math.max(0, r - by);
      const [dx, dy] = [Math.max(a + by + s - x, x - (c - by - s), 0), Math.max(b + by + s - y, y - (e - by - s), 0)];
      return x >= a + by && x <= c - by && y >= b + by && y <= e - by && Math.hypot(dx, dy) <= s + 0.3;
    };
    both(m, d, fill, outline, width, (ink) => d.area([a, b, c, e], ink, (x, y) => within(x, y, 0)), (ink, w) => d.area([a, b, c, e], ink, (x, y) => within(x, y, 0) && !within(x, y, w)));
  },
  'ellipse(xy, fill=None, outline=None, width=1)': (m: Runner, d: Draw, xy: Value, fill: Value, outline: Value, width: Value) => {
    const b = box(m, xy);
    both(m, d, fill, outline, width, (ink) => d.oval(b, ink, undefined), (ink, w) => d.oval(b, ink, w));
  },
  'circle(xy, radius, fill=None, outline=None, width=1)': (m: Runner, d: Draw, xy: Value, radius: Value, fill: Value, outline: Value, width: Value) => {
    const [[x, y], r] = [pair(m, xy), float(radius)];
    const b = [x - r, y - r, x + r, y + r].map(Math.round) as [number, number, number, number];
    both(m, d, fill, outline, width, (ink) => d.oval(b, ink, undefined), (ink, w) => d.oval(b, ink, w));
  },
  'arc(xy, start, end, fill=None, width=1)': (m: Runner, d: Draw, xy: Value, start: Value, end: Value, fill: Value, width: Value) => {
    drawing(m, 500);
    d.oval(box(m, xy), pen(m, d, fill), int(width), [float(start), float(end)]);
  },
  'pieslice(xy, start, end, fill=None, outline=None, width=1)': slice(),
  'chord(xy, start, end, fill=None, outline=None, width=1)': slice('chord'),
  'polygon(xy, fill=None, outline=None, width=1)': (m: Runner, d: Draw, xy: Value, fill: Value, outline: Value, width: Value) => shape(m, d, points(m, xy), fill, outline, width),
  'regular_polygon(bounding_circle, n_sides, rotation=0, fill=None, outline=None, width=1)': (m: Runner, d: Draw, circle: Value, sides: Value, turn: Value, fill: Value, outline: Value, width: Value) => {
    const list = m.items(circle) as Value[];
    const [x, y] = list.length === 2 ? pair(m, list[0]!) : [float(list[0]!), float(list[1]!)];
    const [r, n] = [float(list.at(-1)!), int(sides)];
    if (n < 3) raise(VALUE_ERROR, 'n_sides should be an int > 2');
    // The lowest side lies flat.
    shape(m, d, Array.from({ length: n }, (_, i) => ((t) => [x + r * Math.cos(t), y + r * Math.sin(t)] as [number, number])(((90 + 180 / n + (360 * i) / n - float(turn)) * Math.PI) / 180)), fill, outline, width);
  },
  [`text${TEXT}`]: write,
  [`multiline_text${TEXT}`]: write,
  [`textbbox${BOUNDS}`]: bounds,
  [`multiline_textbbox${BOUNDS}`]: bounds,
  'textlength(text, font=None, direction=None, features=None, language=None, embedded_color=False, *, font_size=None)': (_: Runner, d: Draw, v: Value, font: Value, ...rest: Value[]) => new Float(fontOf(d, font, rest[4] ?? null).long(text(v))),
};
const DRAW: Class = kind('ImageDraw', undefined, methods);
computer('PIL.ImageDraw', { ImageDraw: DRAW, 'Draw(im, mode=None)': (_: Runner, im: Value) => new Draw(picture(im)) });

