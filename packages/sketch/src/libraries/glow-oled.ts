import { mode, takes, write } from '../core.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { drawing, Gfx } from './gfx.ts';
import { Draft, drafts } from './glow-draft.ts';
import type { Spi } from './spi.ts';
import { Cable } from './tft-cable.ts';
import { TwoWire } from './wire.ts';

type Kind = 'sh1107' | 'ssd1327';
type Way = { wire: TwoWire; reset: number; hertz: number; after: number } | Cable;

/** Bytes of memory that a program can take on the small boards, about. */
const ROOM: Record<string, number> = { atmega328p: 1500, atmega168: 500, atmega32u4: 2000, atmega2560: 7000 };

/**
 * Large displays that shine by themselves: SH1107 with one bit for each dot, SSD1327 with four. The picture
 * is drawn in the memory of the board, and only the part that changed is sent.
 */
class Shining extends Gfx {
  buffer = new Uint8Array(0);
  readonly draft = new Draft('display.display()');
  private readonly kind: Kind;
  private readonly way: Way;
  private address = 0;
  private begun = false;
  private box = [0, 0, 0, 0];

  constructor(kind: Kind, wide: number, tall: number, way: Way) {
    super(wide, tall);
    Object.assign(this, { color: 1, ground: 1 });
    this.kind = kind;
    this.way = way;
  }

  protected dot(x: number, y: number, color: number): void {
    const { buffer, wide } = this;
    if (this.kind === 'ssd1327') {
      const at = (x >> 1) + (y * wide) / 2;
      buffer[at] = x & 1 ? (buffer[at]! & 0xf0) | (color & 15) : (buffer[at]! & 0x0f) | ((color & 15) << 4);
    } else {
      const at = x + (y >> 3) * wide;
      const bit = 1 << (y & 7);
      if (color === 1) buffer[at]! |= bit;
      else if (color === 0) buffer[at]! &= ~bit;
      else if (color === 2) buffer[at]! ^= bit;
    }
    this.touch(x, y, x, y);
  }
  private touch(x0: number, y0: number, x1: number, y1: number): void {
    const [a, b, c, d] = this.box as [number, number, number, number];
    this.box = [Math.min(a, x0), Math.min(b, y0), Math.max(c, x1), Math.max(d, y1)];
  }
  private everything(): void {
    this.box = [0, 0, this.wide - 1, this.tall - 1];
  }

  /** Messages at the speed for the display. Afterwards the others on the wires get their speed back. */
  private talk(m: Machine, mark: number, bytes: ArrayLike<number>): void {
    const { way } = this;
    if (way instanceof Cable) {
      if (mark) way.send(m, bytes);
      else for (let i = 0; i < bytes.length; i++) way.order(m, bytes[i]!);
      return;
    }
    const state = way.wire.of(m);
    state.hertz = way.hertz;
    const room = TwoWire.room(m) - 1;
    for (let i = 0; i < bytes.length; i += room) way.wire.send(m, this.address, [mark, ...Array.prototype.slice.call(bytes, i, i + room)]);
    state.hertz = way.after;
  }

  order(m: Machine, ...bytes: number[]): void {
    if (this.ready(m)) this.talk(m, 0, bytes);
  }
  private ready(m: Machine): boolean {
    if (!this.begun) m.world.note('oled begin', 'Ekran çalışmıyor, çünkü setup içinde display.begin(…) yok.', 'The display does not work because display.begin(…) is missing in setup.');
    return this.begun;
  }

  begin(m: Machine, address: number, reset: boolean): number {
    const { kind, way, wide, tall } = this;
    const size = (wide * tall) / (kind === 'ssd1327' ? 2 : 8);
    const room = ROOM[m.world.chip.model];
    if (room !== undefined && size > room) {
      const need = size >= 1024 ? `${size / 1024} kB` : `${size} B`;
      m.world.note('oled room', `Ekran açılmıyor: resmi hazırlamak için kartın belleğinde ${need} yer gerekir, bu kartta o kadar boş yer yok. ESP32 ya da Pico gibi belleği büyük bir kart kullan.`, `The display does not start: the picture needs ${need} in the memory of the board, and this board does not have that much free. Use a board with more memory, such as an ESP32 or a Pico.`);
      return 0;
    }
    this.buffer = new Uint8Array(size);
    this.everything();
    this.address = address || (kind === 'ssd1327' ? 0x3d : 0x3c);
    if (way instanceof Cable) {
      way.begin(m);
      if (reset) way.reset(m, 10, 10, 10);
      way.check(m, kind);
    } else {
      if (!way.wire.of(m).begun) way.wire.begin(m);
      if (reset && way.reset >= 0 && m.world.chip.pins.has(way.reset)) {
        mode(m, way.reset, 'out');
        for (const level of [1, 0, 1] as const) {
          write(m, way.reset, level);
          m.time += 10_000;
        }
      }
      if (way.wire.send(m, this.address, [])) {
        // Asking for something real makes the desk say why nobody answers.
        way.wire.send(m, this.address, [0]);
        return 0;
      }
    }
    this.begun = true;
    if (kind === 'ssd1327') this.order(m, 0xae, 0x81, 0x80, 0xa0, 0x51, 0xa1, 0, 0xa2, 0, 0xa8, 127, 0xb1, 0x11, 0xb3, 0, 0xab, 1, 0xb6, 4, 0xbe, 0x0f, 0xbc, 8, 0xd5, 0x62, 0xfd, 0x12, 0xa4);
    else this.order(m, 0xae, 0xd5, 0x51, 0x20, 0x81, 0x4f, 0xad, 0x8a, 0xa0, 0xc0, 0xdc, 0, 0xd3, wide === 128 ? 0 : 0x60, 0xd9, 0x22, 0xdb, 0x35, 0xa8, wide - 1, 0xa4, 0xa6);
    m.time += 100_000;
    this.order(m, 0xaf);
    if (kind === 'ssd1327') this.order(m, 0x81, 0x2f);
    return 1;
  }

  show(m: Machine): void {
    if (!this.ready(m)) return;
    const { wide, buffer } = this;
    const [x0, y0, x1, y1] = this.box as [number, number, number, number];
    this.box = [wide, this.tall, -1, -1];
    if (x1 < x0) return;
    if (this.kind === 'ssd1327') {
      const [a, b] = [x0 >> 1, x1 >> 1];
      this.order(m, 0x75, y0, y1, 0x15, a, b);
      for (let y = y0; y <= y1; y++) this.talk(m, 0x40, buffer.subarray((y * wide) / 2 + a, (y * wide) / 2 + b + 1));
    } else
      for (let page = y0 >> 3; page <= y1 >> 3; page++) {
        this.order(m, 0xb0 | page, 0x10 | (x0 >> 4), x0 & 15);
        this.talk(m, 0x40, buffer.subarray(page * wide + x0, page * wide + x1 + 1));
      }
  }

  clear(m: Machine): void {
    this.buffer.fill(0);
    this.everything();
    takes(m, this.buffer.length * 0.4, this.buffer.length * 0.001);
  }

  /** What a dot of the turned picture holds. */
  has(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height || !this.buffer.length) return 0;
    const { wide, tall } = this;
    const [i, j] = this.rotation === 0 ? [x, y] : this.rotation === 1 ? [wide - 1 - y, x] : this.rotation === 2 ? [wide - 1 - x, tall - 1 - y] : [y, tall - 1 - x];
    if (this.kind === 'ssd1327') return (this.buffer[(i >> 1) + (j * wide) / 2]! >> (i & 1 ? 0 : 4)) & 15;
    return (this.buffer[i + (j >> 3) * wide]! >> (j & 7)) & 1;
  }
}

/** The three ways to connect such a display, with the pins in the order of these libraries. */
const make = (kind: Kind) => ({
  '(uint16_t width, uint16_t height, TwoWire wire, int reset = -1, uint32_t hertz = 400000, uint32_t after = 100000)': (_m: Machine, w: number, h: number, wire: TwoWire, reset: number, hertz: number, after: number) => new Shining(kind, w, h, { wire, reset, hertz, after }),
  '(uint16_t width, uint16_t height, SPIClass spi, int dc, int rst, int cs, uint32_t hertz = 8000000)': (_m: Machine, w: number, h: number, spi: Spi, dc: number, rst: number, cs: number, hertz: number) => new Shining(kind, w, h, new Cable(spi, { cs, dc, rst }, hertz)),
  '(uint16_t width, uint16_t height, int mosi, int sclk, int dc, int rst, int cs)': (_m: Machine, w: number, h: number, out: number, clock: number, dc: number, rst: number, cs: number) => new Shining(kind, w, h, new Cable({ clock, out }, { cs, dc, rst }, 8e6)),
});

const methods = (address: number, inverse: readonly [number, number]) => ({
  ...drafts((d: Shining) => d.draft, drawing),
  [`bool begin(uint8_t address = ${address}, bool reset = true)`]: (m: Machine, d: Shining, a: number, reset: number) => d.begin(m, a, !!reset),
  'void display()': (m: Machine, d: Shining) => (d.draft.done(), d.show(m)),
  'void clearDisplay()': (m: Machine, d: Shining) => d.clear(m),
  'void invertDisplay(bool on)': (m: Machine, d: Shining, on: number) => d.order(m, inverse[on ? 1 : 0]),
  'void setContrast(uint8_t level)': (m: Machine, d: Shining, level: number) => d.order(m, 0x81, level),
  'void oled_command(uint8_t command)': (m: Machine, d: Shining, c: number) => d.order(m, c),
  'uint8_t* getBuffer()': (_m: Machine, d: Shining) => new Ref(d.buffer as unknown as number[], 0),
});

/** Stands in the header Adafruit_SH110X.h next to Adafruit_SH1106G. */
export const SH1107: Library = {
  classes: {
    Adafruit_SH1107: { make: make('sh1107'), methods: { ...methods(0x3c, [0xa6, 0xa7]), 'bool getPixel(int16_t x, int16_t y)': (_m: Machine, d: Shining, x: number, y: number) => d.has(x, y) } },
  },
  constants: { SH110X_BLACK: 0, SH110X_WHITE: 1, SH110X_INVERSE: 2 },
  needs: ['Adafruit_GFX.h', 'Wire.h', 'SPI.h'],
};

export const SSD1327: Library = {
  classes: {
    Adafruit_SSD1327: { make: make('ssd1327'), methods: { ...methods(0x3d, [0xa4, 0xa7]), 'uint8_t getPixel(int16_t x, int16_t y)': (_m: Machine, d: Shining, x: number, y: number) => d.has(x, y) } },
  },
  constants: {
    SSD1327_BLACK: 0, SSD1327_WHITE: 15, SSD1327_I2C_ADDRESS: 0x3d, SSD1327_SETCOLUMN: 0x15, SSD1327_SETROW: 0x75, SSD1327_SETCONTRAST: 0x81, SSD1327_SEGREMAP: 0xa0, SSD1327_SETSTARTLINE: 0xa1,
    SSD1327_SETDISPLAYOFFSET: 0xa2, SSD1327_NORMALDISPLAY: 0xa4, SSD1327_DISPLAYALLON: 0xa5, SSD1327_DISPLAYALLOFF: 0xa6, SSD1327_INVERTDISPLAY: 0xa7, SSD1327_SETMULTIPLEX: 0xa8, SSD1327_REGULATOR: 0xab,
    SSD1327_DISPLAYOFF: 0xae, SSD1327_DISPLAYON: 0xaf, SSD1327_PHASELEN: 0xb1, SSD1327_DCLK: 0xb3, SSD1327_PRECHARGE2: 0xb6, SSD1327_GRAYTABLE: 0xb8, SSD1327_PRECHARGE: 0xbc, SSD1327_SETVCOM: 0xbe, SSD1327_FUNCSELB: 0xd5, SSD1327_CMDLOCK: 0xfd,
  },
  needs: ['Adafruit_GFX.h', 'Wire.h', 'SPI.h'],
};
