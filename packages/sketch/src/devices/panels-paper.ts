import { itemScreens } from '@coff/catalog';
import type { Picture } from '@coff/project';
import { Canvas, type Site } from './device.ts';
import { SlowScreen } from './glow-screen.ts';

/** The memory of the chip: 296 lines of 176 dots, eight in a byte. */
const WIDE = 22;
const LINES = 296;
/** Seconds: a whole refresh with its flashing, a partial one, switching the high voltage on and off. */
const TAKES = { full: 3, part: 0.42, on: 0.1, off: 0.15 };
/** Share of the pulse at the busy pin. So small that the next one would come after hours. */
const SHARE = 1e-4;
/** Heights and widths of the pattern that commands 0x46 and 0x47 write. */
const STEPS = [8, 16, 32, 64, 128, 256, 296, Infinity];

const [BLACK, WHITE, RED] = [0, 1, 2];
const INKS = [0x1d1e20, 0, 0xb3261e];

/**
 * The chip SSD1680 with electronic paper of up to 296 x 176 dots. The program fills a memory and then has the
 * picture refreshed. The grains of color keep their place, so the picture stays without power.
 * Left out: waveforms and voltages of one's own, shades of gray, reading back, the start line 0x0F and the
 * order of the lines (bits GD and SM of 0x01), which belong to the glass.
 */
export class Sheet extends SlowScreen {
  /** The third color of a panel for red, and how long its whole refresh takes. */
  protected readonly red: boolean = false;
  protected readonly full: number = TAKES.full;
  /** The two memories. Black and white: the new picture and the one before. With red: a 1 in the second is red. */
  private readonly fresh = new Uint8Array(WIDE * LINES);
  private readonly before = new Uint8Array(WIDE * LINES);
  /** Lines of the glass and dots in each of them. */
  private readonly lines: number;
  private readonly dots: number;
  /** What the paper shows now and showed before the last refresh, one place for each dot. */
  private readonly shown: Uint8Array;
  private readonly old: Uint8Array;
  private readonly canvas: Canvas;
  private drawn = '';

  private command = 0;
  private given: number[] = [];
  private asleep = false;
  /** Until this second the chip changes the picture and takes no commands. */
  ready = 0;
  private flashes = false;
  private begun = 0;

  private count = LINES;
  private down = false;
  private entry = 3;
  private box: [x0: number, x1: number, y0: number, y1: number] = [0, WIDE - 1, 0, LINES - 1];
  private x = 0;
  private y = 0;
  private sequence = 0xff;
  private option = 0;
  /** With this the chip itself remembers the last picture for the next partial refresh. */
  private remembers = false;

  constructor(site: Site) {
    super(site);
    [this.lines, this.dots] = itemScreens(site.item)[0]?.pixels ?? [250, 122];
    this.canvas = new Canvas(this.lines, this.dots);
    this.shown = new Uint8Array(this.lines * this.dots).fill(WHITE);
    this.old = this.shown.slice();
  }

  override start(): void {
    // The memories hold noise until the program fills them.
    for (let i = 0; i < this.fresh.length; i++) {
      this.fresh[i] = (i * 73 + (i >> 5) * 151 + 17) & 255;
      this.before[i] = (i * 41 + (i >> 4) * 97 + 5) & 255;
    }
    super.start();
  }

  protected restart(): void {
    // Only the reset pin wakes the chip, and it also breaks a refresh off.
    this.asleep = false;
    this.ready = 0;
    this.plain();
    this.busy();
  }

  private plain(): void {
    Object.assign(this, { command: 0, given: [], count: LINES, down: false, entry: 3, box: [0, WIDE - 1, 0, LINES - 1], x: 0, y: 0, sequence: 0xff, option: 0, remembers: false });
  }

  get working(): boolean {
    return this.asleep || this.site.now() < this.ready;
  }

  /** Sets the busy pin. A single pulse ends by itself when the work is done. */
  private busy(): void {
    const pin = this.job('busy');
    if (pin === undefined) return;
    // The converter chip on the module gives a 1 as high as the supply.
    const supply = this.site.item.pins.find((p) => p.kind === 'supply')?.id;
    const volts = (supply === undefined ? undefined : this.site.volts(supply)) ?? 3.3;
    const left = this.ready - this.site.now();
    this.site.drive(pin, 'low', volts);
    if (this.asleep) this.site.drive(pin, 'high', volts);
    else if (left > 0) this.site.drive(pin, { duty: SHARE, hertz: SHARE / left }, volts);
  }

  protected order(byte: number): void {
    if (this.working) return;
    this.command = byte;
    this.given = [];
    if (byte === 0x12) this.plain();
    else if (byte === 0x20) this.refresh();
  }

  protected data(byte: number): undefined {
    if (this.working) return;
    const { command: c, given: v } = this;
    if (c === 0x24 || c === 0x26) return void this.store(c === 0x24 ? this.fresh : this.before, byte);
    const n = v.push(byte);
    if (n > 10) v.length = 10;
    else if (c === 0x01 && n === 2) this.count = Math.min(LINES, v[0]! + 256 * (byte & 1) + 1);
    else if (c === 0x01 && n === 3) this.down = (byte & 1) === 1;
    else if (c === 0x10 && n === 1) {
      this.asleep = (byte & 3) !== 0;
      this.busy();
    } else if (c === 0x11 && n === 1) this.entry = byte & 7;
    else if (c === 0x21 && n === 1) this.option = byte;
    else if (c === 0x22 && n === 1) this.sequence = byte;
    else if (c === 0x37 && n === 6) this.remembers = (byte & 0x40) !== 0;
    else if (c === 0x44 && n < 3) this.box[n - 1] = byte & 0x3f;
    else if (c === 0x45 && n < 5) this.box[n < 3 ? 2 : 3] = n & 1 ? byte : v[n - 2]! + 256 * (byte & 1);
    else if ((c === 0x46 || c === 0x47) && n === 1) this.pattern(c === 0x47 ? this.fresh : this.before, byte);
    else if (c === 0x4e && n === 1) this.x = byte & 0x3f;
    else if (c === 0x4f && n < 3) this.y = n === 1 ? byte : v[0]! + 256 * (byte & 1);
  }

  /** Eight dots for one of the two memories. The place moves on inside the window. */
  private store(ram: Uint8Array, byte: number): void {
    if (this.x < WIDE && this.y < LINES) ram[this.y * WIDE + this.x] = byte;
    const [x0, x1, y0, y1] = this.box;
    const nextX = (): boolean => {
      const end = this.x === x1;
      this.x = end ? x0 : (this.x + (this.entry & 1 ? 1 : -1)) & 0x3f;
      return end;
    };
    const nextY = (): boolean => {
      const end = this.y === y1;
      this.y = end ? y0 : (this.y + (this.entry & 2 ? 1 : -1)) & 0x1ff;
      return end;
    };
    if (this.entry & 4) nextY() && nextX();
    else nextX() && nextY();
  }

  /** The chip fills a memory by itself, with one value or with a chessboard. */
  private pattern(ram: Uint8Array, byte: number): void {
    const [high, wide] = [STEPS[(byte >> 4) & 7]!, (byte & 7) === 5 ? 176 : (byte & 7) > 5 ? Infinity : STEPS[byte & 7]!];
    for (let y = 0; y < LINES; y++) for (let x = 0; x < WIDE; x++) ram[y * WIDE + x] = ((byte >> 7) ^ Math.floor(y / high) ^ Math.floor((x * 8) / wide)) & 1 ? 255 : 0;
  }

  /** Runs the steps that command 0x22 has chosen. */
  private refresh(): void {
    const now = this.site.now();
    const { sequence: s, option } = this;
    let lasts = 0;
    if (s & 0x04) {
      const part = (s & 0x08) !== 0;
      lasts = part && !this.red ? TAKES.part : this.full;
      this.old.set(this.shown);
      this.begun = now;
      this.flashes = !part || this.red;
      this.settle(part, option & 15, option >> 4);
      if (part && this.remembers) this.before.set(this.fresh);
    } else if (s & 0x40) lasts = TAKES.on;
    else if (s & 0x02) lasts = TAKES.off;
    if (!lasts) return;
    this.ready = now + lasts;
    this.version++;
    this.busy();
  }

  /** Brings the memories to the paper. The options take a memory as empty or turn it over. */
  private settle(part: boolean, option: number, second: number): void {
    const see = (byte: number, how: number) => (how & 4 ? 0 : how & 8 ? ~byte & 255 : byte);
    const { shown, dots, lines, count, fresh, before, red } = this;
    for (let line = 0; line < lines; line++) {
      const from = this.down ? count - 1 - line : line;
      // Lines that the chip was not told about are not driven.
      if (from < 0 || from >= count) continue;
      for (let i = 0; i < dots; i++) {
        const [at, bit] = [from * WIDE + (i >> 3), 7 - (i & 7)];
        const a = (see(fresh[at]!, option) >> bit) & 1;
        const b = (see(before[at]!, second) >> bit) & 1;
        if (red) shown[line * dots + i] = b ? RED : a;
        // A partial refresh only moves the dots that differ from the picture before.
        else if (!part || a !== b) shown[line * dots + i] = a;
      }
    }
  }

  /** The whole picture jumps between black and white before a new one settles. */
  private phase(): number {
    const part = (this.site.now() - this.begun) / this.full;
    return this.flashes && part >= 0 && part < 1 ? Math.floor(part * 4) : 4;
  }

  /** The grains stay where they are. */
  override resume(before: this): void {
    this.shown.set(before.shown);
    this.version++;
  }

  override remains(): Picture | undefined {
    return this.picture();
  }

  override picture(): Picture {
    const phase = this.phase();
    const stamp = `${this.version} ${phase}`;
    if (stamp === this.drawn) return this.canvas;
    this.drawn = stamp;
    const { canvas, shown, old, lines, dots } = this;
    // Seen with the flexible strip of the glass on the left, the first line of the memory is the right column
    // of the picture, and each line runs from the top to the bottom.
    for (let line = 0; line < lines; line++)
      for (let i = 0; i < dots; i++) {
        const at = line * dots + i;
        const ink = phase === 0 ? (old[at] === WHITE ? BLACK : WHITE) : phase === 1 ? BLACK : phase === 2 ? WHITE : phase === 3 ? (shown[at] === WHITE ? BLACK : WHITE) : shown[at]!;
        canvas.set(lines - 1 - line, i, INKS[ink]!, ink === WHITE ? 0 : 255);
      }
    canvas.version++;
    return canvas;
  }
}

/** The same chip on paper that also has red grains. Those move slowly, and there is no quick refresh. */
export class RedSheet extends Sheet {
  protected override readonly red = true;
  protected override readonly full = 15;
}
