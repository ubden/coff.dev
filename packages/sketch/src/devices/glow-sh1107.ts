import { itemScreens } from '@coff/catalog';
import type { Picture } from '@coff/project';
import { Canvas, Device, type Port } from './device.ts';
import { sorted, supplyOf } from './glow-screen.ts';

const WHITE = 0xe6f4ff;
/** Commands with one more byte behind them. */
const DOUBLE = new Set([0x81, 0xa8, 0xad, 0xd3, 0xd5, 0xd9, 0xdb, 0xdc]);
const ones = (byte: number): number => {
  let n = 0;
  for (let b = byte; b; b &= b - 1) n++;
  return n;
};

/**
 * The display chip SH1107 on I2C: 128 columns with 16 pages of eight dots. Glasses with 64 x 128 dots
 * use the outputs 96 to 127 and 0 to 31 for their columns, which is why every program for them sets the
 * offset 0x60. On boards they lie on their side, with the first column at the bottom.
 * Not calculated: SPI, and commands for clock, charge and voltage, which only change how evenly it shines.
 */
export class Sh1107 extends Device {
  private readonly size = itemScreens(this.site.item)[0]?.pixels ?? [128, 128];
  private readonly lying = this.size[1] < 128;
  private readonly wide = this.lying ? 64 : 128;
  private readonly ram = new Uint8Array(128 * 16);
  private readonly canvas = new Canvas(...this.size);
  private drawn = -1;
  private waiting: number | undefined;
  private on = false;
  private inverse = false;
  private all = false;
  private contrast = 128;
  private upside = false;
  private mirrored = false;
  private vertical = false;
  private first = 0;
  private offset = 0;
  private rows = 128;
  private column = 0;
  private page = 0;
  /** Dots that are 1, of those behind the glass. */
  private lit = 0;

  /** The parts come wired for I2C. */
  override get ports(): Port[] {
    return [];
  }

  override start(): void {
    Object.assign(this, { waiting: undefined, on: false, inverse: false, all: false, contrast: 128, upside: false, mirrored: false, vertical: false, first: 0, offset: 0, rows: 128, column: 0, page: 0, lit: 0 });
    // After switching on there is noise in the memory.
    for (let i = 0; i < this.ram.length; i++) this.ram[i] = (i * 89 + (i >> 4) * 157 + 29) & 255;
    for (let i = 0; i < this.ram.length; i++) if ((i & 127) < this.wide) this.lit += ones(this.ram[i]!);
    this.changed();
  }

  override receive(bytes: readonly number[]): boolean {
    sorted(bytes, (b) => this.order(b), (b) => this.store(b));
    this.changed();
    return true;
  }

  private store(byte: number): void {
    const at = this.page * 128 + this.column;
    if (this.column < this.wide) this.lit += ones(byte) - ones(this.ram[at]!);
    this.ram[at] = byte;
    if (this.vertical) this.page = (this.page + 1) & 15;
    else this.column = (this.column + 1) & 127;
  }

  private order(byte: number): void {
    const c = this.waiting ?? byte;
    if (this.waiting === undefined && DOUBLE.has(byte)) {
      this.waiting = byte;
      return;
    }
    this.waiting = undefined;
    if (c < 0x10) this.column = (this.column & 0x70) | c;
    else if (c < 0x18) this.column = (this.column & 0x0f) | ((c & 7) << 4);
    else if (c === 0x20 || c === 0x21) this.vertical = c === 0x21;
    else if (c === 0x81) this.contrast = byte;
    else if (c === 0xa0 || c === 0xa1) this.upside = c === 0xa1;
    else if (c === 0xa4 || c === 0xa5) this.all = c === 0xa5;
    else if (c === 0xa6 || c === 0xa7) this.inverse = c === 0xa7;
    else if (c === 0xa8) this.rows = (byte & 127) + 1;
    else if (c === 0xae || c === 0xaf) this.on = c === 0xaf;
    else if (c >= 0xb0 && c < 0xc0) this.page = c & 15;
    else if (c >= 0xc0 && c < 0xd0) this.mirrored = (c & 8) > 0;
    else if (c === 0xd3) this.offset = byte & 127;
    else if (c === 0xdc) this.first = byte & 127;
  }

  private changed(): void {
    this.version++;
    const whole = this.wide * 128;
    const share = this.all ? 1 : (this.inverse ? whole - this.lit : this.lit) / whole;
    // The larger glass takes 28.9 mA at 13.5 V when every dot shines with the contrast 0x4F. The voltage
    // converter on the board makes that out of the supply and loses about 15 percent.
    const watts = 0.0289 * 13.5 * share * (this.wide / 128) * ((this.contrast + 1) / 80);
    this.site.load(this.on ? 0.0003 + watts / 0.85 / Math.max(3, supplyOf(this)) : 0.00001);
  }

  override picture(): Picture | undefined {
    if (!this.on) return undefined;
    if (this.version === this.drawn) return this.canvas;
    this.drawn = this.version;
    const [width, height] = this.size;
    // Even at the lowest contrast the dots can be seen in a room.
    const alpha = 110 + Math.round((145 * this.contrast) / 255);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const [side, down] = this.lying ? [height - 1 - y, x] : [x, y];
        const output = this.lying ? (96 + side) & 127 : side;
        const line = ((this.mirrored ? 127 - output : output) - this.offset) & 127;
        const row = this.upside ? 127 - down : down;
        const bit = this.all || ((this.ram[(row >> 3) * 128 + ((line + this.first) & 127)]! >> (row & 7)) & 1) === 1;
        this.canvas.set(x, y, WHITE, line < this.rows && bit !== this.inverse ? alpha : 0);
      }
    }
    this.canvas.version++;
    return this.canvas;
  }
}
