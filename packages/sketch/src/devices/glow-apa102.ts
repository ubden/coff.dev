import { itemLights, limitOf } from '@coff/catalog';
import { Device, type Glow, type Port } from './device.ts';
import { awake, seen } from './glow-lights.ts';

/** Amperes of the chip in each light. */
const CHIP = 0.001;
/** Amperes of one light that is white, where the maker does not say it: the chip and 20 mA for each color. */
const WHITE = 0.061;

/**
 * Lights in a row with an APA102 or SK9822 in each, which Adafruit calls DotStar. A message begins with
 * 32 zeros. Then each light keeps 32 bits: three ones, five bits for its current, blue, green, red.
 * It hands on the rest half a clock later, so the light number n needs n / 2 more clocks after its own bits.
 */
export class Apa102 extends Device {
  readonly data = this.job('data')!;
  readonly clock = this.job('clock')!;
  private readonly next = this.job('next');
  private readonly nextClock = this.job('nextClock');
  readonly count = itemLights(this.site.item, this.site.props).filter((l) => /^light:\d+$/.test(l.signal ?? '')).length;
  /** Amperes of one color at full. */
  private readonly color = ((limitOf(this.site.item, 'supplyMilliampsPeak', { props: this.site.props })?.value ?? WHITE * 1000 * this.count) / 1000 / this.count - CHIP) / 3;
  /** What each light shows: current, blue, green, red. */
  private readonly shown = new Uint8Array(this.count * 4);
  private readonly coming = new Uint8Array(this.count * 4);
  /** Zeros in a row, and bits since the start. Below zero: no start came yet. */
  private zeros = 0;
  private bits = -1;
  private word = 0;
  private done = 0;
  /** A message that the start of the next one has cut off. Its last lights still wait for a few clocks. */
  private tail: { bits: number; done: number; lights: number; coming: Uint8Array } | undefined;
  /** Lights of other strips before this one. */
  private before = 0;

  override get ports(): Port[] {
    return [{ clock: this.clock, hears: this.data }];
  }

  override start(): void {
    this.shown.fill(0);
    Object.assign(this, { zeros: 0, bits: -1, word: 0, done: 0, tail: undefined });
    this.changed();
  }

  override swap(byte: number): undefined {
    this.take(Array.from({ length: 8 }, (_, i) => (byte >> (7 - i)) & 1), 0);
  }

  override edge(pin: string, high: boolean): void {
    if (pin === this.clock && high) this.take([(this.site.level(this.data) ?? 0) > 0.5 ? 1 : 0], 0);
  }

  /** Bits from the wire. `before`: lights that they already went through. */
  take(bits: readonly number[], before: number): void {
    this.before = before;
    const further: number[] = [];
    for (const bit of bits) {
      this.zeros = bit ? 0 : this.zeros + 1;
      if (this.zeros >= 32) {
        // A last light that is dark ends with zeros, and those at the end follow them.
        const lights = Math.min(this.count, this.bits >> 5);
        if (this.bits > 0 && this.done < lights) this.tail = { bits: this.bits, done: this.done, lights, coming: this.coming.slice() };
        this.bits = this.done = 0;
      }
      if (this.tail) this.end(this.tail);
      // The zeros may go on for longer. The first 1 begins the first light.
      if (this.bits > 0 || (this.bits === 0 && bit)) this.bit(bit);
      if (this.bits <= 0 || this.bits > this.count * 32) further.push(bit);
    }
    if (further.length) this.pass(further);
  }

  private bit(bit: number): void {
    this.word = ((this.word << 1) | bit) >>> 0;
    this.bits++;
    const n = (this.bits >> 5) - 1;
    if ((this.bits & 31) === 0 && n < this.count) this.coming.set([(this.word >>> 24) & 255, (this.word >>> 16) & 255, (this.word >>> 8) & 255, this.word & 255], n * 4);
    this.done = this.show(this.bits, this.done, this.count, this.coming);
  }

  /** One more clock for what was cut off. */
  private end(tail: NonNullable<typeof this.tail>): void {
    tail.done = this.show(++tail.bits, tail.done, tail.lights, tail.coming);
    if (tail.done >= tail.lights) this.tail = undefined;
  }

  /** Lights that have their bits and enough clocks behind them change. Gives how many have. */
  private show(bits: number, done: number, lights: number, coming: Uint8Array): number {
    let changed = false;
    while (done < lights && bits >= 32 * (done + 1) + Math.ceil((this.before + done) / 2)) {
      const at = done++ * 4;
      if (coming[at]! >= 0xe0) for (let i = at; i < at + 4; i++) if (this.shown[i] !== coming[i]) [this.shown[i], changed] = [coming[i]!, true];
    }
    if (changed) this.changed();
    return done;
  }

  /** Hands bits on to the strip behind this one. */
  private pass(bits: readonly number[]): void {
    const { next, nextClock, site } = this;
    if (next === undefined || nextClock === undefined) return;
    const clocks = site.others(nextClock);
    for (const { device, pin } of site.others(next)) if (device instanceof Apa102 && device !== this && pin === device.data && clocks.some((c) => c.device === device && c.pin === device.clock) && awake(device)) device.take(bits, this.before + this.count);
  }

  private changed(): void {
    this.version++;
    let sum = 0;
    for (let i = 0; i < this.shown.length; i += 4) sum += ((this.shown[i]! & 31) / 31) * (this.shown[i + 1]! + this.shown[i + 2]! + this.shown[i + 3]!);
    this.site.load(this.count * CHIP + (sum / 255) * this.color);
  }

  override light(name: string): Glow | undefined {
    const at = Number(name) * 4;
    if (!(at < this.shown.length)) return undefined;
    const [current, b, g, r] = this.shown.subarray(at, at + 4) as unknown as [number, number, number, number];
    const top = Math.max(r, g, b);
    if (!top) return { level: 0, color: 0 };
    // The color at its brightest, and how bright it is.
    const full = (v: number) => Math.round((v * 255) / top);
    return { level: seen(((current & 31) / 31) * (top / 255)), color: (full(r) << 16) | (full(g) << 8) | full(b) };
  }
}
