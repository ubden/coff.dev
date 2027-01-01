import { Frame } from '../modules/framebuf.ts';
import { computer, field, int, kind, room, text, type Table } from '../native.ts';
import type { Steps } from '../later.ts';
import type { Runner } from '../runner.ts';
import { bare, Bytes, Class, hinted, Instance, OS_ERROR, raise, RUNTIME_ERROR, TYPE_ERROR, VALUE_ERROR, type Value } from '../value.ts';
import { InOut, I2c, Spi } from './blinka.ts';
import { strerror } from './errors.ts';
import { Picture } from './pil.ts';

/** adafruit_framebuf and adafruit_ssd1306: small displays with one bit for each dot. What a program draws is seen after show(). */

const FORMATS = { MVLSB: 0, RGB565: 1, GS4_HMSB: 2, MHMSB: 3 };
/** A picture in memory. `rotation`: quarters of a turn. */
class Buffer extends Frame {
  rotation = 0;
  buf!: Value;
  /** The size as the program sees it. */
  get seen(): [number, number] {
    return this.rotation % 2 ? [this.height, this.width] : [this.width, this.height];
  }
  put(x: number, y: number, c: number): void {
    this.set(...this.spot(x, y), c);
  }
  spot(x: number, y: number): [number, number] {
    const { width: w, height: h } = this;
    return this.rotation === 1 ? [w - 1 - y, x] : this.rotation === 2 ? [w - 1 - x, h - 1 - y] : this.rotation === 3 ? [y, h - 1 - x] : [x, y];
  }
  block(x: number, y: number, w: number, h: number, c: number): void {
    const [right, below] = this.seen;
    for (let j = Math.max(0, y); j < Math.min(below, y + h); j++) for (let i = Math.max(0, x); i < Math.min(right, x + w); i++) this.put(i, j, c);
  }
}
/** Python draws dot by dot here, so it takes a while: about half a microsecond for each. */
const dots = (m: Runner, n: number): void => m.took(10 + Math.max(0, n) * 2);
const methods: Table = {
  __module__: 'adafruit_framebuf',
  width: field((_, f: Buffer) => f.seen[0]),
  height: field((_, f: Buffer) => f.seen[1]),
  buf: field((_, f: Buffer) => f.buf),
  stride: field((_, f: Buffer) => f.stride),
  rotation: field((_, f: Buffer) => f.rotation, (_, f: Buffer, v) => void (f.rotation = [0, 1, 2, 3].includes(int(v)) ? int(v) : raise(RUNTIME_ERROR, 'Bad rotation setting'))),
  'fill(color)': (m: Runner, f: Buffer, c: Value) => {
    m.took(30);
    f.fill(0, 0, f.width, f.height, int(c));
  },
  'pixel(x, y, color=None)': (m: Runner, f: Buffer, x: Value, y: Value, c: Value) => {
    m.took(4);
    const [w, h] = f.seen;
    if (int(x) < 0 || int(y) < 0 || int(x) >= w || int(y) >= h) return null;
    return c === null ? f.get(...f.spot(int(x), int(y))) : f.put(int(x), int(y), int(c));
  },
  'hline(x, y, width, color)': (m: Runner, f: Buffer, x: Value, y: Value, w: Value, c: Value) => (dots(m, int(w)), f.block(int(x), int(y), int(w), 1, int(c))),
  'vline(x, y, height, color)': (m: Runner, f: Buffer, x: Value, y: Value, h: Value, c: Value) => (dots(m, int(h)), f.block(int(x), int(y), 1, int(h), int(c))),
  'fill_rect(x, y, width, height, color)': (m: Runner, f: Buffer, x: Value, y: Value, w: Value, h: Value, c: Value) => (dots(m, int(w) * int(h)), f.block(int(x), int(y), int(w), int(h), int(c))),
  'rect(x, y, width, height, color, *, fill=False)': (m: Runner, f: Buffer, a: Value, b: Value, c: Value, d: Value, ink: Value, full: Value) => {
    const [x, y, w, h, color] = [a, b, c, d, ink].map(int) as [number, number, number, number, number];
    dots(m, m.truth(full) ? w * h : 2 * (w + h));
    if (m.truth(full)) return f.block(x, y, w, h, color);
    f.block(x, y, w, 1, color);
    f.block(x, y + h - 1, w, 1, color);
    f.block(x, y, 1, h, color);
    f.block(x + w - 1, y, 1, h, color);
  },
  'line(x_0, y_0, x_1, y_1, color)': (m: Runner, f: Buffer, ...v: Value[]) => {
    const [x, y, x2, y2, c] = v.map(int) as [number, number, number, number, number];
    const n = Math.max(Math.abs(x2 - x), Math.abs(y2 - y));
    dots(m, n * 2);
    for (let i = 0; i <= n; i++) f.put(Math.round(x + ((x2 - x) * i) / (n || 1)), Math.round(y + ((y2 - y) * i) / (n || 1)), c);
  },
  'circle(center_x, center_y, radius, color)': (m: Runner, f: Buffer, ...v: Value[]) => {
    const [cx, cy, r, c] = v.map(int) as [number, number, number, number];
    dots(m, r * 12);
    for (let x = 0; x <= r; x++) {
      const y = Math.round(Math.sqrt(r * r - x * x));
      if (x <= y) for (const [a, b] of [[x, y], [y, x]] as const) for (const [p, q] of [[a, b], [-a, b], [a, -b], [-a, -b]] as const) f.put(cx + p, cy + q, c);
    }
  },
  'scroll(delta_x, delta_y)': (m: Runner, f: Buffer, x: Value, y: Value) => {
    dots(m, f.width * f.height);
    f.scroll(int(x), int(y));
  },
  "text(string, x, y, color, *, font_name='font5x8.bin', size=1)": (m: Runner, _f: Buffer, _s: Value, _x: Value, _y: Value, _c: Value, name: Value) => {
    m.print(`Could not find font file ${text(name)}\n`);
    return hinted(OS_ERROR, "text(...) harfleri font5x8.bin dosyasından okur ve bu dosya Raspberry Pi'de yoktur. Yazıyı PIL ile yaz: ImageDraw.Draw(resim).text((0, 0), \"Merhaba\", fill=255), sonra oled.image(resim)", 'text(...) reads its letters from the file font5x8.bin, which a Raspberry Pi does not have. Write with PIL: ImageDraw.Draw(picture).text((0, 0), "Hello", fill=255), then oled.image(picture)', 2, strerror(2), text(name));
  },
  'image(img)': (m: Runner, f: Buffer, v: Value) => {
    const p = bare(v);
    if (!(p instanceof Picture)) return raise(TYPE_ERROR, 'image(...) needs a picture of PIL');
    const [w, h] = f.seen;
    if (f.format === FORMATS.RGB565 ? p.mode !== 'RGB' : p.mode !== '1') {
      const need = f.format === FORMATS.RGB565 ? 'RGB' : '1';
      hinted(VALUE_ERROR, `Bu ekran "${need}" kipinde bir resim ister, bu resim "${p.mode}". Şöyle oluştur: Image.new("${need}", (${w}, ${h})) ya da çevir: resim.convert("${need}")`, `This display wants a picture in the mode "${need}", but this one is "${p.mode}". Make it with Image.new("${need}", (${w}, ${h})), or turn it with picture.convert("${need}")`, `Image must be in mode ${need}.`);
    }
    if (p.width !== w || p.height !== h) hinted(VALUE_ERROR, `Resim ekranla aynı boyda olmalı: Image.new("1", (${w}, ${h})). Bu resim ${p.width} x ${p.height}.`, `The picture has to be as big as the display: Image.new("1", (${w}, ${h})). This one is ${p.width} by ${p.height}.`, `Image must be same dimensions as display (${w}x${h}).`);
    dots(m, w * h);
    f.fill(0, 0, f.width, f.height, 0);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const c = p.get(x, y);
      if (c.some((n) => n)) f.put(x, y, c.length === 1 ? 1 : ((c[0]! & 0xf8) << 8) | ((c[1]! & 0xfc) << 3) | (c[2]! >> 3));
    }
    return null;
  },
};
const FRAME_BUFFER = kind('FrameBuffer(buf, width, height, buf_format=0, stride=None)', (_: Runner, cls: Class, buf: Value, w: Value, h: Value, format: Value, stride: Value) => {
  const f = new Buffer(cls);
  if (![0, 1, 2, 3].includes(int(format))) raise(VALUE_ERROR, 'invalid format');
  f.buf = buf;
  // This module and MicroPython give the same names to other numbers.
  f.setup(room(buf), int(w), int(h), int(format) === FORMATS.MHMSB ? 3 : int(format), stride === null ? undefined : int(stride));
  return f;
}, methods);
computer('adafruit_framebuf', { ...FORMATS, FrameBuffer: FRAME_BUFFER });

// ---- SSD1306

const HALF = 10_000;
abstract class Glass extends Buffer {
  on = false;
  reset: InOut | undefined;
  external = false;
  pages = false;
  abstract order(m: Runner, commands: readonly number[]): Steps<void>;
  abstract store(m: Runner, bytes: readonly number[]): Steps<void>;

  shape(w: number, h: number): void {
    if (w < 1 || h < 1 || w > 128 || h > 64 || h % 8) hinted(VALUE_ERROR, `Bu ekranın boyu ${w} x ${h} olamaz. Önce en, sonra boy yazılır: SSD1306_I2C(128, 64, i2c)`, `This display cannot have ${w} by ${h} dots. First the width, then the height: SSD1306_I2C(128, 64, i2c)`, 'invalid size');
    const bytes = new Bytes(new Uint8Array((w * h) / 8), false);
    this.buf = bytes;
    this.setup(bytes.data, w, h, 0);
  }
  *start(m: Runner): Steps<void> {
    yield* this.wake(m);
    const { width, height, external } = this;
    yield* this.order(m, [0xae, 0xd5, 0x80, 0xa8, height - 1, 0xd3, 0, 0x40, 0x8d, external ? 0x10 : 0x14, 0x20, this.pages ? 2 : 0, 0xa1, 0xc8, 0xda, height === 32 && width === 128 ? 2 : 0x12, 0x81, external ? 0x9f : 0xcf, 0xd9, external ? 0x22 : 0xf1, 0xdb, 0x40, 0xa4, 0xa6, 0xaf]);
    yield* this.show(m);
  }
  *wake(m: Runner): Steps<void> {
    if (this.reset) {
      for (const [v, us] of [[true, 1000], [false, HALF], [true, HALF]] as const) {
        this.reset.set(m, v);
        m.pause(us);
      }
    }
    yield* this.order(m, [0xaf]);
    this.on = true;
  }
  *show(m: Runner): Steps<void> {
    const { width, height } = this;
    // Narrow glasses show the middle of the memory.
    const from = width === 64 ? 32 : width === 72 ? 28 : 0;
    if (this.pages) {
      for (let page = 0; page < height / 8; page++) {
        yield* this.order(m, [0xb0 + page, from & 15, 0x10 | (from >> 4)]);
        yield* this.store(m, Array.from(this.bytes.subarray(page * width, (page + 1) * width)));
      }
      return;
    }
    yield* this.order(m, [0x21, from, from + width - 1, 0x22, 0, height / 8 - 1]);
    yield* this.store(m, Array.from(this.bytes));
  }
}
class OverI2c extends Glass {
  readonly i2c: I2c;
  readonly address: number;
  constructor(cls: Class, i2c: I2c, address: number) {
    super(cls);
    this.i2c = i2c;
    this.address = address;
  }
  *order(m: Runner, commands: readonly number[]): Steps<void> {
    for (const c of commands) yield* this.i2c.port.send(m, this.address, [0x80, c & 255]);
  }
  *store(m: Runner, bytes: readonly number[]): Steps<void> {
    yield* this.i2c.port.send(m, this.address, [0x40, ...bytes]);
  }
}
class OverSpi extends Glass {
  readonly spi: Spi;
  readonly dc: InOut;
  readonly cs: InOut;
  readonly hertz: number;
  constructor(cls: Class, spi: Spi, dc: InOut, cs: InOut, hertz: number) {
    super(cls);
    this.spi = spi;
    this.dc = dc;
    this.cs = cs;
    this.hertz = hertz;
  }
  private go(m: Runner, bytes: readonly number[], letters: boolean): void {
    this.spi.hertz = this.hertz;
    this.spi.mode = 0;
    this.dc.set(m, letters);
    this.cs.set(m, false);
    this.spi.swap(m, bytes);
    this.cs.set(m, true);
  }
  *order(m: Runner, commands: readonly number[]): Steps<void> {
    this.go(m, commands, false);
  }
  *store(m: Runner, bytes: readonly number[]): Steps<void> {
    this.go(m, bytes, true);
  }
}
const one = <T extends Instance>(v: Value, cls: abstract new (...a: never[]) => T, tr: string, en: string): T => {
  const o = bare(v);
  return o instanceof cls ? o : hinted(TYPE_ERROR, tr, en, `unexpected type for this argument`);
};
const wire = (v: Value, name: string): InOut => one(v, InOut, `${name} bir DigitalInOut ister: digitalio.DigitalInOut(board.D25)`, `${name} wants a DigitalInOut: digitalio.DigitalInOut(board.D25)`);
const I2C_WORDS = ['Üçüncü değer I2C olmalı: SSD1306_I2C(128, 64, board.I2C())', 'The third value has to be the I2C: SSD1306_I2C(128, 64, board.I2C())'] as const;
const glass: Table = {
  __module__: 'adafruit_ssd1306',
  power: field((_, g: Glass) => g.on),
  *'show()'(m: Runner, g: Glass): Steps {
    yield* g.show(m);
    return null;
  },
  *'write_cmd(cmd)'(m: Runner, g: Glass, c: Value): Steps {
    yield* g.order(m, [int(c)]);
    return null;
  },
  *'write_framebuf()'(m: Runner, g: Glass): Steps {
    yield* g.store(m, Array.from(g.bytes));
    return null;
  },
  *'poweroff()'(m: Runner, g: Glass): Steps {
    yield* g.order(m, [0xae]);
    g.on = false;
    return null;
  },
  *'poweron()'(m: Runner, g: Glass): Steps {
    yield* g.wake(m);
    return null;
  },
  *'contrast(contrast)'(m: Runner, g: Glass, v: Value): Steps {
    yield* g.order(m, [0x81, int(v)]);
    return null;
  },
  *'invert(invert)'(m: Runner, g: Glass, v: Value): Steps {
    yield* g.order(m, [0xa6 | (m.truth(v) ? 1 : 0)]);
    return null;
  },
  *'rotate(rotate)'(m: Runner, g: Glass, v: Value): Steps {
    const on = m.truth(v) ? 1 : 0;
    yield* g.order(m, [0xc0 | (on << 3), 0xa0 | on]);
    return null;
  },
};
const base = kind('_SSD1306', undefined, glass, FRAME_BUFFER);
computer('adafruit_ssd1306', {
  SSD1306_I2C: kind('SSD1306_I2C(width, height, i2c, *, addr=0x3c, external_vcc=False, reset=None, page_addressing=False)', function* (m: Runner, cls: Class, w: Value, h: Value, i2c: Value, address: Value, external: Value, reset: Value, pages: Value): Steps {
    const bus = one(i2c, I2c, ...I2C_WORDS);
    const g = new OverI2c(cls, bus, int(address));
    // The library asks first whether somebody is at this address.
    if (!bus.port.there(m, g.address)) {
      try {
        yield* bus.port.send(m, g.address, []);
      } catch (e) {
        const hint = (e as { exc?: { hint?: { tr: string; en: string } } }).exc?.hint;
        if (!hint) throw e;
        hinted(VALUE_ERROR, hint.tr, hint.en, `No I2C device at address: 0x${g.address.toString(16)}`);
      }
    }
    g.shape(int(w), int(h));
    g.external = m.truth(external);
    g.pages = m.truth(pages);
    if (reset !== null) (g.reset = wire(reset, 'reset')).output(m, false, false);
    yield* g.start(m);
    return g;
  }, {}, base),
  SSD1306_SPI: kind('SSD1306_SPI(width, height, spi, dc, reset, cs, *, external_vcc=False, baudrate=8000000, polarity=0, phase=0, page_addressing=False)', function* (m: Runner, cls: Class, w: Value, h: Value, spi: Value, dc: Value, reset: Value, cs: Value, external: Value, hertz: Value): Steps {
    const g = new OverSpi(cls, one(spi, Spi, 'Üçüncü değer SPI olmalı: board.SPI()', 'The third value has to be the SPI: board.SPI()'), wire(dc, 'dc'), wire(cs, 'cs'), int(hertz));
    g.shape(int(w), int(h));
    g.external = m.truth(external);
    g.dc.output(m, false, false);
    g.cs.output(m, true, false);
    if (reset !== null) (g.reset = wire(reset, 'reset')).output(m, false, false);
    yield* g.start(m);
    return g;
  }, {}, base),
});

