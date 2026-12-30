import { jobOf, titleOf } from '@coff/catalog';
import { takes } from '../core.ts';
import { Paper } from '../devices/tft-paper.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { drawing, Gfx } from './gfx.ts';
import { SPI_OBJECT } from './spi.ts';
import { Cable } from './tft-cable.ts';

const SIDE = 200;
const ROW = SIDE / 8;
/** White until the program chooses a color for its letters. */
const UNSET = 0x1ffff;
/** Milliseconds that the library waits when nobody told it the busy pin. */
const GUESS = { full: 2600, part: 500, on: 100, off: 150 };

type Step = keyof typeof GUESS;

/** The pins of the panel, as `GxEPD2_154_D67(CS, DC, RST, BUSY)` names them. */
interface Panel {
  cs: number;
  dc: number;
  rst: number;
  busy: number;
}

/** A display with the library GxEPD2. The program draws into a memory, and a refresh brings it to the paper. */
class Epd extends Gfx {
  readonly pins: Panel;
  private readonly cable: Cable;
  /** One bit for each dot. A 1 is white. */
  private readonly dots = new Uint8Array(SIDE * ROW).fill(255);
  /** The window for a partial refresh. */
  private box: readonly [x: number, y: number, w: number, h: number] = [0, 0, SIDE, SIDE];
  private partial = false;
  private resetFor = 10;
  /** Only the reset pin wakes the chip. */
  private asleep = true;
  /** The memories of the chip were never filled, and the paper was never refreshed as a whole. */
  private unfilled = true;
  private unknown = true;
  private powered = false;

  constructor(pins: Panel) {
    super(SIDE, SIDE);
    this.pins = pins;
    this.color = this.ground = UNSET;
    this.cable = new Cable(SPI_OBJECT, pins, 4e6);
  }

  protected dot(x: number, y: number, color: number): void {
    const [left, top, w, h] = this.box;
    if (x < left || y < top || x >= left + w || y >= top + h) return;
    const [i, bit] = [y * ROW + (x >> 3), 0x80 >> (x & 7)];
    // Everything but black is white on this paper.
    if (color) this.dots[i]! |= bit;
    else this.dots[i]! &= ~bit;
  }

  override text(bytes: string): void {
    if (this.color === UNSET && bytes.trim()) this.m.world.note('epd color', 'Yazılar beyaz olduğu için kâğıtta görünmüyor. Yazdırmadan önce display.setTextColor(GxEPD_BLACK); yaz.', 'The letters are white, so they cannot be seen on the paper. Write display.setTextColor(GxEPD_BLACK); before you print.');
    super.text(bytes);
  }

  ready(m: Machine): boolean {
    if (this.cable.begun) return true;
    m.world.note('epd begin', 'Ekran çalışmıyor, çünkü setup içinde display.init(); yok.', 'The display does not work because display.init(); is missing in setup.');
    return false;
  }

  /** Clears the picture that is drawn next. */
  clear(m: Machine, color: number): void {
    this.dots.fill(color ? 255 : 0);
    takes(m, this.dots.length * 0.4, this.dots.length * 0.01);
  }

  init(m: Machine, first: boolean, reset: number): void {
    this.cable.begin(m);
    this.resetFor = reset;
    this.asleep = true;
    this.powered = false;
    this.unfilled = this.unknown = first;
    this.wake(m);
    this.cable.check(m, 'ssd1681');
    const { busy } = this.pins;
    if (busy < 0 || this.paper(m)) return;
    const pin = m.world.chip.pins.get(busy)?.id ?? String(busy);
    const wired = [...m.world.chip.pins].find(([n]) => this.paper(m, n))?.[1].id;
    const name = this.cable.screens(m).map((s) => titleOf(s.site.item))[0];
    if (!name) return;
    if (wired) m.world.note('epd busy', `${name.tr}: BUSY ucu ${wired} pinine bağlı, program ise ${pin} pinini kullanıyor. Program resmin bitmesini bekleyemez.`, `${name.en}: its BUSY is connected to ${wired}, but the program uses pin ${pin}. The program cannot wait until the picture is done.`);
    else m.world.note('epd busy', `${name.tr}: BUSY ucu kartın ${pin} pinine bağlı değil. Program resmin bitmesini bekleyemez, sonraki komutlar kaybolur.`, `${name.en}: its BUSY is not connected to pin ${pin} of the board. The program cannot wait until the picture is done, so the next commands get lost.`);
  }

  /** The display whose busy pin hangs on this pin of the board. */
  private paper(m: Machine, n = this.pins.busy): Paper | undefined {
    for (const { device, pin } of m.world.bus.at(n)) if (device instanceof Paper && jobOf(device.site.item.works!, 'busy')[0] === pin) return device;
    return undefined;
  }

  private order(m: Machine, command: number, ...data: number[]): void {
    this.cable.order(m, command, data);
  }

  /** After switching on, and after the deep sleep. */
  private wake(m: Machine): void {
    if (!this.asleep) return;
    this.cable.reset(m, 0, this.resetFor, 10);
    this.order(m, 0x12);
    m.time += 10_000;
    this.order(m, 0x01, SIDE - 1, 0, 0);
    this.order(m, 0x3c, 0x05);
    this.order(m, 0x18, 0x80);
    this.asleep = false;
  }

  /** Writes a part of the picture into the memories of the chip: 0x24 is the new one, 0x26 the one before. */
  private send(m: Machine, memories: number[], [x, y, w, h]: readonly [number, number, number, number], bytes: (i: number) => number = (i) => this.dots[i]!): void {
    const [from, to] = [x >> 3, (x + w - 1) >> 3];
    const list = new Uint8Array((to - from + 1) * h);
    let n = 0;
    for (let j = y; j < y + h; j++) for (let i = from; i <= to; i++) list[n++] = bytes(j * ROW + i);
    for (const memory of memories) {
      this.order(m, 0x11, 3);
      this.order(m, 0x44, from, to);
      this.order(m, 0x45, y & 255, y >> 8, (y + h - 1) & 255, (y + h - 1) >> 8);
      this.order(m, 0x4e, from);
      this.order(m, 0x4f, y & 255, y >> 8);
      this.cable.order(m, memory, list);
    }
  }

  private empty(m: Machine): void {
    if (!this.unfilled) return;
    this.unfilled = false;
    this.send(m, [0x26, 0x24], [0, 0, SIDE, SIDE], () => 255);
  }

  /** Has the chip do something that lasts, and goes on with `then` when it is done. */
  private lasting(m: Machine, step: Step, sequence: number, then?: () => void): void {
    this.order(m, 0x22, sequence);
    this.order(m, 0x20);
    const { busy } = this.pins;
    // Without a wire at the busy pin the library reads a 0 and goes on at once.
    const paper = busy < 0 ? undefined : this.paper(m);
    const left = busy < 0 ? GUESS[step] / 1000 : paper ? paper.ready - paper.site.now() : 0;
    const until = m.time + 1000 + Math.max(0, left) * 1e6;
    if (!then) return void (m.time = until);
    m.wait = {
      until: Infinity,
      each: Math.max(1, until - m.time),
      silent: true,
      test: () => {
        if (m.time < until) return undefined;
        then();
        return 0;
      },
    };
  }

  /** Brings what was drawn to the paper. */
  show(m: Machine, part: boolean, box = this.box): void {
    if (!this.ready(m)) return;
    this.wake(m);
    this.empty(m);
    // The first picture after switching on is always a whole one, because the old one is not known.
    const whole = !part || this.unknown;
    this.send(m, part ? [0x24] : [0x26, 0x24], box);
    this.unknown = false;
    this.lasting(m, whole ? 'full' : 'part', whole ? 0xf7 : 0xfc, () => {
      // The chip compares the next partial picture with this one.
      this.send(m, [0x26, 0x24], box);
      this.powered = !whole;
      if (!part) this.off(m);
    });
  }

  off(m: Machine): void {
    if (!this.powered) return;
    this.powered = false;
    this.lasting(m, 'off', 0x83);
  }

  /** Lets the chip sleep. It then needs almost no current, and only a reset wakes it. */
  sleep(m: Machine): void {
    if (!this.ready(m)) return;
    this.off(m);
    if (this.pins.rst < 0) return;
    this.order(m, 0x10, 1);
    this.asleep = true;
  }

  /** Makes the paper empty at once. */
  wipe(m: Machine, value: number): void {
    if (!this.ready(m)) return;
    this.wake(m);
    this.unfilled = this.unknown = false;
    const all = [0, 0, SIDE, SIDE] as const;
    this.send(m, [0x26, 0x24], all, () => value);
    this.lasting(m, 'full', 0xf7, () => void (this.powered = false));
  }

  whole(): void {
    this.partial = false;
    this.box = [0, 0, SIDE, SIDE];
  }

  /** `part`: only this area is drawn and refreshed. Its sides go to the next whole byte. */
  part(x: number, y: number, w: number, h: number): void {
    this.partial = true;
    const [wide, tall] = [this.width, this.height];
    [x, y] = [Math.min(Math.max(0, x), wide), Math.min(Math.max(0, y), tall)];
    [w, h] = [Math.min(w, wide - x), Math.min(h, tall - y)];
    // The memory does not know that the picture is turned.
    if (this.rotation === 1) [x, y, w, h] = [SIDE - y - h, x, h, w];
    else if (this.rotation === 2) [x, y] = [SIDE - x - w, SIDE - y - h];
    else if (this.rotation === 3) [x, y, w, h] = [y, SIDE - x - w, h, w];
    const end = Math.min(SIDE, Math.ceil((x + w) / 8) * 8);
    x -= x % 8;
    this.box = [x, y, Math.max(0, end - x), h];
  }

  /** One round of `do { ... } while (display.nextPage());`: the whole picture fits, so it is always the last one. */
  next(m: Machine): void {
    this.show(m, this.partial);
  }

  bits(x: number, y: number, list: Ref, w: number, h: number, color: number): void {
    // Here a 0 in the picture gets the color, as programs for making such pictures give them.
    const row = Math.ceil(w / 8);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (!((this.byte(list, j * row + (i >> 3)) >> (7 - (i & 7))) & 1)) this.pixel(x + i, y + j, color);
  }
}

const methods: Functions = {
  ...drawing,
  'void init(uint32_t baud = 0)': (m: Machine, d: Epd) => d.init(m, true, 10),
  'void init(uint32_t baud, bool initial, uint16_t reset = 10, bool pulldown = false)': (m: Machine, d: Epd, _baud: number, first: number, reset: number) => d.init(m, !!first, reset),
  'void setFullWindow()': (_m: Machine, d: Epd) => d.whole(),
  'void setPartialWindow(uint16_t x, uint16_t y, uint16_t w, uint16_t h)': (_m: Machine, d: Epd, x: number, y: number, w: number, h: number) => d.part(x, y, w, h),
  'void firstPage()': (m: Machine, d: Epd) => d.clear(m, 1),
  'bool nextPage()': (m: Machine, d: Epd) => {
    d.next(m);
    // The waiting gives a value here: there is no further page.
    if (m.wait) m.wait.silent = false;
    return 0;
  },
  'uint16_t pages()': () => 1,
  'uint16_t pageHeight()': () => SIDE,
  'void fillScreen(uint16_t color)': (m: Machine, d: Epd, color: number) => d.clear(m, color),
  'void display(bool partial = false)': (m: Machine, d: Epd, part: number) => d.show(m, !!part, [0, 0, SIDE, SIDE]),
  'void displayWindow(int16_t x, int16_t y, int16_t w, int16_t h)': (m: Machine, d: Epd, x: number, y: number, w: number, h: number) => {
    d.part(x, y, w, h);
    d.show(m, true);
    d.whole();
  },
  'void clearScreen(uint8_t value = 0xFF)': (m: Machine, d: Epd, v: number) => d.wipe(m, v),
  'void drawInvertedBitmap(int16_t x, int16_t y, const uint8_t* bitmap, int16_t w, int16_t h, uint16_t color)': (m: Machine, d: Epd, x: number, y: number, r: Ref, w: number, h: number, c: number) => d.draw(m, () => d.bits(x, y, r, w, h, c)),
  'void powerOff()': (m: Machine, d: Epd) => d.off(m),
  'void hibernate()': (m: Machine, d: Epd) => d.sleep(m),
  'void end()': () => 0,
};

const panel = { make: { '(int16_t cs, int16_t dc, int16_t rst, int16_t busy)': (_m: Machine, cs: number, dc: number, rst: number, busy: number): Panel => ({ cs, dc, rst, busy }) }, methods: {} };
const make = (_m: Machine, pins: Panel) => new Epd(pins);

export const GXEPD2: Library = {
  classes: {
    GxEPD2_154_D67: panel,
    // The successor of that panel has the same chip and the same size.
    GxEPD2_154_GDEY0154D67: panel,
    GxEPD2_BW: { make: { '(GxEPD2_154_D67 panel)': make, '(GxEPD2_154_GDEY0154D67 panel)': make }, methods },
  },
  constants: { GxEPD_BLACK: ['uint16_t', 0x0000], GxEPD_WHITE: ['uint16_t', 0xffff], GxEPD_DARKGREY: ['uint16_t', 0x8410], GxEPD_LIGHTGREY: ['uint16_t', 0xc618], GxEPD_RED: ['uint16_t', 0xf800], GxEPD_YELLOW: ['uint16_t', 0xffe0], GxEPD_COLORED: ['uint16_t', 0xf800] },
  needs: ['Adafruit_GFX.h', 'SPI.h'],
};
