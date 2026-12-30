import { itemScreens, type Item } from '@coff/catalog';
import { listed, takes } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { Cable, type Pins } from './tft-cable.ts';
import { CANVASES } from './tft-canvas.ts';
import { color565, ColorGfx } from './tft-color.ts';
import { drawing } from './gfx.ts';
import { SPI_OBJECT, type Spi } from './spi.ts';

type Kind = 'st7735' | 'st7789' | 'ili9341';
type Way = ConstructorParameters<typeof Cable>[0];

/** What the library sends for one direction of the picture: the byte for 0x36 and where the picture begins in the memory. */
type Turn = readonly [walk: number, left: number, top: number];

const MY = 0x80;
const MX = 0x40;
const MV = 0x20;
const BGR = 0x08;

/** A color display of the Adafruit libraries. */
class Display extends ColorGfx {
  readonly cable: Cable;
  readonly kind: Kind;
  private size: [number, number];
  private turns: Turn[] = [];
  private left = 0;
  private top = 0;

  constructor(kind: Kind, wide: number, tall: number, way: Way, pins: Pins, hertz: number) {
    super(wide, tall);
    this.kind = kind;
    this.size = [wide, tall];
    this.cable = new Cable(way, pins, hertz);
  }

  override get width(): number {
    return this.size[this.rotation & 1]!;
  }
  override get height(): number {
    return this.size[1 - (this.rotation & 1)]!;
  }

  /** False when the program never started the display. */
  ready(m: Machine): boolean {
    if (this.cable.begun) return true;
    const glass = m.world.bus.at(this.cable.lines(m).clock).map((c) => c.device.site.item).find((i) => i.works?.as === this.kind);
    const pixels = (glass && itemScreens(glass)[0]?.pixels) ?? [240, 240];
    const call = { st7735: `tft.initR(${tabOf(glass) ?? 'INITR_BLACKTAB'});`, st7789: `tft.init(${pixels.join(', ')});`, ili9341: 'tft.begin();' }[this.kind];
    m.world.note('tft begin', `Ekran çalışmıyor, çünkü setup içinde ${call} yok.`, `The display does not work because ${call} is missing in setup.`);
    return false;
  }

  protected block(x: number, y: number, w: number, h: number, color: number): void {
    if (!this.ready(this.m)) return;
    this.window(this.m, x, y, w, h);
    this.cable.flood(this.m, color, w * h);
  }

  protected image(x: number, y: number, w: number, h: number, colors: Uint16Array): void {
    if (!this.ready(this.m)) return;
    this.window(this.m, x, y, w, h);
    this.cable.pour(this.m, colors, w * h);
  }

  window(m: Machine, x: number, y: number, w: number, h: number): void {
    if (this.ready(m)) this.cable.area(m, x + this.left, y + this.top, x + this.left + w - 1, y + this.top + h - 1);
  }

  order(m: Machine, command: number, ...data: number[]): void {
    if (this.ready(m)) this.cable.order(m, command, data);
  }

  turn(m: Machine, rotation: number): void {
    this.rotation = rotation & 3;
    // Before the start there is nothing to send, but the size of the picture already follows.
    const turn = this.turns[this.rotation];
    if (!turn) return;
    [, this.left, this.top] = turn;
    this.order(m, 0x36, turn[0]);
  }

  /** Wakes the chip and sets it up. */
  start(m: Machine, size: [number, number], turns: Turn[], hertz: number): void {
    const { cable, kind } = this;
    if (hertz) cable.hertz = hertz;
    this.size = size;
    this.turns = turns;
    cable.begin(m);
    cable.reset(m, 100, 100, 200);
    const pause = (ms: number) => void (m.time += ms * 1000);
    if (kind !== 'ili9341' || cable.pins.rst < 0) {
      cable.order(m, 0x01);
      pause(150);
    }
    cable.order(m, 0x11);
    pause(kind === 'st7735' ? 500 : kind === 'st7789' ? 10 : 150);
    cable.order(m, 0x3a, [kind === 'st7735' ? 0x05 : 0x55]);
    // Glass that is dark without a picture gets its colors the other way round.
    if (kind === 'st7789') cable.order(m, 0x21);
    cable.order(m, 0x13);
    cable.order(m, 0x29);
    pause(kind === 'st7735' ? 100 : kind === 'st7789' ? 10 : 150);
    this.turn(m, 0);
    cable.check(m, kind);
  }
}

// ST7735

/** Kinds of the display with this chip, by the color of the tab on its film. */
const TABS = { INITR_GREENTAB: 0, INITR_REDTAB: 1, INITR_BLACKTAB: 2, INITR_18GREENTAB: 0, INITR_18REDTAB: 1, INITR_18BLACKTAB: 2, INITR_144GREENTAB: 1, INITR_MINI160x80: 4, INITR_HALLOWING: 5, INITR_MINI160x80_PLUGIN: 6 };

/** The option for the glass of a part. */
const tabOf = (glass: Item | undefined): string | undefined => (glass?.works?.as === 'st7735' ? ({ '128x128': 'INITR_144GREENTAB', '80x160': 'INITR_MINI160x80' }[itemScreens(glass)[0]?.pixels.join('x') ?? ''] ?? 'INITR_BLACKTAB') : undefined);

function initR(m: Machine, d: Display, tab: number): void {
  // Green: the picture begins a little inside the memory. The small one lies in the middle of it.
  const [left, top] = tab === 0 ? [2, 1] : tab === 1 || tab === 5 ? [2, 3] : tab === 4 || tab === 6 ? [tab === 4 ? 24 : 26, tab === 4 ? 0 : 1] : [0, 0];
  const size: [number, number] = tab === 1 || tab === 5 ? [128, 128] : tab === 4 || tab === 6 ? [80, 160] : [128, 160];
  // The square glass begins at another line when the picture is turned round.
  const far = size[1] === 128 ? 1 : top;
  const order = tab === 2 || tab === 4 ? 0 : BGR;
  d.start(m, size, [[MX | MY | order, left, top], [MY | MV | order, top, left], [order, left, far], [MX | MV | order, far, left]], 0);
  if (tab === 6) d.order(m, 0x21);
  if (tab === 5) d.turn(m, 2);
  const glass = d.cable.screens(m)[0]?.site.item;
  const fits = tabOf(glass);
  if (fits && TABS[fits as keyof typeof TABS] !== tab)
    m.world.note('tft tab', `Bu ekran için initR(${fits}) yaz. Başka bir seçenekle kırmızı ile mavi yer değiştirir ya da resim kayar.`, `Write initR(${fits}) for this display. With another option red and blue change places or the picture is shifted.`);
}

// ST7789

function init89(m: Machine, d: Display, w: number, h: number, mode: number): void {
  // The memory has 240 x 320 places. A smaller picture lies in its middle, only the square one begins at an end.
  const square = w === 240 && h === 240;
  const [left, top] = square ? [0, 80] : [Math.ceil((240 - w) / 2), Math.floor((320 - h) / 2)];
  const [left2, top2] = square ? [0, 0] : [Math.floor((240 - w) / 2), top];
  d.start(m, [w, h], [[MX | MY, left, top], [MY | MV, top, left], [0, left2, top2], [MX | MV, top2, left2]], 0);
  const glass = d.cable.screens(m)[0];
  if (!glass || glass.site.item.works!.as !== 'st7789') return;
  const [wide, tall] = itemScreens(glass.site.item)[0]!.pixels;
  if (w !== wide || h !== tall)
    m.world.note('tft size', `Bu ekranda ${wide} x ${tall} nokta var, ama programda ${w} x ${h} yazıyor. Bu yüzden resim kayar ya da bir kenarda karışık noktalar kalır. tft.init(${wide}, ${tall}); yaz.`, `This display has ${wide} x ${tall} dots, but the program says ${w} x ${h}. So the picture is shifted, or random dots stay at one side. Write tft.init(${wide}, ${tall});`);
  if (glass.ports[0]!.select === undefined && mode !== 2 && mode !== 3)
    m.world.note('tft mode', 'Bu ekranda CS pini yok. Gerçekte çoğu kez siyah kalır; tft.init(240, 240, SPI_MODE3); yazınca çalışır.', 'This display has no CS pin. A real one often stays black; it works with tft.init(240, 240, SPI_MODE3);');
}

// ILI9341

const begin41 = (m: Machine, d: Display, hertz: number) => d.start(m, [240, 320], [[MX | BGR, 0, 0], [MV | BGR, 0, 0], [MY | BGR, 0, 0], [MX | MY | MV | BGR, 0, 0]], hertz);

/** Asks the chip for one byte. A command that only this chip knows chooses which one. */
function ask(m: Machine, d: Display, command: number, index: number): number {
  if (!d.ready(m)) return 0;
  d.cable.order(m, 0xd9, [0x10 + index]);
  return d.cable.order(m, command, [0])[0]!;
}

// What all of them can do

const color = (m: Machine, d: Display, c: number, count: number) => {
  if (d.ready(m)) d.cable.flood(m, c, count);
};

const methods: Functions = {
  ...drawing,
  'void setRotation(uint8_t rotation)': (m: Machine, d: Display, r: number) => d.turn(m, r),
  'void invertDisplay(bool on)': (m: Machine, d: Display, on: number) => d.order(m, on ? 0x21 : 0x20),
  'uint16_t color565(uint8_t red, uint8_t green, uint8_t blue)': (m: Machine, _d: Display, r: number, g: number, b: number) => (takes(m, 1), color565(r, g, b)),
  'uint16_t color565(uint32_t rgb)': (m: Machine, _d: Display, c: number) => (takes(m, 1), color565(c >>> 16, (c >>> 8) & 255, c & 255)),
  'void startWrite()': (m: Machine) => takes(m, 1),
  'void endWrite()': (m: Machine) => takes(m, 1),
  'void setAddrWindow(uint16_t x, uint16_t y, uint16_t w, uint16_t h)': (m: Machine, d: Display, x: number, y: number, w: number, h: number) => d.window(m, x, y, w, h),
  'void pushColor(uint16_t color)': (m: Machine, d: Display, c: number) => color(m, d, c, 1),
  'void writeColor(uint16_t color, uint32_t count)': (m: Machine, d: Display, c: number, n: number) => color(m, d, c, n),
  'void writePixels(uint16_t* colors, uint32_t count, bool block = true, bool bigEndian = false)': (m: Machine, d: Display, r: Ref, n: number) => {
    if (d.ready(m)) d.cable.pour(m, Array.from({ length: n }, (_, i) => Number(r.at[r.i + i] ?? 0)), n);
  },
  'void writePixel(int16_t x, int16_t y, uint16_t color)': (m: Machine, d: Display, x: number, y: number, c: number) => d.draw(m, () => d.pixel(x, y, c)),
  'void writeFillRect(int16_t x, int16_t y, int16_t w, int16_t h, uint16_t color)': (m: Machine, d: Display, x: number, y: number, w: number, h: number, c: number) => d.draw(m, () => d.rect(x, y, w, h, c)),
  'void writeFastHLine(int16_t x, int16_t y, int16_t w, uint16_t color)': (m: Machine, d: Display, x: number, y: number, w: number, c: number) => d.draw(m, () => d.rect(x, y, w, 1, c)),
  'void writeFastVLine(int16_t x, int16_t y, int16_t h, uint16_t color)': (m: Machine, d: Display, x: number, y: number, h: number, c: number) => d.draw(m, () => d.rect(x, y, 1, h, c)),
  'void writeLine(int16_t x0, int16_t y0, int16_t x1, int16_t y1, uint16_t color)': (m: Machine, d: Display, a: number, b: number, c: number, e: number, k: number) => d.draw(m, () => d.line(a, b, c, e, k)),
  'void sendCommand(uint8_t command)': (m: Machine, d: Display, c: number) => d.order(m, c),
  'void sendCommand(uint8_t command, const uint8_t* data, uint8_t count)': (m: Machine, d: Display, c: number, r: Ref, n: number) => d.order(m, c, ...listed(r, n)),
  'void setSPISpeed(uint32_t hertz)': (_m: Machine, d: Display, hertz: number) => void (d.cable.hertz = hertz),
};

const sleeps: Functions = {
  'void enableDisplay(bool on)': (m: Machine, d: Display, on: number) => d.order(m, on ? 0x29 : 0x28),
  'void enableSleep(bool on)': (m: Machine, d: Display, on: number) => d.order(m, on ? 0x10 : 0x11),
};

/** The three ways to name the pins of the two ST displays. */
const makeSt = (kind: 'st7735' | 'st7789', wide: number, tall: number): Functions => ({
  '(int8_t cs, int8_t dc, int8_t rst)': (_m: Machine, cs: number, dc: number, rst: number) => new Display(kind, wide, tall, SPI_OBJECT, { cs, dc, rst }, 32e6),
  '(int8_t cs, int8_t dc, int8_t mosi, int8_t sclk, int8_t rst)': (_m: Machine, cs: number, dc: number, out: number, clock: number, rst: number) => new Display(kind, wide, tall, { clock, out }, { cs, dc, rst }, 32e6),
  '(SPIClass spi, int8_t cs, int8_t dc, int8_t rst)': (_m: Machine, spi: Spi, cs: number, dc: number, rst: number) => new Display(kind, wide, tall, spi, { cs, dc, rst }, 32e6),
});

const word = (list: Record<string, number>): Record<string, [string, number]> => Object.fromEntries(Object.entries(list).map(([k, v]) => [k, ['uint16_t', v]]));
const under = (start: string, list: Record<string, number>) => Object.fromEntries(Object.entries(list).map(([k, v]) => [`${start}${k}`, v]));

const ST_COLORS = { BLACK: 0x0000, WHITE: 0xffff, RED: 0xf800, GREEN: 0x07e0, BLUE: 0x001f, CYAN: 0x07ff, MAGENTA: 0xf81f, YELLOW: 0xffe0, ORANGE: 0xfc00 };
const ILI_COLORS = { BLACK: 0x0000, NAVY: 0x000f, DARKGREEN: 0x03e0, DARKCYAN: 0x03ef, MAROON: 0x7800, PURPLE: 0x780f, OLIVE: 0x7be0, LIGHTGREY: 0xc618, DARKGREY: 0x7bef, BLUE: 0x001f, GREEN: 0x07e0, CYAN: 0x07ff, RED: 0xf800, MAGENTA: 0xf81f, YELLOW: 0xffe0, WHITE: 0xffff, ORANGE: 0xfd20, GREENYELLOW: 0xafe5, PINK: 0xfc18 };

export const ST77XX: Library = { constants: word(under('ST77XX_', ST_COLORS)), needs: ['Adafruit_GFX.h', 'SPI.h'] };

export const ST7735: Library = {
  classes: {
    Adafruit_ST7735: {
      make: makeSt('st7735', 128, 160),
      methods: {
        ...methods,
        ...sleeps,
        'void initR(uint8_t options = 0)': (m: Machine, d: Display, tab: number) => initR(m, d, tab),
        // The older chip without R, on the first displays of this size.
        'void initB()': (m: Machine, d: Display) => initR(m, d, 2),
      },
    },
  },
  constants: { ...TABS, ...word(under('ST7735_', ST_COLORS)), ST7735_TFTWIDTH_128: 128, ST7735_TFTWIDTH_80: 80, ST7735_TFTHEIGHT_128: 128, ST7735_TFTHEIGHT_160: 160 },
  needs: ['Adafruit_ST77xx.h'],
};

export const ST7789: Library = {
  classes: {
    Adafruit_ST7789: {
      make: makeSt('st7789', 240, 320),
      methods: { ...methods, ...sleeps, 'void init(uint16_t width, uint16_t height, uint8_t mode = 0)': (m: Machine, d: Display, w: number, h: number, mode: number) => init89(m, d, w, h, mode) },
    },
  },
  needs: ['Adafruit_ST77xx.h'],
};

const make41 = (way: Way, cs: number, dc: number, rst: number) => new Display('ili9341', 240, 320, way, { cs, dc, rst }, 24e6);

export const ILI9341: Library = {
  classes: {
    ...CANVASES,
    Adafruit_ILI9341: {
      make: {
        '(int8_t cs, int8_t dc, int8_t rst = -1)': (_m: Machine, cs: number, dc: number, rst: number) => make41(SPI_OBJECT, cs, dc, rst),
        '(int8_t cs, int8_t dc, int8_t mosi, int8_t sclk, int8_t rst = -1, int8_t miso = -1)': (_m: Machine, cs: number, dc: number, out: number, clock: number, rst: number, back: number) => make41({ clock, out, in: back < 0 ? undefined : back }, cs, dc, rst),
        '(SPIClass spi, int8_t dc, int8_t cs = -1, int8_t rst = -1)': (_m: Machine, spi: Spi, dc: number, cs: number, rst: number) => make41(spi, cs, dc, rst),
      },
      methods: {
        ...methods,
        'void begin(uint32_t hertz = 0)': (m: Machine, d: Display, hertz: number) => begin41(m, d, hertz),
        'void scrollTo(uint16_t y)': (m: Machine, d: Display, y: number) => d.order(m, 0x37, y >> 8, y & 255),
        'void setScrollMargins(uint16_t top, uint16_t bottom)': (m: Machine, d: Display, top: number, bottom: number) => {
          const rest = 320 - top - bottom;
          if (rest >= 0) d.order(m, 0x33, top >> 8, top & 255, rest >> 8, rest & 255, bottom >> 8, bottom & 255);
        },
        'uint8_t readcommand8(uint8_t command, uint8_t index = 0)': (m: Machine, d: Display, c: number, index: number) => ask(m, d, c, index),
      },
    },
  },
  constants: { ...word(under('ILI9341_', ILI_COLORS)), ILI9341_TFTWIDTH: 240, ILI9341_TFTHEIGHT: 320, ILI9341_RDMODE: 0x0a, ILI9341_RDMADCTL: 0x0b, ILI9341_RDPIXFMT: 0x0c, ILI9341_RDIMGFMT: 0x0d, ILI9341_RDSELFDIAG: 0x0f, ILI9341_SLPIN: 0x10, ILI9341_SLPOUT: 0x11, ILI9341_INVOFF: 0x20, ILI9341_INVON: 0x21, ILI9341_DISPOFF: 0x28, ILI9341_DISPON: 0x29 },
  needs: ['Adafruit_GFX.h', 'SPI.h'],
};
