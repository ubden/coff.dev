import type { PinHand } from '@coff/project';
import { Device, pinWith } from './device.ts';

/** What each of the two sensors can do, from its data sheet. `start`: seconds the board has to hold the wire low. */
const KINDS = {
  dht11: { celsius: [0, 50], humidity: [20, 90], pause: 1, start: 18e-3 },
  dht22: { celsius: [-40, 80], humidity: [0, 100], pause: 2, start: 1e-3 },
} as const;

/** Seconds in its answer, from the data sheet: the pause before it, the start, the gap before each bit, and how long a 0 and a 1 last. */
const WAITS = 30e-6;
const BEGINS = 80e-6;
const GAP = 50e-6;
const LASTS = [27e-6, 70e-6] as const;

const within = (value: number, [low, high]: readonly [number, number]): number => Math.max(low, Math.min(high, value));

/** DHT11 and DHT22: the board holds the wire low for a moment, then 40 bits come back. */
export class Dht extends Device {
  readonly model: keyof typeof KINDS = /DHT11/i.test(`${this.site.item.id} ${this.site.item.name}`) ? 'dht11' : 'dht22';
  /** Its pin for the messages. */
  readonly data = this.job('data') ?? pinWith(this.site.item, 'Data')?.id ?? 'DATA';
  private low: number | undefined;
  private asked = false;
  private measured = -Infinity;
  private answer: number[] = [];

  override start(): void {
    Object.assign(this, { low: undefined, asked: false, measured: -Infinity, answer: [] });
  }

  override edge(pin: string, high: boolean): void {
    if (pin !== this.data) return;
    const now = this.site.now();
    if (high && this.low !== undefined) {
      this.asked = now - this.low >= KINDS[this.model].start - 1e-6;
      if (this.asked) this.speak();
    }
    this.low = high ? undefined : (this.low ?? now);
  }

  /** The answer as it comes over the wire, for programs that measure the pulses themselves. */
  private speak(): void {
    const steps: [number, PinHand | undefined][] = [];
    let at = WAITS;
    const pulse = (low: number, high: number) => {
      steps.push([at, 'low'], [at + low, undefined]);
      at += low + high;
    };
    pulse(BEGINS, BEGINS);
    for (const byte of this.measure()) for (let bit = 7; bit >= 0; bit--) pulse(GAP, LASTS[((byte >> bit) & 1) as 0 | 1]);
    pulse(GAP, 0);
    this.site.play(this.data, steps);
  }

  /** The five bytes after the start signal. Nothing when that was missing or too short. */
  override request(): number[] {
    if (!this.asked) return [];
    this.asked = false;
    // A library takes them all at once.
    this.site.play(this.data, undefined);
    this.site.drive(this.data, undefined);
    return this.measure();
  }

  private measure(): number[] {
    const { pause, celsius, humidity } = KINDS[this.model];
    const now = this.site.now();
    if (now - this.measured >= pause) {
      this.measured = now;
      const warm = within(this.site.sense('celsius'), celsius);
      const wet = within(this.site.sense('humidity'), humidity);
      // The DHT11 leaves the bytes behind the point empty. The DHT22 counts tenths, its highest bit means minus.
      const tenths = Math.round(Math.abs(warm) * 10);
      const damp = Math.round(wet * 10);
      this.answer = this.model === 'dht11' ? [Math.round(wet), 0, Math.round(warm), 0] : [damp >> 8, damp & 255, (tenths >> 8) | (warm < 0 && tenths ? 0x80 : 0), tenths & 255];
    }
    return [...this.answer, this.answer.reduce((sum, b) => sum + b, 0) & 255];
  }
}
