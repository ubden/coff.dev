import { itemScreens } from '@coff/catalog';
import { mode, takes, write } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { drawing, Gfx } from './gfx.ts';
import type { Spi } from './spi.ts';
import { Cable } from './tft-cable.ts';
import { theWire, TwoWire } from './wire.ts';

/** A display with one bit for each dot. The picture is drawn in the memory of the board and sent as a whole. */
class Oled extends Gfx {
  readonly buffer: Uint8Array;
  address = 0;
  begun = false;
  /** An I2C of the board, the usual one if nothing is said, or the wires of SPI. */
  private readonly way: TwoWire | Cable | undefined;
  private readonly reset: number;
  private readonly hertz: number;
  private readonly kind: 'ssd1306' | 'sh1106';

  constructor(kind: 'ssd1306' | 'sh1106', wide: number, tall: number, way: TwoWire | Cable | undefined, reset: number, hertz: number) {
    super(wide, tall);
    Object.assign(this, { color: 1, ground: 1 });
    this.kind = kind;
    this.way = way;
    this.reset = reset;
    this.hertz = hertz;
    this.buffer = new Uint8Array(wide * Math.ceil(tall / 8));
  }

  protected dot(x: number, y: number, color: number): void {
    const at = x + (y >> 3) * this.wide;
    const bit = 1 << (y & 7);
    if (color === 1) this.buffer[at]! |= bit;
    else if (color === 0) this.buffer[at]! &= ~bit;
    else if (color === 2) this.buffer[at]! ^= bit;
  }

  /** Commands go out in messages of their own, with a 0 in front. */
  order(m: Machine, ...bytes: number[]): void {
    const wire = this.way ?? theWire(m);
    if (wire instanceof Cable) {
      for (const b of bytes) wire.order(m, b);
      return;
    }
    const before = wire.of(m).hertz;
    wire.of(m).hertz = this.hertz;
    const room = TwoWire.room(m) - 1;
    for (let i = 0; i < bytes.length; i += room) wire.send(m, this.address, [0, ...bytes.slice(i, i + room)]);
    wire.of(m).hertz = before;
  }

  begin(m: Machine, external: boolean, address: number, reset: boolean, starts: boolean): number {
    this.address = address || (this.tall === 32 ? 0x3c : 0x3d);
    const wire = this.way ?? theWire(m);
    if (wire instanceof Cable) wire.begin(m);
    else if (starts && !wire.of(m).begun) wire.begin(m);
    const line = this.kind !== 'ssd1306' ? undefined : wire instanceof Cable ? wire.lines(m).clock : wire.of(m).sda;
    const glass = line === undefined ? undefined : m.world.bus.at(line).map(({ device: { site } }) => (site.item.works?.as === 'ssd1306' ? itemScreens(site.item)[0]?.pixels : undefined)).find((size) => size);
    if (glass && glass[0] < 128)
      m.world.note('oled small', `Bu ekranda ${glass[0]} x ${glass[1]} nokta var ve Adafruit_SSD1306 kütüphanesi bu kadar küçük bir camı bilmez. U8g2lib.h ile U8G2_SSD1306_72X40_ER_F_HW_I2C sınıfını kullan.`, `This display has ${glass[0]} by ${glass[1]} dots, and the library Adafruit_SSD1306 does not know such a small glass. Use the class U8G2_SSD1306_72X40_ER_F_HW_I2C of U8g2lib.h.`);
    else if (glass && (glass[0] !== this.wide || glass[1] !== this.tall)) {
      const line = `Adafruit_SSD1306 display(${glass[0]}, ${glass[1]}, ${wire instanceof Cable ? '…' : `&Wire, ${this.reset}`});`;
      m.world.note('oled size', `Kütüphane ekranı ${this.wide} x ${this.tall} sayıyor, takılı ekran ise ${glass[0]} x ${glass[1]}. Şöyle yaz: ${line}`, `The library takes the display for ${this.wide} x ${this.tall}, but this one has ${glass[0]} x ${glass[1]}. Write: ${line}`);
    }
    if (wire instanceof Cable) {
      if (reset) wire.reset(m, 1, 10, this.kind === 'sh1106' ? 10 : 0);
      wire.check(m, this.kind);
    } else if (reset && this.reset >= 0 && m.world.chip.pins.has(this.reset)) {
      mode(m, this.reset, 'out');
      write(m, this.reset, 0);
      m.time += 10_000;
      write(m, this.reset, 1);
    }
    this.buffer.fill(0);
    this.begun = true;
    const { tall } = this;
    if (this.kind === 'sh1106') this.order(m, 0xae, 0xd5, 0x80, 0xa8, 0x3f, 0xd3, 0, 0x40, 0xad, 0x8b, 0xa1, 0xc8, 0xda, 0x12, 0x81, 0x4f, 0xd9, 0x1f, 0xdb, 0x40, 0x33, 0xa6, 0x20, 0x10, 0xa4);
    else this.order(m, 0xae, 0xd5, 0x80, 0xa8, tall - 1, 0xd3, 0, 0x40, 0x8d, external ? 0x10 : 0x14, 0x20, 0, 0xa1, 0xc8, 0xda, tall === 64 ? 0x12 : 2, 0x81, tall === 64 ? (external ? 0x9f : 0xcf) : 0x8f, 0xd9, external ? 0x22 : 0xf1, 0xdb, 0x40, 0xa4, 0xa6, 0x2e);
    if (this.kind === 'sh1106') m.time += 100_000;
    this.order(m, 0xaf);
    return 1;
  }

  show(m: Machine): void {
    if (!this.begun) return m.world.note('oled begin', 'Ekran çalışmıyor, çünkü setup içinde display.begin(…) yok.', 'The display does not work because display.begin(…) is missing in setup.');
    const wire = this.way ?? theWire(m);
    const { wide } = this;
    if (wire instanceof Cable) {
      if (this.kind === 'ssd1306') this.order(m, 0x22, 0, 0xff, 0x21, 0, wide - 1);
      for (let page = 0; page < this.tall / 8; page++) {
        if (this.kind === 'sh1106') this.order(m, 0xb0 + page, 0x10, 2);
        wire.send(m, this.buffer.subarray(page * wide, (page + 1) * wide));
      }
      return;
    }
    const before = wire.of(m).hertz;
    const room = TwoWire.room(m) - 1;
    const send = (bytes: Uint8Array) => {
      for (let i = 0; i < bytes.length; i += room) wire.send(m, this.address, [0x40, ...bytes.subarray(i, i + room)]);
    };
    if (this.kind === 'ssd1306') this.order(m, 0x22, 0, 0xff, 0x21, 0, wide - 1);
    wire.of(m).hertz = this.hertz;
    if (this.kind === 'ssd1306') send(this.buffer);
    else
      for (let page = 0; page < this.tall / 8; page++) {
        wire.of(m).hertz = this.hertz;
        this.order(m, 0xb0 + page, 0x10, 2);
        wire.of(m).hertz = this.hertz;
        send(this.buffer.subarray(page * wide, (page + 1) * wide));
      }
    wire.of(m).hertz = before;
  }

  clear(m: Machine): void {
    this.buffer.fill(0);
    takes(m, this.buffer.length * 0.4, 1);
  }
}

const colors = { SSD1306_BLACK: 0, SSD1306_WHITE: 1, SSD1306_INVERSE: 2, BLACK: 0, WHITE: 1, INVERSE: 2 };
const methods = {
  ...drawing,
  'void display()': (m: Machine, d: Oled) => d.show(m),
  'void clearDisplay()': (m: Machine, d: Oled) => d.clear(m),
  'void invertDisplay(bool on)': (m: Machine, d: Oled, on: number) => d.order(m, on ? 0xa7 : 0xa6),
  'void dim(bool on)': (m: Machine, d: Oled, on: number) => d.order(m, 0x81, on ? 0 : 0xcf),
  'bool getPixel(int16_t x, int16_t y)': (_m: Machine, d: Oled, x: number, y: number) => (x < 0 || y < 0 || x >= d.wide || y >= d.tall ? 0 : (d.buffer[x + (y >> 3) * d.wide]! >> (y & 7)) & 1),
};
const scroll = (m: Machine, d: Oled, bytes: number[]) => d.order(m, ...bytes, 0x2f);

/** The two ways over SPI, with the pins in the order of these libraries. */
const overSpi = (kind: 'ssd1306' | 'sh1106') => ({
  '(uint16_t width, uint16_t height, SPIClass spi, int dc, int rst, int cs, uint32_t hertz = 8000000)': (_m: Machine, w: number, h: number, spi: Spi, dc: number, rst: number, cs: number, hertz: number) => new Oled(kind, w, h, new Cable(spi, { cs, dc, rst }, hertz), rst, hertz),
  '(uint16_t width, uint16_t height, int mosi, int sclk, int dc, int rst, int cs)': (_m: Machine, w: number, h: number, out: number, clock: number, dc: number, rst: number, cs: number) => new Oled(kind, w, h, new Cable({ clock, out }, { cs, dc, rst }, 8e6), rst, 8e6),
});

export const SSD1306: Library = {
  classes: {
    Adafruit_SSD1306: {
      make: {
        '(uint8_t width, uint8_t height, TwoWire wire, int reset = -1, uint32_t hertz = 400000, uint32_t after = 100000)': (_m: Machine, w: number, h: number, wire: TwoWire, reset: number, hertz: number) => new Oled('ssd1306', w, h, wire, reset, hertz),
        '(uint8_t width, uint8_t height)': (_m: Machine, w: number, h: number) => new Oled('ssd1306', w, h, undefined, -1, 400_000),
        ...overSpi('ssd1306'),
        // As old programs write it.
        '(int reset = -1)': (_m: Machine, reset: number) => new Oled('ssd1306', 128, 32, undefined, reset, 400_000),
      },
      methods: {
        ...methods,
        'bool begin(uint8_t supply = 2, uint8_t address = 0, bool reset = true, bool wire = true)': (m: Machine, d: Oled, supply: number, address: number, reset: number, wire: number) => d.begin(m, supply === 1, address, !!reset, !!wire),
        'void ssd1306_command(uint8_t command)': (m: Machine, d: Oled, c: number) => d.order(m, c),
        'void startscrollright(uint8_t start, uint8_t stop)': (m: Machine, d: Oled, a: number, b: number) => scroll(m, d, [0x26, 0, a, 0, b, 0, 0xff]),
        'void startscrollleft(uint8_t start, uint8_t stop)': (m: Machine, d: Oled, a: number, b: number) => scroll(m, d, [0x27, 0, a, 0, b, 0, 0xff]),
        'void startscrolldiagright(uint8_t start, uint8_t stop)': (m: Machine, d: Oled, a: number, b: number) => scroll(m, d, [0xa3, 0, d.tall, 0x29, 0, a, 0, b, 1]),
        'void startscrolldiagleft(uint8_t start, uint8_t stop)': (m: Machine, d: Oled, a: number, b: number) => scroll(m, d, [0xa3, 0, d.tall, 0x2a, 0, a, 0, b, 1]),
        'void stopscroll()': (m: Machine, d: Oled) => d.order(m, 0x2e),
      },
    },
  },
  constants: { ...colors, SSD1306_LCDWIDTH: 128, SSD1306_LCDHEIGHT: 32, SSD1306_SWITCHCAPVCC: 2, SSD1306_EXTERNALVCC: 1 },
  needs: ['Adafruit_GFX.h', 'Wire.h', 'SPI.h'],
};

export const SH1106: Library = {
  classes: {
    Adafruit_SH1106G: {
      make: { '(uint16_t width, uint16_t height, TwoWire wire, int reset = -1, uint32_t hertz = 400000, uint32_t after = 100000)': (_m: Machine, w: number, h: number, wire: TwoWire, reset: number, hertz: number) => new Oled('sh1106', w, h, wire, reset, hertz), ...overSpi('sh1106') },
      methods: {
        ...methods,
        'bool begin(uint8_t address = 60, bool reset = true)': (m: Machine, d: Oled, address: number, reset: number) => d.begin(m, false, address, !!reset, true),
        'void setContrast(uint8_t level)': (m: Machine, d: Oled, level: number) => d.order(m, 0x81, level),
        'void oled_command(uint8_t command)': (m: Machine, d: Oled, c: number) => d.order(m, c),
      },
    },
  },
  constants: { SH110X_BLACK: 0, SH110X_WHITE: 1, SH110X_INVERSE: 2 },
  needs: ['Adafruit_GFX.h', 'Wire.h', 'SPI.h'],
};

