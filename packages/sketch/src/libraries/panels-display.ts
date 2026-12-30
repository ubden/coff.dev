import { listed, takes } from '../core.ts';
import { WidePanel } from '../devices/panels-color.ts';
import { Panel } from '../devices/tft-panel.ts';
import type { Functions } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { Cable, type Pins } from './tft-cable.ts';
import { color565, ColorGfx } from './tft-color.ts';

export type Way = ConstructorParameters<typeof Cable>[0];
/** What the library sends for one direction of the picture: the byte for 0x36 and where the picture begins in the memory. */
export type Turn = readonly [walk: number, left: number, top: number];
/** A command with what belongs to it, or a pause in milliseconds. */
export type Step = readonly number[] | number;

/** Bits of the command 0x36: how the addresses walk through the memory. */
export const MY = 0x80;
export const MX = 0x40;
export const MV = 0x20;
export const BGR = 0x08;

/** A cable to a display that gets three bytes for each color: the library turns them from 16 bits into 18. */
export class WideCable extends Cable {
  /** The library moves the pins itself, which is about ten times slower. */
  private readonly slow: boolean;

  constructor(way: Way, pins: Pins, hertz: number) {
    super(way, pins, hertz);
    this.slow = !('swap' in way);
  }

  override flood(m: Machine, color: number, count: number): void {
    this.wide(m, count, (p) => p.floodWide(color, count));
  }

  override pour(m: Machine, colors: ArrayLike<number>, count: number): void {
    this.wide(m, count, (p) => p.pourWide(colors, count));
  }

  private wide(m: Machine, count: number, show: (p: WidePanel) => void): void {
    const screens = this.screens(m);
    for (const s of screens) if (s instanceof WidePanel) show(s);
    const lines = this.lines(m);
    const avr = m.world.chip.kind === 'avr';
    const speed = this.slow ? (avr ? 8e5 : 8e6) : Math.min(this.hertz, avr ? 8e6 : m.world.chip.family === 'rp2040' ? 62.5e6 : 80e6);
    m.world.bus.pass?.(lines, screens, 3 * count, speed);
    m.time += (3 * count * 8e6) / speed;
    takes(m, count * 0.9, count * 0.04);
  }
}

/** A color display as the libraries of this group see it. */
export class Shown extends ColorGfx {
  readonly cable: Cable;
  readonly kind: string;
  /** What the program forgot when nothing was started. */
  private readonly call: string;
  private size: readonly [number, number];
  private turns: readonly Turn[] = [];
  private left = 0;
  private top = 0;

  constructor(kind: string, call: string, wide: number, tall: number, cable: Cable) {
    super(wide, tall);
    this.kind = kind;
    this.call = call;
    this.size = [wide, tall];
    this.cable = cable;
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
    m.world.note('tft begin', `Ekran çalışmıyor, çünkü setup içinde ${this.call} yok.`, `The display does not work because ${this.call} is missing in setup.`);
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

  /** A picture with one bit for each dot, in whole lines: dot by dot a full picture would take too long to work out. */
  override bitmap(x: number, y: number, bytes: Ref, w: number, h: number, color: number, back?: number, turned = false): void {
    const { m } = this;
    const [left, top] = [Math.max(0, x), Math.max(0, y)];
    const [right, bottom] = [Math.min(this.width, x + w), Math.min(this.height, y + h)];
    this.work += Math.max(0, w * h);
    if (right <= left || bottom <= top || !this.ready(m)) return;
    const row = Math.ceil(w / 8);
    this.byte(bytes, row * h - 1);
    const start = m.time;
    this.window(m, left, top, 1, 1);
    const one = m.time - start;
    const wide = right - left;
    const lit = new Uint8Array(wide * (bottom - top));
    let dots = 0;
    for (let j = top, n = 0; j < bottom; j++)
      for (let i = left - x, byte = 0; i < right - x; i++) {
        if (!(i & 7) || i === left - x) byte = this.byte(bytes, (j - y) * row + (i >> 3));
        const on = (turned ? byte >> (i & 7) : byte >> (7 - (i & 7))) & 1;
        lit[n++] = on;
        dots += on;
      }
    if (back !== undefined) {
      dots = lit.length;
      const colors = new Uint16Array(dots).fill(back);
      for (let n = 0; n < dots; n++) if (lit[n]) colors[n] = color;
      this.image(left, top, wide, bottom - top, colors);
    } else
      for (let n = 0; n < lit.length; n++) {
        if (!lit[n]) continue;
        const [from, line] = [n % wide, Math.floor(n / wide)];
        let end = from + 1;
        while (end < wide && lit[line * wide + end]) end++;
        this.block(left + from, top + line, end - from, 1, color);
        n = line * wide + end - 1;
      }
    // The library sets a window for every single dot, and so it takes much longer than for a picture with colors.
    m.time = Math.max(m.time, start + dots * one * 1.2);
  }

  window(m: Machine, x: number, y: number, w: number, h: number): void {
    if (this.ready(m)) this.cable.area(m, x + this.left, y + this.top, x + this.left + w - 1, y + this.top + h - 1);
  }

  order(m: Machine, command: number, ...data: number[]): void {
    if (this.ready(m)) this.cable.order(m, command, data);
  }

  turn(m: Machine, rotation: number): void {
    this.rotation = rotation;
    // Before the start there is nothing to send, but the size of the picture already follows.
    const turn = this.turns[rotation];
    if (!turn) return;
    [, this.left, this.top] = turn;
    this.order(m, 0x36, turn[0]);
  }

  /** Wakes the chip and sets it up. `reset`: milliseconds before the reset pin goes down, while it is down, and after. */
  start(m: Machine, reset: readonly [number, number, number], steps: readonly Step[], turns: readonly Turn[], rotation = 0): void {
    const { cable } = this;
    this.turns = turns;
    cable.begin(m);
    cable.reset(m, ...reset);
    for (const step of steps) {
      if (typeof step === 'number') m.time += step * 1000;
      else cable.order(m, step[0]!, step.slice(1));
    }
    this.turn(m, rotation);
    cable.check(m, this.kind);
  }

  /** The first display that hears this library. */
  panel(m: Machine): Panel | undefined {
    return this.cable.screens(m).find((s): s is Panel => s instanceof Panel);
  }
}

const color = (m: Machine, d: Shown, c: number, count: number) => {
  if (d.ready(m)) d.cable.flood(m, c, count);
};

/** What the Adafruit libraries for color displays can do besides drawing. */
export const tftMethods: Functions = {
  'void setRotation(uint8_t rotation)': (m: Machine, d: Shown, r: number) => d.turn(m, r & 3),
  'void invertDisplay(bool on)': (m: Machine, d: Shown, on: number) => d.order(m, on ? 0x21 : 0x20),
  'uint16_t color565(uint8_t red, uint8_t green, uint8_t blue)': (m: Machine, _d: Shown, r: number, g: number, b: number) => (takes(m, 1), color565(r, g, b)),
  'void startWrite()': (m: Machine) => takes(m, 1),
  'void endWrite()': (m: Machine) => takes(m, 1),
  'void setAddrWindow(uint16_t x, uint16_t y, uint16_t w, uint16_t h)': (m: Machine, d: Shown, x: number, y: number, w: number, h: number) => d.window(m, x, y, w, h),
  'void pushColor(uint16_t color)': (m: Machine, d: Shown, c: number) => color(m, d, c, 1),
  'void writeColor(uint16_t color, uint32_t count)': (m: Machine, d: Shown, c: number, n: number) => color(m, d, c, n),
  'void writePixels(uint16_t* colors, uint32_t count, bool block = true, bool bigEndian = false)': (m: Machine, d: Shown, r: Ref, n: number) => {
    if (d.ready(m)) d.cable.pour(m, Array.from({ length: n }, (_, i) => Number(r.at[r.i + i] ?? 0)), n);
  },
  'void writePixel(int16_t x, int16_t y, uint16_t color)': (m: Machine, d: Shown, x: number, y: number, c: number) => d.draw(m, () => d.pixel(x, y, c)),
  'void writeFillRect(int16_t x, int16_t y, int16_t w, int16_t h, uint16_t color)': (m: Machine, d: Shown, x: number, y: number, w: number, h: number, c: number) => d.draw(m, () => d.rect(x, y, w, h, c)),
  'void writeFastHLine(int16_t x, int16_t y, int16_t w, uint16_t color)': (m: Machine, d: Shown, x: number, y: number, w: number, c: number) => d.draw(m, () => d.rect(x, y, w, 1, c)),
  'void writeFastVLine(int16_t x, int16_t y, int16_t h, uint16_t color)': (m: Machine, d: Shown, x: number, y: number, h: number, c: number) => d.draw(m, () => d.rect(x, y, 1, h, c)),
  'void writeLine(int16_t x0, int16_t y0, int16_t x1, int16_t y1, uint16_t color)': (m: Machine, d: Shown, a: number, b: number, c: number, e: number, k: number) => d.draw(m, () => d.line(a, b, c, e, k)),
  'void sendCommand(uint8_t command)': (m: Machine, d: Shown, c: number) => d.order(m, c),
  'void sendCommand(uint8_t command, const uint8_t* data, uint8_t count)': (m: Machine, d: Shown, c: number, r: Ref, n: number) => d.order(m, c, ...listed(r, n)),
  'void setSPISpeed(uint32_t hertz)': (_m: Machine, d: Shown, hertz: number) => void (d.cable.hertz = hertz),
};

/** Names of colors of 16 bits, as a library writes them: `GC9A01A_RED`. */
export const words = (start: string, list: Record<string, number>): Record<string, [string, number]> => Object.fromEntries(Object.entries(list).map(([k, v]) => [`${start}${k}`, ['uint16_t', v]]));
