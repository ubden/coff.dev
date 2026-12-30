import { Device, type Glow } from './device.ts';
import { barOf, digitOf, digitsOf, seen } from './glow-lights.ts';

/** Share of the time that a digit is on during its turn, for the eight steps of brightness. */
const PULSE = [1, 2, 4, 10, 11, 12, 13, 14].map((n) => n / 16);

/**
 * The chip TM1638: eight digits, a light above each of them and a field of keys on three wires. The lowest bit
 * of a byte goes first. While the program lets go of the data wire, a resistor on the module holds it up.
 */
export class Tm1638 extends Device {
  readonly clock = this.job('clock')!;
  readonly data = this.job('data')!;
  readonly select = this.job('select')!;
  /** Two bytes for each digit: its bars, and the light above it. The real chip wakes up with anything in here. */
  private readonly memory = new Uint8Array(16);
  private readonly digits = digitsOf(this);
  private address = 0;
  private fixed = false;
  private pulse = 0;
  private open = false;
  /** Bits of the byte that comes in, and how many bytes of this message were there before. */
  private byte = 0;
  private count = 0;
  private bytes = 0;
  /** Bits of the answer that are still to come. */
  private answer: number[] | undefined;

  override start(): void {
    this.memory.fill(0);
    Object.assign(this, { address: 0, fixed: false, pulse: 0, open: false, answer: undefined });
    this.hold(1);
    this.changed();
  }

  /** Its transistor pulls the data wire down for a 0. For a 1 only the resistor holds it. */
  private hold(bit: number): void {
    const supply = this.site.item.pins.find((p) => p.kind === 'supply');
    this.site.drive(this.data, bit ? 'up' : 'low', (supply && this.site.volts(supply.id)) || 5);
  }

  /** Four bytes of keys. The module has its eight on one of the three lines, so each byte holds two of them. */
  keys(): number[] {
    const pressed = Math.round(this.site.sense('keys')) - 1;
    return [0, 1, 2, 3].map((i) => (pressed >= 0 && pressed % 4 === i ? (pressed < 4 ? 0x01 : 0x10) : 0));
  }

  /** A whole message, as if the three wires had moved. */
  override receive(bytes: readonly number[]): boolean {
    bytes.forEach((b, i) => this.take(b, i));
    this.changed();
    return true;
  }

  override edge(pin: string, high: boolean): void {
    if (pin === this.select) {
      this.open = !high;
      this.byte = this.count = this.bytes = 0;
      if (this.answer) this.hold(1);
      this.answer = undefined;
      if (high) this.changed();
    } else if (pin === this.clock && this.open) {
      if (this.answer) {
        // It puts the next bit on the wire while the clock falls.
        if (!high) this.hold(this.answer.shift() ?? 0);
      } else if (high) {
        if (this.high('data', true)) this.byte |= 1 << this.count;
        if (++this.count < 8) return;
        this.take(this.byte, this.bytes++);
        this.byte = this.count = 0;
      }
    }
  }

  private take(byte: number, n: number): void {
    // A new command may follow without letting go of the select wire only in the mode with fixed places.
    if (n === 0 || (this.fixed && byte >> 6 === 3 && n % 2 === 0)) {
      if (byte >> 6 === 1) {
        this.fixed = !!(byte & 4);
        if (byte & 2) this.answer = this.keys().flatMap((b) => Array.from({ length: 8 }, (_, i) => (b >> i) & 1));
      } else if (byte >> 6 === 2) this.pulse = byte & 8 ? PULSE[byte & 7]! : 0;
      else if (byte >> 6 === 3) this.address = byte & 15;
    } else {
      this.memory[this.address] = byte;
      if (!this.fixed) this.address = (this.address + 1) & 15;
    }
  }

  private lit(name: string): boolean {
    const led = /^led(\d)$/.exec(name)?.[1];
    if (led) return !!(this.memory[(Number(led) - 1) * 2 + 1]! & 1);
    return !!((this.memory[this.digits.indexOf(digitOf(name)) * 2]! >> barOf(name)) & 1);
  }

  private changed(): void {
    this.version++;
    // A light gets 25 mA during its turn, but a digit can never pass on more than 140 mA.
    let amps = 0;
    for (let i = 0; i < 8; i++) {
      let lit = this.memory[i * 2 + 1]! & 1;
      for (let bits = this.memory[i * 2]!; bits; bits &= bits - 1) lit++;
      amps += Math.min(0.14, lit * 0.025) / 8;
    }
    this.site.load(0.001 + amps * this.pulse);
  }

  override light(name: string): Glow {
    return { level: this.lit(name) ? seen(this.pulse) : 0 };
  }
}
