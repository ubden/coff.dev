import { itemScreens } from '@coff/catalog';
import type { Picture } from '@coff/project';
import { Canvas, type Port } from './device.ts';
import { SlowScreen, sorted } from './glow-screen.ts';

/** Bytes that follow a command. The rest has none. */
const FOLLOW: Record<number, number> = { 0x20: 1, 0x21: 2, 0x22: 2, 0x23: 1, 0x26: 6, 0x27: 6, 0x29: 5, 0x2a: 5, 0x81: 1, 0x8d: 1, 0xa3: 2, 0xa8: 1, 0xad: 1, 0xd3: 1, 0xd5: 1, 0xd6: 1, 0xd9: 1, 0xda: 1, 0xdb: 1 };
/** Pictures between two steps of a scroll, by the number in the command. */
const FRAMES = [5, 64, 128, 256, 3, 4, 25, 2];
const WHITE = 0xe6f4ff;

/**
 * The display chips SSD1306 and SH1106: a memory with one bit for each dot, eight dots in a byte. They listen
 * to I2C, or to SPI where the item names the pin that tells commands from dots.
 */
export class Oled extends SlowScreen {
  /** The SH1106 has a memory 4 dots wider than the glass and knows only one way to walk through it. */
  private readonly wide = this.site.item.works!.as === 'sh1106';
  private readonly columns = this.wide ? 132 : 128;
  private readonly glass = itemScreens(this.site.item)[0];
  private readonly size = this.glass?.pixels ?? [128, 64];
  /** Narrow glasses hang in the middle of the columns. */
  private readonly left = (128 - this.size[0]) >> 1;
  /** The color of each row of dots. */
  private readonly inks = (this.glass?.colors ?? []).flatMap(([color, rows]) => new Array<number>(rows).fill(parseInt(color.slice(1), 16)));
  private readonly ram = new Uint8Array(132 * 8);
  private readonly canvas = new Canvas(...this.size);
  private drawn = -1;
  private pending: number[] = [];
  private on = false;
  private pump = false;
  private inverse = false;
  private all = false;
  private contrast = 127;
  private mirrored = true;
  private upside = true;
  private first = 0;
  private offset = 0;
  private rows = 64;
  private pattern = 0x12;
  private mode = 2;
  private window = [0, 127, 0, 7];
  private column = 0;
  private page = 0;
  private scroll: { left: boolean; from: number; to: number; seconds: number; up: number; begin: number } | undefined;
  private plan: number[] | undefined;

  override get ports(): Port[] {
    return this.job('command') === undefined ? [] : super.ports;
  }

  override start(): void {
    super.start();
    // After switching on there is noise in the memory.
    for (let i = 0; i < this.ram.length; i++) this.ram[i] = (i * 73 + (i >> 3) * 151 + 17) & 255;
  }

  protected override restart(): void {
    Object.assign(this, { pending: [], on: false, pump: this.wide, inverse: false, all: false, contrast: 127, mirrored: false, upside: false, first: 0, offset: 0, rows: 64, pattern: 0x12, mode: 2, window: [0, this.columns - 1, 0, 7], column: 0, page: 0, scroll: undefined });
    this.version++;
  }

  override receive(bytes: readonly number[]): boolean {
    if (this.held) return false;
    sorted(bytes, (b) => this.order(b), (b) => this.data(b));
    return true;
  }

  protected override data(byte: number): undefined {
    if (this.page < 8 && this.column < this.columns) this.ram[this.page * 132 + this.column] = byte;
    this.version++;
    const [left, right, top, bottom] = this.window as [number, number, number, number];
    if (this.mode === 2) {
      this.column = this.wide ? Math.min(this.columns, this.column + 1) : (this.column + 1) % 128;
    } else if (this.mode === 1) {
      if (++this.page > bottom) {
        this.page = top;
        if (++this.column > right) this.column = left;
      }
    } else if (++this.column > right) {
      this.column = left;
      if (++this.page > bottom) this.page = top;
    }
  }

  protected override order(byte: number): void {
    this.pending.push(byte);
    const [c, ...v] = this.pending as [number, ...number[]];
    if (v.length < (FOLLOW[c] ?? 0) && !(this.wide && [0x20, 0x21, 0x22].includes(c))) return;
    this.pending = [];
    this.version++;
    if (c < 0x10) this.column = (this.column & 0xf0) | c;
    else if (c < 0x20) this.column = (this.column & 0x0f) | ((c & 15) << 4);
    else if (c >= 0x40 && c < 0x80) this.first = c & 63;
    else if (c >= 0xb0 && c < 0xb8) this.page = c & 7;
    else if (c === 0x20 && !this.wide) this.mode = v[0]! & 3;
    else if (c === 0x21 && !this.wide) [this.window[0], this.window[1], this.column] = [v[0]! & 127, v[1]! & 127, v[0]! & 127];
    else if (c === 0x22 && !this.wide) [this.window[2], this.window[3], this.page] = [v[0]! & 7, v[1]! & 7, v[0]! & 7];
    else if (c === 0x81) this.contrast = v[0]!;
    else if (c === 0x8d) this.pump = (v[0]! & 4) > 0;
    else if (c === 0xad && this.wide) this.pump = (v[0]! & 1) > 0;
    else if (c === 0xa0 || c === 0xa1) this.mirrored = c === 0xa1;
    else if (c === 0xa4 || c === 0xa5) this.all = c === 0xa5;
    else if (c === 0xa6 || c === 0xa7) this.inverse = c === 0xa7;
    else if (c === 0xa8) this.rows = Math.max(16, (v[0]! & 63) + 1);
    else if (c === 0xae || c === 0xaf) this.on = c === 0xaf;
    else if (c === 0xc0 || c === 0xc8) this.upside = c === 0xc8;
    else if (c === 0xd3) this.offset = v[0]! & 63;
    else if (c === 0xda) this.pattern = v[0]!;
    else if (c === 0x26 || c === 0x27 || c === 0x29 || c === 0x2a) this.plan = [c, ...v];
    else if (c === 0x2f && this.plan) {
      const [how, , from, speed, to, up] = this.plan as [number, number, number, number, number, number];
      this.scroll = { left: how === 0x27 || how === 0x2a, from: from & 7, to: to & 7, seconds: FRAMES[speed & 7]! / 105, up: how > 0x28 ? up & 63 : 0, begin: this.site.now() };
    } else if (c === 0x2e) this.scroll = undefined;
  }

  override picture(): Picture | undefined {
    if (!this.on || !this.pump) return undefined;
    const { scroll } = this;
    const steps = scroll ? Math.floor((this.site.now() - scroll.begin) / scroll.seconds) : 0;
    const stamp = this.version * 4096 + (steps & 4095);
    if (stamp === this.drawn) return this.canvas;
    this.drawn = stamp;
    const [width, height] = this.size;
    const { ram, canvas, left, inks } = this;
    // The lines of a small glass hang at the first outputs of the chip, which scans them backwards.
    const skip = width < 128 ? this.rows - height : 0;
    // Even at the lowest contrast the dots can be seen in a room.
    const alpha = 110 + Math.round((145 * this.contrast) / 255);
    const usual = height === 32 ? 0x02 : 0x12;
    for (let y = 0; y < height; y++) {
      const line = this.upside ? y + skip : height - 1 - y;
      // With the setting for another glass the lines arrive in another order.
      const com = (this.pattern & 0x10) === (usual & 0x10) ? line : usual & 0x10 ? (line >> 1) + (line & 1) * 32 : (line * 2) % 64;
      const row = (com + this.first + this.offset + (scroll?.up ?? 0) * steps) & 63;
      const page = row >> 3;
      const turns = scroll && page >= scroll.from && page <= scroll.to ? (scroll.left ? steps : -steps) : 0;
      const ink = inks[y] ?? WHITE;
      for (let x = 0; x < width; x++) {
        const c = x + left;
        const at = this.wide ? (this.mirrored ? c + 2 : 129 - c) : (((this.mirrored ? c : 127 - c) + turns) % 128 + 128) % 128;
        const bit = this.all || ((ram[page * 132 + at]! >> (row & 7)) & 1) === 1;
        canvas.set(x, y, ink, com >= 0 && com < this.rows && bit !== this.inverse ? alpha : 0);
      }
    }
    canvas.version++;
    return canvas;
  }
}
