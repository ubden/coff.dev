import { data, int, kind, register, room, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { bare, Class, hinted, Instance, NumberList, raise, TYPE_ERROR, VALUE_ERROR, type Value } from '../value.ts';

/** The module framebuf: pictures in memory, for small displays. */

/**
 * Letters of 8 by 8 dots, from the space on: eight lines for each one, the highest bit on the left. Drawn for Coff.
 * The last sign stands for everything that has no letter here.
 */
const LETTERS =
  '000000000000000018181818001818006c6c6c00000000006c6cfe6cfe6c6c00107ed07c16fc1000c6cc183060cc8c00386c3876dccc76001818300000000000' +
  '0c18303030180c0030180c0c0c183000006c38fe386c00000018187e1818000000000000001818300000007c000000000000000000181800060c183060c08000' +
  '7cc6ced6e6c67c001838781818187e007cc6061c70c0fe007cc6063c06c67c000c1c3c6cfe0c0c00fec0fc0606c67c003c60c0fcc6c67c00fec60c1830303000' +
  '7cc6c67cc6c67c007cc6c67e060c7800001818000018180000181800001818300c18306030180c0000007e007e0000006030180c183060007cc60c1818001800' +
  '7cc6dededcc07c00386cc6c6fec6c600fcc6c6fcc6c6fc003c66c0c0c0663c00f8ccc6c6c6ccf800fec0c0f8c0c0fe00fec0c0f8c0c0c0003c66c0cec6663e00' +
  'c6c6c6fec6c6c6007e18181818187e001e0c0c0ccccc7800c6ccd8f0d8ccc600c0c0c0c0c0c0fe00c6eefed6c6c6c600c6e6f6decec6c6007cc6c6c6c6c67c00' +
  'fcc6c6fcc0c0c0007cc6c6c6d6cc7600fcc6c6fcd8ccc6007cc6c07c06c67c007e18181818181800c6c6c6c6c6c67c00c6c6c6c66c381000c6c6c6d6feeec600' +
  'c6c66c386cc6c600c6c66c3830303000fe060c183060fe003c30303030303c00c06030180c0602003c0c0c0c0c0c3c0010386cc60000000000000000000000fe' +
  '30180c000000000000007c067ec67e00c0c0fcc6c6c6fc0000007cc6c0c67c0006067ec6c6c67e0000007cc6fec07c001c307c303030300000007ec6c67e067c' +
  'c0c0fcc6c6c6c6001800381818183c000c001c0c0c0c6c38c0c0ccd8f0d8cc003818181818183c000000fcd6d6d6d6000000fcc6c6c6c60000007cc6c6c67c00' +
  '0000fcc6c6fcc0c000007ec6c67e06060000dce6c0c0c00000007ec07c06fc0030307c3030301c000000c6c6c6c67e000000c6c66c3810000000d6d6d6d67c00' +
  '0000c66c386cc6000000c6c6c67e067c0000fe0c3860fe001c30306030301c0018181818181818187018180c18187000000072d69c000000aa54aa54aa54aa00';
const letters = Uint8Array.from(LETTERS.match(/../g)!, (h) => parseInt(h, 16));

/** How the dots lie in the bytes. The numbers are those of the constants in the module. */
const FORMATS = { MONO_VLSB: 0, RGB565: 1, GS4_HMSB: 2, MONO_HLSB: 3, MONO_HMSB: 4, GS2_HMSB: 5, GS8: 6 } as const;

export class Frame extends Instance {
  bytes = new Uint8Array();
  width = 0;
  height = 0;
  stride = 0;
  format = 0;

  setup(bytes: Uint8Array, width: number, height: number, format: number, stride = width): void {
    if (width < 1 || height < 1 || stride < width) raise(VALUE_ERROR, '');
    let line = stride;
    let need: number;
    if (format === FORMATS.MONO_VLSB) need = ((height + 7) >> 3) * line;
    else if (format === FORMATS.MONO_HLSB || format === FORMATS.MONO_HMSB) need = ((line = (stride + 7) & ~7) * height) >> 3;
    else if (format === FORMATS.RGB565) need = line * height * 2;
    else if (format === FORMATS.GS2_HMSB) need = ((line = (stride + 3) & ~3) * height) >> 2;
    else if (format === FORMATS.GS4_HMSB) need = ((line = (stride + 1) & ~1) * height) >> 1;
    else if (format === FORMATS.GS8) need = line * height;
    else return raise(VALUE_ERROR, 'invalid format');
    if (bytes.length < need) hinted(VALUE_ERROR, `Bu resim için ${need} bayt gerekiyor ama bytearray ${bytes.length} bayt.`, `This picture needs ${need} bytes, but the bytearray has ${bytes.length}.`, '');
    Object.assign(this, { bytes, width, height, format, stride: line });
  }

  get(x: number, y: number): number {
    const { bytes, stride } = this;
    const i = x + y * stride;
    switch (this.format) {
      case FORMATS.MONO_VLSB: return (bytes[(y >> 3) * stride + x]! >> (y & 7)) & 1;
      case FORMATS.MONO_HLSB: return (bytes[i >> 3]! >> (7 - (x & 7))) & 1;
      case FORMATS.MONO_HMSB: return (bytes[i >> 3]! >> (x & 7)) & 1;
      case FORMATS.RGB565: return bytes[2 * i]! | (bytes[2 * i + 1]! << 8);
      case FORMATS.GS2_HMSB: return (bytes[i >> 2]! >> ((x & 3) * 2)) & 3;
      case FORMATS.GS4_HMSB: return x & 1 ? bytes[i >> 1]! & 15 : bytes[i >> 1]! >> 4;
      default: return bytes[i]!;
    }
  }
  /** Dots outside of the picture are left out. */
  set(x: number, y: number, c: number): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const { bytes, stride } = this;
    const i = x + y * stride;
    const bit = (at: number, mask: number) => (bytes[at] = c ? bytes[at]! | mask : bytes[at]! & ~mask);
    switch (this.format) {
      case FORMATS.MONO_VLSB: return void bit((y >> 3) * stride + x, 1 << (y & 7));
      case FORMATS.MONO_HLSB: return void bit(i >> 3, 0x80 >> (x & 7));
      case FORMATS.MONO_HMSB: return void bit(i >> 3, 1 << (x & 7));
      case FORMATS.RGB565:
        bytes[2 * i] = c;
        bytes[2 * i + 1] = c >> 8;
        return;
      case FORMATS.GS2_HMSB: {
        const shift = (x & 3) * 2;
        bytes[i >> 2] = (bytes[i >> 2]! & ~(3 << shift)) | ((c & 3) << shift);
        return;
      }
      case FORMATS.GS4_HMSB:
        bytes[i >> 1] = x & 1 ? (bytes[i >> 1]! & 0xf0) | (c & 15) : (bytes[i >> 1]! & 15) | ((c & 15) << 4);
        return;
      default: bytes[i] = c;
    }
  }

  fill(x: number, y: number, w: number, h: number, c: number): void {
    const [right, below] = [Math.min(this.width, x + w), Math.min(this.height, y + h)];
    for (let j = Math.max(0, y); j < below; j++) for (let i = Math.max(0, x); i < right; i++) this.set(i, j, c);
  }
  line(x: number, y: number, x2: number, y2: number, c: number): void {
    const [dx, dy] = [Math.abs(x2 - x), -Math.abs(y2 - y)];
    const [sx, sy] = [Math.sign(x2 - x), Math.sign(y2 - y)];
    let off = dx + dy;
    // Far outside there is nothing to see, and it would take forever.
    for (let n = 0; n < 100_000; n++) {
      this.set(x, y, c);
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
  rect(x: number, y: number, w: number, h: number, c: number, full: boolean): void {
    if (full) return this.fill(x, y, w, h, c);
    this.fill(x, y, w, 1, c);
    this.fill(x, y + h - 1, w, 1, c);
    this.fill(x, y, 1, h, c);
    this.fill(x + w - 1, y, 1, h, c);
  }
  /** `parts`: one bit for each quarter, from the top right one against the clock. */
  ellipse(cx: number, cy: number, rx: number, ry: number, c: number, full: boolean, parts: number): void {
    if (rx < 0 || ry < 0) return;
    const put = (dx: number, dy: number) => {
      const quarters: [bit: number, sx: number, sy: number][] = [[1, 1, -1], [2, -1, -1], [4, -1, 1], [8, 1, 1]];
      for (const [bit, sx, sy] of quarters) {
        if (!(parts & bit)) continue;
        if (full) this.fill(sx > 0 ? cx : cx - dx, cy + sy * dy, dx + 1, 1, c);
        else this.set(cx + sx * dx, cy + sy * dy, c);
      }
    };
    /** Half the width of the line that lies `dy` away from the middle. */
    const half = (dy: number) => (ry ? Math.round(rx * Math.sqrt(Math.max(0, 1 - (dy / ry) ** 2))) : rx);
    for (let dy = 0; dy <= ry; dy++) {
      const out = half(dy);
      // The outline goes on to where the next line begins, so that it has no gaps.
      const next = dy < ry ? half(dy + 1) : -1;
      if (full) put(out, dy);
      else for (let dx = out; dx > Math.min(next, out - 1); dx--) put(dx, dy);
    }
  }
  poly(x: number, y: number, points: readonly number[], c: number, full: boolean): void {
    const n = points.length >> 1;
    if (!n) return;
    const at = (i: number) => [x + points[2 * (i % n)]!, y + points[2 * (i % n) + 1]!] as const;
    if (full) {
      const ys = Array.from({ length: n }, (_, i) => at(i)[1]);
      for (let row = Math.max(0, Math.min(...ys)); row <= Math.min(this.height - 1, Math.max(...ys)); row++) {
        const cuts: number[] = [];
        for (let i = 0; i < n; i++) {
          const [[x1, y1], [x2, y2]] = [at(i), at(i + 1)];
          if (y1 <= row !== y2 <= row) cuts.push(x1 + ((row - y1) * (x2 - x1)) / (y2 - y1));
        }
        cuts.sort((a, b) => a - b);
        for (let i = 0; i + 1 < cuts.length; i += 2) this.fill(Math.round(cuts[i]!), row, Math.round(cuts[i + 1]!) - Math.round(cuts[i]!) + 1, 1, c);
      }
    }
    for (let i = 0; i < n; i++) this.line(...at(i), ...at(i + 1), c);
  }
  text(s: Uint8Array, x: number, y: number, c: number): void {
    for (const byte of s) {
      const n = byte < 32 || byte > 127 ? 127 : byte;
      for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) if (letters[(n - 32) * 8 + j]! & (0x80 >> i)) this.set(x + i, y + j, c);
      x += 8;
    }
  }
  scroll(dx: number, dy: number): void {
    const { width, height } = this;
    const go = (n: number, d: number): number[] => (d < 0 ? Array.from({ length: Math.max(0, n + d) }, (_, i) => i) : Array.from({ length: Math.max(0, n - d) }, (_, i) => n - 1 - i));
    for (const y of go(height, dy)) for (const x of go(width, dx)) this.set(x, y, this.get(x - dx, y - dy));
  }
  blit(from: Frame, x: number, y: number, key: number, palette: Frame | undefined): void {
    for (let j = Math.max(0, -y); j < from.height && y + j < this.height; j++) {
      for (let i = Math.max(0, -x); i < from.width && x + i < this.width; i++) {
        let c = from.get(i, j);
        if (palette) c = palette.get(Math.min(c, palette.width - 1), 0);
        if (c !== key) this.set(x + i, y + j, c);
      }
    }
  }
}

/** Counts the time for so many dots. */
const dots = (m: Runner, n: number, each = 0.12): void => m.took(5 + Math.max(0, n) * each);
const ints = (v: Value[]) => v.map(int);
const frameOf = (v: Value): Frame => {
  const o = bare(v);
  return o instanceof Frame ? o : raise(TYPE_ERROR, 'FrameBuffer expected');
};

const methods: Table = {
  'fill(c, /)': (m: Runner, self: Frame, c: Value) => {
    dots(m, self.width * self.height, 0.01);
    self.fill(0, 0, self.width, self.height, int(c));
  },
  'pixel(x, y, c=None, /)': (_: Runner, self: Frame, a: Value, b: Value, c: Value) => {
    const [x, y] = [int(a), int(b)];
    if (c !== null) return self.set(x, y, int(c));
    return x >= 0 && y >= 0 && x < self.width && y < self.height ? self.get(x, y) : null;
  },
  'hline(x, y, w, c, /)': (m: Runner, self: Frame, ...v: Value[]) => {
    const [x, y, w, c] = ints(v) as [number, number, number, number];
    dots(m, w);
    self.fill(x, y, w, 1, c);
  },
  'vline(x, y, h, c, /)': (m: Runner, self: Frame, ...v: Value[]) => {
    const [x, y, h, c] = ints(v) as [number, number, number, number];
    dots(m, h);
    self.fill(x, y, 1, h, c);
  },
  'line(x1, y1, x2, y2, c, /)': (m: Runner, self: Frame, ...v: Value[]) => {
    const [x, y, x2, y2, c] = ints(v) as [number, number, number, number, number];
    dots(m, Math.max(Math.abs(x2 - x), Math.abs(y2 - y)), 0.3);
    self.line(x, y, x2, y2, c);
  },
  'rect(x, y, w, h, c, f=False, /)': (m: Runner, self: Frame, a: Value, b: Value, w: Value, h: Value, c: Value, full: Value) => {
    dots(m, m.truth(full) ? int(w) * int(h) : 2 * (int(w) + int(h)));
    self.rect(int(a), int(b), int(w), int(h), int(c), m.truth(full));
  },
  'fill_rect(x, y, w, h, c, /)': (m: Runner, self: Frame, ...v: Value[]) => {
    const [x, y, w, h, c] = ints(v) as [number, number, number, number, number];
    dots(m, w * h);
    self.fill(x, y, w, h, c);
  },
  'ellipse(x, y, xr, yr, c, f=False, m=15, /)': (m: Runner, self: Frame, x: Value, y: Value, rx: Value, ry: Value, c: Value, full: Value, parts: Value) => {
    dots(m, m.truth(full) ? 3 * int(rx) * int(ry) : 6 * (int(rx) + int(ry)));
    self.ellipse(int(x), int(y), int(rx), int(ry), int(c), m.truth(full), int(parts));
  },
  'poly(x, y, coords, c, f=False, /)': (m: Runner, self: Frame, x: Value, y: Value, points: Value, c: Value, full: Value) => {
    if (!(points instanceof NumberList)) hinted(TYPE_ERROR, 'Köşeler bir array ile verilir: from array import array, sonra array("h", [0, 0, 20, 0, 10, 15])', 'The corners are given in an array: from array import array, then array("h", [0, 0, 20, 0, 10, 15])', 'object with buffer protocol required');
    const list = Array.from((points as NumberList).data as ArrayLike<number | bigint>, Number);
    dots(m, 40 * list.length);
    self.poly(int(x), int(y), list, int(c), m.truth(full));
  },
  'text(s, x, y, c=1, /)': (m: Runner, self: Frame, s: Value, x: Value, y: Value, c: Value) => {
    const o = bare(s);
    if (typeof o !== 'string' && !(o instanceof Object && 'data' in o)) hinted(TYPE_ERROR, 'text(...) bir metin yazar. Sayıyı önce str(...) ile metne çevir: text(str(sayi), 0, 0)', 'text(...) writes a text. Turn a number into one with str(...) first: text(str(number), 0, 0)', "can't convert '" + (typeof o === 'number' ? 'int' : 'float') + "' object to str implicitly");
    const bytes = data(o);
    if (bytes.some((b) => b > 127)) m.world.note('framebuf letters', 'Bu ekranın yazısında ş, ğ, ı, ü, ö, ç ve ° yok, yerlerine kutular çıkar. s, g, i, u, o, c yaz.', 'The letters of this display have no accents and no degree sign: boxes appear instead. Write plain letters.');
    dots(m, bytes.length * 64, 0.08);
    self.text(bytes, int(x), int(y), int(c));
  },
  'scroll(xstep, ystep, /)': (m: Runner, self: Frame, x: Value, y: Value) => {
    dots(m, self.width * self.height, 0.15);
    self.scroll(int(x), int(y));
  },
  'blit(fbuf, x, y, key=-1, palette=None, /)': (m: Runner, self: Frame, from: Value, x: Value, y: Value, key: Value, palette: Value) => {
    let f: Frame;
    const parts = m.items(from);
    if (parts) {
      f = new Frame(FRAMEBUFFER);
      const [b, w, h, format, stride] = parts;
      f.setup(data(b), int(w), int(h), int(format), stride === undefined ? undefined : int(stride));
    } else f = frameOf(from);
    dots(m, f.width * f.height, 0.2);
    self.blit(f, int(x), int(y), int(key), palette === null ? undefined : frameOf(palette));
  },
};

export const FRAMEBUFFER = kind(
  'FrameBuffer(buffer, width, height, format, stride=None, /)',
  (_: Runner, cls: Class, buffer: Value, w: Value, h: Value, format: Value, stride: Value) => {
    const f = new Frame(cls);
    f.setup(room(buffer), int(w), int(h), int(format), stride === null ? undefined : int(stride));
    return f;
  },
  methods,
);

register('framebuf', {
  ...FORMATS,
  MVLSB: 0,
  FrameBuffer: FRAMEBUFFER,
  'FrameBuffer1(buffer, width, height, stride=None, /)': (_: Runner, buffer: Value, w: Value, h: Value, stride: Value) => {
    const f = new Frame(FRAMEBUFFER);
    f.setup(room(buffer), int(w), int(h), 0, stride === null ? undefined : int(stride));
    return f;
  },
});
