import type { Item } from '@coff/catalog';
import { Device, type Glow } from './device.ts';
import { barOf, digitOf, digitsOf, fieldOf, seen } from './glow-lights.ts';

/** Bars of a digit with fourteen of them, in the order of the usual displays. */
const FOURTEEN = ['a', 'b', 'c', 'd', 'e', 'f', 'g1', 'g2', 'h', 'j', 'k', 'l', 'm', 'n', 'dp'];
/** Lights between the digits that share one line: the colon, and on the big display two dots on the left and one on top. */
const BETWEEN: Record<string, number> = { colon: 1, 'left-down': 2, 'left-up': 3, point: 4 };
/** Turns of the digits. The third one belongs to the colon. */
const TURNS = [0, 1, 3, 4];

/** The colors of a matrix that has two lights in each place, as 0xrrggbb: the one of the low byte first. */
function pairOf(item: Item): [number, number] | undefined {
  for (const shape of item.drawing ?? []) {
    const both = (shape as { both?: unknown }).both;
    if (Array.isArray(both)) return both.map((c) => parseInt(String(c).slice(1), 16)) as [number, number];
  }
  return undefined;
}

/**
 * The chip HT16K33: it lights 16 rows in eight turns and also looks at keys. The boards here have no keys, so
 * their places read as 0 and its INT pin stays a row. How the rows go to the lights depends on the board: digits
 * and matrices are wired as on the usual backpacks.
 */
export class Ht16k33 extends Device {
  /** Two bytes for each turn. */
  private readonly memory = new Uint8Array(16);
  private place = 0;
  private awake = false;
  private on = false;
  /** Times it blinks in a second. */
  private blinks = 0;
  private dim = 15;
  private readonly digits = digitsOf(this);
  private readonly field = fieldOf(this);
  private readonly pair = pairOf(this.site.item);

  override start(): void {
    // Nobody clears the memory when the power comes on: a program that forgets it sees some lights at random.
    let dice = [...this.site.uid].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) >>> 0, 7);
    for (let i = 0; i < 16; i++) this.memory[i] = (dice = (dice * 1103515245 + 12345) >>> 0) >>> 24;
    Object.assign(this, { place: 0, awake: false, on: false, blinks: 0, dim: 15 });
    this.changed();
  }

  /** The upper half of the first byte says what is meant. */
  override receive(bytes: readonly number[]): boolean {
    const first = bytes[0];
    if (first === undefined) return true;
    const kind = first >> 4;
    if (kind === 2) this.awake = !!(first & 1);
    // While it sleeps it only listens to the order to wake up.
    else if (!this.awake) return true;
    else if (kind === 8) {
      this.on = !!(first & 1);
      this.blinks = [0, 2, 1, 0.5][(first >> 1) & 3]!;
    } else if (kind === 14) this.dim = first & 15;
    else if (kind === 0 || kind === 4 || kind === 6) {
      this.place = first;
      if (kind === 0) for (const byte of bytes.slice(1)) {
        this.memory[this.place] = byte;
        this.place = (this.place + 1) & 15;
      }
    }
    this.changed();
    return true;
  }

  override request(count: number): number[] {
    return Array.from({ length: count }, () => {
      if (this.place > 15) return 0;
      const byte = this.memory[this.place]!;
      this.place = (this.place + 1) & 15;
      return byte;
    });
  }

  private changed(): void {
    this.version++;
    // Each light gets about 25 mA in its turn, and there are nine turns: eight for lights and one for keys.
    let amps = 0;
    if (this.awake && this.on)
      for (let turn = 0; turn < 8; turn++) {
        let lit = 0;
        for (let bits = this.turn(turn); bits; bits &= bits - 1) lit++;
        amps += Math.min(0.2, lit * 0.025) / 9;
      }
    this.site.load((this.awake ? 0.001 : 0.000001) + (amps * (this.dim + 1)) / 16);
  }

  private turn(n: number): number {
    return this.memory[n * 2]! | (this.memory[n * 2 + 1]! << 8);
  }

  /** Turn and row of a light, by its name in the drawing. */
  private wired(name: string): [turn: number, row: number] {
    const row = BETWEEN[name];
    if (row !== undefined) return [2, row];
    const [y, x] = name.split(',').map(Number);
    if (x !== undefined && !Number.isNaN(x)) {
      const { cols, rows } = this.field;
      // Two small matrices one above the other, as on the board for the Feather.
      if (cols === 8 && rows === 16) return [(15 - y!) % 8, 7 - x + (y! < 8 ? 8 : 0)];
      // On a matrix with eight columns the first one hangs on the last row, the others move up by one.
      return [y!, cols === 8 && !this.pair ? (x + 7) % 8 : x];
    }
    const fine = /^(.*\d)(a|b|c|d|e|f|g1|g2|h|j|k|l|m|n|dp)$/.exec(name);
    if (fine && this.fourteen) return [this.digits.indexOf(fine[1]!), FOURTEEN.indexOf(fine[2]!)];
    return [TURNS[this.digits.indexOf(digitOf(name))]!, barOf(name)];
  }
  private readonly fourteen = this.digits.length > 0 && this.letters();
  private letters(): boolean {
    return (this.site.item.drawing ?? []).some((s) => (s as { segments?: number }).segments === 14);
  }

  override light(name: string): Glow {
    const lit = this.awake && this.on && (!this.blinks || (this.site.now() * this.blinks) % 1 < 0.5);
    const level = lit ? seen((this.dim + 1) / 16) : 0;
    const [turn, row] = this.wired(name);
    const bits = this.turn(turn) >> row;
    if (!this.pair) return { level: bits & 1 ? level : 0 };
    const [low, high] = [bits & 1, (bits >> 8) & 1];
    const color = (low ? this.pair[0] : 0) | (high ? this.pair[1] : 0);
    return low || high ? { level, color } : { level: 0 };
  }
}
