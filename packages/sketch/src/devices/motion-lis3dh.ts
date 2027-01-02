import { KNOCK, Lean, Taps } from './motion-lean.ts';

/** Measurements a second by the setting. 0: switched off. */
const RATES = [0, 1, 10, 25, 50, 100, 200, 400, 1600, 1344];
/** Thousandths of a g for one step with 12 bits, for the four ranges. With 10 bits it is four times as much, with 8 bits sixteen times. */
const FINEST = [1, 2, 4, 12];
/** Thousandths of a g for one step of the alarms at a movement. */
const LIMITS = [16, 32, 62, 186];

/** What a pin or a place in the memory tells about one of the two searches for movements. */
interface Alarm {
  on: boolean;
  found: number;
  since: number | undefined;
}

/**
 * The LIS3DH. Left out: its memory for 32 values (FIFO), the filter that takes the weight away, the
 * self-test, the temperature (it only says by how much it has changed) and the three inputs for voltages.
 */
export class Lis3dh extends Lean {
  protected override readonly goes = 0x40;
  /** For its relatives: the steps, and the name in hints. */
  protected readonly finest: readonly number[] = FINEST;
  protected readonly called: string = 'LIS3DH';
  private readonly taps = new Taps();
  private began = 0;
  private seen = 0;
  /** What the search for taps has found, and until when it says so. */
  private click = 0;
  private until = 0;
  private alarms: [Alarm, Alarm] = [{ on: false, found: 0, since: undefined }, { on: false, found: 0, since: undefined }];
  private onward = false;
  private last = -1;
  private lines = '';

  override start(): void {
    this.settle();
    this.fresh({ 0x0f: 0x33, 0x1e: 0x10, 0x20: 7 });
    this.seen = this.click = 0;
    this.taps.reset();
    for (const a of this.alarms) Object.assign(a, { on: false, found: 0, since: undefined });
    this.lines = '';
    this.advice = undefined;
    this.show();
  }

  // Over I2C the highest bit of the first byte says that the place goes on by itself.
  override receive(bytes: readonly number[]): boolean {
    this.onward = (bytes[0]! & 0x80) !== 0;
    return super.receive([bytes[0]! & 0x7f, ...bytes.slice(1)]);
  }
  override swap(byte: number): number | undefined {
    this.onward = true;
    return super.swap(byte);
  }
  protected override next(at: number): number {
    return this.onward ? (at + 1) & 0x7f : at;
  }

  private get hertz(): number {
    return RATES[this.memory[0x20]! >> 4] ?? 0;
  }
  private get count(): number {
    return Math.floor((this.site.now() - this.began) * this.hertz);
  }
  private get range(): number {
    return (this.memory[0x23]! >> 4) & 3;
  }

  private measure(): void {
    const { memory } = this;
    const coarse = memory[0x20]! & 8 ? 4 : memory[0x23]! & 8 ? 0 : 2;
    const step = (this.finest[this.range]! / 1000) * 2 ** coarse;
    const most = 2048 >> coarse;
    this.pull().forEach((g, i) => {
      const v = Math.max(-most, Math.min(most - 1, Math.round(g / step)));
      // The value stands at the left end of its 16 bits.
      this.pairLow(0x28 + 2 * i, memory[0x20]! & (1 << i) ? v << (4 + coarse) : 0);
    });
  }

  /** Looks for taps and movements by itself. */
  override act(): void {
    const { memory, hertz } = this;
    if (!hertz) return;
    const now = this.site.now();
    const search = memory[0x38]!;
    const limit = ((memory[0x3a]! & 0x7f) * (2 << this.range)) / 128;
    const knocked = this.knocked() && search !== 0 && memory[0x3b]! > 0 && Math.min(KNOCK, 2 << this.range) > limit;
    const two = (search & 0x2a) !== 0;
    const rest = memory[0x3c]! / hertz;
    const tap = this.taps.find(now, knocked, { rest, window: memory[0x3d]! / hertz, two });
    if (tap && (tap === 'two' || !two || search & 0x15)) {
      const bits = tap === 'two' ? search >> 1 : search;
      this.click = 0x40 | (tap === 'two' ? 0x20 : 0x10) | (bits & 0x10 ? 4 : bits & 4 ? 2 : 1);
      this.until = memory[0x3a]! & 0x80 ? Infinity : now + Math.max(rest, 1 / hertz);
    }
    if (now > this.until) this.click = 0;
    this.watch(0, 0x30, memory[0x24]! & 8);
    this.watch(1, 0x34, memory[0x24]! & 2);
    this.show();
  }

  /** One of the two searches for movements: its settings lie at `at`. */
  private watch(which: 0 | 1, at: number, kept: number): void {
    const alarm = this.alarms[which];
    const how = this.memory[at]!;
    const limit = ((this.memory[at + 2]! & 0x7f) * LIMITS[this.range]!) / 1000;
    // With bit 6 it looks which side is up: there low means the other way round.
    const sides = (how & 0x40) !== 0;
    const felt = this.pull().reduce((bits, g, i) => bits | (((sides ? g : Math.abs(g)) > limit ? 2 : 0) | ((sides ? -g > limit : Math.abs(g) < limit) ? 1 : 0)) << (2 * i), 0) & how & 63;
    const all = (how & 0x80) !== 0 && !sides;
    const yes = (how & 63) !== 0 && (all ? felt === (how & 63) : felt !== 0);
    const now = this.site.now();
    if (!yes) alarm.since = undefined;
    else alarm.since ??= now;
    const lasts = alarm.since !== undefined && now - alarm.since >= (this.memory[at + 3]! & 0x7f) / this.hertz;
    if (lasts) Object.assign(alarm, { on: true, found: felt });
    else if (!kept) alarm.on = false;
  }

  /** The two pins for alarms. */
  private show(): void {
    const { memory } = this;
    const [a, b] = this.alarms;
    const ready = this.count > this.seen;
    const first = memory[0x22]!;
    const second = memory[0x25]!;
    const on = [
      (first & 0x80 && this.click) || (first & 0x40 && a.on) || (first & 0x20 && b.on) || (first & 0x18 && ready),
      (second & 0x80 && this.click) || (second & 0x40 && a.on) || (second & 0x20 && b.on),
    ].map((v) => !!v !== ((second & 2) !== 0));
    const lines = on.join();
    if (lines === this.lines) return;
    this.lines = lines;
    this.jobs('out').forEach((pin, i) => this.site.drive(pin, on[i] ? 'high' : 'low'));
  }

  protected override write(at: number, byte: number): void {
    // The data sheet forbids all other places.
    if (at < 0x1e || at === 0x27 || (at >= 0x28 && at <= 0x2d) || at === 0x2f || at === 0x31 || at === 0x35 || at === 0x39 || at > 0x3f) return;
    if (at === 0x20 && byte >> 4 !== this.memory[0x20]! >> 4) {
      if (!(byte >> 4)) this.measure();
      this.began = this.site.now();
      this.seen = 0;
    }
    this.memory[at] = byte;
    if (this.hertz) this.advice = undefined;
    this.show();
  }

  protected override read(at: number): number {
    const { memory, count } = this;
    const fresh = count - this.seen;
    // The high byte belongs to the low one that was read just before.
    const again = (at & 1) === 1 && this.last === at - 1;
    this.last = at;
    if (at === 0x27) return (fresh > 0 ? 0x0f : 0) | (fresh > 1 ? 0xf0 : 0);
    if (at === 0x31 || at === 0x35) {
      const alarm = this.alarms[at === 0x31 ? 0 : 1];
      const found = (alarm.on ? 0x40 : 0) | alarm.found;
      Object.assign(alarm, { on: false, found: 0 });
      this.show();
      return found;
    }
    if (at === 0x39) {
      const found = this.click;
      if (this.until === Infinity) this.click = 0;
      this.show();
      return found;
    }
    if (at >= 0x28 && at <= 0x2d && !again) {
      if (!this.hertz) this.advice = { tr: `${this.called} açılınca ölçmez, bu yüzden hep 0 verir. 0x20 yazmacına 0x57 yaz, sonra saniyede 100 kez ölçer. Kütüphanede bunu begin() yapar.`, en: `The ${this.called} does not measure after switching on, so it always gives 0. Write 0x57 to its register 0x20 and it measures 100 times a second. In the library begin() does this.` };
      else if (fresh > 0) this.measure();
      this.seen = count;
      this.show();
    }
    return memory[at]!;
  }
}
