import { jobOf, titleOf } from '@coff/catalog';
import { takes } from '../core.ts';
import { RedSheet, Sheet } from '../devices/panels-paper.ts';
import { Paper } from '../devices/tft-paper.ts';
import type { Functions, LibClass, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { drawing, Gfx } from './gfx.ts';
import { Draft, drafts } from './glow-draft.ts';
import { SPI_OBJECT, type Spi } from './spi.ts';
import { Cable } from './tft-cable.ts';

/** White until the program chooses a color for its letters. */
const UNSET = 0x1ffff;

/** One panel as the library knows it: its memory, the part of it that can be seen, and how long it works. */
interface Model {
  chip: 'ssd1681' | 'ssd1680';
  wide: number;
  seen: number;
  tall: number;
  /** Milliseconds of a whole and of a partial refresh, for programs without a busy pin. */
  full: number;
  part: number;
  red?: boolean;
  /** The name that the maker gave the glass. Programs ask for it as `display.epd2.panel`. */
  glass: string;
  /** The picture begins this many bytes further right in the memory. */
  left?: number;
}

/** The classes of the panels. The numbers in the names are the size in hundredths of an inch. */
const BLACK_WHITE: Record<string, Model> = {
  GxEPD2_154_D67: { glass: 'GDEH0154D67', chip: 'ssd1681', wide: 200, seen: 200, tall: 200, full: 2600, part: 500 },
  GxEPD2_154_GDEY0154D67: { glass: 'GDEY0154D67', chip: 'ssd1681', wide: 200, seen: 200, tall: 200, full: 2000, part: 500 },
  GxEPD2_213_B74: { glass: 'GDEM0213B74', chip: 'ssd1680', wide: 128, seen: 122, tall: 250, full: 3600, part: 500 },
  GxEPD2_213_BN: { glass: 'DEPG0213BN', chip: 'ssd1680', wide: 128, seen: 122, tall: 250, full: 4100, part: 750 },
  GxEPD2_213_GDEY0213B74: { glass: 'GDEY0213B74', chip: 'ssd1680', wide: 128, seen: 122, tall: 250, full: 1700, part: 500 },
  GxEPD2_290_GDEY029T94: { glass: 'GDEY029T94', chip: 'ssd1680', wide: 128, seen: 128, tall: 296, full: 1750, part: 400 },
  GxEPD2_290_BS: { glass: 'DEPG0290BS', chip: 'ssd1680', wide: 128, seen: 128, tall: 296, full: 4000, part: 750 },
  GxEPD2_290_T94: { glass: 'GDEM029T94', chip: 'ssd1680', wide: 128, seen: 128, tall: 296, full: 3200, part: 500 },
  GxEPD2_290_T94_V2: { glass: 'GDEM029T94', chip: 'ssd1680', wide: 128, seen: 128, tall: 296, full: 4100, part: 750 },
};
/** The classes of the panels that also have red grains. */
const THREE_COLORS: Record<string, Model> = {
  GxEPD2_213_Z98c: { glass: 'GDEY0213Z98', chip: 'ssd1680', wide: 128, seen: 122, tall: 250, full: 15000, part: 15000, red: true },
  GxEPD2_290_C90c: { glass: 'GDEM029C90', chip: 'ssd1680', wide: 128, seen: 128, tall: 296, full: 27000, part: 27000, red: true },
};
/** Glass of other sizes that the examples of the library ask about, so that they run here as they are. */
const OTHERS = 'GDE0213B1 GDEH0213B72 GDEH029A1 GDEP015OC1 GDEW0154Z04 GDEW0213Z16 GDEW0213I5F GDEW029Z10 GDEW027C44 GDEW027W3 GDEW042T2 GDEW042Z15 GDEQ0583Z31 GDEW0583Z83 GDEW075T8 GDEW075T7 GDEW075Z09 GDEW075Z08 GDEH075Z90 GDEW1248T3 GDEY1248Z51 GDEH0576T81 GDEY075T7 GDEY075Z08 GDEY042Z98 GDEY0266Z90 GDEM0397T81 GDEM1085T51 ED060SCT ED060KC1 ED078KC2 ACeP565 ACeP730 GDEY073D46 GDEP073E01 GDEP0565D90 Waveshare3inch4color Waveshare437inch4color GDEY0213F51 GDEY0266F51H GDEY029F51H GDEM0154F51H GDEM035F51 GDEM0397F81 GDEM075F52 GDEY0420F51 GDEY0579F51 GDEY116F51'.split(' ');
const GLASSES = [...new Set([...Object.values(BLACK_WHITE), ...Object.values(THREE_COLORS)].map((m) => m.glass)), ...OTHERS];
/** Which class to write for a display, for hints to people. */
const CLASS_FOR: Record<string, string> = { '200x200': 'GxEPD2_154_D67', '250x122': 'GxEPD2_213_GDEY0213B74', '296x128': 'GxEPD2_290_T94_V2' };

/** The pins of a panel, as `GxEPD2_213_BN(CS, DC, RST, BUSY)` names them. */
interface Panel {
  cs: number;
  dc: number;
  rst: number;
  busy: number;
  name: string;
  model: Model;
}
type Box = readonly [x: number, y: number, w: number, h: number];

/** Electronic paper. The program draws into a memory of the board, and a refresh brings it to the paper. */
export class Epd extends Gfx {
  readonly panel: Panel;
  /** Whether the picture was ever shown. */
  readonly draft = new Draft('display.display()');
  private cable: Cable;
  /** Bytes in a line. */
  private readonly row: number;
  /** One bit for each dot: a 1 is white. In the second list a 1 is red. */
  private readonly ink: Uint8Array;
  private readonly red: Uint8Array | undefined;
  /** The window for a partial refresh. */
  private box: Box;
  private partial = false;
  /** Left and right change places, as for paper that is seen from behind. */
  mirrored = false;
  private resetFor = 10;
  /** Only the reset pin wakes the chip. */
  private asleep = true;
  /** The memories of the chip were never filled, and the paper was never refreshed as a whole. */
  private unfilled = true;
  private unknown = true;
  private powered = false;
  /** What the program has to write in setup. */
  private readonly call: string;
  private readonly black: string;

  constructor(panel: Panel, way: ConstructorParameters<typeof Cable>[0] = SPI_OBJECT, words: readonly [string, string] = ['display.init();', 'GxEPD_BLACK']) {
    const { model } = panel;
    super(model.seen, model.tall);
    this.panel = panel;
    [this.call, this.black] = words;
    this.color = this.ground = UNSET;
    this.row = model.wide / 8;
    this.ink = new Uint8Array(this.row * model.tall).fill(255);
    if (model.red) this.red = new Uint8Array(this.ink.length);
    this.box = this.all;
    this.cable = new Cable(way, panel, 4e6);
  }

  private get all(): Box {
    return [0, 0, this.panel.model.wide, this.panel.model.tall];
  }

  protected dot(x: number, y: number, color: number): void {
    if (this.mirrored) {
      if (this.rotation & 1) y = this.tall - 1 - y;
      else x = this.wide - 1 - x;
    }
    const [left, top, w, h] = this.box;
    if (x < left || y < top || x >= left + w || y >= top + h) return;
    const [i, bit] = [y * this.row + (x >> 3), 0x80 >> (x & 7)];
    // Without red grains everything but black is white.
    const white = color !== 0;
    if (white) this.ink[i]! |= bit;
    else this.ink[i]! &= ~bit;
    if (!this.red) return;
    if (white && (color & 0xffff) !== 0xffff) this.red[i]! |= bit;
    else this.red[i]! &= ~bit;
  }

  override text(bytes: string): void {
    if (this.color === UNSET && bytes.trim()) this.m.world.note('epd color', `Yazılar beyaz olduğu için kâğıtta görünmüyor. Yazdırmadan önce display.setTextColor(${this.black}); yaz.`, `The letters are white, so they cannot be seen on the paper. Write display.setTextColor(${this.black}); before you print.`);
    super.text(bytes);
  }

  ready(m: Machine): boolean {
    if (this.cable.begun) return true;
    m.world.note('epd begin', `Ekran çalışmıyor, çünkü setup içinde ${this.call} yok.`, `The display does not work because ${this.call} is missing in setup.`);
    return false;
  }

  /** Clears the picture that is drawn next. */
  clear(m: Machine, color: number): void {
    const dark = color === 0;
    this.ink.fill(dark ? 0 : 255);
    this.red?.fill(!dark && (color & 0xffff) !== 0xffff ? 255 : 0);
    takes(m, this.ink.length * 0.4, this.ink.length * 0.01);
  }

  /** `display.epd2.selectSPI(hspi, SPISettings(…))`: other pins than the usual ones for the data. */
  way(spi: Spi, hertz: number): void {
    this.cable = new Cable(spi, this.panel, hertz);
  }

  init(m: Machine, first: boolean, reset: number): void {
    this.cable.begin(m);
    this.resetFor = reset;
    this.asleep = true;
    this.powered = false;
    this.unfilled = this.unknown = first;
    this.wake(m);
    this.check(m);
  }

  /** Looks for wires on other pins than in the program, and for the class of another panel. */
  private check(m: Machine): void {
    const { busy, name, model } = this.panel;
    const paper = this.cable.screens(m).find((s) => s instanceof Paper || s instanceof Sheet);
    this.cable.check(m, paper?.site.item.works?.as ?? model.chip);
    if (!paper) return;
    const { tr, en } = titleOf(paper.site.item);
    const seen = paper.picture()!;
    if (seen.width !== model.tall || seen.height !== model.seen) {
      const right = CLASS_FOR[`${seen.width}x${seen.height}`];
      m.world.note('epd size', `${tr}: ${seen.width} x ${seen.height} noktası var, ama programdaki ${name} başka bir ekran içindir.${right ? ` ${right} yaz.` : ''}`, `${en}: it has ${seen.width} x ${seen.height} dots, but ${name} in the program is for another display.${right ? ` Write ${right}.` : ''}`);
    }
    else if (model.red && !(paper instanceof RedSheet)) {
      const right = CLASS_FOR[`${seen.width}x${seen.height}`];
      m.world.note('epd red', `${tr}: bu ekranda yalnız siyah ve beyaz var, kırmızı görünmez. Kütüphane olarak GxEPD2_BW.h, sınıf olarak ${right} yaz.`, `${en}: this display has only black and white, red cannot be seen. Use the library GxEPD2_BW.h and the class ${right}.`);
    }
    if (model.left) m.world.note('epd left', `${tr}: ${name} daha eski bir ekran içindir. Resim 8 nokta kayar, bir kenarda da karışık noktalar kalır. ThinkInk_213_Mono_GDEY0213B74 yaz.`, `${en}: ${name} is for an older display. The picture is shifted by 8 dots, and random dots stay at one edge. Write ThinkInk_213_Mono_GDEY0213B74.`);
    if (busy < 0 || this.paper(m)) return;
    const pin = m.world.chip.pins.get(busy)?.id ?? String(busy);
    const wired = [...m.world.chip.pins].find(([n]) => this.paper(m, n))?.[1].id;
    if (wired) m.world.note('epd busy', `${tr}: BUSY ucu ${wired} pinine bağlı, program ise ${pin} pinini kullanıyor. Program resmin bitmesini bekleyemez.`, `${en}: its BUSY is connected to ${wired}, but the program uses pin ${pin}. The program cannot wait until the picture is done.`);
    else m.world.note('epd busy', `${tr}: BUSY ucu kartın ${pin} pinine bağlı değil. Program resmin bitmesini bekleyemez, sonraki komutlar kaybolur.`, `${en}: its BUSY is not connected to pin ${pin} of the board. The program cannot wait until the picture is done, so the next commands get lost.`);
  }

  /** The display whose busy pin hangs on this pin of the board. */
  private paper(m: Machine, n = this.panel.busy): Paper | Sheet | undefined {
    for (const { device, pin } of m.world.bus.at(n)) if ((device instanceof Paper || device instanceof Sheet) && jobOf(device.site.item.works!, 'busy')[0] === pin) return device;
    return undefined;
  }

  private order(m: Machine, command: number, ...data: number[]): void {
    this.cable.order(m, command, data);
  }

  /** After switching on, and after the deep sleep. */
  private wake(m: Machine): void {
    if (!this.asleep) return;
    const last = this.panel.model.tall - 1;
    this.cable.reset(m, 0, this.resetFor, 10);
    this.order(m, 0x12);
    m.time += 10_000;
    this.order(m, 0x01, last & 255, last >> 8, 0);
    this.order(m, 0x3c, 0x05);
    this.order(m, 0x18, 0x80);
    this.asleep = false;
  }

  /** Writes a part of a picture into the memories of the chip. */
  private send(m: Machine, memories: readonly number[], [x, y, w, h]: Box, bytes: (i: number) => number): void {
    const [from, to] = [x >> 3, (x + w - 1) >> 3];
    const left = this.panel.model.left ?? 0;
    if (w <= 0 || h <= 0) return;
    const list = new Uint8Array((to - from + 1) * h);
    let n = 0;
    for (let j = y; j < y + h; j++) for (let i = from; i <= to; i++) list[n++] = bytes(j * this.row + i);
    for (const memory of memories) {
      this.order(m, 0x11, 3);
      this.order(m, 0x44, from + left, to + left);
      this.order(m, 0x45, y & 255, y >> 8, (y + h - 1) & 255, (y + h - 1) >> 8);
      this.order(m, 0x4e, from + left);
      this.order(m, 0x4f, y & 255, y >> 8);
      this.cable.order(m, memory, list);
    }
  }

  /** The new picture goes to 0x24. The other memory holds the one before, or what is red. */
  private put(m: Machine, box: Box, both: boolean): void {
    this.send(m, both && !this.red ? [0x26, 0x24] : [0x24], box, (i) => this.ink[i]!);
    if (this.red) this.send(m, [0x26], box, (i) => this.red![i]!);
  }

  /** Has the chip do something that lasts, and goes on with `then` when it is done. */
  private lasting(m: Machine, guess: number, sequence: number, then?: () => void): void {
    this.order(m, 0x22, sequence);
    this.order(m, 0x20);
    const { busy } = this.panel;
    // Without a wire at the busy pin the library reads a 0 and goes on at once.
    const paper = busy < 0 ? undefined : this.paper(m);
    const left = busy < 0 ? guess / 1000 : paper ? paper.ready - paper.site.now() : 0;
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

  /** Gets the chip ready for a picture. After switching on its memories hold noise. */
  private prepare(m: Machine, value = 255): boolean {
    if (!this.ready(m)) return false;
    this.wake(m);
    if (this.unfilled) {
      this.unfilled = false;
      this.send(m, [0x26], this.all, () => (this.red ? 0 : value));
      this.send(m, [0x24], this.all, () => value);
    }
    return true;
  }

  /** Brings what was drawn to the paper. */
  show(m: Machine, part: boolean, box = this.box): void {
    this.draft.done();
    if (!this.prepare(m)) return;
    // The first picture after switching on is always a whole one, because the old one is not known. Red has no other kind.
    const whole = !part || this.unknown || !!this.red;
    this.put(m, box, !part);
    this.unknown = false;
    const { full, part: short } = this.panel.model;
    this.lasting(m, whole ? full : short, whole ? 0xf7 : 0xfc, () => {
      // The chip compares the next partial picture with this one.
      if (!this.red) this.put(m, box, true);
      this.powered = !whole;
      if (!part) this.off(m);
    });
  }

  full(m: Machine, part: boolean): void {
    this.show(m, part, this.all);
  }

  off(m: Machine): void {
    if (!this.powered) return;
    this.powered = false;
    this.lasting(m, 150, 0x83);
  }

  /** Lets the chip sleep. It then needs almost no current, and only a reset wakes it. */
  sleep(m: Machine): void {
    if (!this.ready(m)) return;
    this.off(m);
    if (this.panel.rst < 0) return;
    this.order(m, 0x10, 1);
    this.asleep = true;
  }

  /** Makes the paper empty at once. */
  wipe(m: Machine, value: number): void {
    if (!this.ready(m)) return;
    this.wake(m);
    this.unfilled = this.unknown = false;
    this.send(m, [0x26], this.all, () => (this.red ? 0 : value));
    this.send(m, [0x24], this.all, () => value);
    this.lasting(m, this.panel.model.full, 0xf7, () => void (this.powered = false));
  }

  /** Fills the memory of the chip. The paper stays as it is until the next refresh. */
  blank(m: Machine, value: number, again = false): void {
    if (this.prepare(m, value)) this.send(m, again && !this.red ? [0x26, 0x24] : [0x24], this.all, () => value);
  }

  /** Shows what is in the memory of the chip. */
  refresh(m: Machine, part: boolean): void {
    if (!this.prepare(m)) return;
    const whole = !part || this.unknown || !!this.red;
    this.unknown = false;
    const { full, part: short } = this.panel.model;
    this.lasting(m, whole ? full : short, whole ? 0xf7 : 0xfc, () => void (this.powered = !whole));
  }

  /**
   * A picture from a list goes into the memory of the chip, past the one of the board. It lies as the memory does:
   * setRotation does not turn it, and its left side goes to a whole byte. `from`: the corner of the piece, for a list that holds more.
   * `then`: the paper shows it at once. `again`: it is also the old picture for the next partial refresh.
   */
  image(m: Machine, [black, red]: readonly [Ref, Ref?], [x, y, w, h]: Box, invert: boolean, flip: boolean, then: boolean, again: boolean, [px, py, wide, high]: Box = [0, 0, w, h]): void {
    if (!this.prepare(m)) return;
    const row = (wide + 7) >> 3;
    const { wide: across, tall } = this.panel.model;
    const [left, right] = [Math.floor(x / 8), Math.floor(x / 8) + ((w + 7) >> 3)];
    const [a, b, c, d] = [Math.max(0, left), Math.max(0, y), Math.min(across / 8, right), Math.min(tall, y + h)];
    if (c <= a || d <= b) return;
    const box: Box = [a * 8, b, (c - a) * 8, d - b];
    const from = (list: Ref) => (i: number) => {
      const line = Math.floor(i / this.row) - y + py;
      const byte = this.byte(list, (flip ? high - 1 - line : line) * row + (i % this.row) - left + (px >> 3)) & 255;
      return invert ? byte ^ 255 : byte;
    };
    const put = (memories: readonly number[]) => {
      this.send(m, memories, box, from(black));
      // In the list for red a 0 is red.
      if (this.red) this.send(m, [0x26], box, red ? (i) => from(red)(i) ^ 255 : () => 0);
    };
    put(again && !this.red ? [0x26, 0x24] : [0x24]);
    if (!then) return;
    const whole = this.unknown || !!this.red;
    this.unknown = false;
    this.lasting(m, whole ? this.panel.model.full : this.panel.model.part, whole ? 0xf7 : 0xfc, () => {
      if (!this.red) put([0x26, 0x24]);
      this.powered = !whole;
    });
  }

  whole(): void {
    this.partial = false;
    this.box = this.all;
  }

  /** `part`: only this area is drawn and refreshed. Its sides go to the next whole byte. */
  part(x: number, y: number, w: number, h: number): void {
    this.partial = true;
    const [wide, tall] = [this.width, this.height];
    [x, y] = [Math.min(Math.max(0, x), wide), Math.min(Math.max(0, y), tall)];
    [w, h] = [Math.min(w, wide - x), Math.min(h, tall - y)];
    // The memory does not know that the picture is turned.
    const { wide: across, tall: along } = this;
    if (this.rotation === 1) [x, y, w, h] = [across - y - h, x, h, w];
    else if (this.rotation === 2) [x, y] = [across - x - w, along - y - h];
    else if (this.rotation === 3) [x, y, w, h] = [y, along - x - w, h, w];
    const end = Math.min(this.panel.model.wide, Math.ceil((x + w) / 8) * 8);
    x -= x % 8;
    this.box = [x, y, Math.max(0, end - x), h];
  }

  /** One round of `do { ... } while (display.nextPage());`: the whole picture fits, so it is always the last one. */
  next(m: Machine): void {
    this.show(m, this.partial);
  }

  /** The same round, but the picture only goes to the memory of the old one. Then the next partial refresh compares with it. */
  previous(m: Machine): void {
    if (!this.red && this.prepare(m)) this.send(m, [0x26], this.box, (i) => this.ink[i]!);
  }

  bits(x: number, y: number, list: Ref, w: number, h: number, color: number): void {
    // Here a 0 in the picture gets the color, as programs for making such pictures give them.
    const row = Math.ceil(w / 8);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (!((this.byte(list, j * row + (i >> 3)) >> (7 - (i & 7))) & 1)) this.pixel(x + i, y + j, color);
  }
}

type Place = [x: number, y: number, w: number, h: number];
type Ways = [invert?: number, flip?: number];
/** `writeImage` only fills the memory of the chip, `drawImage` shows the picture too. Each has a form for a piece of a bigger picture and one with a list for red. */
const images = (name: string, then: boolean, end = ''): Functions => {
  const again = end !== '';
  const place = 'int16_t x, int16_t y, int16_t w, int16_t h';
  const ways = 'bool invert = false, bool mirror_y = false, bool pgm = false';
  return {
    [`void ${name}${end}(const uint8_t* bitmap, ${place}, ${ways})`]: (...[m, d, r, x, y, w, h, invert, flip]: [Machine, Epd, Ref, ...Place, ...Ways]) => d.image(m, [r], [x, y, w, h], !!invert, !!flip, then, again),
    [`void ${name}${end}(const uint8_t* black, const uint8_t* color, ${place}, ${ways})`]: (...[m, d, r, red, x, y, w, h, invert, flip]: [Machine, Epd, Ref, Ref, ...Place, ...Ways]) => d.image(m, [r, red], [x, y, w, h], !!invert, !!flip, then, again),
    [`void ${name}Part${end}(const uint8_t* bitmap, int16_t x_part, int16_t y_part, int16_t w_bitmap, int16_t h_bitmap, ${place}, ${ways})`]: (...[m, d, r, px, py, wide, high, x, y, w, h, invert, flip]: [Machine, Epd, Ref, ...Place, ...Place, ...Ways]) =>
      d.image(m, [r], [x, y, Math.min(w, wide - px), Math.min(h, high - py)], !!invert, !!flip, then, again, [px, py, wide, high]),
  };
};

/** Orders to the chip itself. They also exist as `display.epd2.refresh();`. */
const work: Functions = {
  'void writeScreenBuffer(uint8_t value = 0xFF)': (m: Machine, d: Epd, v: number) => d.blank(m, v),
  'void refresh(bool partial = false)': (m: Machine, d: Epd, part: number) => d.refresh(m, !!part),
  // The chip always looks at all of its memory, and dots that did not change stay as they are.
  'void refresh(int16_t x, int16_t y, int16_t w, int16_t h)': (m: Machine, d: Epd) => d.refresh(m, true),
  'void clearScreen(uint8_t value = 0xFF)': (m: Machine, d: Epd, v: number) => d.wipe(m, v),
  'void powerOff()': (m: Machine, d: Epd) => d.off(m),
  'void hibernate()': (m: Machine, d: Epd) => d.sleep(m),
};

const sheets = drafts((d: Epd) => d.draft, drawing);

const methods: Functions = {
  ...sheets,
  ...images('writeImage', false),
  ...images('drawImage', true),
  ...work,
  'bool mirror(bool on)': (_m: Machine, d: Epd, on: number) => {
    const before = d.mirrored;
    d.mirrored = !!on;
    return Number(before);
  },
  'void drawPaged(function draw, const void* pv)': (m: Machine, d: Epd, draw: unknown, pv: unknown) => {
    d.clear(m, 0xffff);
    // The function of the program runs after this one, and the picture is shown when it is done.
    if (draw instanceof FnRef) m.call(new FnRef(m.code.functions.findIndex((f) => f.name === 'epd_paged_')), new Ref([d], 0), draw, pv);
  },
  'void init(uint32_t baud = 0)': (m: Machine, d: Epd) => d.init(m, true, 10),
  'void init(uint32_t baud, bool initial, uint16_t reset = 10, bool pulldown = false)': (m: Machine, d: Epd, _baud: number, first: number, reset: number) => d.init(m, !!first, reset),
  'void init(uint32_t baud, bool initial, uint16_t reset, bool pulldown, SPIClass spi, SPISettings settings)': (m: Machine, d: Epd, _baud: number, first: number, reset: number, _pull: number, spi: Spi, { hertz }: { hertz: number }) => {
    d.way(spi, hertz);
    d.init(m, !!first, reset);
  },
  'void setFullWindow()': (_m: Machine, d: Epd) => d.whole(),
  'void setPartialWindow(uint16_t x, uint16_t y, uint16_t w, uint16_t h)': (_m: Machine, d: Epd, x: number, y: number, w: number, h: number) => d.part(x, y, w, h),
  'void firstPage()': (m: Machine, d: Epd) => d.clear(m, 0xffff),
  'bool nextPage()': (m: Machine, d: Epd) => {
    d.next(m);
    // The waiting gives a value here: there is no further page.
    if (m.wait) m.wait.silent = false;
    return 0;
  },
  'bool nextPageToPrevious()': (m: Machine, d: Epd) => (d.previous(m), 0),
  'uint16_t pages()': () => 1,
  'uint16_t pageHeight()': (_m: Machine, d: Epd) => d.tall,
  'void fillScreen(uint16_t color)': (m: Machine, d: Epd, color: number) => d.clear(m, color),
  'void display(bool partial = false)': (m: Machine, d: Epd, part: number) => d.full(m, !!part),
  'void displayWindow(int16_t x, int16_t y, int16_t w, int16_t h)': (m: Machine, d: Epd, x: number, y: number, w: number, h: number) => {
    d.part(x, y, w, h);
    d.show(m, true);
    d.whole();
  },
  'void drawInvertedBitmap(int16_t x, int16_t y, const uint8_t* bitmap, int16_t w, int16_t h, uint16_t color)': (m: Machine, d: Epd, x: number, y: number, r: Ref, w: number, h: number, c: number) => d.draw(m, () => d.bits(x, y, r, w, h, c)),
  'void end()': () => 0,
};

/** What programs ask about the panel itself, as `display.epd2.hasColor`. */
const PANEL: LibClass = {
  make: {},
  methods: {
    ...images('writeImage', false),
    ...images('drawImage', true),
    ...work,
    // For the next partial refresh: the memory of the old picture gets the same.
    ...images('writeImage', false, 'Again'),
    'void writeScreenBufferAgain(uint8_t value = 0xFF)': (m: Machine, d: Epd, v: number) => d.blank(m, v, true),
    // Only panels of other sizes do something here.
    'void enableRead(int16_t sck, int16_t mosi)': () => 0,
    'void drawNativeColors()': () => 0,
    'void selectSPI(SPIClass spi, SPISettings settings)': (_m: Machine, d: Epd, spi: Spi, { hertz }: { hertz: number }) => d.way(spi, hertz),
  },
  fields: {
    'int panel': (d: Epd) => GLASSES.indexOf(d.panel.model.glass),
    'uint16_t WIDTH': (d: Epd) => d.panel.model.wide,
    'uint16_t HEIGHT': (d: Epd) => d.panel.model.tall,
    'bool hasColor': (d: Epd) => (d.panel.model.red ? 1 : 0),
    'bool hasPartialUpdate': () => 1,
    'bool hasFastPartialUpdate': (d: Epd) => (d.panel.model.red ? 0 : 1),
  },
};

/** A class for each panel, and the display class that takes any of them. */
const family = (display: string, models: Record<string, Model>): Record<string, LibClass> => ({
  ...Object.fromEntries(Object.entries(models).map(([name, model]) => [name, { make: { '(int16_t cs, int16_t dc, int16_t rst, int16_t busy)': (_m: Machine, cs: number, dc: number, rst: number, busy: number): Panel => ({ cs, dc, rst, busy, name, model }) }, methods: {} }])),
  [display]: { make: Object.fromEntries(Object.keys(models).map((name) => [`(${name} panel)`, (_m: Machine, panel: Panel) => new Epd(panel)])), methods, fields: { 'GxEPD2_EPD epd2': (d: Epd) => d } },
  GxEPD2_EPD: PANEL,
  EpdPage_: { make: {}, methods: { 'void show_()': (m: Machine, d: Epd) => d.next(m) } },
});
/** Draws with a function of the program, and then shows the picture. */
const code = `class GxEPD2 { public: enum Panel { ${GLASSES.join(', ')} }; };
` + 'void epd_paged_(EpdPage_* page, void (*draw)(const void*), const void* pv) { draw(pv); page->show_(); }';

const constants: NonNullable<Library['constants']> = { GxEPD_BLACK: ['uint16_t', 0x0000], GxEPD_WHITE: ['uint16_t', 0xffff], GxEPD_DARKGREY: ['uint16_t', 0x7bef], GxEPD_LIGHTGREY: ['uint16_t', 0xc618], GxEPD_RED: ['uint16_t', 0xf800], GxEPD_YELLOW: ['uint16_t', 0xffe0], GxEPD_COLORED: ['uint16_t', 0xf800], GxEPD_BLUE: ['uint16_t', 0x001f], GxEPD_GREEN: ['uint16_t', 0x07e0], GxEPD_ORANGE: ['uint16_t', 0xfc00] };

/** GxEPD2_BW.h with the panels of 1.54, 2.13 and 2.9 inches. */
export const GXEPD2: Library = { classes: family('GxEPD2_BW', BLACK_WHITE), constants, code, needs: ['Adafruit_GFX.h', 'SPI.h'] };
/** GxEPD2_3C.h with the panels of 2.13 and 2.9 inches that also have red. */
export const GXEPD2_3C: Library = { classes: family('GxEPD2_3C', THREE_COLORS), constants, code, needs: ['Adafruit_GFX.h', 'SPI.h'] };

const EPD_WORDS = ['display.begin();', 'EPD_BLACK'] as const;
/** The library of Adafruit begins with the picture lying on its long side, and its colors are numbers from 0. */
class Ink extends Epd {
  constructor(panel: Panel, way: ConstructorParameters<typeof Cable>[0]) {
    super(panel, way, EPD_WORDS);
    this.rotation = 3;
  }

  /** Without gray and red all of the darker colors are black. */
  static ink(color: number): number {
    return color >= 1 && color <= 4 ? 0 : 0xffff;
  }

  protected override dot(x: number, y: number, color: number): void {
    super.dot(x, y, Ink.ink(color));
  }
}
const ink = (name: string, model: Model): LibClass => ({
  make: {
    '(int16_t dc, int16_t rst, int16_t cs, int16_t sram, int16_t busy = -1)': (_m: Machine, dc: number, rst: number, cs: number, _sram: number, busy: number) => new Ink({ cs, dc, rst, busy, name, model }, SPI_OBJECT),
    '(int16_t dc, int16_t rst, int16_t cs, int16_t sram, int16_t busy, SPIClass* spi)': (_m: Machine, dc: number, rst: number, cs: number, _sram: number, busy: number, spi: Ref) => new Ink({ cs, dc, rst, busy, name, model }, spi.at[spi.i] as Spi),
    '(int16_t mosi, int16_t sclk, int16_t dc, int16_t rst, int16_t cs, int16_t sram, int16_t miso, int16_t busy = -1)': (_m: Machine, out: number, clock: number, dc: number, rst: number, cs: number, _sram: number, _miso: number, busy: number) => new Ink({ cs, dc, rst, busy, name, model }, { clock, out }),
  },
  methods: {
    ...sheets,
    'void begin(int mode = 0)': (m: Machine, d: Epd) => d.init(m, true, 10),
    'void setRotation(uint8_t rotation)': (_m: Machine, d: Epd, r: number) => void (d.rotation = (r + 3) & 3),
    'uint8_t getRotation()': (_m: Machine, d: Epd) => (d.rotation + 1) & 3,
    'void clearBuffer()': (m: Machine, d: Epd) => d.clear(m, 0xffff),
    'void clearDisplay()': (m: Machine, d: Epd) => {
      d.clear(m, 0xffff);
      d.full(m, false);
    },
    'void fillScreen(uint16_t color)': (m: Machine, d: Epd, color: number) => d.clear(m, Ink.ink(color)),
    'void display(bool sleep = false)': (m: Machine, d: Epd) => d.full(m, false),
    'void powerDown()': (m: Machine, d: Epd) => d.sleep(m),
    'int getMode()': () => 0,
  },
});
const SMALL = BLACK_WHITE.GxEPD2_213_BN!;
/** The panels before the present one, whose glass begins 8 dots further right in the memory. */
const OLDER = ['ThinkInk_213_Mono_BN', 'ThinkInk_213_Mono_B74'].map((name) => [name, ink(name, { ...SMALL, left: 1 })] as const);

/** Adafruit_ThinkInk.h with the black and white panels of 2.13 inches. The picture stays in the memory of the board, not in the extra memory chip. */
export const THINKINK: Library = {
  classes: { ThinkInk_213_Mono_GDEY0213B74: ink('ThinkInk_213_Mono_GDEY0213B74', SMALL), ...Object.fromEntries(OLDER) },
  code: 'typedef int thinkinkmode_t;',
  constants: { EPD_WHITE: 0, EPD_BLACK: 1, EPD_RED: 2, EPD_GRAY: 3, EPD_DARK: 4, EPD_LIGHT: 5, THINKINK_MONO: 0, THINKINK_TRICOLOR: 1, THINKINK_GRAYSCALE4: 2 },
  needs: ['Adafruit_GFX.h', 'SPI.h'],
};
