import { Device } from './device.ts';

/** Seconds between two results, and until the first one after the power came on or the input was changed. */
const ROUND = 0.1;
const SETTLE = 0.4;
/** The clock line at 1 for this long switches the chip off, in seconds. */
const OFF = 60e-6;
/** A load cell for 5 kg gives 1 mV for each volt of its supply at full weight. At gain 128 the range ends at 3.9 mV. */
const PER_GRAM = (1e-3 / 5000 / (0.5 / 128)) * 2 ** 23;
/** No load cell is quite even: without any weight it already gives a little, here 0.04 mV for each volt. */
const EMPTY = Math.round(200 * PER_GRAM);
const MOST = 2 ** 23 - 1;
/** Share of the time of a pulse that comes once and practically never again. */
const ONCE = 1e-6;

/** The HX711: weighs with the tiny voltage of a load cell and gives the number out bit by bit. */
export class Hx711 extends Device {
  readonly data = this.job('out') ?? this.job('data')!;
  readonly clock = this.job('clock')!;
  /** Pulses since the result was ready: 24 bring the bits, one to three more choose the next input. */
  private pulses = 0;
  private value = 0;
  /** When the next result is ready. */
  private due = 0;
  private gain = 128;
  /** The gain with which it measured what is being fetched. */
  private before = 128;
  /** Since when the clock line is 1. */
  private rose = Infinity;

  override start(): void {
    Object.assign(this, { pulses: 0, value: 0, gain: 128, before: 128, rose: Infinity, due: this.site.now() + SETTLE });
    this.show();
  }

  /** The number as it is now. The second input, with gain 32, has no load cell. */
  private weigh(): number {
    if (this.gain === 32) return 0;
    const counts = Math.round(((this.site.sense('grams') * PER_GRAM + EMPTY) * this.gain) / 128);
    return Math.max(-MOST - 1, Math.min(MOST, counts));
  }

  private get asleep(): boolean {
    return this.site.now() - this.rose > OFF;
  }
  /** A new result takes the place of the one before. */
  private look(): void {
    if (this.pulses && this.site.now() >= this.due) this.pulses = 0;
  }

  /** The level of the data line. It is 0 as soon as a result waits. */
  get out(): boolean {
    this.look();
    if (this.asleep) return true;
    if (this.pulses) return this.pulses > 24 || ((this.value >> (24 - this.pulses)) & 1) === 1;
    return this.site.now() < this.due;
  }

  /** Lets the wire follow. A single pulse ends by itself when the next result is there. */
  private show(): void {
    const { out, site, data } = this;
    const power = Math.max(...site.item.pins.filter((p) => p.kind === 'supply').map((p) => site.volts(p.id) ?? 0));
    const left = this.pulses > 0 && this.pulses < 25 ? 0 : this.due - site.now();
    site.drive(data, out ? 'high' : 'low', power);
    if (out && left > 0) site.drive(data, { duty: ONCE, hertz: ONCE / left }, power);
  }

  override edge(pin: string, high: boolean): void {
    if (pin !== this.clock) return;
    const now = this.site.now();
    if (high) {
      this.look();
      this.rose = now;
      this.pulse(now);
    } else {
      // After a long 1 it wakes up as if the power had just come on.
      if (this.asleep) Object.assign(this, { pulses: 0, gain: 128, due: now + SETTLE });
      this.rose = Infinity;
    }
    this.show();
  }

  private pulse(now: number): void {
    if (!this.pulses) {
      if (now < this.due) return;
      this.value = this.weigh();
      this.before = this.gain;
      // The next ones come every 100 ms, no matter when they are fetched.
      this.due += Math.ceil((now - this.due + 1e-9) / ROUND) * ROUND;
    }
    this.pulses++;
    if (this.pulses < 25) return;
    this.gain = this.pulses === 25 ? 128 : this.pulses === 26 ? 32 : 64;
    if (this.gain !== this.before) this.due = now + SETTLE;
  }
}
