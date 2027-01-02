import { jobOf, titleOf } from '@coff/catalog';
import { mode, takes, write } from '../core.ts';
import { Panel } from '../devices/tft-panel.ts';
import { SpiScreen } from '../devices/tft-screen.ts';
import type { Machine } from '../machine.ts';
import type { SpiLines } from '../wiring.ts';
import { outputs, shift, type Spi } from './spi.ts';
import { noSpi } from './tft-where.ts';

/** Pins as the program gives them. Below zero: the display has no such pin, or it is not used. */
export interface Pins {
  cs: number;
  dc: number;
  rst: number;
}

/** Libraries for the chips of color displays, for hints to people. */
const MADE_FOR: Record<string, string> = { st7735: 'Adafruit_ST7735.h', st7789: 'Adafruit_ST7789.h', ili9341: 'Adafruit_ILI9341.h', ssd1681: 'GxEPD2_BW.h', ssd1680: 'GxEPD2_BW.h', 'ssd1680-red': 'GxEPD2_3C.h', gc9a01: 'Adafruit_GC9A01A.h', ili9488: 'Arduino_GFX_Library.h', ssd1351: 'Adafruit_SSD1351.h', pcd8544: 'Adafruit_PCD8544.h', ssd1327: 'Adafruit_SSD1327.h', st7920: 'U8g2lib.h', ili9342: 'M5Unified.h', gc9107: 'M5Unified.h', ssd1306: 'Adafruit_SSD1306.h', sh1106: 'Adafruit_SH110X.h' };
/** Microseconds of the program after which the wires are looked up again. */
const LOOK = 500;

/**
 * The wires from a board to a display, as its library knows them. Settings really go over these wires.
 * Pictures take a short way: the library asks once which displays listen, and gives them whole areas.
 * Only the time passes that the bytes would need.
 */
export class Cable {
  readonly pins: Pins;
  /** Bits in a second that the library asks for. */
  hertz: number;
  begun = false;
  private readonly spi: Spi | undefined;
  private readonly own: { clock: number; out: number; in?: number | undefined } | undefined;
  private found: SpiScreen[] = [];
  private looked = -Infinity;

  /** `way`: an SPI connection of the board, or any pins that the library moves itself. */
  constructor(way: Spi | { clock: number; out: number; in?: number | undefined }, pins: Pins, hertz: number) {
    this.pins = pins;
    this.hertz = hertz;
    if ('swap' in way) this.spi = way;
    else this.own = way;
  }

  /** The numbers of the pins that carry the bytes. */
  lines(m: Machine): SpiLines {
    const select = this.pins.cs >= 0 ? this.pins.cs : undefined;
    if (this.own) return { ...this.own, select };
    const { sck, mosi, miso } = this.spi!.of(m).pins;
    return { clock: sck ?? -1, out: mosi, in: miso, select };
  }

  /** Prepares the pins. */
  begin(m: Machine): void {
    const { cs, dc } = this.pins;
    outputs(m, cs, dc);
    if (this.own) outputs(m, undefined, this.own.clock, this.own.out);
    else this.spi!.begin(m);
    this.begun = true;
    this.looked = -Infinity;
  }

  /** Pulls the reset pin down. Times in milliseconds: before, while it is low, and after. */
  reset(m: Machine, before: number, low: number, after: number): void {
    const { rst } = this.pins;
    if (rst < 0) return;
    mode(m, rst, 'out');
    write(m, rst, 1);
    m.time += before * 1000;
    write(m, rst, 0);
    m.time += low * 1000;
    write(m, rst, 1);
    m.time += after * 1000;
  }

  /** Bytes over the wires. */
  send(m: Machine, bytes: ArrayLike<number>): number[] {
    const { spi } = this;
    if (!spi) return shift(m, this.lines(m), bytes, this.speed(m));
    const state = spi.of(m);
    const before = state.hertz;
    spi.speed(m, this.hertz);
    const back = spi.swap(m, bytes, this.pins.cs >= 0 ? this.pins.cs : undefined);
    state.hertz = before;
    return back;
  }

  /** A command and what belongs to it. */
  order(m: Machine, command: number, data: ArrayLike<number> = []): number[] {
    write(m, this.pins.dc, 0);
    this.send(m, [command]);
    write(m, this.pins.dc, 1);
    return data.length ? this.send(m, data) : [];
  }

  private speed(m: Machine): number {
    const avr = m.world.chip.kind === 'avr';
    // A library that moves the pins itself is about ten times slower than the SPI part of the chip.
    if (this.own) return avr ? 8e5 : 8e6;
    return Math.min(this.hertz, avr ? 8e6 : m.world.chip.family === 'rp2040' ? 62.5e6 : 80e6);
  }

  /** The displays that hear everything this library sends. */
  screens(m: Machine): SpiScreen[] {
    if (m.time - this.looked < LOOK) return this.found;
    this.looked = m.time;
    const { clock, out, select } = this.lines(m);
    const { bus } = m.world;
    const outs = out === undefined ? [] : bus.at(out);
    const commands = bus.at(this.pins.dc);
    const chosen = select === undefined ? [] : bus.at(select);
    this.found = bus.at(clock).flatMap(({ device, pin }) => {
      if (!(device instanceof SpiScreen)) return [];
      const port = device.ports[0];
      if (!port) return [];
      const command = jobOf(device.site.item.works!, 'command')[0];
      const on = (list: typeof outs, id: string | undefined) => list.some((c) => c.device === device && c.pin === id);
      const meant = port.select === undefined || on(chosen, port.select) || (device.site.level(port.select) ?? 1) < 0.5;
      return port.clock === pin && meant && on(outs, port.hears) && on(commands, command) ? [device] : [];
    });
    // Nobody listens: a byte over the real wires has the reason explained.
    if (!this.found.length) bus.swap(this.lines(m), [0]);
    return this.found;
  }

  /** Tells a listener that bytes of a picture went by. */
  protected pass(m: Machine, bytes: number): void {
    m.world.bus.pass?.(this.lines(m), this.found, bytes, this.speed(m));
  }

  private panels(m: Machine): Panel[] {
    return this.screens(m).filter((s) => s instanceof Panel);
  }

  /** Time for this many bytes of a picture. */
  protected spend(m: Machine, bytes: number): void {
    m.time += (bytes * 8e6) / this.speed(m);
    if (!this.own) takes(m, bytes * 0.2, bytes * 0.01);
  }

  /** Chooses the window for the colors that follow. */
  area(m: Machine, x0: number, y0: number, x1: number, y1: number): void {
    for (const p of this.panels(m)) p.window(x0, y0, x1, y1);
    this.pass(m, 11);
    this.spend(m, 11);
    takes(m, 8, 3);
  }

  /** `count` times the same color. */
  flood(m: Machine, color: number, count: number): void {
    for (const p of this.panels(m)) p.flood(color, count);
    this.pass(m, 2 * count);
    this.spend(m, 2 * count);
  }

  pour(m: Machine, colors: ArrayLike<number>, count: number): void {
    for (const p of this.panels(m)) p.pour(colors, count);
    this.pass(m, 2 * count);
    this.spend(m, 2 * count);
  }

  /** Looks for the usual mistakes: wires on other pins than in the program, the library of another chip, no light. `made`: what fits each chip. */
  check(m: Machine, kind: string, made: Record<string, string> = MADE_FOR): void {
    const { bus, chip } = m.world;
    const { clock } = this.lines(m);
    const device = bus.at(clock).find((c) => c.device instanceof SpiScreen && c.device.ports[0]?.clock === c.pin)?.device;
    if (!device) return noSpi(m);
    const { item, uid } = device.site;
    const works = item.works!;
    const { tr, en } = titleOf(item);
    const reaches = (n: number, id: string) => bus.at(n).some((c) => c.device === device && c.pin === id);
    const name = (n: number) => chip.pins.get(n)?.id ?? String(n);
    const leads = (id: string) => [...chip.pins.keys()].find((n) => reaches(n, id));
    for (const [job, n] of [['command', this.pins.dc], ['reset', this.pins.rst]] as const) {
      const id = jobOf(works, job)[0];
      if (id === undefined || n < 0 || reaches(n, id)) continue;
      const now = leads(id);
      // The reset pin may also hang on a pin that is always 1, or on the reset of the board.
      if (job === 'reset' && now === undefined && device.site.level(id) !== undefined) continue;
      const key = `screen ${uid} ${job}`;
      if (now === undefined) m.world.note(key, `${tr}: ${id} ucu kartın ${name(n)} pinine bağlı olmalı, ama boş.`, `${en}: its ${id} belongs to pin ${name(n)} of the board, but it is open.`);
      else m.world.note(key, `${tr}: ${id} ucu ${name(now)} pinine bağlı, program ise ${name(n)} pinini kullanıyor.`, `${en}: its ${id} is connected to ${name(now)}, but the program uses pin ${name(n)}.`);
    }
    if (works.as !== kind) {
      const right = made[works.as];
      m.world.note(`screen ${uid} chip`, `${tr}: çipi ${works.as.toUpperCase()}, program ise ${kind.toUpperCase()} çipinin kütüphanesini kullanıyor. ${right ? `${right} ile dene.` : 'Bu çip için burada bir sürücü yok, çipi uyan bir ekran seç.'}`, `${en}: its chip is the ${works.as.toUpperCase()}, but the program uses the library for the ${kind.toUpperCase()}. ${right ? `Try it with ${right}.` : 'There is no driver for this chip here, so choose a display whose chip fits.'}`);
    }
    const light = jobOf(works, 'light')[0];
    if (light !== undefined && device instanceof Panel && device.dark && leads(light) === undefined)
      m.world.note(`screen ${uid} light`, `${tr}: ${light} ucu boş olduğu için arka ışık yanmıyor ve resim görünmüyor. Onu 3,3 V pinine bağla.`, `${en}: the backlight is off because ${light} is open, so the picture cannot be seen. Connect it to 3.3 V.`);
  }
}
