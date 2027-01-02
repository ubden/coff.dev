import { itemScreens, jobOf, titleOf } from '@coff/catalog';
import { decimals } from '../decimals.ts';
import { pulse, takes } from '../core.ts';
import { EightPanel } from '../devices/panels-eight.ts';
import { Panel } from '../devices/tft-panel.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { fontObjects, letterOf, lineOf, reach, READY } from './gfx-fonts.ts';
import { drawing } from './gfx.ts';
import { WideCable } from './panels-display.ts';
import { setupOf, type Setup } from './panels-espi.ts';
import { Spi } from './spi.ts';
import { Cable, type Pins } from './tft-cable.ts';
import { color565, ColorGfx } from './tft-color.ts';
import { EightCable } from './tft-eight.ts';
import { distance, glyph, hasFont, heightOf } from './tft-letters.ts';

/** This number in place of a color means: whatever is there already. */
export const UNDER = 0xffffff;

export const blend = (share: number, over: number, under: number): number => {
  const mix = (shift: number, mask: number) => Math.round(((under >> shift) & mask) + (((over >> shift) & mask) - ((under >> shift) & mask)) * share) << shift;
  return mix(11, 31) | mix(5, 63) | mix(0, 31);
};

/** Drawing and letters as TFT_eSPI does them, on a display or on a picture in the memory. */
export abstract class Paint extends ColorGfx {
  font = 1;
  datum = 0;
  padding = 0;
  /** `pushImage` turns the two bytes of each color round. */
  swaps = false;

  abstract look(x: number, y: number): number;

  /** A font that stands in place of the small one. */
  private get free(): Ref | undefined {
    return this.font === 1 ? this.face : undefined;
  }

  get tallness(): number {
    return (this.free ? lineOf(this.free) : heightOf(this.font).tall) * this.sizeX;
  }

  letterWide(c: number): number {
    return (hasFont(this.font) ? glyph(this.font, c).wide : 6) * this.sizeX;
  }

  span(words: string): number {
    const { free } = this;
    let sum = 0;
    for (let i = 0; i < words.length; i++) {
      const c = words.charCodeAt(i);
      const g = free && letterOf(free, c);
      // Behind the last letter there is nothing any more, but digits keep their place so that numbers do not jump.
      if (g) sum += (i < words.length - 1 || (c > 47 && c < 58) ? g.step : g.left + g.w) * this.sizeX;
      else if (!free) sum += this.letterWide(c);
    }
    return sum;
  }

  /** Draws a letter and gives its width. */
  put(x: number, y: number, c: number): number {
    const { color, ground, sizeX: size } = this;
    const wide = this.letterWide(c);
    if (!hasFont(this.font)) this.letter(x, y, c, color, ground, size, size);
    else {
      const g = glyph(this.font, c);
      if (ground !== color && wide) this.rect(x, y, wide, this.tallness, ground);
      for (const [i, j, n] of g.runs) this.rect(x + i * size, y + j * size, n * size, size, color);
    }
    return wide;
  }

  override text(bytes: string): void {
    if (this.free) return super.text(bytes);
    for (let i = 0; i < bytes.length; i++) {
      const c = bytes.charCodeAt(i);
      if (c === 13) continue;
      const wide = c === 10 ? 0 : this.letterWide(c);
      if (c === 10 || (this.wrap && this.x + wide > this.width)) [this.x, this.y] = [0, this.y + this.tallness];
      if (c !== 10) this.x += this.put(this.x, this.y, c);
    }
  }

  /** Draws words at a place that `datum` explains. Gives their width. */
  words(text: string, x: number, y: number, datum = this.datum): number {
    const wide = this.span(text);
    const { free } = this;
    if (free) return this.freeWords(free, text, x, y, datum, wide);
    const { base } = heightOf(this.font);
    const [column, line] = datum > 8 ? [datum - 9, 3] : [datum % 3, Math.trunc(datum / 3)];
    const left = x - (column === 1 ? wide >> 1 : column === 2 ? wide : 0);
    const top = y - [0, this.tallness >> 1, this.tallness, base * this.sizeX][line]!;
    let at = left;
    for (let i = 0; i < text.length; i++) at += this.put(at, top, text.charCodeAt(i));
    // Clears what a longer text left there before.
    const more = this.padding - wide;
    if (more > 0 && this.ground !== this.color) {
      const before = column === 0 ? 0 : column === 1 ? more >> 1 : more;
      if (before) this.rect(left - before, top, before, this.tallness, this.ground);
      if (more - before) this.rect(left + wide, top, more - before, this.tallness, this.ground);
    }
    return wide;
  }

  /** The same with a font whose letters stand on a line. */
  private freeWords(face: Ref, text: string, x: number, y: number, datum: number, wide: number): number {
    const { sizeX: size, color, ground } = this;
    const { up, down } = reach(face);
    const [column, line] = datum > 8 ? [datum - 9, 3] : [datum % 3, Math.trunc(datum / 3)];
    const left = x - (column === 1 ? wide >> 1 : column === 2 ? wide : 0);
    const foot = y + [up * size, up * size - ((up * size) >> 1), -down * size, 0][line]!;
    if (ground !== color) {
      const room = Math.max(wide, this.padding);
      this.rect(left - (column === 1 ? (room - wide) >> 1 : column === 2 ? room - wide : 0), foot - up * size, room, (up + down) * size, ground);
    }
    let at = left;
    for (let i = 0; i < text.length; i++) {
      this.faceLetter(face, at, foot, text.charCodeAt(i), color, size, size);
      at += (letterOf(face, text.charCodeAt(i))?.step ?? 0) * size;
    }
    return wide;
  }

  /** Runs `what` with another font. */
  with<T>(font: number, what: () => T): T {
    const before = this.font;
    this.font = font;
    const value = what();
    this.font = before;
    return value;
  }

  /** Fills a shape with soft edges. `far`: how far a point is outside of it, negative inside. */
  soft(box: readonly [x0: number, y0: number, x1: number, y1: number], far: (x: number, y: number) => number, color: number, ground: number): void {
    const [left, top] = [Math.max(0, Math.floor(box[0])), Math.max(0, Math.floor(box[1]))];
    const [right, bottom] = [Math.min(this.width - 1, Math.ceil(box[2])), Math.min(this.height - 1, Math.ceil(box[3]))];
    for (let y = top; y <= bottom; y++)
      for (let x = left; x <= right; x++) {
        const cover = 0.5 - far(x, y);
        if (cover <= 0) continue;
        if (cover < 1) this.pixel(x, y, blend(cover, color, ground === UNDER ? this.look(x, y) : ground));
        else {
          const from = x;
          while (x < right && 0.5 - far(x + 1, y) >= 1) x++;
          this.rect(from, y, x - from + 1, 1, color);
        }
      }
  }

  ellipse(x: number, y: number, rx: number, ry: number, color: number, full: boolean): void {
    if (rx < 1 || ry < 1) return;
    const half = (j: number) => Math.round(rx * Math.sqrt(Math.max(0, 1 - (j / ry) ** 2)));
    for (let j = -ry; j <= ry; j++) {
      const w = half(j);
      if (full) this.rect(x - w, y + j, 2 * w + 1, 1, color);
      else {
        // From the edge of this line to the edge of the next one further out.
        const out = Math.abs(j) === ry ? -1 : Math.min(w - 1, half(Math.abs(j) + 1));
        this.rect(x + out + 1, y + j, w - out, 1, color);
        this.rect(x - w, y + j, w - out, 1, color);
      }
    }
  }
}

/** Boards for whose own display a file lies ready in the folder User_Setups of the library. */
const OWN_FILE: Record<string, string> = { 'lilygo/t-display': 'Setup25_TTGO_T_Display.h', 'lilygo/t-display-s3': 'Setup206_LilyGo_T_Display_S3.h', 'waveshare/rp2040-lcd-0-96': 'Setup108_RP2040_ST7735.h' };

/** The display. Its pins are not in the program, so they are looked up on the wires. */
export class Tft extends Paint {
  cable: Cable | undefined;
  private readonly asked: readonly [number, number];
  private size: readonly [number, number];
  private kind = '';
  private plan: Setup = setupOf('', [0, 0]);
  private touchSelect = -1;
  /** The program called `init`. If there is no cable after it, a hint about the wires was given. */
  private tried = false;
  /** The point set with `setPivot`, around which sprites turn. */
  spot: readonly [number, number] | undefined;
  /** Numbers for `getTouch`: least and range of both directions, and how they lie. */
  touches = [300, 3600, 300, 3600, 3];
  measured = false;

  constructor(wide: number, tall: number) {
    super(wide || 240, tall || 320);
    this.asked = [wide, tall];
    this.size = [this.wide, this.tall];
  }

  override get width(): number {
    return this.size[this.rotation & 1]!;
  }
  override get height(): number {
    return this.size[1 - (this.rotation & 1)]!;
  }

  init(m: Machine): void {
    this.tried = true;
    this.cable = undefined;
    const { chip, bus } = m.world;
    // All pins of the board that lead to a pin of the first display.
    let panel: Panel | undefined;
    const found = new Map<string, number>();
    for (const n of chip.pins.keys())
      for (const { device, pin } of bus.at(n)) {
        if (!(device instanceof Panel) || (panel && device !== panel)) continue;
        panel = device;
        if (!found.has(pin)) found.set(pin, n);
      }
    if (!panel) return m.world.note('espi none', 'TFT_eSPI bağlı ve elektriği olan bir ekran bulamadı. Ekranın VCC, GND, SCK, MOSI, DC ve CS kablolarına bak.', 'TFT_eSPI found no display that is connected and has power. Look at the wires of VCC, GND, SCK, MOSI, DC and CS of the display.');
    const { item } = panel.site;
    const works = item.works!;
    this.kind = panel.kind;
    if (this.kind === 'gc9107') return m.world.note('espi chip', 'TFT_eSPI bu ekranın çipini, GC9107\'yi tanımaz. M5Unified ya da Arduino_GFX_Library ile dene.', 'TFT_eSPI does not know the chip of this display, the GC9107. Try it with M5Unified or Arduino_GFX_Library.');
    const at = (id: string | undefined) => (id === undefined ? -1 : (found.get(id) ?? -1));
    const job = (name: string) => at(jobOf(works, name)[0]);
    const [port, touch] = panel.ports;
    const eight = panel instanceof EightPanel;
    const sck = at(port?.clock);
    const mosi = at(port?.hears);
    const read = this.kind === 'ili9341' ? at(port?.speaks) : -1;
    const miso = read >= 0 ? read : at(touch?.speaks);
    const data = eight ? jobOf(works, 'data').map(at) : [];
    const pins = { cs: job('select'), dc: job('command'), rst: job('reset'), wr: job('write'), rd: job('read'), data };
    this.touchSelect = job('touchSelect');
    const light = job('light');
    const own = setupOf(this.kind, itemScreens(item)[0]!.pixels as [number, number], works.glass);
    this.size = this.asked[0] && this.asked[1] ? this.asked : own.size;
    this.plan = setupOf(this.kind, this.size, works.glass);
    const select = eight ? jobOf(works, 'select')[0] : port!.select;
    const wires: [number, string | undefined][] = eight ? [[pins.wr, jobOf(works, 'write')[0]], ...data.map((n, i): [number, string] => [n, jobOf(works, 'data')[i]!])] : [[sck, port!.clock], [mosi, port!.hears]];
    const missing = [...wires, [pins.dc, jobOf(works, 'command')[0]] as const, ...(select === undefined ? [] : [[pins.cs, select] as const])].filter(([n]) => n < 0);
    if (missing.length) {
      const names = missing.map(([, id]) => id).join(', ');
      return m.world.note('espi open', `Ekranın şu uçları kartın pinlerine bağlı değil: ${names}.`, `These pins of the display are not connected to pins of the board: ${names}.`);
    }
    const file = OWN_FILE[item.id];
    if (file) m.world.note('espi setup', `TFT_eSPI pinleri programdan değil, kendi klasöründeki dosyalardan okur. Bu kartın dosyası burada kendiliğinden seçildi. Gerçek kart için User_Setup_Select.h dosyasında User_Setup.h satırını kapat, şu satırı aç:\n#include <User_Setups/${file}>`, `TFT_eSPI reads its pins from files in its own folder, not from the program. The file of this board was picked here by itself. For the real board open User_Setup_Select.h, switch off the line with User_Setup.h and switch on this one:\n#include <User_Setups/${file}>`);
    else this.setup(m, titleOf(item), [
      `#define ${own.driver ?? this.kind.toUpperCase()}_DRIVER`,
      ...own.lines,
      ...(eight ? ['#define TFT_INVERSION_ON', '#define TFT_PARALLEL_8_BIT', `#define TFT_WR ${pins.wr}`, `#define TFT_RD ${pins.rd}`, ...data.map((n, i) => `#define TFT_D${i} ${n}`)] : []),
      ...(miso >= 0 ? [`#define TFT_MISO ${miso}`] : []),
      ...(eight ? [] : [`#define TFT_MOSI ${mosi}`, `#define TFT_SCLK ${sck}`]),
      `#define TFT_CS ${pins.cs}`,
      `#define TFT_DC ${pins.dc}`,
      `#define TFT_RST ${pins.rst}`,
      ...(light >= 0 ? [`#define TFT_BL ${light}`, '#define TFT_BACKLIGHT_ON HIGH'] : []),
      ...(this.touchSelect >= 0 ? [`#define TOUCH_CS ${this.touchSelect}`] : []),
    ]);
    const cable = (this.cable = eight ? new EightCable(pins, 1e7) : this.serial(m, { sck, mosi, miso }, pins, own.wide));
    cable.begin(m);
    cable.reset(m, 5, 20, 150);
    const pause = (ms: number) => void (m.time += ms * 1000);
    cable.order(m, 0x01);
    pause(150);
    cable.order(m, 0x11);
    pause(120);
    for (const [command, ...data] of own.steps) cable.order(m, command!, data);
    cable.order(m, 0x13);
    cable.order(m, 0x29);
    pause(this.kind === 'st7735' ? 100 : 25);
    if (light >= 0) pulse(m, light, 1);
    this.turn(m, this.rotation);
    cable.check(m, this.kind);
  }

  private serial(m: Machine, lines: { sck: number; mosi: number; miso: number }, pins: Pins, wide: boolean): Cable {
    const spi = new Spi();
    spi.begin(m, lines);
    return new (wide ? WideCable : Cable)(spi, pins, 27e6);
  }

  protected setup(m: Machine, { tr, en }: { tr: string; en: string }, lines: string[]): void {
    m.world.note('espi setup', `TFT_eSPI pinleri programdan değil, kütüphanenin User_Setup.h dosyasından okur. Burada kablolara bakılarak bulundu. Gerçek kartta bu ekran (${tr}) için o dosyada şunlar yazmalı:\n${lines.join('\n')}`, `TFT_eSPI reads its pins from the file User_Setup.h of the library, not from the program. Here they were found by looking at the wires. On a real board that file needs these lines for the display (${en}):\n${lines.join('\n')}`);
  }

  ready(m: Machine): Cable | undefined {
    if (!this.cable && !this.tried) m.world.note('espi begin', 'Ekran çalışmıyor, çünkü setup içinde tft.init(); yok.', 'The display does not work because tft.init(); is missing in setup.');
    return this.cable;
  }

  /** Where the picture begins in the memory: some glass shows only a part of it. */
  private get offset(): readonly [number, number] {
    return this.plan.starts[this.rotation]!;
  }

  turn(m: Machine, rotation: number): void {
    this.rotation = rotation & 3;
    if (!this.cable) return;
    this.cable.order(m, 0x36, [this.plan.walk[this.rotation]!]);
  }

  window(m: Machine, x: number, y: number, w: number, h: number): void {
    const [left, top] = this.offset;
    this.ready(m)?.area(m, x + left, y + top, x + left + w - 1, y + top + h - 1);
  }

  protected block(x: number, y: number, w: number, h: number, color: number): void {
    this.window(this.m, x, y, w, h);
    this.cable?.flood(this.m, color, w * h);
  }

  protected image(x: number, y: number, w: number, h: number, colors: Uint16Array): void {
    this.window(this.m, x, y, w, h);
    this.cable?.pour(this.m, colors, w * h);
  }

  look(x: number, y: number): number {
    const { cable } = this;
    if (!cable) return 0;
    const [left, top] = this.offset;
    this.m.time += 5;
    const [panel] = cable.screens(this.m);
    return panel instanceof Panel ? panel.read(x + left, y + top) : 0;
  }

  /** One measurement of the touch chip: twelve bits. */
  private measure(m: Machine, command: number): number {
    const { cable, touchSelect: cs } = this;
    if (!cable || cs < 0) {
      if (cable) m.world.note('espi touch', 'Dokunma için ekranın T_CS ucu da kartın bir pinine bağlı olmalı.', 'For touch, T_CS of the display has to be connected to a pin of the board too.');
      return 0;
    }
    const [, a, b] = m.world.bus.swap({ ...cable.lines(m), select: cs }, [command, 0, 0]) as [number, number, number];
    // The touch chip is slower than the display: 2.5 MHz.
    m.time += 24 / 2.5;
    takes(m, 10, 3);
    return (a * 256 + b) >> 3;
  }

  press(m: Machine): number {
    return Math.max(0, 4095 + this.measure(m, 0xb0) - this.measure(m, 0xc0));
  }

  raw(m: Machine): [number, number] {
    return [this.measure(m, 0xd0), this.measure(m, 0x90)];
  }

  /** Without numbers for this display the place is wrong. These are the right ones for the way it is turned now. */
  private advise(m: Machine): void {
    const [short, long] = ['240, 3560', '200, 3500'];
    const line = `uint16_t calData[5] = {${[`${short}, ${long}, 2`, `${long}, ${short}, 1`, `${short}, ${long}, 4`, `${long}, ${short}, 7`][this.rotation]}}; tft.setTouch(calData);`;
    m.world.note('espi place', `Dokunulan yer, ekranın sayıları verilmediği için yanlış çıkar. Buradaki ekran için setup içine şunu yaz: ${line} Gerçek ekranın sayıları biraz farklıdır; onları kütüphanenin Touch_calibrate örneği verir.`, `The touched place comes out wrong because the numbers of this display are missing. For the display here write this in setup: ${line} The numbers of a real display differ a little; the example Touch_calibrate of the library finds them.`);
  }

  /** Where the finger is, in dots of the picture as it is turned now. Undefined without a finger. */
  finger(m: Machine, threshold: number): [number, number] | undefined {
    m.time += 3000;
    if (this.press(m) <= threshold) return undefined;
    if (!this.measured) this.advise(m);
    // It measures a few times until the numbers stand still.
    m.time += 5000;
    const [a, b] = this.raw(m);
    const [x0, x1, y0, y1, how] = this.touches as [number, number, number, number, number];
    const [p, q] = how & 1 ? [b, a] : [a, b];
    let x = Math.trunc(((p - x0) * this.width) / x1);
    let y = Math.trunc(((q - y0) * this.height) / y1);
    if (how & 2) x = this.width - x;
    if (how & 4) y = this.height - y;
    return x < 0 || y < 0 || x >= this.width || y >= this.height ? undefined : [x, y];
  }
}

/** A picture in the memory of the board that is drawn first and then sent as a whole. */
class Sprite extends Paint {
  readonly tft: Tft;
  bits = 16;
  private size: readonly [number, number] = [0, 0];
  private dots = new Uint16Array(0);
  /** The board had no room for it, and the program has been told so. */
  private refused = false;
  /** The point around which `pushRotated` turns, here and on the display. */
  pivot: readonly [number, number] | undefined;

  constructor(tft: Tft) {
    super(0, 0);
    this.tft = tft;
  }

  override get width(): number {
    return this.size[0];
  }
  override get height(): number {
    return this.size[1];
  }

  /** Gives the address of the picture, or 0 when there is no room. */
  create(m: Machine, w: number, h: number): Ref | 0 {
    const bytes = Math.ceil((w * h * this.bits) / 8);
    // The free memory of a plain ESP32 lies in pieces. None of them is longer than about 110 kB.
    if (m.world.chip.model === 'esp32' && bytes > 110_000) {
      m.world.note('sprite room', `Bu sprite için yer yok: ${w} x ${h} nokta ${bytes} bayt ister, ESP32'nin en büyük boş yeri yaklaşık 110 000 bayttır. Daha küçük yap ya da önce setColorDepth(8) yaz.`, `There is no room for this sprite: ${w} x ${h} dots need ${bytes} bytes, and the largest free piece of an ESP32 has about 110,000. Make it smaller or write setColorDepth(8) before.`);
      this.refused = true;
      return 0;
    }
    this.refused = false;
    this.size = [Math.max(0, w), Math.max(0, h)];
    this.dots = new Uint16Array(this.width * this.height);
    takes(m, bytes * 0.1, 5 + bytes * 0.005);
    return this.address;
  }

  private get address(): Ref {
    return new Ref(this.dots as unknown as unknown[], 0);
  }

  remove(): void {
    this.size = [0, 0];
    this.dots = new Uint16Array(0);
  }

  get made(): boolean {
    return this.dots.length > 0;
  }

  /** With fewer bits not every color can be kept. */
  private kept(c: number): number {
    if (this.bits === 16) return c;
    if (this.bits === 1) return c ? 0xffff : 0;
    const part = (v: number, bits: number, to: number) => Math.round((v * (2 ** to - 1)) / (2 ** bits - 1));
    const [r, g, b] = [c >> 13, (c >> 8) & 7, (c >> 3) & 3];
    return (part(r, 3, 5) << 11) | (part(g, 3, 6) << 5) | part(b, 2, 5);
  }

  protected block(x: number, y: number, w: number, h: number, color: number): void {
    const c = this.kept(color & 0xffff);
    for (let j = y; j < y + h; j++) this.dots.fill(c, j * this.width + x, j * this.width + x + w);
    // Memory is much quicker than the wires.
    takes(this.m, w * h * 0.2, w * h * 0.005);
  }

  protected image(x: number, y: number, w: number, h: number, colors: Uint16Array): void {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.dots[(y + j) * this.width + x + i] = this.kept(colors[j * w + i]!);
    takes(this.m, w * h * 0.4, w * h * 0.01);
  }

  look(x: number, y: number): number {
    return x < 0 || y < 0 || x >= this.width || y >= this.height ? 0 : this.dots[y * this.width + x]!;
  }

  /** Copies it to the display or into another picture. */
  push(m: Machine, to: Paint, x: number, y: number, clear?: number): void {
    if (!this.made && this.refused) return;
    if (!this.made) return m.world.note('sprite made', 'Bu sprite yok: önce createSprite(genişlik, yükseklik); yaz.', 'This sprite does not exist: write createSprite(width, height); first.');
    to.draw(m, () => to.colors(x, y, this.address, this.width, this.height, false, clear === undefined ? undefined : this.kept(clear)));
  }

  /** The same, turned by an angle in degrees with the clock. */
  turned(m: Machine, to: Paint, angle: number, clear?: number): void {
    if (!this.made) return this.push(m, to, 0, 0);
    const [cx, cy] = this.pivot ?? [this.width >> 1, this.height >> 1];
    const [tx, ty] = (to instanceof Tft ? to.spot : (to as Sprite).pivot) ?? [to.width >> 1, to.height >> 1];
    const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
    const corners = [[0, 0], [this.width, 0], [0, this.height], [this.width, this.height]].map(([x, y]) => [tx + (x! - cx) * cos - (y! - cy) * sin, ty + (x! - cx) * sin + (y! - cy) * cos] as const);
    const range = (i: 0 | 1, end: number) => [Math.max(0, Math.floor(Math.min(...corners.map((c) => c[i])))), Math.min(end, Math.ceil(Math.max(...corners.map((c) => c[i]))) + 1)] as const;
    const [[left, right], [top, bottom]] = [range(0, to.width), range(1, to.height)];
    const hidden = clear === undefined ? undefined : this.kept(clear);
    to.draw(m, () => {
      for (let y = top; y < bottom; y++)
        for (let x = left; x < right; x++) {
          const [dx, dy] = [x - tx, y - ty];
          const [i, j] = [Math.round(cx + dx * cos + dy * sin), Math.round(cy - dx * sin + dy * cos)];
          if (i < 0 || j < 0 || i >= this.width || j >= this.height) continue;
          const c = this.look(i, j);
          if (c !== hidden) to.pixel(x, y, c);
        }
    });
  }

  /** Moves an area by some dots. What becomes free gets a color. */
  move(box: readonly [x: number, y: number, w: number, h: number], dx: number, dy: number, color: number): void {
    const before = this.dots.slice();
    const [x, y] = box;
    const [right, bottom] = [Math.min(this.width, x + box[2]), Math.min(this.height, y + box[3])];
    for (let j = Math.max(0, y); j < bottom; j++)
      for (let i = Math.max(0, x); i < right; i++) {
        const [a, b] = [i - dx, j - dy];
        this.dots[j * this.width + i] = a >= x && a < right && b >= y && b < bottom ? before[b * this.width + a]! : this.kept(color);
      }
  }
  rolls: { box: readonly [number, number, number, number]; color: number } | undefined;
}

// What a program can call

const text = (m: Machine, p: Paint, words: string, x: number, y: number, font = p.font, datum = p.datum): number => {
  let wide = 0;
  p.draw(m, () => (wide = p.with(font, () => p.words(words, x, y, datum))));
  return wide;
};
const picture = (m: Machine, p: Paint, x: number, y: number, w: number, h: number, list: Ref, clear?: number) => {
  // Without setSwapBytes(true) the two bytes of each color go out in the order they have in the memory.
  if (!p.swaps) m.world.note('espi swap', 'Resmin renkleri yanlışsa pushImage komutundan önce setSwapBytes(true); yaz.', 'If the colors of the picture are wrong, write setSwapBytes(true); before pushImage.');
  p.draw(m, () => p.colors(x, y, list, w, h, !p.swaps, clear));
};
export const smooth = (m: Machine, p: Paint, box: readonly [number, number, number, number], far: (x: number, y: number) => number, c: number, back: number) => p.draw(m, () => p.soft(box, far, c, back));
export const around = (x: number, y: number, r: number) => [x - r - 1, y - r - 1, x + r + 1, y + r + 1] as const;

/** A piece of a ring. The angles start at the bottom and go with the clock. */
function arc(m: Machine, p: Paint, x: number, y: number, r: number, inner: number, from: number, to: number, c: number, back: number, round: boolean): void {
  const middle = (r + inner) / 2;
  const half = (r - inner + 1) / 2;
  const span = (((to - from) % 360) + 360) % 360 || 360;
  const end = (angle: number) => [x - Math.sin((angle * Math.PI) / 180) * middle, y + Math.cos((angle * Math.PI) / 180) * middle] as const;
  const ends = [end(from), end(to)];
  smooth(m, p, around(x, y, r), (i, j) => {
    const angle = (((Math.atan2(x - i, j - y) * 180) / Math.PI - from) % 360 + 360) % 360;
    if (angle <= span) return Math.abs(Math.hypot(i - x, j - y) - middle) - half;
    return round ? Math.min(...ends.map(([a, b]) => Math.hypot(i - a, j - b))) - half : Infinity;
  }, c, back);
}

/** Fills a rectangle whose color goes over into another one. */
function gradient(m: Machine, p: Paint, x: number, y: number, w: number, h: number, a: number, b: number, across: boolean): void {
  const count = across ? w : h;
  p.draw(m, () => {
    for (let i = 0; i < count; i++) {
      const c = blend(1 - i / Math.max(1, count), a, b);
      across ? p.rect(x + i, y, 1, h, c) : p.rect(x, y + i, w, 1, c);
    }
  });
}

// These of the Adafruit library do not exist in this one.
const shared = Object.fromEntries(Object.entries(drawing).filter(([k]) => !/getTextBounds|drawRGBBitmap|setFont|cp437|setTextSize\(uint8_t x|setRotation/.test(k)));

const paint: Functions = {
  ...shared,
  'uint16_t color565(uint8_t red, uint8_t green, uint8_t blue)': (m: Machine, _p: Paint, r: number, g: number, b: number) => (takes(m, 1), color565(r, g, b)),
  'uint16_t alphaBlend(uint8_t alpha, uint16_t over, uint16_t under)': (_m: Machine, _p: Paint, alpha: number, a: number, b: number) => blend(alpha / 255, a, b),
  'uint16_t readPixel(int32_t x, int32_t y)': (m: Machine, p: Paint, x: number, y: number) => {
    let c = 0;
    p.draw(m, () => (c = p.look(x, y)));
    return c;
  },
  'void setCursor(int16_t x, int16_t y, uint8_t font)': (_m: Machine, p: Paint, x: number, y: number, font: number) => void Object.assign(p, { x, y, font }),
  'void setTextColor(uint16_t color, uint16_t back, bool fill)': (_m: Machine, p: Paint, c: number, b: number) => void ([p.color, p.ground] = [c, b]),
  'void setTextWrap(bool across, bool down)': (_m: Machine, p: Paint, on: number) => void (p.wrap = !!on),
  'void setTextFont(uint8_t font)': (_m: Machine, p: Paint, font: number) => void Object.assign(p, { font: Math.max(1, font), face: undefined }),
  'void setFreeFont(const GFXfont* font = 0)': (_m: Machine, p: Paint, font: unknown) => void Object.assign(p, { font: 1, face: font instanceof Ref ? font : undefined }),
  'void setTextDatum(uint8_t datum)': (_m: Machine, p: Paint, datum: number) => void (p.datum = Math.min(11, datum)),
  'uint8_t getTextDatum()': (_m: Machine, p: Paint) => p.datum,
  'void setTextPadding(uint16_t width)': (_m: Machine, p: Paint, w: number) => void (p.padding = w),
  'uint16_t getTextPadding()': (_m: Machine, p: Paint) => p.padding,
  'int16_t textWidth(text words)': (_m: Machine, p: Paint, words: string) => p.span(words),
  'int16_t textWidth(text words, uint8_t font)': (_m: Machine, p: Paint, words: string, font: number) => p.with(font, () => p.span(words)),
  'int16_t fontHeight()': (_m: Machine, p: Paint) => p.tallness,
  'int16_t fontHeight(uint8_t font)': (_m: Machine, p: Paint, font: number) => p.with(font, () => p.tallness),
  'int16_t drawString(text words, int32_t x, int32_t y)': (m: Machine, p: Paint, s: string, x: number, y: number) => text(m, p, s, x, y),
  'int16_t drawString(text words, int32_t x, int32_t y, uint8_t font)': (m: Machine, p: Paint, s: string, x: number, y: number, font: number) => text(m, p, s, x, y, font),
  'int16_t drawCentreString(text words, int32_t x, int32_t y, uint8_t font)': (m: Machine, p: Paint, s: string, x: number, y: number, font: number) => text(m, p, s, x, y, font, 1),
  'int16_t drawRightString(text words, int32_t x, int32_t y, uint8_t font)': (m: Machine, p: Paint, s: string, x: number, y: number, font: number) => text(m, p, s, x, y, font, 2),
  'int16_t drawNumber(long number, int32_t x, int32_t y)': (m: Machine, p: Paint, n: number, x: number, y: number) => text(m, p, String(n), x, y),
  'int16_t drawNumber(long number, int32_t x, int32_t y, uint8_t font)': (m: Machine, p: Paint, n: number, x: number, y: number, font: number) => text(m, p, String(n), x, y, font),
  'int16_t drawFloat(float number, uint8_t digits, int32_t x, int32_t y)': (m: Machine, p: Paint, n: number, d: number, x: number, y: number) => text(m, p, decimals(n, d), x, y),
  'int16_t drawFloat(float number, uint8_t digits, int32_t x, int32_t y, uint8_t font)': (m: Machine, p: Paint, n: number, d: number, x: number, y: number, font: number) => text(m, p, decimals(n, d), x, y, font),
  'int16_t drawChar(uint16_t c, int32_t x, int32_t y)': (m: Machine, p: Paint, c: number, x: number, y: number) => text(m, p, String.fromCharCode(c), x, y, p.font, 0),
  'int16_t drawChar(uint16_t c, int32_t x, int32_t y, uint8_t font)': (m: Machine, p: Paint, c: number, x: number, y: number, font: number) => text(m, p, String.fromCharCode(c), x, y, font, 0),
  'void drawEllipse(int16_t x, int16_t y, int32_t rx, int32_t ry, uint16_t color)': (m: Machine, p: Paint, x: number, y: number, a: number, b: number, c: number) => p.draw(m, () => p.ellipse(x, y, a, b, c, false)),
  'void fillEllipse(int16_t x, int16_t y, int32_t rx, int32_t ry, uint16_t color)': (m: Machine, p: Paint, x: number, y: number, a: number, b: number, c: number) => p.draw(m, () => p.ellipse(x, y, a, b, c, true)),
  'void fillRectHGradient(int16_t x, int16_t y, int16_t w, int16_t h, uint32_t left, uint32_t right)': (m: Machine, p: Paint, x: number, y: number, w: number, h: number, a: number, b: number) => gradient(m, p, x, y, w, h, a, b, true),
  'void fillRectVGradient(int16_t x, int16_t y, int16_t w, int16_t h, uint32_t top, uint32_t bottom)': (m: Machine, p: Paint, x: number, y: number, w: number, h: number, a: number, b: number) => gradient(m, p, x, y, w, h, a, b, false),
  'void fillSmoothCircle(int32_t x, int32_t y, int32_t r, uint32_t color, uint32_t back = 16777215)': (m: Machine, p: Paint, x: number, y: number, r: number, c: number, back: number) => smooth(m, p, around(x, y, r), (i, j) => Math.hypot(i - x, j - y) - r - 0.5, c, back),
  'void drawSmoothCircle(int32_t x, int32_t y, int32_t r, uint32_t color, uint32_t back)': (m: Machine, p: Paint, x: number, y: number, r: number, c: number, back: number) => smooth(m, p, around(x, y, r), (i, j) => Math.abs(Math.hypot(i - x, j - y) - r) - 0.5, c, back),
  'void drawSpot(float x, float y, float r, uint32_t color, uint32_t back = 16777215)': (m: Machine, p: Paint, x: number, y: number, r: number, c: number, back: number) => smooth(m, p, around(x, y, r), (i, j) => Math.hypot(i - x, j - y) - r, c, back),
  'void fillSmoothRoundRect(int32_t x, int32_t y, int32_t w, int32_t h, int32_t r, uint32_t color, uint32_t back = 16777215)': (m: Machine, p: Paint, x: number, y: number, w: number, h: number, r: number, c: number, back: number) => {
    const [a, b] = [(w - 1) / 2, (h - 1) / 2];
    const out = Math.min(r, a, b);
    smooth(m, p, [x - 1, y - 1, x + w, y + h], (i, j) => Math.hypot(Math.max(0, Math.abs(i - x - a) - a + out), Math.max(0, Math.abs(j - y - b) - b + out)) - out - 0.5, c, back);
  },
  'void drawWideLine(float x0, float y0, float x1, float y1, float width, uint32_t color, uint32_t back = 16777215)': (m: Machine, p: Paint, a: number, b: number, c: number, d: number, w: number, color: number, back: number) =>
    smooth(m, p, [Math.min(a, c) - w, Math.min(b, d) - w, Math.max(a, c) + w, Math.max(b, d) + w], (i, j) => distance(i, j, [a, b, c, d]) - w / 2, color, back),
  'void drawArc(int32_t x, int32_t y, int32_t r, int32_t inner, uint32_t start, uint32_t stop, uint32_t color, uint32_t back, bool soft = true)': (m: Machine, p: Paint, x: number, y: number, r: number, i: number, a: number, b: number, c: number, back: number) => arc(m, p, x, y, r, i, a, b, c, back, false),
  'void drawSmoothArc(int32_t x, int32_t y, int32_t r, int32_t inner, uint32_t start, uint32_t stop, uint32_t color, uint32_t back, bool round = false)': (m: Machine, p: Paint, x: number, y: number, r: number, i: number, a: number, b: number, c: number, back: number, round: number) => arc(m, p, x, y, r, i, a, b, c, back, !!round),
  'void setSwapBytes(bool on)': (_m: Machine, p: Paint, on: number) => void (p.swaps = !!on),
  'bool getSwapBytes()': (_m: Machine, p: Paint) => Number(p.swaps),
  'void pushImage(int32_t x, int32_t y, int32_t w, int32_t h, const uint16_t* colors)': (m: Machine, p: Paint, x: number, y: number, w: number, h: number, r: Ref) => picture(m, p, x, y, w, h, r),
  'void pushImage(int32_t x, int32_t y, int32_t w, int32_t h, const uint16_t* colors, uint16_t clear)': (m: Machine, p: Paint, x: number, y: number, w: number, h: number, r: Ref, clear: number) => picture(m, p, x, y, w, h, r, clear),
};

/** Colors that the program sends one after the other into the window it has chosen. */
const flow = (m: Machine, t: Tft, r: Ref, n: number, swap: boolean) => {
  const list = Uint16Array.from({ length: n }, (_, i) => Number(r.at[r.i + i] ?? 0));
  t.ready(m)?.pour(m, swap ? list : list.map((c) => (c >> 8) | (c << 8)), n);
};
const init = (m: Machine, t: Tft) => t.init(m);

const COLORS = { BLACK: 0x0000, NAVY: 0x000f, DARKGREEN: 0x03e0, DARKCYAN: 0x03ef, MAROON: 0x7800, PURPLE: 0x780f, OLIVE: 0x7be0, LIGHTGREY: 0xd69a, DARKGREY: 0x7bef, BLUE: 0x001f, GREEN: 0x07e0, CYAN: 0x07ff, RED: 0xf800, MAGENTA: 0xf81f, YELLOW: 0xffe0, WHITE: 0xffff, ORANGE: 0xfda0, GREENYELLOW: 0xb7e0, PINK: 0xfe19, BROWN: 0x9a60, GOLD: 0xfea0, SILVER: 0xc618, SKYBLUE: 0x867d, VIOLET: 0x915c, TRANSPARENT: 0x0120 };
const PLACES = { TL_DATUM: 0, TC_DATUM: 1, TR_DATUM: 2, ML_DATUM: 3, CL_DATUM: 3, MC_DATUM: 4, CC_DATUM: 4, MR_DATUM: 5, CR_DATUM: 5, BL_DATUM: 6, BC_DATUM: 7, BR_DATUM: 8, L_BASELINE: 9, C_BASELINE: 10, R_BASELINE: 11 };

export const TFT_ESPI: Library = {
  classes: {
    TFT_eSPI: {
      make: { '(int16_t width = 0, int16_t height = 0)': (_m: Machine, w: number, h: number) => new Tft(w, h) },
      methods: {
        ...paint,
        'void init(uint8_t tab = 0)': init,
        'void begin(uint8_t tab = 0)': init,
        'void setRotation(uint8_t rotation)': (m: Machine, t: Tft, r: number) => t.turn(m, r),
        'void invertDisplay(bool on)': (m: Machine, t: Tft, on: number) => void t.ready(m)?.order(m, on ? 0x21 : 0x20),
        'void startWrite()': (m: Machine) => takes(m, 1),
        'void endWrite()': (m: Machine) => takes(m, 1),
        'void setAddrWindow(int32_t x, int32_t y, int32_t w, int32_t h)': (m: Machine, t: Tft, x: number, y: number, w: number, h: number) => t.window(m, x, y, w, h),
        'void setWindow(int32_t x0, int32_t y0, int32_t x1, int32_t y1)': (m: Machine, t: Tft, a: number, b: number, c: number, d: number) => t.window(m, a, b, c - a + 1, d - b + 1),
        'void pushColor(uint16_t color)': (m: Machine, t: Tft, c: number) => t.ready(m)?.flood(m, c, 1),
        'void pushColor(uint16_t color, uint32_t count)': (m: Machine, t: Tft, c: number, n: number) => t.ready(m)?.flood(m, c, n),
        'void pushBlock(uint16_t color, uint32_t count)': (m: Machine, t: Tft, c: number, n: number) => t.ready(m)?.flood(m, c, n),
        'void pushColors(uint16_t* colors, uint32_t count, bool swap = true)': (m: Machine, t: Tft, r: Ref, n: number, swap: number) => flow(m, t, r, n, !!swap),
        'void pushPixels(const uint16_t* colors, uint32_t count)': (m: Machine, t: Tft, r: Ref, n: number) => flow(m, t, r, n, t.swaps),
        'void writecommand(uint8_t command)': (m: Machine, t: Tft, c: number) => void t.ready(m)?.order(m, c),
        'void writedata(uint8_t value)': (m: Machine, t: Tft, v: number) => void t.ready(m)?.send(m, [v]),
        'void setPivot(int16_t x, int16_t y)': (_m: Machine, t: Tft, x: number, y: number) => void (t.spot = [x, y]),
        'bool getTouch(uint16_t* x, uint16_t* y, uint16_t threshold = 600)': (m: Machine, t: Tft, x: Ref, y: Ref, threshold: number) => {
          const at = t.finger(m, threshold);
          if (!at) return 0;
          [x.at[x.i], y.at[y.i]] = at;
          return 1;
        },
        'bool getTouchRaw(uint16_t* x, uint16_t* y)': (m: Machine, t: Tft, x: Ref, y: Ref) => {
          [x.at[x.i], y.at[y.i]] = t.raw(m);
          return 1;
        },
        'uint16_t getTouchRawZ()': (m: Machine, t: Tft) => t.press(m),
        'void setTouch(uint16_t* numbers)': (_m: Machine, t: Tft, r: Ref) => {
          t.touches = Array.from({ length: 5 }, (_, i) => Number(r.at[r.i + i]) || (i < 4 ? 1 : 0));
          t.measured = true;
        },
      },
    },
    TFT_eSprite: {
      make: { '(TFT_eSPI tft)': (_m: Machine, tft: Tft) => new Sprite(tft) },
      methods: {
        ...paint,
        'void* createSprite(int16_t w, int16_t h, uint8_t frames = 1)': (m: Machine, s: Sprite, w: number, h: number) => s.create(m, w, h),
        'void deleteSprite()': (_m: Machine, s: Sprite) => s.remove(),
        'bool created()': (_m: Machine, s: Sprite) => Number(s.made),
        'void setColorDepth(int8_t bits)': (_m: Machine, s: Sprite, bits: number) => void (s.bits = bits <= 1 ? 1 : bits <= 8 ? 8 : 16),
        'int8_t getColorDepth()': (_m: Machine, s: Sprite) => s.bits,
        'void fillSprite(uint32_t color)': (m: Machine, s: Sprite, c: number) => s.draw(m, () => s.rect(0, 0, s.width, s.height, c)),
        'void pushSprite(int32_t x, int32_t y)': (m: Machine, s: Sprite, x: number, y: number) => s.push(m, s.tft, x, y),
        'void pushSprite(int32_t x, int32_t y, uint16_t clear)': (m: Machine, s: Sprite, x: number, y: number, clear: number) => s.push(m, s.tft, x, y, clear),
        'void pushToSprite(TFT_eSprite to, int32_t x, int32_t y)': (m: Machine, s: Sprite, to: Sprite, x: number, y: number) => s.push(m, to, x, y),
        'void pushToSprite(TFT_eSprite to, int32_t x, int32_t y, uint16_t clear)': (m: Machine, s: Sprite, to: Sprite, x: number, y: number, clear: number) => s.push(m, to, x, y, clear),
        'void setPivot(int16_t x, int16_t y)': (_m: Machine, s: Sprite, x: number, y: number) => void (s.pivot = [x, y]),
        'bool pushRotated(int16_t angle)': (m: Machine, s: Sprite, angle: number) => (s.turned(m, s.tft, angle), 1),
        'bool pushRotated(int16_t angle, uint32_t clear)': (m: Machine, s: Sprite, angle: number, clear: number) => (s.turned(m, s.tft, angle, clear), 1),
        'bool pushRotated(TFT_eSprite to, int16_t angle)': (m: Machine, s: Sprite, to: Sprite, angle: number) => (s.turned(m, to, angle), 1),
        'bool pushRotated(TFT_eSprite to, int16_t angle, uint32_t clear)': (m: Machine, s: Sprite, to: Sprite, angle: number, clear: number) => (s.turned(m, to, angle, clear), 1),
        'void setScrollRect(int32_t x, int32_t y, int32_t w, int32_t h, uint16_t color = 0)': (_m: Machine, s: Sprite, x: number, y: number, w: number, h: number, color: number) => void (s.rolls = { box: [x, y, w, h], color }),
        'void scroll(int16_t dx, int16_t dy = 0)': (m: Machine, s: Sprite, dx: number, dy: number) => {
          s.move(s.rolls?.box ?? [0, 0, s.width, s.height], dx, dy, s.rolls?.color ?? 0);
          takes(m, 10, s.width * s.height * 0.01);
        },
      },
    },
  },
  constants: { ...Object.fromEntries(Object.entries(COLORS).map(([k, v]) => [`TFT_${k}`, ['uint16_t', v] as [string, number]])), ...PLACES, GFXFF: 1 },
  // This library brings the fonts itself.
  objects: fontObjects(Object.keys(READY).filter((name) => !/^(Org|Pico)/.test(name))),
  needs: ['SPI.h', 'Adafruit_GFX.h'],
  // The library is written for boards with a chip of 32 bits.
  instead: { avr: 'Adafruit_ILI9341.h' },
};
