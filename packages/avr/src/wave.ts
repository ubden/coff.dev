import type { Chip } from './chip.ts';
import type { Hand } from './outside.ts';
import type { Part } from './part.ts';

/**
 * An output that a timer switches. Its first two edges go out one by one, at their own cycles. Once it repeats itself
 * the circuit gets the whole wave at once, so that a light with PWM does not cost thousands of events a second.
 */
export class Wave implements Part {
  due = Infinity;
  /** What the timer makes of it now. */
  high = false;
  /** The timer leads the pin. */
  on = false;
  /** Cycles by which the output goes up later than the timer says: the dead time of a pair. */
  lag = 0;
  private readonly chip: Chip;
  private readonly pin: number;
  /** The wave as the circuit knows it, and the two last edges. */
  private whole: { duty: number; hertz: number } | undefined;
  private rise = -1;
  private fall = -1;
  /** Upside down, for the second output of a pair. */
  private readonly other: boolean;

  /** `other` is only given for a pair, whose edges can come late. */
  constructor(chip: Chip, pin: number, other?: boolean) {
    this.chip = chip;
    this.pin = pin;
    this.other = !!other;
    chip.pins.lead(pin, () => (!this.on ? null : (this.whole ?? (this.high ? 'high' : 'low'))) satisfies Hand | null);
    if (other !== undefined) chip.parts.push(this);
  }
  /** Every edge has to come at its own moment. */
  get exact(): boolean {
    return this.on && !this.whole && this.chip.pins.out(this.pin);
  }
  lead(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    this.again();
  }
  /** Its timing is another one from now on. */
  again(): void {
    this.whole = undefined;
    this.rise = this.fall = -1;
    this.due = Infinity;
    this.chip.pins.update(this.pin);
  }
  /** The timer sets it, at this cycle. */
  put(high: boolean, cycle: number): void {
    if (this.other) high = !high;
    if (high === this.high && this.due === Infinity) return;
    if (high && this.lag && this.exact) {
      this.due = cycle + this.lag;
      return this.chip.think();
    }
    this.due = Infinity;
    this.edge(high, cycle);
  }
  /** The dead time is over. */
  act(): void {
    const { due } = this;
    this.due = Infinity;
    this.edge(true, due);
  }
  private edge(high: boolean, cycle: number): void {
    if (high === this.high) return;
    this.high = high;
    if (!this.on || this.whole) return;
    if (high) {
      if (this.rise >= 0 && this.fall > this.rise) {
        const all = cycle - this.rise;
        this.whole = { duty: (this.fall - this.rise) / all, hertz: this.chip.hertz / all };
      }
      this.rise = cycle;
    } else this.fall = cycle;
    this.chip.pins.update(this.pin);
  }
  reset(): void {
    this.high = this.on = false;
    this.lag = 0;
    this.again();
  }
}
