import { LETTERS } from './text-letters.ts';

/**
 * The chip behind every text display, HD44780 or one that does the same. It remembers 80 characters and
 * shows some of them. All it gets are bytes, whole ones or in two halves.
 */
export class Controller {
  /** Goes up with everything that may change the picture. */
  version = 0;
  /** Two lines of 40 characters, or one line of 80. */
  private readonly memory = new Uint8Array(80);
  /** Dots of the eight characters that a program can draw itself. */
  private readonly shapes = new Uint8Array(64);
  two = false;
  on = false;
  /** Where the next character goes, in `shapes` while `shaping`. */
  private place = 0;
  private shaping = false;
  private step = 1;
  /** The text moves instead of the cursor. */
  private slides = false;
  private shift = 0;
  private cursor = false;
  private blink = false;
  /** Eight data wires. With four, each byte comes in two halves. */
  eight = true;
  private half: number | undefined;

  /** As after switching on. */
  start(): void {
    this.memory.fill(32);
    // Nobody clears the own characters. There is noise in them until a program draws some.
    this.shapes.forEach((_, i) => (this.shapes[i] = (i * 73 + 41) ^ (i * i * 5)));
    Object.assign(this, { two: false, on: false, place: 0, shaping: false, step: 1, slides: false, shift: 0, cursor: false, blink: false, eight: true, half: undefined });
    this.version++;
  }

  /** The enable pin went down. `letter`: the pin RS is 1. `wires`: the eight data pins, those without a wire are 1. */
  take(letter: boolean, wires: number): void {
    const byte = this.join(wires);
    if (byte === undefined) return;
    if (letter) this.store(byte);
    else this.order(byte);
    this.version++;
  }

  private join(wires: number): number | undefined {
    if (this.eight) return wires;
    const { half } = this;
    this.half = half === undefined ? wires & 0xf0 : undefined;
    return half === undefined ? undefined : half | (wires >> 4);
  }

  /** What the chip puts on its data pins when it is asked. It is never busy here. */
  give(letter: boolean): number {
    if (!this.eight && this.half !== undefined) {
      const { half } = this;
      this.half = undefined;
      return (half << 4) & 0xf0;
    }
    let byte = this.shaping || !this.two || this.place < 40 ? this.place : this.place - 40 + 0x40;
    if (letter) {
      byte = (this.shaping ? this.shapes : this.memory)[this.place]!;
      this.walk(this.step);
    }
    if (this.eight) return byte;
    this.half = byte;
    return byte & 0xf0;
  }

  /** From the end of a line the way goes on to the next one, and from the last place to the first. */
  private walk(by: number): void {
    const size = this.shaping ? 64 : 80;
    this.place = (this.place + by + size) % size;
  }

  private store(byte: number): void {
    (this.shaping ? this.shapes : this.memory)[this.place] = byte;
    if (this.slides && !this.shaping) this.shift += this.step;
    this.walk(this.step);
  }

  private order(byte: number): void {
    if (byte & 0x80) {
      const address = byte & 0x7f;
      this.shaping = false;
      this.place = this.two ? (address & 0x40 ? 40 : 0) + ((address & 0x3f) % 40) : address % 80;
    } else if (byte & 0x40) {
      this.shaping = true;
      this.place = byte & 63;
    } else if (byte & 0x20) {
      this.eight = (byte & 0x10) > 0;
      this.two = (byte & 0x08) > 0;
      this.half = undefined;
    } else if (byte & 0x10) {
      const by = byte & 4 ? 1 : -1;
      if (byte & 8) this.shift -= by;
      else this.walk(by);
    } else if (byte & 0x08) [this.on, this.cursor, this.blink] = [(byte & 4) > 0, (byte & 2) > 0, (byte & 1) > 0];
    else if (byte & 0x04) [this.step, this.slides] = [byte & 2 ? 1 : -1, (byte & 1) > 0];
    else if (byte) {
      [this.place, this.shift, this.shaping] = [0, 0, false];
      if (byte === 1) {
        this.memory.fill(32);
        this.step = 1;
      }
    }
  }

  get blinks(): boolean {
    return this.on && this.blink && !this.shaping;
  }

  /** The place in the memory that is seen here on the glass, or undefined where the chip lights nothing. */
  private placeAt(column: number, row: number, columns: number): number | undefined {
    // On glass with four rows the third one goes on where the first one ends, and the fourth behind the second.
    const line = row & 1;
    if (line && !this.two) return undefined;
    const size = this.two ? 40 : 80;
    return line * 40 + ((((row >> 1) * columns + column + this.shift) % size) + size) % size;
  }

  /** The letter that stands here: a space for nothing, `#` for one that the program has drawn, `?` for one that no keyboard has. */
  letter(column: number, row: number, columns: number): string {
    const place = this.placeAt(column, row, columns);
    const code = place === undefined || !this.on ? 32 : this.memory[place]!;
    return code < 16 ? '#' : code === 0xdf ? '°' : code >= 32 && code < 127 ? String.fromCharCode(code) : '?';
  }

  /** The eight rows of dots of the character that stands here on the glass, or undefined where the chip lights nothing. */
  cell(column: number, row: number, columns: number, covered: boolean): Uint8Array | undefined {
    const place = this.placeAt(column, row, columns);
    if (place === undefined) return undefined;
    if (!this.on) return EMPTY;
    const code = this.memory[place]!;
    const rows = code < 16 ? this.shapes.subarray((code & 7) * 8, (code & 7) * 8 + 8) : LETTERS.subarray(code * 8, code * 8 + 8);
    if (this.shaping || place !== this.place) return rows;
    if (this.blink && covered) return FULL;
    return this.cursor ? Uint8Array.from(rows, (dots, i) => (i === 7 ? 31 : dots)) : rows;
  }
}

const EMPTY = new Uint8Array(8);
const FULL = new Uint8Array(8).fill(31);
