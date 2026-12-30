import type { Picture } from '@coff/project';
import { Canvas } from './device.ts';
import { SpiScreen } from './tft-screen.ts';

const SIDE = 200;
/** Bytes of one line: 200 dots, eight in a byte. */
const ROW = SIDE / 8;
/** Seconds: a whole refresh with its flashing, a partial one, switching the high voltage on and off. */
const TAKES = { full: 2, part: 0.3, on: 0.1, off: 0.14 };
const INK = 0x1d1e20;

/**
 * The chip SSD1681 with electronic paper of 200 x 200 dots, black and white. The program fills a memory and
 * then has the picture refreshed. The grains of color keep their place, so the picture stays without power.
 */
export class Paper extends SpiScreen {
  /** The new picture, and the one that a partial refresh compares it with. A 1 is white. */
  private readonly fresh = new Uint8Array(SIDE * ROW);
  private readonly before = new Uint8Array(SIDE * ROW);
  /** What the paper shows, line by line of the memory, and what it showed before the last refresh. A 1 is white. */
  private readonly shown = new Uint8Array(SIDE * ROW).fill(255);
  private readonly old = new Uint8Array(SIDE * ROW).fill(255);
  private readonly canvas = new Canvas(SIDE, SIDE);
  private drawn = '';

  private command = 0;
  private given: number[] = [];
  private asleep = false;
  /** Until this second the chip changes the picture and takes no commands. */
  ready = 0;
  /** The last refresh goes through all its colors. */
  private flashes = false;
  private begun = 0;

  private down = false;
  private entry = 3;
  private box = [0, ROW - 1, 0, SIDE - 1];
  private x = 0;
  private y = 0;
  private sequence = 0xff;
  private option = 0;
  /** With this the chip itself remembers the last picture for the next partial refresh. */
  private remembers = false;

  override start(): void {
    this.ready = 0;
    this.asleep = false;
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
    Object.assign(this, { command: 0, given: [], down: false, entry: 3, box: [0, ROW - 1, 0, SIDE - 1], x: 0, y: 0, sequence: 0xff, option: 0, remembers: false });
  }

  get working(): boolean {
    return this.asleep || this.site.now() < this.ready;
  }

  /** Sets the busy pin. A single pulse ends by itself when the work is done. */
  private busy(): void {
    const pin = this.job('busy');
    if (pin === undefined) return;
    this.site.drive(pin, 'low', this.supply);
    const left = this.ready - this.site.now();
    if (this.asleep) this.site.drive(pin, 'high', this.supply);
    else if (left > 0) this.site.drive(pin, { duty: SHARE, hertz: SHARE / left }, this.supply);
  }

  /** The converter chip on the module gives a 1 as high as the supply. */
  private get supply(): number {
    const pin = this.site.item.pins.find((p) => p.kind === 'supply')?.id;
    return (pin === undefined ? undefined : this.site.volts(pin)) ?? 3.3;
  }

  protected order(byte: number): void {
    if (this.working) return;
    this.command = byte;
    this.given = [];
    if (byte === 0x12) this.plain();
    else if (byte === 0x20) this.refresh();
  }

  protected data(byte: number): undefined {
    if (this.working) return undefined;
    const { command: c } = this;
    if (c === 0x24 || c === 0x26) return void this.store(c === 0x24 ? this.fresh : this.before, byte);
    if (this.given.length < 12) this.given.push(byte);
    const v = this.given;
    const last = v.length - 1;
    if (c === 0x01 && last === 2) this.down = (byte & 1) === 1;
    else if (c === 0x10 && last === 0) {
      this.asleep = (byte & 3) !== 0;
      this.busy();
    } else if (c === 0x11 && last === 0) this.entry = byte & 7;
    else if (c === 0x21 && last === 0) this.option = byte;
    else if (c === 0x22 && last === 0) this.sequence = byte;
    else if (c === 0x37 && last === 5) this.remembers = (byte & 0x40) !== 0;
    else if (c === 0x44 && last < 2) this.box[last] = byte & 0x3f;
    else if (c === 0x45 && last < 4) this.box[2 + (last >> 1)] = last & 1 ? v[last - 1]! + 256 * (byte & 1) : byte;
    else if (c === 0x4e && last === 0) this.x = byte & 0x3f;
    else if (c === 0x4f && last < 2) this.y = last ? v[0]! + 256 * (byte & 1) : byte;
    return undefined;
  }

  /** Eight dots for one of the two memories. The place moves on inside the window. */
  private store(ram: Uint8Array, byte: number): void {
    if (this.x < ROW && this.y < SIDE) ram[this.y * ROW + this.x] = byte;
    const [x0, x1, y0, y1] = this.box as [number, number, number, number];
    const across = this.entry & 1 ? 1 : -1;
    const along = this.entry & 2 ? 1 : -1;
    const nextX = (): boolean => {
      const end = this.x === x1;
      this.x = end ? x0 : (this.x + across) & 0x3f;
      return end;
    };
    const nextY = (): boolean => {
      const end = this.y === y1;
      this.y = end ? y0 : (this.y + along) & 0x1ff;
      return end;
    };
    if (this.entry & 4) nextY() && nextX();
    else nextX() && nextY();
  }

  /** Runs the steps that command 0x22 has chosen. */
  private refresh(): void {
    const now = this.site.now();
    const { sequence: s, shown, fresh, before } = this;
    let lasts = 0;
    if (s & 0x04) {
      const part = (s & 0x08) !== 0;
      lasts = part ? TAKES.part : TAKES.full;
      this.old.set(shown);
      this.begun = now;
      this.flashes = !part;
      // The option inverts the black and white memory or takes it as empty.
      const see = (i: number) => (this.option & 0x04 ? 0 : this.option & 0x08 ? ~fresh[i]! & 255 : fresh[i]!);
      for (let i = 0; i < shown.length; i++) {
        const line = this.down ? (SIDE - 1 - Math.floor(i / ROW)) * ROW + (i % ROW) : i;
        const v = see(i);
        // A partial refresh only moves the dots that differ from the picture before.
        const moves = part ? v ^ before[i]! : 255;
        shown[line] = (shown[line]! & ~moves) | (v & moves);
      }
      if (part && this.remembers) before.set(fresh);
    } else if (s & 0x40) lasts = TAKES.on;
    else if (s & 0x02) lasts = TAKES.off;
    if (!lasts) return;
    this.ready = now + lasts;
    this.version++;
    this.busy();
  }

  /** The whole picture jumps between black and white before a new one settles. */
  private phase(): number {
    const part = (this.site.now() - this.begun) / TAKES.full;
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
    const { canvas, shown, old } = this;
    // The flexible strip of the panel is on the left side of the module. The first line of the memory lies
    // across from it, and each line runs from the top to the bottom.
    for (let line = 0; line < SIDE; line++)
      for (let i = 0; i < SIDE; i++) {
        const at = line * ROW + (i >> 3);
        const bit = 7 - (i & 7);
        const white = phase === 0 ? !((old[at]! >> bit) & 1) : phase === 1 ? false : phase === 2 ? true : phase === 3 ? !((shown[at]! >> bit) & 1) : (shown[at]! >> bit) & 1;
        canvas.set(SIDE - 1 - line, i, INK, white ? 0 : 255);
      }
    canvas.version++;
    return canvas;
  }
}

/** Share of the pulse at the busy pin. So small that the next one would come after hours. */
const SHARE = 1e-4;
