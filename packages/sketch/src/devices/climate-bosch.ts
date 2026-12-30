import { Device, pinWith, type Port } from './device.ts';

/** The numbers that the maker burns into each chip. They turn what it counts into degrees, pascals and percent. */
export interface Trim {
  t: readonly number[];
  p: readonly number[];
  h: readonly number[];
}

/** Those of our chip. A real one has others, but of the same size. */
const OURS: Trim = {
  t: [27504, 26435, -1000],
  p: [36477, -10685, 3024, 2855, 140, -7, 15500, -14600, 6000],
  h: [75, 362, 0, 313, 50, 30],
};

/** The numbers as they lie in the chip: two bytes each, the lower one first, humidity a little mixed. */
function burn({ t, p, h }: Trim): Map<number, number> {
  const out = new Map<number, number>();
  const pair = (at: number, v: number) => out.set(at, v & 255).set(at + 1, (v >> 8) & 255);
  [...t, ...p].forEach((v, i) => pair(0x88 + 2 * i, v));
  const [h1, h2, h3, h4, h5, h6] = h as [number, number, number, number, number, number];
  pair(0xe1, h2);
  return out.set(0xa1, h1).set(0xe3, h3).set(0xe4, h4 >> 4).set(0xe5, (h4 & 15) | ((h5 & 15) << 4)).set(0xe6, h5 >> 4).set(0xe7, h6 & 255);
}

const signed = (v: number, bits: number): number => (v >= 2 ** (bits - 1) ? v - 2 ** bits : v);
/** Reads them back. `low`: 24 bytes from 0x88. `high`: the byte at 0xA1 and seven from 0xE1. */
export function trimOf(low: readonly number[], high: readonly number[] = []): Trim {
  const words = Array.from({ length: 12 }, (_, i) => low[2 * i]! + 256 * low[2 * i + 1]!);
  const [h1 = 0, a = 0, b = 0, h3 = 0, d = 0, e = 0, f = 0, g = 0] = high;
  return {
    t: words.slice(0, 3).map((v, i) => (i ? signed(v, 16) : v)),
    p: words.slice(3).map((v, i) => (i ? signed(v, 16) : v)),
    h: [h1, signed(a + 256 * b, 16), h3, signed((d << 4) | (e & 15), 12), signed((f << 4) | (e >> 4), 12), signed(g, 8)],
  };
}

// The formulas of the data sheet, which work with whole numbers only.

/** A fine temperature that the other two values need as well. 5120 are one degree. */
export function fineOf({ t }: Trim, raw: number): number {
  const [t1, t2, t3] = t as [number, number, number];
  const near = ((raw >> 3) - (t1 << 1)) * t2;
  const far = (raw >> 4) - t1;
  return Math.floor(near / 2048) + Math.floor((Math.floor((far * far) / 4096) * t3) / 16384);
}
/** Degrees Celsius in steps of 0.01. */
export const celsiusOf = (fine: number): number => Math.floor((fine * 5 + 128) / 256) / 100;

/** Pascals in steps of 1/256. */
export function pascalsOf({ p }: Trim, raw: number, fine: number): number {
  const [p1, p2, p3, p4, p5, p6, p7, p8, p9] = p.map(BigInt) as [bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint];
  const a = BigInt(fine) - 128000n;
  const b = a * a * p6 + ((a * p5) << 17n) + (p4 << 35n);
  const c = (((1n << 47n) + ((a * a * p3) >> 8n) + ((a * p2) << 12n)) * p1) >> 33n;
  if (!c) return 0;
  const d = (((BigInt(1048576 - raw) << 31n) - b) * 3125n) / c;
  const e = (p9 * (d >> 13n) * (d >> 13n)) >> 25n;
  return Number(((d + e + ((p8 * d) >> 19n)) >> 8n) + (p7 << 4n)) / 256;
}

/** Percent in steps of 1/1024. */
export function percentOf({ h }: Trim, raw: number, fine: number): number {
  const [h1, h2, h3, h4, h5, h6] = h as [number, number, number, number, number, number];
  const a = fine - 76800;
  const b = Math.floor((raw * 16384 - h4 * 1048576 - h5 * a + 16384) / 32768);
  const c = Math.floor((Math.floor((a * h6) / 1024) * (Math.floor((a * h3) / 2048) + 32768)) / 1024) + 2097152;
  const d = b * Math.floor((c * h2 + 8192) / 16384);
  const e = d - Math.floor((Math.floor(Math.floor(d / 32768) ** 2 / 128) * h1) / 16);
  return Math.floor(Math.max(0, Math.min(419430400, e)) / 4096) / 1024;
}

/** The count whose value comes nearest to the wanted one. The value goes up or down all the way. */
function countFor(bits: number, wanted: number, value: (raw: number) => number): number {
  let [low, high] = [0, 2 ** bits - 1];
  const up = value(high) > value(low);
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (value(middle) < wanted === up) low = middle;
    else high = middle;
  }
  return Math.abs(value(low) - wanted) <= Math.abs(value(high) - wanted) ? low : high;
}

/** Milliseconds between two measurements that the chip makes by itself. The last two differ. */
const REST = [0.5, 62.5, 125, 250, 500, 1000];
/** How strong a filter works, by its setting. */
const FILTERS = [1, 2, 4, 8, 16, 16, 16, 16];
/** How often a value is measured for one result, by its setting. */
const TIMES = [0, 1, 2, 4, 8, 16, 16, 16];

/** The chips BME280 and BMP280 for temperature and pressure. Only the first one measures humidity too. */
export class Bosch extends Device {
  private readonly humid = this.site.item.works!.as === 'bme280';
  private readonly regs = new Uint8Array(256);
  private at = 0;
  /** Settings that hold for the measurement that runs. */
  private begun = 0;
  private done = 0;
  /** Setting for humidity that already counts. */
  private wet = 0;
  private kept: { warm: number; press: number } | undefined;
  private chosen = false;

  override start(): void {
    this.regs.fill(0);
    for (const [at, v] of burn(OURS)) if (this.humid || at < 0xa0) this.regs[at] = v;
    this.regs[0xd0] = this.humid ? 0x60 : 0x58;
    // Before the first measurement the values read as "nothing measured".
    this.regs[0xf7] = this.regs[0xfa] = 0x80;
    if (this.humid) this.regs[0xfd] = 0x80;
    Object.assign(this, { at: 0, begun: 0, done: 0, wet: 0, kept: undefined, chosen: false });
  }

  private get mode(): number {
    return this.regs[0xf4]! & 3;
  }
  /** Seconds for one measurement. */
  private get long(): number {
    const how = this.regs[0xf4]!;
    const [warm, press] = [TIMES[how >> 5]!, TIMES[(how >> 2) & 7]!];
    return (1 + 2 * warm + (press && 2 * press + 0.5) + (this.wet && 2 * this.wet + 0.5)) / 1000;
  }
  private get rest(): number {
    const n = this.regs[0xf5]! >> 5;
    return (REST[n] ?? (this.humid ? [10, 20] : [2000, 4000])[n - 6]!) / 1000;
  }

  /** Puts everything into the registers that was measured up to now. */
  private measure(): void {
    if (!this.mode) return;
    const past = this.site.now() - this.begun;
    if (this.mode !== 3) {
      if (past < this.long) return;
      this.finish(1);
      this.regs[0xf4]! &= ~3;
      return;
    }
    const rounds = Math.floor((past - this.long) / (this.long + this.rest)) + 1;
    if (rounds > this.done) this.finish(rounds - this.done);
    this.done = Math.max(this.done, rounds);
  }

  private finish(rounds: number): void {
    const [how, slow] = [this.regs[0xf4]!, FILTERS[(this.regs[0xf5]! >> 2) & 7]!];
    const [warmth, pressing] = [TIMES[how >> 5]!, TIMES[(how >> 2) & 7]!];
    const now = { warm: this.site.sense('celsius'), press: this.site.sense('hectopascal') * 100 };
    // The filter lets a new value in bit by bit. The first one passes as it is.
    const share = this.kept ? (1 - 1 / slow) ** rounds : 0;
    const kept = (this.kept = { warm: now.warm + ((this.kept?.warm ?? 0) - now.warm) * share, press: now.press + ((this.kept?.press ?? 0) - now.press) * share });
    const put = (at: number, raw: number, bits: number) => {
      // Fewer looks at the same value give fewer bits.
      const step = 2 ** (20 - bits);
      const n = Math.min(2 ** 20 - step, Math.round(raw / step) * step);
      this.regs.set([n >> 12, (n >> 4) & 255, (n & 15) << 4], at);
      return n;
    };
    const bitsOf = (times: number) => (slow > 1 ? 20 : 16 + Math.log2(times));
    let fine = fineOf(OURS, countFor(20, kept.warm, (raw) => fineOf(OURS, raw) / 5120));
    if (warmth) fine = fineOf(OURS, put(0xfa, countFor(20, kept.warm, (raw) => fineOf(OURS, raw) / 5120), bitsOf(warmth)));
    else this.regs.set([0x80, 0, 0], 0xfa);
    if (pressing) put(0xf7, countFor(20, kept.press, (raw) => pascalsOf(OURS, raw, fine)), bitsOf(pressing));
    else this.regs.set([0x80, 0, 0], 0xf7);
    if (!this.humid) return;
    const wet = this.wet ? countFor(16, this.site.sense('humidity'), (raw) => percentOf(OURS, raw, fine)) : 0x8000;
    this.regs.set([wet >> 8, wet & 255], 0xfd);
  }

  private set(at: number, value: number): void {
    this.measure();
    if (at === 0xe0) {
      if (value === 0xb6) this.start();
      return;
    }
    if (at !== 0xf4 && at !== 0xf5 && !(at === 0xf2 && this.humid)) return;
    this.regs[at] = value;
    if (at === 0xf2) return;
    if (at === 0xf5) this.kept = undefined;
    // The setting for humidity counts from the next word about the measurement on.
    else this.wet = TIMES[this.regs[0xf2]! & 7]!;
    this.begun = this.site.now();
    this.done = 0;
  }

  private get(at: number): number {
    if (at !== 0xf3) return this.regs[at]!;
    const past = this.site.now() - this.begun;
    const busy = this.mode === 3 ? past % (this.long + this.rest) < this.long : this.mode > 0;
    return busy ? 8 : 0;
  }

  override receive(bytes: readonly number[]): boolean {
    if (bytes.length) this.at = bytes[0]!;
    for (let i = 1; i < bytes.length; i += 2) this.set(bytes[i - 1]!, bytes[i]!);
    return true;
  }

  override request(count: number): number[] {
    this.measure();
    return Array.from({ length: count }, () => {
      const v = this.get(this.at);
      this.at = (this.at + 1) & 255;
      return v;
    });
  }

  /** The board of the BMP280 can speak SPI over the same pins. */
  override get ports(): Port[] {
    const { item } = this.site;
    const [clock, hears] = [pinWith(item, 'I2C SCL')?.id, pinWith(item, 'I2C SDA')?.id];
    const [speaks, select] = [pinWith(item, 'SPI MISO')?.id, pinWith(item, 'SPI CS')?.id];
    return clock === undefined || select === undefined ? [] : [{ clock, hears, speaks, select }];
  }

  override edge(pin: string, high: boolean): void {
    if (pin === pinWith(this.site.item, 'SPI CS')?.id && !high) {
      this.chosen = false;
      this.measure();
    }
  }

  // The first byte names a register. With its highest bit the board wants to read.
  private reading = false;
  override swap(byte: number): number | undefined {
    if (!this.chosen) {
      this.chosen = true;
      this.reading = byte >= 0x80;
      this.at = byte | 0x80;
      return undefined;
    }
    if (this.reading) return this.request(1)[0];
    this.set(this.at, byte);
    this.chosen = false;
    return undefined;
  }
}
