import { takes } from '../core.ts';
import type { Functions, LibClass, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { drawing, Gfx } from './gfx.ts';
import { BGR, MV, MX, MY, Shown, WideCable, words, type Step, type Turn, type Way } from './panels-display.ts';
import { SsdShown } from './panels-ssd1351.ts';
import { Spi, SPI_OBJECT } from './spi.ts';
import { Cable } from './tft-cable.ts';
import { EightCable, type EightPins } from './tft-eight.ts';
import { color565 } from './tft-color.ts';

// The library "GFX Library for Arduino": a bus, a display on it, and the same drawing for all of them.
// Left out: buses other than SPI and eight wires, fonts of U8g2, margins inside of large letters, setTextBound.

/** Pins and way to the display. The display asks for the rest. */
interface Bus {
  way: Way;
  dc: number;
  cs: number;
  /** The wires of a display that gets eight bits at once, and how many bytes go over them in a second. */
  eight?: EightPins;
  hertz?: number;
}

const bus = (way: Way, dc: number, cs: number): Bus => ({ way, dc, cs });
/** An SPI connection on pins of its own. Those that are left out are the usual ones of the board. */
const pinned = (m: Machine, dc: number, cs: number, sck: number, mosi: number, miso: number): Bus => {
  if (sck < 0 && mosi < 0) return bus(SPI_OBJECT, dc, cs);
  const spi = new Spi();
  // Only notes the pins. The time for it is part of `begin`.
  const { time } = m;
  spi.begin(m, { sck, mosi, miso });
  m.time = time;
  return bus(spi, dc, cs);
};
/** Some of these classes exist only for one kind of board. */
const only = (m: Machine, family: string, cls: string, board: string, instead = 'Arduino_HWSPI'): void => {
  if (m.world.chip.family !== family) m.stop(`${cls} yalnız ${board} kartlarında var. Bu kartta ${instead} kullan.`, `${cls} exists only on boards with ${board}. Use ${instead} on this one.`);
};

/** What `begin`, `setRotation` and `flush` do differs between a display and a picture in memory. */
interface Screen extends Gfx {
  begin(m: Machine, hertz: number): boolean;
  turn(m: Machine, rotation: number): void;
  invert(m: Machine, on: boolean): void;
  light(m: Machine, on: boolean): void;
  flush(m: Machine): void;
}

/** A display chip and how the library sets it up. */
interface Chip {
  kind: string;
  wide: number;
  tall: number;
  /** The byte for 0x36 in each of the eight directions. */
  walks: readonly number[];
  /** Milliseconds before the reset pin goes down, while it is down, and after. */
  reset: readonly [number, number, number];
  wake: readonly Step[];
  /** Bytes for a color of 18 bits instead of 16. */
  wideColors?: boolean;
}

const ILI_WALKS = [MX, MV, MY, MX | MY | MV, MX, MX, MX, MX].map((w) => w | BGR);
const ST_WALKS = [MX | MY, MY | MV, 0, MX | MV, MY, MV, MX, MX | MY | MV];
const ILI9488: Chip = { kind: 'ili9488', wide: 320, tall: 480, walks: ILI_WALKS, reset: [100, 150, 150], wake: [[0x3a, 0x66], [0xb6, 0x02, 0x02], [0x11], 150, [0x29]], wideColors: true };
const CHIPS = {
  GC9A01: { kind: 'gc9a01', wide: 240, tall: 240, walks: [0x08, 0x68, 0xc8, 0xa8, 8, 8, 8, 8], reset: [200, 200, 200], wake: [[0xb6, 0x00, 0x20], [0x3a, 0x05], [0x11], 120, [0x29], 20] },
  ST7789: { kind: 'st7789', wide: 240, tall: 320, walks: [0, MX | MV, MX | MY, MY | MV, MX, MX | MY | MV, MY, MV], reset: [100, 120, 120], wake: [[0x11], 120, [0x3a, 0x55], [0x29]] },
  ILI9341: { kind: 'ili9341', wide: 240, tall: 320, walks: ILI_WALKS, reset: [100, 150, 150], wake: [[0x3a, 0x55], [0x11], 150, [0x29]] },
  ILI9488_18bit: ILI9488,
  // Made for displays with eight wires for the data. Over SPI the chip takes no colors of 16 bits.
  ILI9488: { ...ILI9488, wake: [[0x3a, 0x55], ...ILI9488.wake.slice(1)], wideColors: false },
  ILI9342: { kind: 'ili9342', wide: 320, tall: 240, walks: [MX | MY, MV | MY, 0, MV | MX, MX | MY, MX | MY, MX | MY, MX | MY].map((w) => w | BGR), reset: [100, 150, 150], wake: [[0x3a, 0x55], [0x11], 150, [0x29]] },
} satisfies Record<string, Chip>;
const GC9107: Chip = { kind: 'gc9107', wide: 128, tall: 128, walks: [MX | MY, MV | MY, 0, MV | MX, MX | MY, MX | MY, MX | MY, MX | MY].map((w) => w | BGR), reset: [100, 120, 120], wake: [[0xb6, 0x00, 0x20], [0x3a, 0x05], [0x21], [0x11], 120, [0x29], 20] };
const ST7735: Chip = { kind: 'st7735', wide: 128, tall: 160, walks: ST_WALKS, reset: [100, 50, 50], wake: [[0x11], 120, [0x3a, 0x05], [0x29]] };

/** Classes whose displays nearly always have IPS glass, which shows its colors inverted without being told. */
const IPS: Record<string, string> = { gc9a01: 'Arduino_GC9A01', st7789: 'Arduino_ST7789', ili9342: 'Arduino_ILI9342', gc9107: 'Arduino_GC9107' };

/** Where the picture begins in the memory, in the two upright directions. */
type Offsets = readonly [left: number, top: number, left2: number, top2: number];

class Glass extends Shown implements Screen {
  private readonly chip: Chip;
  private readonly first: number;
  private readonly ips: boolean;
  private readonly offsets: Offsets;

  constructor(chip: Chip, b: Bus, rst: number, rotation: number, ips: boolean, w: number, h: number, offsets: Offsets) {
    const pins = { cs: b.cs, dc: b.dc, rst };
    super(chip.kind, 'gfx->begin();', w, h, b.eight ? new EightCable({ ...b.eight, rst }, b.hertz!) : chip.wideColors ? new WideCable(b.way, pins, 40e6) : new Cable(b.way, pins, 40e6));
    this.chip = chip;
    this.first = rotation & 7;
    this.rotation = this.first;
    this.ips = ips;
    this.offsets = offsets;
  }

  begin(m: Machine, hertz: number): boolean {
    const { chip, cable } = this;
    if (hertz > 0 && !(cable instanceof EightCable)) cable.hertz = hertz;
    const [a, b, c, d] = this.offsets;
    const starts = [[a, b], [b, c], [c, d], [d, a], [c, b], [d, c], [a, d], [b, a]] as const;
    const turns = chip.walks.map((w, i): Turn => [w, ...starts[i]!]);
    // Without a reset pin the library restarts the chip with a command.
    this.start(m, chip.reset, [...(cable.pins.rst < 0 ? [[0x01], chip.reset[2]] : []), ...chip.wake, [this.ips ? 0x21 : 0x20]], turns, this.first);
    this.explain(m);
    return true;
  }

  /** What goes wrong most often with these displays. */
  private explain(m: Machine): void {
    const panel = this.panel(m);
    const { chip } = this;
    if (panel?.kind !== chip.kind) return;
    if (chip.kind === 'ili9488' && !chip.wideColors) m.world.note('gfx 18 bit', 'ILI9488 çipi SPI ile 16 bitlik renkleri almaz, bu yüzden resim karışık çıkar. Arduino_ILI9488_18bit yaz.', 'The ILI9488 takes no colors of 16 bits over SPI, so the picture is a mess. Write Arduino_ILI9488_18bit.');
    const cls = IPS[chip.kind] ?? (panel.site.item.works!.glass === 'ips' ? 'Arduino_ST7735' : undefined);
    if (cls && !this.ips) m.world.note('gfx ips', `Bu ekranın camı IPS türündedir: true yazmazsan renkler ters çıkar, siyah yer beyaz görünür. Doğrusu: ${cls}(bus, RST, 0, true)`, `This display has IPS glass: without true its colors are inverted, and black looks white. It is written: ${cls}(bus, RST, 0, true)`);
  }

  override turn(m: Machine, rotation: number): void {
    super.turn(m, rotation & 7);
  }
  invert(m: Machine, on: boolean): void {
    this.order(m, on !== this.ips ? 0x21 : 0x20);
  }
  light(m: Machine, on: boolean): void {
    this.order(m, on ? 0x11 : 0x28);
    m.time += 120_000;
    this.order(m, on ? 0x29 : 0x10);
    m.time += on ? 0 : 120_000;
  }
  flush(): void {}
}

/** The SSD1351 speaks a language of its own, but its class has to fit in here too. */
class Oled extends SsdShown implements Screen {
  private readonly first: number;
  constructor(b: Bus, rst: number, rotation: number, w: number, h: number) {
    super('gfx->begin();', w, h, new Cable(b.way, { cs: b.cs, dc: b.dc, rst }, 40e6));
    this.rotation = this.first = rotation & 3;
  }
  begin(m: Machine, hertz: number): boolean {
    if (hertz > 0) this.cable.hertz = hertz;
    this.wake(m, this.first);
    return true;
  }
  flush(): void {}
}

/** Bytes that a program can get in one piece on an ESP32. */
const ROOM: Record<string, number> = { esp32: 110_000 };

/** A picture in the memory of the board. `flush` puts it on the display in one go, so nothing flickers. */
class Sheet extends Gfx implements Screen {
  readonly list: number[];
  private readonly out: Screen;
  private readonly at: readonly [number, number];
  private ready = false;
  private refused = false;

  constructor(w: number, h: number, out: Screen, x: number, y: number, rotation: number) {
    super(Math.max(0, w), Math.max(0, h));
    this.out = out;
    this.at = [x, y];
    this.rotation = rotation & 3;
    this.list = new Array<number>(this.wide * this.tall).fill(0);
  }

  begin(m: Machine, hertz: number): boolean {
    // -2 stands for a display that was started already.
    if (hertz !== -2 && !this.out.begin(m, hertz)) return false;
    const bytes = 2 * this.list.length;
    const room = m.world.chip.kind === 'avr' ? 1500 : (ROOM[m.world.chip.model] ?? Infinity);
    this.refused = bytes > room;
    this.ready = !this.refused;
    if (this.refused) m.world.note('canvas room', `Bu resim için bellek yetmez: ${this.wide} x ${this.tall} nokta ${bytes} bayt ister, bu kartta tek parça olarak yaklaşık ${room} bayt boştur. begin() false verir. Daha küçük bir resim seç.`, `There is not enough memory for this picture: ${this.wide} x ${this.tall} dots need ${bytes} bytes, and this board has about ${room} free in one piece. begin() gives false. Choose a smaller picture.`);
    return this.ready;
  }

  protected dot(x: number, y: number, color: number): void {
    if (this.ready) this.list[y * this.wide + x] = color & 0xffff;
  }
  protected override fill(x: number, y: number, w: number, h: number, color: number): void {
    if (this.ready) for (let j = y; j < y + h; j++) this.list.fill(color & 0xffff, j * this.wide + x, j * this.wide + x + w);
  }

  turn(_m: Machine, rotation: number): void {
    this.rotation = rotation & 3;
  }
  invert(m: Machine, on: boolean): void {
    this.out.invert(m, on);
  }
  light(m: Machine, on: boolean): void {
    this.out.light(m, on);
  }
  flush(m: Machine): void {
    if (this.ready) this.out.draw(m, () => this.out.colors(this.at[0], this.at[1], new Ref(this.list, 0), this.wide, this.tall));
    else if (!this.refused) m.world.note('canvas begin', 'Resim ekrana gitmiyor, çünkü setup içinde gfx->begin(); yok.', 'The picture does not get to the display because gfx->begin(); is missing in setup.');
  }
}

// Drawing that the other library does not have

/** A piece of a ring. 0 degrees lie at three o'clock, and they grow clockwise. */
function ring(g: Gfx, x: number, y: number, r1: number, r2: number, start: number, end: number, color: number): void {
  const [out, inn] = [Math.max(1, r1, r2), Math.max(1, Math.min(r1, r2))];
  if (start === end) return;
  const turn = (v: number) => ((v % 360) + 360) % 360;
  const whole = Math.abs(end - start) >= 360;
  const [a, b] = [turn(start), turn(end)];
  const inside = (i: number, j: number): boolean => {
    const d = i * i + j * j;
    if (d > out * out + out || d < inn * inn - inn) return false;
    if (whole) return true;
    const w = turn((Math.atan2(j, i) * 180) / Math.PI);
    return a <= b ? w >= a && w <= b : w >= a || w <= b;
  };
  for (let j = -out; j <= out; j++)
    for (let i = -out; i <= out; i++) {
      const from = i;
      while (i <= out && inside(i, j)) i++;
      if (i > from) g.rect(x + from, y + j, i - from, 1, color);
    }
}

function arc(g: Gfx, x: number, y: number, r1: number, r2: number, start: number, end: number, color: number): void {
  ring(g, x, y, r1, r1, start, end, color);
  ring(g, x, y, r2, r2, start, end, color);
  if (Math.abs(end - start) >= 360) return;
  for (const angle of [start, end]) {
    const [c, s] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
    g.line(x + Math.round(r1 * c), y + Math.round(r1 * s), x + Math.round(r2 * c), y + Math.round(r2 * s), color);
  }
}

function ellipse(g: Gfx, x: number, y: number, rx: number, ry: number, color: number, full: boolean): void {
  if (rx < 1 || ry < 1) return;
  const half = (j: number) => Math.round(rx * Math.sqrt(Math.max(0, 1 - (j / ry) ** 2)));
  for (let j = -ry; j <= ry; j++) {
    const w = half(j);
    if (full) {
      g.rect(x - w, y + j, 2 * w + 1, 1, color);
      continue;
    }
    // From the edge of this line to the edge of the next one further out.
    const out = Math.abs(j) === ry ? -1 : Math.min(w - 1, half(Math.abs(j) + 1));
    g.rect(x + out + 1, y + j, w - out, 1, color);
    g.rect(x - w, y + j, w - out, 1, color);
  }
}

/** Items of a list of the program. One that is too short is found before anything is drawn. */
function items(m: Machine, list: unknown, count: number): ArrayLike<number> {
  const have = list instanceof Ref ? list.at.length - list.i : 0;
  if (!(list instanceof Ref) || have < count) return m.stop(`Resmin verisi bitti: listede ${have} öğe var, ${count} öğe istendi. Genişlik ve yükseklik resme uyuyor mu?`, `The picture has no more data: the list has ${have} items and ${count} were asked for. Do width and height fit the picture?`);
  return list.at.slice(list.i, list.i + count) as number[];
}

type Shape = [m: Machine, g: Screen, x: number, y: number];
/** Draws colors that were worked out from the list of the program. `shown`: which of them. */
function picture(m: Machine, g: Screen, x: number, y: number, w: number, h: number, color: (i: number) => number, shown?: (i: number, j: number) => boolean): void {
  if (w <= 0 || h <= 0) return;
  const list = Array.from({ length: w * h }, (_, i) => color(i));
  g.draw(m, () => {
    if (!shown) return g.colors(x, y, new Ref(list, 0), w, h);
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const from = i;
        while (i < w && shown(i, j)) i++;
        if (i > from) g.colors(x + from, y + j, new Ref(list, j * w + from), i - from, 1);
      }
  });
}
/** One bit for each dot: whether it is drawn. */
const masked = (m: Machine, mask: unknown, w: number, h: number) => {
  const row = (w + 7) >> 3;
  const bits = items(m, mask, row * h);
  return (i: number, j: number): boolean => ((bits[j * row + (i >> 3)]! >> (7 - (i & 7))) & 1) === 1;
};
const turned = (c: number): number => ((c >> 8) & 255) | ((c & 255) << 8);
const gray = (v: number): number => color565(v & 255, v & 255, v & 255);

/** This library has other names for pictures, and letters without the old mistake cannot be chosen. */
const { ['void drawRGBBitmap(int16_t x, int16_t y, const uint16_t* bitmap, int16_t w, int16_t h)']: _a, ['void cp437(bool on = true)']: _b, ...same } = drawing;

const methods: Functions = {
  ...same,
  'bool begin(int32_t speed = -1)': (m: Machine, g: Screen, hertz: number) => Number(g.begin(m, hertz)),
  'void setRotation(uint8_t rotation)': (m: Machine, g: Screen, r: number) => g.turn(m, r),
  'void invertDisplay(bool on)': (m: Machine, g: Screen, on: number) => g.invert(m, !!on),
  'void displayOn()': (m: Machine, g: Screen) => g.light(m, true),
  'void displayOff()': (m: Machine, g: Screen) => g.light(m, false),
  'void flush(bool force = false)': (m: Machine, g: Screen) => g.flush(m),
  'void startWrite()': (m: Machine) => takes(m, 1),
  'void endWrite()': (m: Machine) => takes(m, 1),
  'uint16_t color565(uint8_t red, uint8_t green, uint8_t blue)': (m: Machine, _g: Screen, r: number, g: number, b: number) => (takes(m, 1), color565(r, g, b)),
  'void setTextSize(uint8_t x, uint8_t y, uint8_t margin)': (_m: Machine, g: Screen, x: number, y: number) => void ([g.sizeX, g.sizeY] = [Math.max(1, x), Math.max(1, y)]),
  'void drawChar(int16_t x, int16_t y, unsigned char c, uint16_t color, uint16_t back)': (m: Machine, g: Screen, x: number, y: number, c: number, color: number, back: number) => g.draw(m, () => g.sign(x, y, c, color, back, g.sizeX, g.sizeY)),
  'void writePixel(int16_t x, int16_t y, uint16_t color)': (m: Machine, g: Screen, x: number, y: number, c: number) => g.draw(m, () => g.pixel(x, y, c)),
  'void writeFillRect(int16_t x, int16_t y, int16_t w, int16_t h, uint16_t color)': (m: Machine, g: Screen, x: number, y: number, w: number, h: number, c: number) => g.draw(m, () => g.rect(x, y, w, h, c)),
  'void writeFastHLine(int16_t x, int16_t y, int16_t w, uint16_t color)': (m: Machine, g: Screen, x: number, y: number, w: number, c: number) => g.draw(m, () => g.rect(x, y, w, 1, c)),
  'void writeFastVLine(int16_t x, int16_t y, int16_t h, uint16_t color)': (m: Machine, g: Screen, x: number, y: number, h: number, c: number) => g.draw(m, () => g.rect(x, y, 1, h, c)),
  'void writeLine(int16_t x0, int16_t y0, int16_t x1, int16_t y1, uint16_t color)': (m: Machine, g: Screen, a: number, b: number, c: number, d: number, k: number) => g.draw(m, () => g.line(a, b, c, d, k)),
  'void drawEllipse(int16_t x, int16_t y, int16_t rx, int16_t ry, uint16_t color)': (m: Machine, g: Screen, x: number, y: number, rx: number, ry: number, c: number) => g.draw(m, () => ellipse(g, x, y, rx, ry, c, false)),
  'void fillEllipse(int16_t x, int16_t y, int16_t rx, int16_t ry, uint16_t color)': (m: Machine, g: Screen, x: number, y: number, rx: number, ry: number, c: number) => g.draw(m, () => ellipse(g, x, y, rx, ry, c, true)),
  'void drawArc(int16_t x, int16_t y, int16_t r1, int16_t r2, float start, float end, uint16_t color)': (m: Machine, g: Screen, x: number, y: number, r1: number, r2: number, a: number, b: number, c: number) => g.draw(m, () => arc(g, x, y, r1, r2, a, b, c)),
  'void fillArc(int16_t x, int16_t y, int16_t r1, int16_t r2, float start, float end, uint16_t color)': (m: Machine, g: Screen, x: number, y: number, r1: number, r2: number, a: number, b: number, c: number) => g.draw(m, () => ring(g, x, y, r1, r2, a, b, c)),
  'void draw16bitRGBBitmap(int16_t x, int16_t y, const uint16_t* bitmap, int16_t w, int16_t h)': (m: Machine, g: Screen, x: number, y: number, list: Ref, w: number, h: number) => g.draw(m, () => g.colors(x, y, list, w, h)),
  'void draw16bitBeRGBBitmap(int16_t x, int16_t y, const uint16_t* bitmap, int16_t w, int16_t h)': (...[m, g, x, y, list, w, h]: [...Shape, Ref, number, number]) => {
    const c = items(m, list, w * h);
    picture(m, g, x, y, w, h, (i) => turned(c[i]!));
  },
  'void draw16bitRGBBitmapWithMask(int16_t x, int16_t y, const uint16_t* bitmap, const uint8_t* mask, int16_t w, int16_t h)': (...[m, g, x, y, list, mask, w, h]: [...Shape, Ref, Ref, number, number]) => {
    const c = items(m, list, w * h);
    picture(m, g, x, y, w, h, (i) => c[i]!, masked(m, mask, w, h));
  },
  'void draw16bitRGBBitmapWithTranColor(int16_t x, int16_t y, const uint16_t* bitmap, uint16_t transparent, int16_t w, int16_t h)': (...[m, g, x, y, list, clear, w, h]: [...Shape, Ref, number, number, number]) => {
    const c = items(m, list, w * h);
    picture(m, g, x, y, w, h, (i) => c[i]!, (i, j) => c[j * w + i] !== clear);
  },
  'void draw24bitRGBBitmap(int16_t x, int16_t y, const uint8_t* bitmap, int16_t w, int16_t h)': (...[m, g, x, y, list, w, h]: [...Shape, Ref, number, number]) => {
    const c = items(m, list, 3 * w * h);
    picture(m, g, x, y, w, h, (i) => color565(c[3 * i]!, c[3 * i + 1]!, c[3 * i + 2]!));
  },
  'void drawGrayscaleBitmap(int16_t x, int16_t y, const uint8_t* bitmap, int16_t w, int16_t h)': (...[m, g, x, y, list, w, h]: [...Shape, Ref, number, number]) => {
    const c = items(m, list, w * h);
    picture(m, g, x, y, w, h, (i) => gray(c[i]!));
  },
  'void drawIndexedBitmap(int16_t x, int16_t y, const uint8_t* bitmap, const uint16_t* colors, int16_t w, int16_t h)': (...[m, g, x, y, list, colors, w, h]: [...Shape, Ref, Ref, number, number]) => {
    const c = items(m, list, w * h);
    picture(m, g, x, y, w, h, (i) => Number(colors.at[colors.i + c[i]!] ?? 0));
  },
};

/** The language here knows no classes that are a kind of another one, so everything that takes a bus or a display names them all. */
/** Classes for eight wires, with the bytes that they send in a second. Only the first one uses the part of the chip that is made for displays. */
const EIGHTS = { ESP32LCD8: 2e7, ESP32PAR8Q: 1e7, ESP32PAR8: 8e6, SWPAR8: 2e6 };
const BUSES = ['HWSPI', 'ESP32SPI', 'ESP8266SPI', 'RPiPicoSPI', 'SWSPI', ...Object.keys(EIGHTS)].map((b) => `Arduino_${b} bus`);
const each = (firsts: readonly string[], start: string, rest: string, make: LibClass['make'][string]): LibClass['make'] => Object.fromEntries(firsts.map((f) => [`(${start}${f}${rest})`, make]));

type Give = [m: Machine, b: Bus, rst: number, r: number, ips: number, w: number, h: number, a: number, c: number, d: number, e: number];
/** `Arduino_ST7789(bus, RST, 0, true, 240, 280, 0, 20, 0, 20)`. `left`, `top`: where the picture begins if the program does not say it. */
const display = (chip: Chip, left = 0, top = 0): LibClass => ({
  make: each(BUSES, '', `, int8_t rst = -1, uint8_t rotation = 0, bool ips = false, int16_t w = ${chip.wide}, int16_t h = ${chip.tall}, uint8_t left = ${left}, uint8_t top = ${top}, uint8_t left2 = ${left}, uint8_t top2 = ${top}`, (...[, b, rst, r, ips, w, h, ...offsets]: Give) => new Glass(chip, b, rst, r, !!ips, w, h, offsets)),
  methods,
});

const old = { BLACK: 0x0000, NAVY: 0x0010, MAROON: 0x8000, PURPLE: 0x8010, OLIVE: 0x8400, BLUE: 0x001f, GREEN: 0x07e0, CYAN: 0x07ff, RED: 0xf800, MAGENTA: 0xf81f, YELLOW: 0xffe0, WHITE: 0xffff, ORANGE: 0xfd20 };
/** Colors of 16 bits for the names that are also used on web pages. */
const COLORS = {
  ALICEBLUE: 0xf7df, ANTIQUEWHITE: 0xff7b, AQUA: 0x07ff, AQUAMARINE: 0x87fb, AZURE: 0xf7ff, BEIGE: 0xffbc, BISQUE: 0xff39, BLACK: 0x0000, BLANCHEDALMOND: 0xff7a, BLUE: 0x001f, BLUEVIOLET: 0x897c, BROWN: 0xa965, BURLYWOOD: 0xe5d1, CADETBLUE: 0x6514, CHARTREUSE: 0x87e0, CHOCOLATE: 0xd344, CORAL: 0xfc0a, CORNFLOWERBLUE: 0x6cbe, CORNSILK: 0xffdc, CRIMSON: 0xe0a8, CYAN: 0x07ff, DARKBLUE: 0x0011, DARKCYAN: 0x0471, DARKGOLDENROD: 0xbc41, DARKGRAY: 0xad55, DARKGREEN: 0x0320, DARKGREY: 0xad55, DARKKHAKI: 0xc5cd, DARKMAGENTA: 0x8811, DARKOLIVEGREEN: 0x5b66, DARKORANGE: 0xfc60, DARKORCHID: 0x99ba, DARKRED: 0x8800, DARKSALMON: 0xeccf, DARKSEAGREEN: 0x95f2, DARKSLATEBLUE: 0x49f1, DARKSLATEGRAY: 0x328a, DARKSLATEGREY: 0x328a, DARKTURQUOISE: 0x069a, DARKVIOLET: 0x981a, DEEPPINK: 0xf8b2, DEEPSKYBLUE: 0x061f, DIMGRAY: 0x6b4d, DIMGREY: 0x6b4d, DODGERBLUE: 0x249f, FIREBRICK: 0xb124, FLORALWHITE: 0xfffe, FORESTGREEN: 0x2464, FUCHSIA: 0xf81f, GAINSBORO: 0xe6fc, GHOSTWHITE: 0xffdf, GOLD: 0xfec0, GOLDENROD: 0xdd24, GRAY: 0x8410, GREEN: 0x0400, GREENYELLOW: 0xb7e6, GREY: 0x8410, HONEYDEW: 0xf7fe, HOTPINK: 0xfb57, INDIANRED: 0xd2ec, INDIGO: 0x4810, IVORY: 0xfffe, KHAKI: 0xf752, LAVENDER: 0xef5f, LAVENDERBLUSH: 0xff9f, LAWNGREEN: 0x87e0, LEMONCHIFFON: 0xfffa, LIGHTBLUE: 0xb6dd, LIGHTCORAL: 0xf410, LIGHTCYAN: 0xe7ff, LIGHTGOLDENRODYELLOW: 0xfffa, LIGHTGRAY: 0xd6ba, LIGHTGREEN: 0x9792, LIGHTGREY: 0xd6ba, LIGHTPINK: 0xfdd8, LIGHTSALMON: 0xfd0f, LIGHTSEAGREEN: 0x25b5, LIGHTSKYBLUE: 0x8e9f, LIGHTSLATEGRAY: 0x7c53, LIGHTSLATEGREY: 0x7c53, LIGHTSTEELBLUE: 0xb63c, LIGHTYELLOW: 0xfffc, LIME: 0x07e0, LIMEGREEN: 0x3666, LINEN: 0xff9d, MAGENTA: 0xf81f, MAROON: 0x8000, MEDIUMAQUAMARINE: 0x6e75, MEDIUMBLUE: 0x001a, MEDIUMORCHID: 0xbaba, MEDIUMPURPLE: 0x939b, MEDIUMSEAGREEN: 0x45ae, MEDIUMSLATEBLUE: 0x7b5e, MEDIUMSPRINGGREEN: 0x07f3, MEDIUMTURQUOISE: 0x4e9a, MEDIUMVIOLETRED: 0xc8b1, MIDNIGHTBLUE: 0x18ce, MINTCREAM: 0xffff, MISTYROSE: 0xff3c, MOCCASIN: 0xff37, NAVAJOWHITE: 0xff16, NAVY: 0x0010, OLDLACE: 0xffbd, OLIVE: 0x8400, OLIVEDRAB: 0x6c84, ORANGE: 0xfd20, ORANGERED: 0xfa20, ORCHID: 0xdb9b, PALEGOLDENROD: 0xf755, PALEGREEN: 0x9ff3, PALETURQUOISE: 0xb79e, PALEVIOLETRED: 0xdb92, PAPAYAWHIP: 0xff9b, PEACHPUFF: 0xfef7, PERU: 0xd428, PINK: 0xfe19, PLUM: 0xe51c, POWDERBLUE: 0xb71d, PURPLE: 0x8010, RED: 0xf800, ROSYBROWN: 0xc492, ROYALBLUE: 0x435c, SADDLEBROWN: 0x8a22, SALMON: 0xfc0e, SANDYBROWN: 0xfd2c, SEAGREEN: 0x346b, SEASHELL: 0xffbe, SIENNA: 0xa2a6, SILVER: 0xc618, SKYBLUE: 0x8e9d, SLATEBLUE: 0x6afa, SLATEGRAY: 0x7412, SLATEGREY: 0x7412, SNOW: 0xffff, SPRINGGREEN: 0x07f0, STEELBLUE: 0x4c37, TAN: 0xd5b2, TEAL: 0x0410, THISTLE: 0xde1b, TOMATO: 0xfb29, TURQUOISE: 0x471a, VIOLET: 0xf43e, WHEAT: 0xff16, WHITE: 0xffff, WHITESMOKE: 0xffbf, YELLOW: 0xffe0, YELLOWGREEN: 0x9e66,
};

const EIGHT = `(int8_t dc, int8_t cs, int8_t wr, int8_t rd, ${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `int8_t d${i}`).join(', ')})`;
const eightWires = (name: string, hertz: number) => (m: Machine, dc: number, cs: number, wr: number, rd: number, ...data: number[]): Bus => {
  if (name === 'ESP32LCD8' && m.world.chip.model !== 'esp32-s3') m.stop('Arduino_ESP32LCD8 yalnız ESP32-S3 kartlarında var. Bu kartta Arduino_SWPAR8 kullan.', 'Arduino_ESP32LCD8 exists only on boards with ESP32-S3. Use Arduino_SWPAR8 on this one.');
  else if (name !== 'SWPAR8') only(m, 'esp32', `Arduino_${name}`, 'ESP32', 'Arduino_SWPAR8');
  return { ...bus({ clock: wr, out: -1 }, dc, cs), eight: { cs, dc, rst: -1, wr, rd, data }, hertz };
};

const five = '(int8_t dc, int8_t cs, int8_t sck, int8_t mosi, int8_t miso = -1';

export const ARDUINO_GFX: Library = {
  functions: { 'uint16_t RGB565(uint8_t red, uint8_t green, uint8_t blue)': (_m: Machine, r: number, g: number, b: number) => color565(r, g, b) },
  classes: {
    Arduino_HWSPI: {
      make: {
        '(int8_t dc, int8_t cs = -1)': (_m: Machine, dc: number, cs: number) => bus(SPI_OBJECT, dc, cs),
        '(int8_t dc, int8_t cs, SPIClass spi, bool shared = true)': (_m: Machine, dc: number, cs: number, spi: Spi) => bus(spi, dc, cs),
        [`${five})`]: pinned,
      },
      methods: {},
    },
    Arduino_ESP32SPI: {
      make: { '(int8_t dc = -1, int8_t cs = -1, int8_t sck = -1, int8_t mosi = -1, int8_t miso = -1, uint8_t port = 3, bool shared = true)': (m: Machine, dc: number, cs: number, sck: number, mosi: number, miso: number) => (only(m, 'esp32', 'Arduino_ESP32SPI', 'ESP32'), pinned(m, dc, cs, sck, mosi, miso)) },
      methods: {},
    },
    Arduino_ESP8266SPI: {
      make: { '(int8_t dc, int8_t cs = -1)': (m: Machine, dc: number, cs: number) => (only(m, 'esp8266', 'Arduino_ESP8266SPI', 'ESP8266'), bus(SPI_OBJECT, dc, cs)) },
      methods: {},
    },
    Arduino_RPiPicoSPI: {
      make: { '(int8_t dc, int8_t cs = -1, int8_t sck = 18, int8_t mosi = 19, int8_t miso = 16)': (m: Machine, dc: number, cs: number, sck: number, mosi: number, miso: number) => (only(m, 'rp2040', 'Arduino_RPiPicoSPI', 'RP2040'), pinned(m, dc, cs, sck, mosi, miso)) },
      methods: {},
    },
    Arduino_SWSPI: {
      make: { [`${five})`]: (_m: Machine, dc: number, cs: number, clock: number, out: number) => bus({ clock, out }, dc, cs) },
      methods: {},
    },
    ...Object.fromEntries(Object.entries(EIGHTS).map(([name, hertz]): [string, LibClass] => [`Arduino_${name}`, { make: { [EIGHT]: eightWires(name, hertz) }, methods: {} }])),
    ...Object.fromEntries(Object.entries(CHIPS).map(([name, chip]) => [`Arduino_${name}`, display(chip)])),
    Arduino_GC9107: display(GC9107, 2, 1),
    Arduino_ST7735: {
      make: each(BUSES, '', ', int8_t rst = -1, uint8_t rotation = 0, bool ips = false, int16_t w = 128, int16_t h = 160, uint8_t left = 0, uint8_t top = 0, uint8_t left2 = 0, uint8_t top2 = 0, bool bgr = true', (...[, b, rst, r, ips, w, h, a, c, d, e, bgr]: [...Give, bgr: number]) => new Glass({ ...ST7735, walks: ST_WALKS.map((k) => k | (bgr ? BGR : 0)) }, b, rst, r, !!ips, w, h, [a, c, d, e])),
      methods,
    },
    Arduino_SSD1351: {
      make: each(BUSES, '', ', int8_t rst = -1, uint8_t rotation = 0, int16_t w = 128, int16_t h = 128', (_m: Machine, b: Bus, rst: number, r: number, w: number, h: number) => new Oled(b, rst, r, w, h)),
      methods,
    },
    Arduino_Canvas: {
      make: each([...Object.keys(CHIPS), 'GC9107', 'ST7735', 'SSD1351'].map((c) => `Arduino_${c} output`), 'int16_t w, int16_t h, ', ', int16_t x = 0, int16_t y = 0, uint8_t rotation = 0', (_m: Machine, w: number, h: number, out: Screen, x: number, y: number, r: number) => new Sheet(w, h, out, x, y, r)),
      methods: { ...methods, 'uint16_t* getFramebuffer()': (_m: Machine, s: Sheet) => new Ref(s.list, 0) },
    },
  },
  constants: { ...words('RGB565_', COLORS), ...words('', old), GFX_NOT_DEFINED: -1, GFX_SKIP_OUTPUT_BEGIN: -2 },
  // `Arduino_GFX *gfx = new Arduino_GC9A01(…)`: the variable takes the class that stands behind "new".
  // The small helpers belong to the drawing of the library, but the clock among its examples uses them too.
  code: `typedef auto Arduino_DataBus; typedef auto Arduino_GFX;
int _diff(int a, int b) { return a > b ? a - b : b - a; }
bool _ordered_in_range(int v, int a, int b) { return a <= v && v <= b; }
bool _in_range(int v, int a, int b) { return a > b ? _ordered_in_range(v, b, a) : _ordered_in_range(v, a, b); }
void _swap_int16_t(int16_t &a, int16_t &b) { int16_t t = a; a = b; b = t; }`,
  // Not in the real library, but the type for fonts comes from there.
  needs: ['Adafruit_GFX.h', 'SPI.h'],
};
