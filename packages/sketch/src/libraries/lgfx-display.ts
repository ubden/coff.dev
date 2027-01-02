import { pulse, takes } from '../core.ts';
import { Panel } from '../devices/tft-panel.ts';
import { Ref, type Machine } from '../machine.ts';
import { isNum, type Type } from '../types.ts';
import { CHIPS, knownBoard, type Known, type Plan } from './lgfx-plan.ts';
import { colorOf, from332, Sheet } from './lgfx-sheet.ts';
import { Finger } from './lgfx-touch.ts';
import { WideCable } from './panels-display.ts';
import { Spi } from './spi.ts';
import { Cable } from './tft-cable.ts';
import { color565 } from './tft-color.ts';
import { EightCable } from './tft-eight.ts';
import { eightOf } from './tft-where.ts';

/** Bits of the command 0x36. */
const MY = 0x80;
const MX = 0x40;
const MV = 0x20;
const BGR = 0x08;
/** For each direction of the library. The last four show the picture as in a mirror. */
const WALKS = [0, MV | MX, MX | MY, MV | MY, MY, MV, MX, MV | MX | MY];
const MIRRORED = 0b10010110;

/** A display that a library from the family of LovyanGFX drives. */
export class Screen extends Sheet {
  cable: Cable | undefined;
  /** What the program says about its display. Without it the library looks which board this is. */
  said: ((m: Machine) => Plan | undefined) | undefined;
  /** Also finds boards that are not from M5Stack. */
  readonly all: boolean;
  /** For M5Unified: it also runs on boards without a display, and only a program that draws gets to hear about it. */
  silent = false;
  here: Known | undefined;
  plan: Plan | undefined;
  /** How bright the light behind the glass is, 0 to 255. */
  bright = 127;
  upside = false;
  depth = 16;
  private finger: Finger | undefined;
  private tried = false;
  private size: readonly [number, number] = [0, 0];
  private start: readonly [number, number] = [0, 0];

  constructor(all = true) {
    super(0, 0);
    this.all = all;
  }

  override get width(): number {
    return this.size[0];
  }
  override get height(): number {
    return this.size[1];
  }

  begin(m: Machine): number {
    this.tried = true;
    this.finger = undefined;
    this.here = this.said ? undefined : knownBoard(m, this.all);
    const plan = (this.plan = this.said ? this.said(m) : this.here?.plan);
    if (!plan) {
      if (!this.said && !this.silent) this.lost(m);
      return 0;
    }
    const { steps, wide } = CHIPS[plan.chip]!;
    let cable: Cable;
    if (plan.eight) cable = new EightCable(plan.eight, plan.hertz);
    else {
      const spi = new Spi();
      spi.begin(m, plan.spi);
      cable = new (wide ? WideCable : Cable)(spi, plan.pins, plan.hertz);
    }
    this.cable = cable;
    cable.begin(m);
    cable.reset(m, 0, 8, 64);
    if (plan.pins.rst < 0) {
      cable.order(m, 0x01);
      m.time += 120_000;
    }
    for (const [command, ...data] of steps) cable.order(m, command!, data);
    cable.order(m, 0x11);
    m.time += 130_000;
    cable.order(m, 0x3a, [wide ? 0x66 : 0x55]);
    this.flip(m, false);
    this.turn(m, plan.rotation ?? this.rotation);
    this.clip = undefined;
    this.draw(m, () => this.rect(0, 0, this.width, this.height, this.base));
    cable.order(m, 0x29);
    this.spot ??= [this.width >> 1, this.height >> 1];
    this.shine(m, this.bright);
    cable.check(m, plan.chip === 'st7789' && plan.eight ? 'st7789' : plan.chip);
    return 1;
  }

  /** Nobody said which display it is, and this is none of the boards that the library knows. */
  private lost(m: Machine): void {
    if (this.silent) return m.world.note('lgfx none', 'Bu kartta ekran yok, bu yüzden M5.Display bir şey göstermez.', 'This board has no display, so M5.Display shows nothing.');
    if (eightOf(m)) return m.world.note('lgfx none', 'Kütüphane bu kartın ekranını kendi bulamaz. Programda ekranı tarif et: lgfx::LGFX_Device üzerine kurulu bir LGFX sınıfı yaz, içinde Panel_ST7789 ve Bus_Parallel8 olsun. Örneklerde T-Display-S3 için hazırı var. TFT_eSPI ya da Arduino_GFX_Library de olur.', 'The library cannot find the display of this board by itself. Describe it in the program: write a class LGFX that is built on lgfx::LGFX_Device, with Panel_ST7789 and Bus_Parallel8 in it. Among the examples there is one for the T-Display-S3. TFT_eSPI or Arduino_GFX_Library work too.');
    m.world.note('lgfx none', this.all ? 'Kütüphane bu kartta tanıdığı bir ekran bulamadı. Ekranı programda tarif et: lgfx::LGFX_Device üzerine kurulu bir LGFX sınıfı yaz.' : 'M5GFX bu kartta bir M5Stack ekranı bulamadı, bu yüzden hiçbir şey çizilmez. Ekranı olan bir M5Stack kartı seç ya da bu ekran için TFT_eSPI gibi başka bir kütüphane kullan.', this.all ? 'The library found no display that it knows on this board. Describe the display in the program: write a class LGFX that is built on lgfx::LGFX_Device.' : 'M5GFX found no display of M5Stack on this board, so nothing is drawn. Choose a board of M5Stack that has one, or use another library for this display, such as TFT_eSPI.');
  }

  ready(m: Machine): Cable | undefined {
    if (!this.cable && !this.tried) m.world.note('lgfx begin', 'Ekran çalışmıyor, çünkü başlatılmadı: setup içine M5.begin(); ya da kendi ekranın için init(); yaz.', 'The display does not work because it was not started: write M5.begin(); in setup, or init(); for a display of your own.');
    if (!this.cable && this.silent) this.lost(m);
    return this.cable;
  }
  override draw(m: Machine, what: () => void): void {
    if (this.ready(m)) super.draw(m, what);
  }

  /** How the picture lies on the glass. */
  private get way(): number {
    const turned = this.plan?.turned ?? 0;
    return ((this.rotation + turned) & 3) | ((this.rotation & 4) ^ (turned & 4));
  }

  /** Where the finger is and how hard it presses: in dots of the picture, or as the chip measures it. */
  touch(m: Machine, dots: boolean): [number, number, number] | undefined {
    if (!this.ready(m)) return undefined;
    const { plan } = this;
    if (!plan?.touch) return void m.world.note('lgfx touch', plan && this.said ? 'Programda dokunma çipi tarif edilmemiş: LGFX sınıfına Touch_XPT2046 ekle ve setTouch ile ekrana ver.' : 'Bu kartın ekranı dokunmatik değil, bu yüzden dokunma hiç görülmez.', plan && this.said ? 'The program does not describe a touch chip: add Touch_XPT2046 to the class LGFX and give it to the display with setTouch.' : 'The display of this board cannot be touched, so a touch is never seen.');
    this.finger ??= new Finger(plan.touch);
    const at = this.finger.raw(m);
    return at && dots ? [...this.finger.dot(at[0], at[1], this.way, plan.glass, this.size), at[2]] : at;
  }

  /** Commands 0x21 and 0x20. */
  flip(m: Machine, on: boolean): void {
    this.upside = on;
    this.ready(m)?.order(m, on !== this.plan!.invert ? 0x21 : 0x20);
  }

  turn(m: Machine, rotation: number): void {
    const { plan, cable } = this;
    this.rotation = rotation & 7;
    if (!plan || !cable) return void this.ready(m);
    const { way } = this;
    const across = (two: readonly [number, number]): readonly [number, number] => (way & 1 ? [two[1], two[0]] : two);
    const [[ox, oy], [w, h], [mw, mh]] = [across(plan.offset), across(plan.glass), across(plan.memory)];
    this.size = [w, h];
    this.start = [way & 2 ? mw - w - ox : ox, (1 << way) & MIRRORED ? mh - h - oy : oy];
    cable.order(m, 0x36, [WALKS[way]! | (plan.rgb ? 0 : BGR)]);
    this.clip = undefined;
  }

  shine(m: Machine, bright: number): void {
    this.bright = bright;
    const { light } = this.plan ?? {};
    if (!light || light.pin < 0) return;
    const least = (light.least * 259) >> 8;
    const duty = bright ? (((bright * (257 - least) + least * 255 + 64) >> 7) / 512) : 0;
    pulse(m, light.pin, light.invert ? 1 - duty : duty, light.hertz);
  }

  window(m: Machine, x: number, y: number, w: number, h: number): void {
    const [left, top] = this.start;
    this.ready(m)?.area(m, x + left, y + top, x + left + w - 1, y + top + h - 1);
  }

  protected lay(x: number, y: number, w: number, h: number, color: number): void {
    this.window(this.m, x, y, w, h);
    this.cable?.flood(this.m, color, w * h);
  }
  protected place(x: number, y: number, w: number, h: number, colors: Uint16Array): void {
    this.window(this.m, x, y, w, h);
    this.cable?.pour(this.m, colors, w * h);
  }

  look(x: number, y: number): number {
    const { cable } = this;
    if (!cable) return 0;
    const [left, top] = this.start;
    this.m.time += 5;
    const [panel] = cable.screens(this.m);
    return panel instanceof Panel ? panel.read(x + left, y + top) : 0;
  }
  /** Reading goes at 16 MHz, with three bytes for each color. */
  override grab(x: number, y: number, w: number, h: number): Uint16Array {
    const { time } = this.m;
    const colors = super.grab(x, y, w, h);
    this.m.time = time + (w * h * 24) / 16;
    return colors;
  }
}

/** A picture in the memory of the board: LGFX_Sprite, or M5Canvas as M5GFX calls it. */
export class Picture extends Sheet {
  /** Where `pushSprite` puts it when the program names nothing. */
  readonly to: Sheet | undefined;
  bits = 16;
  private size: readonly [number, number] = [0, 0];
  private dots = new Uint16Array(0);
  private refused = false;
  /** Colors by their number. */
  palette: Uint16Array | undefined;

  constructor(to?: Sheet) {
    super(0, 0);
    this.to = to;
  }
  /** One that lies in a list of the program. */
  static of(colors: Uint16Array<ArrayBuffer>, w: number, h: number): Picture {
    const made = new Picture();
    [made.dots, made.size] = [colors, [w, h]];
    return made;
  }

  override get width(): number {
    return this.size[this.rotation & 1 ? 1 : 0];
  }
  override get height(): number {
    return this.size[this.rotation & 1 ? 0 : 1];
  }
  override get listed(): boolean {
    return this.palette !== undefined;
  }

  create(m: Machine, w: number, h: number): Ref | 0 {
    this.remove();
    if (w < 1 || h < 1) return 0;
    const bytes = Math.ceil((w * h * this.bits) / 8);
    this.refused = m.world.chip.model === 'esp32' && bytes > 110_000;
    if (this.refused) {
      // The free memory of a plain ESP32 lies in pieces. None of them is longer than about 110 kB.
      m.world.note('sprite room', `Bu resim için yer yok: ${w} x ${h} nokta ${bytes} bayt ister, ESP32'nin en büyük boş yeri yaklaşık 110 000 bayttır. Daha küçük yap ya da önce setColorDepth(8) yaz.`, `There is no room for this picture: ${w} x ${h} dots need ${bytes} bytes, and the longest free piece of an ESP32 has about 110,000. Make it smaller, or write setColorDepth(8) first.`);
      return 0;
    }
    this.size = [w, h];
    this.dots = new Uint16Array(w * h);
    if (this.bits < 8) this.gray();
    takes(m, bytes * 0.1, 5 + bytes * 0.005);
    this.spot = [this.width >> 1, this.height >> 1];
    this.clip = this.roll = undefined;
    return new Ref(this.dots as unknown as unknown[], 0);
  }

  remove(): void {
    this.size = [0, 0];
    this.dots = new Uint16Array(0);
  }

  /** A list of colors from black to white. */
  gray(): boolean {
    if (this.bits > 8) return false;
    const count = 1 << this.bits;
    this.palette = Uint16Array.from({ length: count }, (_, i) => {
      const v = Math.trunc((i * 255) / (count - 1));
      return color565(v, v, v);
    });
    return true;
  }

  depth(m: Machine, bits: number): Ref | 0 {
    this.bits = bits > 24 ? 32 : bits > 16 ? 24 : bits > 8 ? 16 : bits > 4 ? 8 : bits > 2 ? 4 : bits === 2 ? 2 : 1;
    this.palette = undefined;
    const [w, h] = this.size;
    return w ? this.create(m, w, h) : 0;
  }

  /** With few bits not every color can be kept. */
  private kept(c: number): number {
    const { bits, palette } = this;
    if (palette) return c & (palette.length - 1);
    return bits > 8 ? c : from332(((c >> 13) << 5) | (((c >> 8) & 7) << 2) | ((c >> 3) & 3));
  }

  /** The place of a dot in the list. The picture may have been turned. */
  private at(x: number, y: number): number {
    const [w, h] = this.size;
    const r = this.rotation & 3;
    return r === 0 ? y * w + x : r === 1 ? x * w + (w - 1 - y) : r === 2 ? (h - 1 - y) * w + (w - 1 - x) : (h - 1 - x) * w + y;
  }

  protected lay(x: number, y: number, w: number, h: number, color: number): void {
    const c = this.kept(color);
    if (!(this.rotation & 3)) for (let j = y; j < y + h; j++) this.dots.fill(c, j * this.width + x, j * this.width + x + w);
    else for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.dots[this.at(i, j)] = c;
    takes(this.m, w * h * 0.2, w * h * 0.005);
  }
  protected place(x: number, y: number, w: number, h: number, colors: Uint16Array): void {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.dots[this.at(x + i, y + j)] = this.kept(colors[j * w + i]!);
    takes(this.m, w * h * 0.4, w * h * 0.01);
  }

  look(x: number, y: number): number {
    return x < 0 || y < 0 || x >= this.width || y >= this.height ? 0 : this.dots[this.at(x, y)]!;
  }

  private made(m: Machine): boolean {
    if (!this.dots.length && !this.refused) m.world.note('sprite made', 'Bu resim henüz yok: önce createSprite(genişlik, yükseklik); yaz.', 'This picture does not exist yet: write createSprite(width, height); first.');
    return this.dots.length > 0;
  }
  private target(m: Machine, to: Sheet | undefined): Sheet | undefined {
    const sheet = to ?? this.to;
    if (!sheet) m.world.note('sprite to', 'Bu resmin nereye çizileceği belli değil. Onu ekranla birlikte kur, örneğin: M5Canvas canvas(&M5.Display);', 'It is not clear where this picture goes. Make it together with the display, such as: M5Canvas canvas(&M5.Display);');
    return sheet;
  }

  /** Its dots as colors of 16 bits. `clear`: the color or number that stays away. */
  private colored(clear: number | undefined): { colors: Uint16Array; clear: number | undefined } {
    const { palette, dots } = this;
    if (!palette) return { colors: dots, clear: clear === undefined ? undefined : this.kept(clear) };
    // A number that no color has stands for the clear places.
    const colors = Uint16Array.from(dots, (n) => palette[n] ?? 0);
    if (clear === undefined) return { colors, clear: undefined };
    let free = 0xf81f;
    while (palette.includes(free)) free--;
    dots.forEach((n, i) => n === clear && (colors[i] = free));
    return { colors, clear: free };
  }

  push(m: Machine, to: Sheet | undefined, x: number, y: number, clear?: number): void {
    const sheet = this.target(m, to);
    if (!sheet || !this.made(m)) return;
    const given = this.colored(clear);
    const [w, h] = this.size;
    sheet.draw(m, () => sheet.colors(x, y, new Ref(given.colors as unknown as unknown[], 0), w, h, false, given.clear));
  }

  /** The same, turned with the clock and made larger. `at`: where its point for turning goes. `smooth`: with soft dots. */
  turned(m: Machine, to: Sheet | undefined, at: readonly [number, number] | undefined, angle: number, zx: number, zy: number, clear: number | undefined): void {
    const sheet = this.target(m, to);
    if (!sheet || !this.made(m) || !zx || !zy) return;
    const [tx, ty] = at ?? sheet.spot ?? [sheet.width >> 1, sheet.height >> 1];
    const [cx, cy] = this.spot ?? [0, 0];
    const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
    this.mapped(m, sheet, [cos * zx, -sin * zy, tx - cx * cos * zx + cy * sin * zy, sin * zx, cos * zy, ty - cx * sin * zx - cy * cos * zy], clear);
  }

  /** `way`: how a place of the picture becomes one of the display, as `pushAffine` takes it. */
  mapped(m: Machine, sheet: Sheet, way: readonly number[], clear: number | undefined): void {
    const [a, b, c, d, e, f] = way as [number, number, number, number, number, number];
    const whole = a * e - b * d;
    if (!whole) return;
    const [w, h] = this.size;
    const given = this.colored(clear);
    const corners = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => [a * x! + b * y! + c, d * x! + e * y! + f] as const);
    const range = (i: 0 | 1, end: number) => [Math.max(0, Math.floor(Math.min(...corners.map((p) => p[i])) - 0.5)), Math.min(end, Math.ceil(Math.max(...corners.map((p) => p[i])) + 0.5))] as const;
    const [[left, right], [top, bottom]] = [range(0, sheet.width), range(1, sheet.height)];
    if (right <= left || bottom <= top) return;
    sheet.draw(m, () => {
      for (let y = top; y < bottom; y++) {
        let from = left;
        let line: number[] = [];
        const send = (next: number): void => {
          if (line.length) sheet.colors(from, y, new Ref(Uint16Array.from(line) as unknown as unknown[], 0), line.length, 1);
          [from, line] = [next, []];
        };
        for (let x = left; x < right; x++) {
          const [dx, dy] = [x - c, y - f];
          const [i, j] = [Math.round((e * dx - b * dy) / whole), Math.round((a * dy - d * dx) / whole)];
          const color = i < 0 || j < 0 || i >= w || j >= h ? undefined : given.colors[j * w + i]!;
          if (color === undefined || color === given.clear) send(x + 1);
          else line.push(color);
        }
        send(0);
      }
    });
  }
}

/** Colors for a list, from a list of the program. */
export const listedColors = (r: Ref, t: Type, count: number): number[] => {
  const to = t.k === 'ptr' && isNum(t.to) ? t.to : undefined;
  return Array.from({ length: count }, (_, i) => (to ? colorOf(Number(r.at[r.i + i] ?? 0), to) : 0));
};
