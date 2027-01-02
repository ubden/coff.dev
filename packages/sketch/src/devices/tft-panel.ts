import { itemScreens, limitOf } from '@coff/catalog';
import type { Picture } from '@coff/project';
import { Canvas, type Port } from './device.ts';
import { SpiScreen } from './tft-screen.ts';
import { Touch } from './tft-touch.ts';

/** What differs between the chips and the glass that is mounted on them. */
interface Kind {
  /** Columns and rows of the memory. */
  wide: number;
  tall: number;
  /** The first column of the memory lies at the right, the first row at the bottom. */
  right: boolean;
  bottom: boolean;
  /** The glass has blue where the others have red, so programs set the bit BGR for it. */
  bgr: boolean;
  /** Lines of the memory that the glass does not have. The chip drives the glass with its first outputs. */
  spare?: number;
  /** IPS glass: it is dark without a picture, and shows wrong colors until the command for inverting comes. */
  ips: boolean;
}

/** The place of the memory on the glass follows from the settings with which a picture stands upright on these modules. */
const KINDS: Record<string, Kind> = {
  st7735: { wide: 128, tall: 160, right: true, bottom: true, bgr: false, ips: false },
  st7789: { wide: 240, tall: 320, right: false, bottom: false, bgr: false, ips: true },
  ili9341: { wide: 240, tall: 320, right: true, bottom: false, bgr: true, ips: false },
};

/** Bits of the command 0x36: how the addresses walk through the memory. */
const MY = 0x80;
const MX = 0x40;
const MV = 0x20;
const BGR = 0x08;

/** Every color of 16 bits in the order of a picture: red in the lowest byte. */
const FULL = Uint32Array.from({ length: 65536 }, (_, c) => {
  const [r, g, b] = [c >> 11, (c >> 5) & 63, c & 31];
  return (((b << 3) | (b >> 2)) << 16) | (((g << 2) | (g >> 4)) << 8) | (r << 3) | (r >> 2);
});

/** The color displays ST7735, ST7789 and ILI9341. They understand the same commands, only the glass differs. */
export class Panel extends SpiScreen {
  readonly kind = this.site.item.works!.as;
  private readonly glass = KINDS[this.kind]!;
  private readonly size = itemScreens(this.site.item)[0]?.pixels ?? [this.glass.wide, this.glass.tall];
  /** One color for each place of the memory. */
  private readonly ram = new Uint32Array(this.glass.wide * this.glass.tall);
  private readonly canvas = new Canvas(...this.size);
  private readonly dots = new Uint32Array(this.canvas.pixels.buffer);
  private drawn = '';
  /** The touch layer, if the module has one. */
  readonly touch = this.job('touchSelect') === undefined ? undefined : new Touch(this);
  private readonly doors: Port[] = [...super.ports.slice(0, 1), ...(this.touch ? [this.touch.port] : [])];

  private command = 0;
  private given: number[] = [];
  private asleep = true;
  private on = false;
  private inverse = false;
  private walk = 0;
  /** Bits that command 0xC0 of the ST7789 turns round in the command 0x36, and the one for inverting. */
  private cross = 0;
  private contrary = false;
  /** Command 0xB6 of the ILI9341: bit 6 turns the lines round, bit 5 the columns. */
  private ends = 0;
  private bits: 12 | 16 | 18 = 18;
  private x0 = 0;
  private x1 = 0;
  private y0 = 0;
  private y1 = 0;
  private x = 0;
  private y = 0;
  /** Bytes of a color that has not arrived completely. */
  private pieces: number[] = [];
  /** Lines that stay at the top and lines that roll, and the line of the memory that comes first once they do. */
  private top = 0;
  private rolling = 0;
  private first: number | undefined;
  /** What the chip answers to the last command. */
  private answer: (i: number) => number = () => 0;
  private asked = 0;
  /** Command 0xD9 of the ILI9341: the next answer starts at this byte. */
  private skip = 0;
  /** Command 0xB0 of the ST7789: the lower byte of a color comes first. */
  private low = false;

  override get ports(): Port[] {
    return this.doors;
  }

  override start(): void {
    super.start();
    // After switching on there is noise in the memory.
    let n = 0x2f6e2b1;
    for (let i = 0; i < this.ram.length; i++) this.ram[i] = (n = (Math.imul(n, 1103515245) + 12345) >>> 0) >>> 8;
    this.walk = 0;
    this.bits = 18;
    this.touch?.start();
  }

  protected restart(): void {
    const { wide, tall } = this.glass;
    Object.assign(this, { command: 0, given: [], asleep: true, on: false, inverse: false, walk: 0, cross: 0, contrary: false, ends: 0, bits: 18, x0: 0, x1: wide - 1, y0: 0, y1: tall - 1, x: 0, y: 0, pieces: [], top: 0, rolling: tall, first: undefined, answer: () => 0, asked: 0, skip: 0, low: false });
    this.version++;
  }

  override feel(): void {
    super.feel();
    this.touch?.feel();
    this.shine();
  }

  override edge(pin: string, high: boolean): void {
    super.edge(pin, high);
    if (pin === this.job('light')) this.shine();
  }

  /** Nearly all of the current goes into the light behind the glass. */
  private shine(): void {
    const full = limitOf(this.site.item, 'supplyMilliamps')?.value;
    if (full !== undefined) this.site.load((full / 1000) * this.brightness());
    this.version++;
  }

  /** Share of the time that the light behind the glass is on. */
  private brightness(): number {
    const pin = this.job('light');
    if (pin === undefined) return 1;
    return this.site.level(pin) ?? (this.site.item.works!.open?.includes(pin) ? 1 : 0);
  }

  override swap(byte: number, port: Port): number | undefined {
    return this.touch && port === this.touch.port ? this.touch.swap(byte) : super.swap(byte, port);
  }

  override gulp(bytes: ArrayLike<number>, port: Port): boolean {
    if (this.held || this.bits !== 16 || (this.command !== 0x2c && this.command !== 0x3c) || this.touch?.port === port || !((this.site.level(this.job('command')!) ?? 0) > 0.5)) return false;
    const { ram, low } = this;
    const { base, stepX, stepY, limitX, limitY } = this.route();
    let i = 0;
    // The first half of a color has come before.
    if (this.pieces.length) this.store(bytes[i++]!);
    for (; i + 1 < bytes.length; i += 2) {
      const [a, b] = [bytes[i]!, bytes[i + 1]!];
      if (this.x < limitX && this.y < limitY) ram[base + this.x * stepX + this.y * stepY] = FULL[low ? b * 256 + a : a * 256 + b]!;
      this.next();
    }
    if (i < bytes.length) this.store(bytes[i]!);
    this.version++;
    return true;
  }

  // Commands

  protected order(byte: number): void {
    this.command = byte;
    this.given = [];
    this.pieces = [];
    this.asked = this.skip;
    this.skip = 0;
    if (byte === 0x01) {
      // The direction of walking and the number of bits survive this one.
      const { walk, bits } = this;
      this.restart();
      Object.assign(this, { walk, bits, command: byte });
    } else if (byte === 0x10 || byte === 0x11) this.asleep = byte === 0x10;
    else if (byte === 0x13) [this.top, this.rolling, this.first] = [0, this.glass.tall, undefined];
    else if (byte === 0x20 || byte === 0x21) this.inverse = byte === 0x21;
    else if (byte === 0x28 || byte === 0x29) this.on = byte === 0x29;
    else if (byte === 0x2c || byte === 0x2e) [this.x, this.y] = [this.x0, this.y0];
    else if (this.kind === 'ili9341') this.answer = this.told(byte);
    this.version++;
  }

  /** The answers of the ILI9341. The first byte of the longer one means nothing. What is not here is 0. */
  private told(byte: number): (i: number) => number {
    const list = {
      0x0a: [(this.asleep ? 0 : 0x90) | 0x08 | (this.on ? 0x04 : 0)],
      0x0b: [this.walk],
      0x0c: [this.bits === 16 ? 5 : 6],
      0x0f: [this.asleep ? 0 : 0xc0],
      0xd3: [0, 0x00, 0x93, 0x41],
    }[byte];
    return (i) => list?.[i] ?? 0;
  }

  protected data(byte: number): number | undefined {
    const { command: c } = this;
    if (c === 0x2c || c === 0x3c) return void this.store(byte);
    if (c === 0x2e || c === 0x3e) return this.fetch();
    if (this.given.length < 6) this.given.push(byte);
    const [a = 0, b = 0, d = 0, e = 0] = this.given;
    const count = this.given.length;
    if (c === 0x2a && count === 4) [this.x0, this.x1] = [a * 256 + b, d * 256 + e];
    else if (c === 0x2b && count === 4) [this.y0, this.y1] = [a * 256 + b, d * 256 + e];
    else if (c === 0x33 && count === 4) [this.top, this.rolling] = [a * 256 + b, d * 256 + e];
    else if (c === 0x36 && count === 1) this.walk = a;
    else if (c === 0x37 && count === 2) this.first = a * 256 + b;
    else if (c === 0xc0 && count === 1 && this.kind === 'st7789') this.turnRound(a);
    else if (c === 0xb6 && count === 2 && this.kind === 'ili9341') this.ends = b;
    else if (c === 0x3a && count === 1) this.bits = (a & 7) === 5 ? 16 : (a & 7) === 3 ? 12 : 18;
    else if (c === 0xb0 && count === 2 && this.kind === 'st7789') this.low = (b & 8) !== 0;
    else if (c === 0xd9 && count === 1 && this.kind === 'ili9341') this.skip = a & 0x10 ? a & 15 : 0;
    this.version++;
    return this.kind === 'ili9341' ? this.answer(this.asked++) : undefined;
  }

  /** Datasheet of the ST7789V, 9.2.10: 0x2C at the start. Some libraries write 0x0C, and then red and blue trade places. */
  private turnRound(byte: number): void {
    const other = byte ^ 0x2c;
    this.cross = (other & 0x40 ? MY : 0) | (other & 0x20 ? BGR : 0) | (other & 0x08 ? MX : 0) | (other & 0x02 ? MV : 0);
    this.contrary = (other & 0x10) !== 0;
  }

  /** A byte of the picture. */
  private store(byte: number): void {
    const { pieces } = this;
    pieces.push(byte);
    if (this.bits === 16) {
      if (pieces.length < 2) return;
      const [a, b] = pieces as [number, number];
      this.flood(this.low ? b * 256 + a : a * 256 + b, 1);
    } else if (pieces.length < 3) return;
    else if (this.bits === 18) this.paint(wide(pieces[0]!, pieces[1]!, pieces[2]!), 1);
    else {
      // Two colors of 12 bits in three bytes.
      const [a, b, c] = pieces as [number, number, number];
      this.paint(wide((a >> 4) * 17, (a & 15) * 17, (b >> 4) * 17), 1);
      this.paint(wide((b & 15) * 17, (c >> 4) * 17, (c & 15) * 17), 1);
    }
    this.pieces = [];
  }

  /** A byte of the memory for a program that reads it: one that means nothing, then red, green and blue. */
  private fetch(): number {
    const i = this.asked++;
    if (i === 0) return 0;
    const { base, stepX, stepY, limitX, limitY } = this.route();
    const part = (i - 1) % 3;
    const color = this.x < limitX && this.y < limitY ? this.ram[base + this.x * stepX + this.y * stepY]! : 0;
    if (part === 2) this.next();
    return (color >> (8 * part)) & 0xfc;
  }

  private next(): void {
    if (++this.x <= this.x1) return;
    this.x = this.x0;
    if (++this.y > this.y1) this.y = this.y0;
  }

  /** How the addresses that a program gives lead through the memory. */
  private route(): { base: number; stepX: number; stepY: number; limitX: number; limitY: number } {
    const { wide, tall } = this.glass;
    const walk = this.walk ^ this.cross;
    const across = walk & MX ? -1 : 1;
    const down = walk & MY ? -wide : wide;
    const base = (walk & MX ? wide - 1 : 0) + (walk & MY ? (tall - 1) * wide : 0);
    return walk & MV ? { base, stepX: down, stepY: across, limitX: tall, limitY: wide } : { base, stepX: across, stepY: down, limitX: wide, limitY: tall };
  }

  /** Puts the same color into the next places of the window. */
  private paint(color: number, count: number): void {
    const { ram } = this;
    const { base, stepX, stepY, limitX, limitY } = this.route();
    while (count > 0) {
      const run = Math.max(1, Math.min(count, this.x1 - this.x + 1));
      const seen = this.y < limitY ? Math.min(run, limitX - this.x) : 0;
      const at = base + this.x * stepX + this.y * stepY;
      if (stepX === 1 && seen > 0) ram.fill(color, at, at + seen);
      else if (stepX === -1 && seen > 0) ram.fill(color, at - seen + 1, at + 1);
      else for (let i = 0; i < seen; i++) ram[at + i * stepX] = color;
      count -= run;
      this.x += run - 1;
      this.next();
    }
    this.version++;
  }

  // The short way for libraries: the same as the bytes above, for whole pictures at once.

  /** Commands 0x2A, 0x2B and 0x2C: chooses a window. */
  window(x0: number, y0: number, x1: number, y1: number): void {
    if (this.held) return;
    this.command = 0x2c;
    if (this.pieces.length) this.pieces = [];
    this.x = this.x0 = x0;
    this.y = this.y0 = y0;
    this.x1 = x1;
    this.y1 = y1;
  }

  /** `count` times the same color of 16 bits. */
  flood(color: number, count: number): void {
    if (this.held) return;
    if (this.bits === 16) return this.paint(FULL[color & 0xffff]!, count);
    // The chip still waits for colors with more bits, and cuts these into wrong pieces.
    for (; count > 0; count--) [color >> 8, color & 255].forEach((b) => this.store(b));
  }

  /** Colors of 16 bits, one after the other. */
  pour(colors: ArrayLike<number>, count: number): void {
    if (this.held) return;
    if (this.bits !== 16) {
      for (let i = 0; i < count; i++) this.flood(colors[i]!, 1);
      return;
    }
    const { ram } = this;
    const { base, stepX, stepY, limitX, limitY } = this.route();
    for (let i = 0; i < count; i++) {
      if (this.x < limitX && this.y < limitY) ram[base + this.x * stepX + this.y * stepY] = FULL[colors[i]! & 0xffff]!;
      this.next();
    }
    this.version++;
  }

  /** The color at a place, as the command for reading gives it, in 16 bits. */
  read(x: number, y: number): number {
    const { base, stepX, stepY, limitX, limitY } = this.route();
    if (x >= limitX || y >= limitY) return 0;
    const c = this.ram[base + x * stepX + y * stepY]!;
    return ((c & 0xf8) << 8) | ((c >> 5) & 0x7e0) | ((c >> 19) & 31);
  }

  // The glass

  override picture(): Picture | undefined {
    const light = this.brightness();
    if (light <= 0) return undefined;
    const stamp = `${this.version} ${light}`;
    if (stamp === this.drawn) return this.canvas;
    this.drawn = stamp;
    const { dots, ram, glass } = this;
    const [width, height] = this.size;
    // An eye sees half of the light as a little darker only.
    const cover = Math.round(255 * Math.min(1, light) ** (1 / 2.2)) * 2 ** 24;
    if (this.asleep || !this.on) dots.fill(cover + (glass.ips ? 0x0c0a0a : 0xffffff));
    else {
      const flip = (this.inverse !== this.contrary) !== glass.ips ? 0xffffff : 0;
      const swapped = (((this.walk ^ this.cross) & BGR) !== 0) !== glass.bgr;
      const { wide, tall, spare = 0 } = glass;
      const { top, first } = this;
      const rolling = Math.min(this.rolling, tall - top);
      const [right, bottom] = [glass.right !== ((this.ends & 0x20) !== 0), glass.bottom !== ((this.ends & 0x40) !== 0)];
      const step = right ? -1 : 1;
      for (let y = 0; y < height; y++) {
        let row = bottom ? tall - 1 - spare - y : y + spare;
        // A part of the lines may start further down in the memory.
        if (first !== undefined && row >= top && row < top + rolling) row = top + ((((row - 2 * top + first) % rolling) + rolling) % rolling);
        let from = row * wide + (right ? wide - 1 : 0);
        const to = y * width;
        for (let x = 0; x < width; x++, from += step) {
          let c = ram[from]! ^ flip;
          if (swapped) c = ((c & 255) << 16) | (c & 0xff00) | ((c >> 16) & 255);
          dots[to + x] = cover + (c & 0xffffff);
        }
      }
    }
    this.canvas.version++;
    return this.canvas;
  }

  /** Whether the light stays off because nothing holds its pin. */
  get dark(): boolean {
    const pin = this.job('light');
    return pin !== undefined && this.brightness() === 0 && this.site.level(pin) === undefined;
  }
}

/** A color from three bytes, of which the chip keeps the upper six bits. */
const wide = (r: number, g: number, b: number): number => ((b & 0xfc) | (b >> 6)) * 65536 + ((g & 0xfc) | (g >> 6)) * 256 + ((r & 0xfc) | (r >> 6));
