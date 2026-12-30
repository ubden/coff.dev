import { data, field, float, int, kind, register, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { Bytes, Class, hinted, VALUE_ERROR, type Value } from '../value.ts';
import { given } from './board.ts';
import { Frame, FRAMEBUFFER } from './framebuf.ts';
import { i2cOf, type I2c } from './i2c.ts';
import { pinObject, type Pin } from './pins.ts';
import { spiOf, type Spi } from './spi.ts';

/** The modules ssd1306 and sh1106: displays with one bit for each dot. What a program draws is seen after show(). */

/** Where the bytes go: over I2C to an address, or over SPI with a pin that tells commands from dots. */
type Way = { i2c: I2c; address: number } | { spi: Spi; dc: Pin; cs: Pin | undefined };

class Panel extends Frame {
  readonly way: Way;
  readonly wide: boolean;
  readonly external: boolean;
  /** Turned by 90 degrees either way: the picture in memory has another shape than the glass. */
  turn = 0;
  buffer!: Bytes;
  constructor(cls: Class, width: number, height: number, way: Way, wide: boolean, external: boolean) {
    super(cls);
    this.way = way;
    this.wide = wide;
    this.external = external;
    this.shape(width, height);
  }
  shape(width: number, height: number): void {
    if (width < 8 || height < 8 || width > 128 || height > 64 || height % 8) hinted(VALUE_ERROR, `Bu ekranın boyu ${width} x ${height} olamaz. Örnek: 128, 64`, `This display cannot have ${width} by ${height} dots. Example: 128, 64`, '');
    this.buffer = new Bytes(new Uint8Array((width * height) / 8), false);
    this.setup(this.buffer.data, width, height, 0);
  }
  /** The glass itself. */
  get glass(): readonly [number, number] {
    return this.turn % 180 ? [this.height, this.width] : [this.width, this.height];
  }

  private send(m: Runner, command: boolean, bytes: ArrayLike<number>): void {
    const { way } = this;
    if ('i2c' in way) {
      way.i2c.send(m, way.address, [command ? 0x00 : 0x40, ...Array.from(bytes)]);
      return;
    }
    way.dc.set(m, !command);
    way.cs?.set(m, false);
    way.spi.swap(m, bytes);
    way.cs?.set(m, true);
  }
  order(m: Runner, ...commands: number[]): void {
    this.send(m, true, commands);
  }
  store(m: Runner, bytes: ArrayLike<number>): void {
    this.send(m, false, bytes);
  }

  start(m: Runner): void {
    const [width, height] = this.glass;
    const flat = height === 32 && width === 128;
    this.order(m, 0xae, 0xd5, 0x80, 0xa8, height - 1, 0xd3, 0, 0x40);
    if (this.wide) this.order(m, 0xad, 0x8b, 0xa1, 0xc8, 0xda, 0x12, 0x81, 0xff, 0xd9, 0x1f, 0xdb, 0x40, 0xa4, 0xa6);
    else this.order(m, 0x20, 0, 0xa1, 0xc8, 0xda, flat ? 2 : 0x12, 0x81, 0xff, 0xd9, this.external ? 0x22 : 0xf1, 0xdb, 0x30, 0xa4, 0xa6, 0x8d, this.external ? 0x10 : 0x14);
    this.fill(0, 0, this.width, this.height, 0);
    this.show(m);
    this.order(m, 0xaf);
  }
  show(m: Runner): void {
    const [width, height] = this.glass;
    const bytes = this.turn % 180 ? this.turned() : this.bytes;
    // Narrow glasses show the middle of the memory.
    const from = (128 - width) >> 1;
    if (!this.wide) {
      this.order(m, 0x21, from, from + width - 1, 0x22, 0, height / 8 - 1);
      this.store(m, bytes);
      return;
    }
    // This chip takes one line of eight dots at a time, and its memory has two dots more on each side.
    for (let page = 0; page < height / 8; page++) {
      this.order(m, 0xb0 + page, 0x10 | ((from + 2) >> 4), (from + 2) & 15);
      this.store(m, bytes.subarray(page * width, (page + 1) * width));
    }
  }
  private turned(): Uint8Array {
    const glass = new Frame(FRAMEBUFFER);
    const [width, height] = this.glass;
    glass.setup(new Uint8Array((width * height) / 8), width, height, 0);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) glass.set(x, y, this.get(y, width - 1 - x));
    return glass.bytes;
  }
  flip(m: Runner, upside: boolean): void {
    this.order(m, upside ? 0xa0 : 0xa1, upside ? 0xc0 : 0xc8);
  }
}

/** Methods of both. */
const methods: Table = {
  width: field((_, s: Panel) => s.width),
  height: field((_, s: Panel) => s.height),
  pages: field((_, s: Panel) => s.height / 8),
  buffer: field((_, s: Panel) => s.buffer),
  'show()': (m: Runner, s: Panel) => s.show(m),
  'contrast(contrast)': (m: Runner, s: Panel, v: Value) => s.order(m, 0x81, int(v) & 255),
  'invert(invert)': (m: Runner, s: Panel, v: Value) => s.order(m, 0xa6 | (m.truth(v) ? 1 : 0)),
  'poweroff()': (m: Runner, s: Panel) => s.order(m, 0xae),
  'poweron()': (m: Runner, s: Panel) => s.order(m, 0xaf),
  'write_cmd(cmd)': (m: Runner, s: Panel, v: Value) => s.order(m, int(v) & 255),
  'write_data(buf)': (m: Runner, s: Panel, v: Value) => s.store(m, data(v)),
};

const SSD1306: Table = {
  ...methods,
  external_vcc: field((_, s: Panel) => s.external),
  'init_display()': (m: Runner, s: Panel) => s.start(m),
  'rotate(rotate)': (m: Runner, s: Panel, v: Value) => s.flip(m, !m.truth(v)),
};
const SH1106: Table = {
  ...methods,
  'init_display()': (m: Runner, s: Panel) => s.start(m),
  'reset()': () => null,
  'sleep(value)': (m: Runner, s: Panel, v: Value) => s.order(m, m.truth(v) ? 0xae : 0xaf),
  'flip(flag=None, update=True)': (m: Runner, s: Panel, flag: Value) => {
    s.turn = (given(flag) ? m.truth(flag) : s.turn < 180) ? (s.turn % 180) + 180 : s.turn % 180;
    s.flip(m, s.turn >= 180);
  },
};
const base = (name: string, table: Table) => kind(name, undefined, table, FRAMEBUFFER);
const SSD1306_BASE = base('SSD1306', SSD1306);
const SH1106_BASE = base('SH1106', SH1106);

const I2C_EXAMPLE = 'I2C(0, sda=Pin(4), scl=Pin(5))';
const SPI_EXAMPLE = 'SPI(0, sck=Pin(18), mosi=Pin(19))';

/** Pins of a display on SPI. The reset pin goes down for a moment. */
function overSpi(m: Runner, spi: Value, dc: Value, res: Value, cs: Value): Way {
  const out = (v: Value, high: boolean): Pin | undefined => {
    if (!given(v)) return undefined;
    const p = pinObject(m, v, (n) => `SSD1306_SPI(128, 64, spi, dc=Pin(${n}), ...)`);
    p.way = 'OUT';
    p.out = high ? 1 : 0;
    p.show(m);
    return p;
  };
  const way = { spi: spiOf(spi, SPI_EXAMPLE), dc: out(dc, false)!, cs: out(cs, true) };
  const reset = out(res, true);
  reset?.set(m, false);
  m.time += 10_000;
  reset?.set(m, true);
  return way;
}
const started = (m: Runner, p: Panel): Panel => {
  p.start(m);
  return p;
};

register('ssd1306', {
  SSD1306: SSD1306_BASE,
  SSD1306_I2C: kind(
    'SSD1306_I2C(width, height, i2c, addr=0x3c, external_vcc=False)',
    (m: Runner, cls: Class, w: Value, h: Value, i2c: Value, address: Value, external: Value) => started(m, new Panel(cls, int(w), int(h), { i2c: i2cOf(i2c, I2C_EXAMPLE), address: int(address) }, false, m.truth(external))),
    {},
    SSD1306_BASE,
  ),
  SSD1306_SPI: kind(
    'SSD1306_SPI(width, height, spi, dc, res, cs, external_vcc=False)',
    (m: Runner, cls: Class, w: Value, h: Value, spi: Value, dc: Value, res: Value, cs: Value, external: Value) => started(m, new Panel(cls, int(w), int(h), overSpi(m, spi, dc, res, cs), false, m.truth(external))),
    {},
    SSD1306_BASE,
  ),
});

/** `rotate`: 0, 90, 180 or 270 degrees. */
function wide(m: Runner, cls: Class, w: Value, h: Value, way: Way, rotate: Value, delay: Value): Panel {
  const turn = ((float(rotate) % 360) + 360) % 360;
  const p = new Panel(cls, int(w), int(h), way, true, false);
  if (turn % 180) {
    p.setup(p.buffer.data, int(h), int(w), 0);
    p.turn = turn;
  } else p.turn = turn;
  m.pause(int(delay) * 1000);
  p.start(m);
  if (turn >= 180) p.flip(m, true);
  return p;
}
register('sh1106', {
  SH1106: SH1106_BASE,
  SH1106_I2C: kind(
    'SH1106_I2C(width, height, i2c, res=None, addr=0x3c, rotate=0, external_vcc=False, delay=0)',
    (m: Runner, cls: Class, w: Value, h: Value, i2c: Value, _res: Value, address: Value, rotate: Value, _external: Value, delay: Value) => wide(m, cls, w, h, { i2c: i2cOf(i2c, I2C_EXAMPLE), address: int(address) }, rotate, delay),
    {},
    SH1106_BASE,
  ),
  SH1106_SPI: kind(
    'SH1106_SPI(width, height, spi, dc, res=None, cs=None, rotate=0, external_vcc=False, delay=0)',
    (m: Runner, cls: Class, w: Value, h: Value, spi: Value, dc: Value, res: Value, cs: Value, rotate: Value, _external: Value, delay: Value) => wide(m, cls, w, h, overSpi(m, spi, dc, res, cs), rotate, delay),
    {},
    SH1106_BASE,
  ),
});
