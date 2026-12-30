import { KNOCK, Lean, Taps } from './motion-lean.ts';

/** One step of the thresholds and one of the corrections, in g. */
const STEP = 0.0625;
const SHIFT = 0.0156;

const READY = 0x80;
const ONE = 0x40;
const TWO = 0x20;
const ACTIVE = 0x10;
const QUIET = 0x08;
const FALLS = 0x04;
const LOST = 0x01;
/** What the chip only looks for while its bit in INT_ENABLE is 1. */
const ASKED = ONE | TWO | ACTIVE | QUIET | FALLS;

/**
 * The ADXL345: feels where down is, shaking and taps. Left out: its memory for 32 values (FIFO), the
 * self-test, and the link between activity and rest.
 */
export class Adxl345 extends Lean {
  protected override readonly goes = 0x40;
  private readonly taps = new Taps();
  /** What has happened since the program looked, by the bits of INT_SOURCE. */
  private events = 0;
  /** Something happened while the program had switched on none of its alarms. */
  private missed = false;
  private began = 0;
  private seen = 0;
  /** What activity and rest are compared with, and since when it rests or falls. */
  private base: readonly number[] = [0, 0, 0];
  private quiet: number | undefined;
  private falling: number | undefined;
  private lines = '';

  override start(): void {
    this.settle();
    // It sleeps after switching on. The output rate is 100 Hz.
    this.fresh({ 0x00: 0xe5, 0x2c: 0x0a });
    this.events = 0;
    this.missed = false;
    this.taps.reset();
    this.quiet = this.falling = undefined;
    this.lines = '';
    this.advice = undefined;
    this.show();
  }

  private get awake(): boolean {
    return (this.memory[0x2d]! & 8) !== 0;
  }
  private get hertz(): number {
    return 3200 / 2 ** (15 - (this.memory[0x2c]! & 15));
  }
  /** Values measured since it was switched to measuring. */
  private get count(): number {
    return this.awake ? Math.floor((this.site.now() - this.began) * this.hertz) : this.seen;
  }

  private measure(): void {
    const { memory, count } = this;
    if (!this.awake || !count) return;
    const how = memory[0x31]!;
    const range = how & 3;
    const full = (how & 8) !== 0;
    const perG = full ? 256 : 256 >> range;
    const most = full ? 512 << range : 512;
    this.pull(this.began + count / this.hertz).forEach((g, i) => {
      const own = ((memory[0x1e + i]! << 24) >> 24) * SHIFT;
      const v = Math.max(-most, Math.min(most - 1, Math.round((g + own) * perG)));
      this.pairLow(0x32 + 2 * i, how & 4 ? v << (full ? 6 - range : 6) : v);
    });
  }

  /** Axes that take part, by three bits with x first. */
  private far(now: readonly number[], bits: number, limit: number, compared: boolean): boolean {
    return now.some((g, i) => (bits >> (2 - i)) & 1 && Math.abs(g - (compared ? this.base[i]! : 0)) > limit);
  }

  /** Looks after everything that it notices by itself. */
  override act(): void {
    if (!this.awake) return;
    const { memory } = this;
    const now = this.site.now();
    const g = this.pull();
    let found = 0;
    const how = memory[0x27]!;
    const knocked = this.knocked() && (memory[0x2a]! & 7) !== 0 && memory[0x21]! > 0 && KNOCK > memory[0x1d]! * STEP;
    const two = (memory[0x2e]! & TWO) !== 0 && memory[0x22]! > 0 && memory[0x23]! > 0;
    const tap = this.taps.find(now, knocked, { rest: memory[0x22]! * 1.25e-3, window: memory[0x23]! * 1.25e-3, two });
    if (tap) {
      found |= tap === 'two' ? ONE | TWO : ONE;
      // A finger knocks from above, so the axis upwards feels it first.
      memory[0x2b] = (memory[0x2b]! & 0x70) | ([1, 2, 4].find((bit) => memory[0x2a]! & bit) ?? 0);
    }
    if (how & 0x70 && this.far(g, how >> 4, memory[0x24]! * STEP, (how & 0x80) !== 0)) {
      found |= ACTIVE;
      const which = g.findIndex((v, i) => (how >> (6 - i)) & 1 && Math.abs(v - (how & 0x80 ? this.base[i]! : 0)) > memory[0x24]! * STEP);
      memory[0x2b] = (memory[0x2b]! & 0x0f) | (0x40 >> which);
      if (how & 0x80) this.base = g;
    }
    if (how & 7) {
      const compared = (how & 8) !== 0;
      if (this.far(g, how & 7, memory[0x25]! * STEP, compared)) {
        this.quiet = undefined;
        if (compared) this.base = g;
      } else if (now - (this.quiet ??= now) >= memory[0x26]!) {
        found |= QUIET;
        this.quiet = Infinity;
      }
    }
    if (Math.hypot(...g) < memory[0x28]! * STEP) {
      if (now - (this.falling ??= now) >= memory[0x29]! * 5e-3) found |= FALLS;
    } else this.falling = undefined;
    this.events |= found & memory[0x2e]!;
    this.missed ||= found !== 0 && !(memory[0x2e]! & ASKED);
    this.show();
  }

  private get sources(): number {
    // Without the FIFO its water level of 0 is always reached, so that bit is always 1.
    const fresh = this.count - this.seen;
    return this.events | (fresh > 0 ? READY : 0) | (fresh > 1 ? LOST : 0) | 2;
  }

  /** The two pins for alarms. */
  private show(): void {
    const { memory } = this;
    const on = this.sources & memory[0x2e]!;
    const turned = (memory[0x31]! & 0x20) !== 0;
    const levels = [on & ~memory[0x2f]!, on & memory[0x2f]!].map((bits) => (bits !== 0) !== turned);
    const lines = levels.join();
    if (lines === this.lines) return;
    this.lines = lines;
    this.jobs('out').forEach((pin, i) => this.site.drive(pin, levels[i] ? 'high' : 'low'));
  }

  protected override next(at: number): number {
    return (at + 1) & 0x3f;
  }

  protected override write(at: number, byte: number): void {
    // Only these places belong to the program.
    if (at < 0x1d || at === 0x2b || at === 0x30 || (at >= 0x32 && at <= 0x37) || at > 0x38) return;
    const { awake } = this;
    if (at === 0x2d && !(byte & 8)) this.measure();
    if (at === 0x2c && awake) this.began = this.site.now();
    this.memory[at] = byte;
    if ((at === 0x2d && this.awake && !awake) || at === 0x2c) {
      this.began = this.site.now();
      this.seen = 0;
      this.advice = undefined;
    }
    if (at === 0x27 || at === 0x2d || at === 0x2e) {
      this.base = this.pull();
      this.quiet = undefined;
    }
    this.show();
  }

  protected override read(at: number): number {
    if (at === 0x30) {
      const all = this.sources;
      if (this.missed && !(this.memory[0x2e]! & ASKED))
        this.advice = {
          tr: 'ADXL345 bir vuruş ya da hareket hissetti ama haber vermedi. Çünkü 0x2E yazmacında hiçbir uyarı açık değil. Tek vuruş için oraya 0x40 yaz. Kütüphanelerde bunu singleTapINT(1) gibi işlevler yapar.',
          en: 'The ADXL345 felt a tap or a movement but did not tell, because no alarm is switched on in its register 0x2E. For a single tap write 0x40 there. In the libraries functions like singleTapINT(1) do this.',
        };
      this.events = 0;
      this.show();
      return all;
    }
    if (at >= 0x32 && at <= 0x37) {
      this.measure();
      if (!this.awake)
        this.advice = {
          tr: 'ADXL345 açılınca uyur, bu yüzden hep aynı değeri verir. Onu uyandırmak için 0x2D yazmacına 8 yaz. Kütüphanelerde bunu begin() ya da powerOn() yapar.',
          en: 'The ADXL345 sleeps after switching on, so it always gives the same values. Write 8 to its register 0x2D to wake it up. In the libraries begin() or powerOn() does this.',
        };
      const v = this.memory[at]!;
      this.seen = this.count;
      this.show();
      return v;
    }
    return this.memory[at]!;
  }
}
