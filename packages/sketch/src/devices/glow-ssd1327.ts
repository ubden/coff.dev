import { itemScreens } from '@coff/catalog';
import type { Picture } from '@coff/project';
import { Canvas, type Port } from './device.ts';
import { SlowScreen, sorted, supplyOf } from './glow-screen.ts';

const WHITE = 0xe9f3f5;
/** Bytes that follow a command. The rest has none. */
const FOLLOW: Record<number, number> = { 0x15: 2, 0x26: 7, 0x27: 7, 0x75: 2, 0x81: 1, 0xa0: 1, 0xa1: 1, 0xa2: 1, 0xa8: 1, 0xab: 1, 0xb1: 1, 0xb3: 1, 0xb5: 1, 0xb6: 1, 0xb8: 15, 0xbc: 1, 0xbe: 1, 0xd5: 1, 0xfd: 1 };
/** How long each of the 16 greys shines after switching on. The first two are dark. */
const LINEAR = Array.from({ length: 16 }, (_, i) => Math.max(0, i - 1) * 2);

/**
 * The display chip SSD1327: 128 x 128 dots with 16 greys, two dots in a byte. It works on SPI or, on parts
 * with an address in the catalogue, on I2C. The bytes behind a command come as commands too.
 * Not calculated: scrolling by the chip itself, and settings for clock, charge and voltage.
 */
export class Ssd1327 extends SlowScreen {
  private readonly size = itemScreens(this.site.item)[0]?.pixels ?? [128, 128];
  private readonly ram = new Uint8Array(64 * 128);
  private readonly canvas = new Canvas(...this.size);
  private drawn = -1;
  private pending: number[] = [];
  private on = false;
  private locked = false;
  private contrast = 127;
  private remap = 0;
  private first = 0;
  private offset = 0;
  private rows = 128;
  private mode = 0;
  private greys: number[] = LINEAR;
  /** Columns and rows that are filled, two dots to a column. */
  private window = [0, 63, 0, 127];
  private column = 0;
  private row = 0;
  /** Sum of the times of all dots. */
  private sum = 0;

  override get ports(): Port[] {
    // Wired for I2C there is no clock for SPI. Others look at the first entry, so it is there but leads nowhere.
    return this.site.item.i2c ? [{ clock: '' }] : super.ports;
  }

  override start(): void {
    // After switching on there is noise in the memory.
    for (let i = 0; i < this.ram.length; i++) this.ram[i] = (i * 109 + (i >> 5) * 139 + 53) & 255;
    super.start();
  }

  protected restart(): void {
    Object.assign(this, { pending: [], on: false, locked: false, contrast: 127, remap: 0, first: 0, offset: 0, rows: 128, mode: 0, window: [0, 63, 0, 127], column: 0, row: 0 });
    this.shades(LINEAR);
    this.changed();
  }

  private shades(greys: number[]): void {
    this.greys = greys;
    this.sum = this.ram.reduce((sum, b) => sum + greys[b >> 4]! + greys[b & 15]!, 0);
  }

  override receive(bytes: readonly number[]): boolean {
    if (this.held) return false;
    sorted(bytes, (b) => this.order(b), (b) => this.data(b));
    return true;
  }

  protected data(byte: number): undefined {
    if (this.locked) return;
    const { greys } = this;
    const at = this.row * 64 + this.column;
    this.sum += greys[byte >> 4]! + greys[byte & 15]! - greys[this.ram[at]! >> 4]! - greys[this.ram[at]! & 15]!;
    this.ram[at] = byte;
    const [left, right, top, bottom] = this.window as [number, number, number, number];
    const along = () => (this.column >= right || this.column === 63 ? ((this.column = left), true) : (this.column++, false));
    const down = () => (this.row >= bottom || this.row === 127 ? ((this.row = top), true) : (this.row++, false));
    const [quick, slow] = this.remap & 4 ? [down, along] : [along, down];
    this.version++;
    // The current is worked out once for each line, not for each byte.
    if (quick()) {
      slow();
      this.changed();
    }
  }

  protected order(byte: number): void {
    this.pending.push(byte);
    const [c, ...v] = this.pending as [number, ...number[]];
    if (v.length < (FOLLOW[c] ?? 0)) return;
    this.pending = [];
    if (c === 0xfd) this.locked = (v[0]! & 4) > 0;
    if (this.locked) return;
    if (c === 0x15) [this.window[0], this.window[1], this.column] = [v[0]! & 63, v[1]! & 63, v[0]! & 63];
    else if (c === 0x75) [this.window[2], this.window[3], this.row] = [v[0]! & 127, v[1]! & 127, v[0]! & 127];
    else if (c === 0x81) this.contrast = v[0]!;
    else if (c === 0xa0) this.remap = v[0]!;
    else if (c === 0xa1) this.first = v[0]! & 127;
    else if (c === 0xa2) this.offset = v[0]! & 127;
    else if (c >= 0xa4 && c <= 0xa7) this.mode = c & 3;
    else if (c === 0xa8) this.rows = Math.max(16, (v[0]! & 127) + 1);
    else if (c === 0xae || c === 0xaf) this.on = c === 0xaf;
    else if (c === 0xb8) this.shades([0, ...v.map((t) => t & 63)]);
    else if (c === 0xb9) this.shades(LINEAR);
    this.changed();
  }

  private changed(): void {
    this.version++;
    const full = this.greys[15]! || 1;
    const share = [this.sum / (full * 16384), 1, 0, 1 - this.sum / (full * 16384)][this.mode]!;
    // The glass takes 32 mA at 15 V when every dot is white with the contrast 0x77. The voltage converter
    // on the board makes that out of the supply and loses about 15 percent.
    const watts = 0.032 * 15 * share * ((this.contrast + 1) / 120);
    this.site.load(this.on ? 0.0005 + watts / 0.85 / Math.max(3, supplyOf(this)) : 0.00001);
  }

  override picture(): Picture | undefined {
    if (!this.on) return undefined;
    if (this.version === this.drawn) return this.canvas;
    this.drawn = this.version;
    const { remap, greys, mode } = this;
    const [width, height] = this.size;
    const bright = 0.4 + (0.6 * this.contrast) / 255;
    // The eye sees half the light as much more than half as bright.
    const alphas = Array.from({ length: 16 }, (_, g) => Math.round(255 * bright * Math.sqrt(greys[mode === 3 ? 15 - g : g]! / (greys[15]! || 1))));
    for (let y = 0; y < height; y++) {
      // Every second line comes from the other side of the chip. Without that setting the lines are mixed up.
      const wired = remap & 64 ? y : (y >> 1) + (y & 1) * 64;
      const output = 127 - wired;
      const line = remap & 16 ? 127 - output : output;
      const n = (line + this.offset) & 127;
      const row = (n + this.first) & 127;
      for (let x = 0; x < width; x++) {
        const segment = 127 - x;
        const column = remap & 1 ? 63 - (segment >> 1) : segment >> 1;
        // The lower half of a byte belongs to the segment with the lower number, or the other way round.
        const upper = (segment & 1) !== ((remap >> 1) & 1);
        const byte = this.ram[row * 64 + column]!;
        const grey = mode === 1 ? 15 : mode === 2 ? 0 : upper ? byte >> 4 : byte & 15;
        this.canvas.set(x, y, WHITE, n < this.rows ? alphas[mode === 1 ? (greys[15] ? 15 : 0) : grey]! : 0);
      }
    }
    this.canvas.version++;
    return this.canvas;
  }
}
