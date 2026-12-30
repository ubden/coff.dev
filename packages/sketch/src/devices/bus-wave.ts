import type { Port } from './device.ts';
import { BusChip } from './bus-chip.ts';

/** The oscillator that sits next to the chip on every module. */
const CLOCK = 25e6;
/** The output of the waves goes from 0.038 to 0.65 V and has 200 ohms to ground in the chip. */
const LOW = 0.038;
const HIGH = 0.65;
const OHMS = 200;
/** A square wave comes from an output with full supply, which is much stronger. The data sheet gives no ohms for it. */
const STRONG = 50;

const WHOLE = 0x2000;
const UPPER = 0x1000;
const SECOND = 0x0800;
const RESET = 0x0100;
const STILL = 0x0080;
const DARK = 0x0040;
const SQUARE = 0x0020;
const FULL = 0x0008;
const TRIANGLE = 0x0002;

/** The wave maker AD9833. Left out: the phase, which nobody can see with one wave alone. */
export class Ad9833 extends BusChip {
  private setting = 0;
  private readonly steps = [0, 0];
  /** The first half of a frequency came, the second one goes to the upper bits. */
  private half = false;
  private bytes: number[] = [];

  override start(): void {
    super.start();
    // What the registers hold after the power came on is not known. A program always begins with a reset.
    this.setting = RESET;
    this.steps.fill(0);
    this.half = false;
    this.bytes = [];
    this.show();
  }

  override edge(pin: string): void {
    if (pin === this.ports[0]?.select) this.bytes = [];
  }
  override swap(byte: number, _port: Port): undefined {
    this.bytes.push(byte);
    if (this.bytes.length < 2) return undefined;
    const [high, low] = this.bytes as [number, number];
    this.bytes = [];
    this.take(high * 256 + low);
    return undefined;
  }

  private take(word: number): void {
    const kind = word >> 14;
    if (kind === 0) {
      this.setting = word;
      this.half = false;
    } else if (kind < 3) {
      const at = kind - 1;
      const value = word & 0x3fff;
      const upper = this.setting & WHOLE ? this.half : (this.setting & UPPER) !== 0;
      this.steps[at] = upper ? (this.steps[at]! & 0x3fff) + value * 0x4000 : (this.steps[at]! & ~0x3fff) + value;
      this.half = !!(this.setting & WHOLE) && !this.half;
      // Between the two halves the number means nothing.
      if (this.half) return;
    } else return;
    this.show();
  }

  /** Hertz of the wave at the moment. */
  get hertz(): number {
    return ((this.steps[this.setting & SECOND ? 1 : 0] ?? 0) * CLOCK) / 2 ** 28;
  }

  private show(): void {
    const { setting, supply } = this;
    const pin = this.job('out');
    if (pin === undefined) return;
    const still = !!(setting & (RESET | STILL)) || !this.hertz;
    if (setting & SQUARE) {
      const hertz = this.hertz / (setting & FULL ? 1 : 2);
      this.site.swing(pin, { shape: still ? 'flat' : 'square', hertz: still ? 0 : hertz, reach: still ? 0 : supply / 2, middle: supply / 2, ohms: STRONG });
    } else if (setting & DARK) this.site.swing(pin, { shape: 'flat', hertz: 0, reach: 0, middle: 0, ohms: OHMS });
    else this.site.swing(pin, { shape: still ? 'flat' : setting & TRIANGLE ? 'triangle' : 'sine', hertz: still ? 0 : this.hertz, reach: still ? 0 : (HIGH - LOW) / 2, middle: (HIGH + LOW) / 2, ohms: OHMS });
    this.version++;
  }
}
