import { Cabled, countFor, Filter } from './air-registers.ts';

/** The numbers that the maker burns into each chip. They turn what it counts into degrees, pascals, percent and heat. */
export interface GasTrim {
  t: readonly [number, number, number];
  p: readonly number[];
  h: readonly number[];
  /** For the heater, with its range and its own small error. */
  g: readonly [g1: number, g2: number, g3: number, range: number, value: number];
  /** Error between two ranges of the resistance. */
  slip: number;
}

/** Those of our chip. A real one has others, but of the same size. */
const OURS: GasTrim = {
  t: [26120, 26270, 3],
  p: [36120, -10370, 88, 6940, -120, 30, 45, -2500, -2400, 30],
  h: [760, 1012, 0, 45, 20, 120, -100],
  g: [-30, -9600, 18, 1, 42],
  slip: 0,
};

/** The place of each number: the lower byte, and the upper one if it has two. */
const PLACES = {
  t: [[0xe9, 0xea], [0x8a, 0x8b], [0x8c]],
  p: [[0x8e, 0x8f], [0x90, 0x91], [0x92], [0x94, 0x95], [0x96, 0x97], [0x99], [0x98], [0x9c, 0x9d], [0x9e, 0x9f], [0xa0]],
  h: [undefined, undefined, [0xe4], [0xe5], [0xe6], [0xe7], [0xe8]],
  g: [[0xed], [0xeb, 0xec], [0xee]],
} as const;
/** Numbers that are never below zero. All the others have a sign. */
const PLAIN = new Set(['t0', 'p0', 'h5', 'p9']);

function burn(trim: GasTrim): Map<number, number> {
  const out = new Map<number, number>();
  for (const list of ['t', 'p', 'h', 'g'] as const) PLACES[list].forEach((places, i) => places?.forEach((at, high) => out.set(at, ((trim[list] as readonly number[])[i]! >> (8 * high)) & 255)));
  const [h1, h2] = trim.h as [number, number];
  // The first two for humidity have 12 bits each and share a byte.
  out.set(0xe3, h1 >> 4).set(0xe2, (h1 & 15) | ((h2 & 15) << 4)).set(0xe1, h2 >> 4);
  return out.set(0x02, trim.g[3] << 4).set(0x00, trim.g[4] & 255).set(0x04, (trim.slip & 15) << 4);
}

/** Reads them back. `at` gives the byte at a place. */
export function gasTrimOf(at: (place: number) => number): GasTrim {
  const signed = (v: number, bits: number) => (v >= 2 ** (bits - 1) ? v - 2 ** bits : v);
  const read = (list: 't' | 'p' | 'h' | 'g') =>
    PLACES[list].map((places, i) => {
      if (!places) return i ? (at(0xe1) << 4) | (at(0xe2) >> 4) : (at(0xe3) << 4) | (at(0xe2) & 15);
      const raw = at(places[0]) + (places[1] === undefined ? 0 : at(places[1]) * 256);
      return PLAIN.has(list + i) ? raw : signed(raw, 8 * places.length);
    });
  const [g1, g2, g3] = read('g') as [number, number, number];
  return { t: read('t') as unknown as GasTrim['t'], p: read('p'), h: read('h'), g: [g1, g2, g3, (at(0x02) >> 4) & 3, signed(at(0x00), 8)], slip: signed(at(0x04) >> 4, 4) };
}

// The formulas of the data sheet, section 3.3.

/** A fine temperature that the other values need as well. 5120 are one degree. */
export function gasFineOf({ t: [t1, t2, t3] }: GasTrim, raw: number): number {
  const near = raw / 16384 - t1 / 1024;
  const far = raw / 131072 - t1 / 8192;
  return near * t2 + far * far * t3 * 16;
}

export function gasPascalsOf({ p }: GasTrim, raw: number, fine: number): number {
  const [p1, p2, p3, p4, p5, p6, p7, p8, p9, p10] = p as [number, number, number, number, number, number, number, number, number, number];
  const a = fine / 2 - 64000;
  const b = ((a * a * p6) / 131072 + a * p5 * 2) / 4 + p4 * 65536;
  const c = (1 + ((p3 * a * a) / 16384 + p2 * a) / 524288 / 32768) * p1;
  if (!c) return 0;
  const d = ((1048576 - raw - b / 4096) * 6250) / c;
  return d + ((p9 * d * d) / 2147483648 + (d * p8) / 32768 + ((d / 256) ** 3 * p10) / 131072 + p7 * 128) / 16;
}

export function gasPercentOf({ h }: GasTrim, raw: number, fine: number): number {
  const [h1, h2, h3, h4, h5, h6, h7] = h as [number, number, number, number, number, number, number];
  const warm = fine / 5120;
  const a = raw - (h1 * 16 + (h3 / 2) * warm);
  const b = a * (h2 / 262144) * (1 + (h4 / 16384) * warm + (h5 / 1048576) * warm * warm);
  return Math.max(0, Math.min(100, b + (h6 / 16384 + (h7 / 2097152) * warm) * b * b));
}

/** What the register for the heater gets, so that it becomes this hot. */
export function heatCodeOf({ g: [g1, g2, g3, range, value] }: GasTrim, celsius: number, around: number): number {
  const a = (g1 / 16 + 49) * (1 + ((g2 / 32768) * 0.0005 + 0.00235) * Math.min(400, celsius));
  const b = a + (g3 / 1024) * around;
  return Math.max(0, Math.min(255, Math.floor(3.4 * (((b * 4) / (4 + range)) * (1 / (1 + value * 0.002)) - 25))));
}

/** Small corrections of the sixteen ranges, Table 16 of the BME680. */
const SHARES = [1, 1, 1, 1, 1, 0.99, 1, 0.992, 1, 1, 0.998, 0.995, 1, 0.99, 1, 1];
const TOPS = [8e6, 4e6, 2e6, 1e6, 499500.4995, 248262.1648, 125000, 63004.03226, 31281.28128, 15625, 7812.5, 3906.25, 1953.125, 976.5625, 488.28125, 244.140625];

/** Ohms of the layer that feels gas. The BME688 counts in another way than the BME680. */
export function ohmsOf(newer: boolean, count: number, range: number, slip = 0): number {
  if (newer) return (1e6 * (262144 >> range)) / (4096 + (count - 512) * 3);
  const a = (1340 + 5 * slip) * SHARES[range]!;
  return (a * TOPS[range]!) / (count - 512 + a);
}

/** How often a value is measured for one result, by its setting. */
const TIMES = [0, 1, 2, 4, 8, 16, 16, 16];
/**
 * Seconds until temperature, pressure and humidity are there, and seconds for the resistance after its heating.
 * Counted like the open driver of the maker does (BME68x library of Bosch Sensortec, BSD-3-Clause).
 */
export const gasTimes = (cycles: number): readonly [look: number, gas: number] => [(1000 + cycles * 1963 + 4 * 477) / 1e6, (5 * 477) / 1e6];
export const cyclesOf = (...settings: readonly number[]): number => settings.reduce((sum, n) => sum + TIMES[n & 7]!, 0);

/** Seconds that the byte for the heating time stands for: six bits, and how many times they count. */
export const heatingOf = (byte: number): number => ((byte & 63) * [1, 4, 16, 64][byte >> 6]!) / 1000;

/**
 * Ohms of the layer in air with this much gas. In clean air it has some hundred kilo ohms and every gas that burns
 * lowers that. The data sheet gives no curve, so this one is ours: ten times as much gas leaves a fifth.
 */
const layerOf = (ppm: number): number => 250_000 * (Math.max(10, ppm) / 10) ** Math.log10(0.2);

/**
 * BME680 and BME688 for temperature, humidity, pressure and gases. Both measure once per order. That the BME688 can
 * also go through ten heats by itself is left out, and so is what heat and humidity do to the layer.
 */
export class BoschGas extends Cabled {
  private readonly newer = !!this.site.item.chip?.includes('688');
  protected override readonly paired = true;
  private begun: number | undefined;
  private readonly warm = new Filter();
  private readonly press = new Filter();

  override start(): void {
    this.fresh({ 0xd0: 0x61, 0xf0: this.newer ? 1 : 0 });
    for (const [at, value] of burn(OURS)) this.memory[at] = value;
    this.nothing();
    this.begun = undefined;
    this.warm.forget();
    this.press.forget();
  }
  /** What the places for the values show while there are none. */
  private nothing(): void {
    this.memory.set([0x80, 0, 0, 0x80, 0, 0, 0x80, 0], 0x1f);
  }

  // Page 0 of SPI holds the upper half of the memory. The byte that turns the page is on both.
  protected override named(byte: number): number {
    const at = byte & 0x7f;
    return at === 0x73 || this.memory[0x73]! & 0x10 ? at : at | 0x80;
  }

  private get gasOn(): boolean {
    return !!(this.memory[0x71]! & (this.newer ? 0x20 : 0x10));
  }
  private get cycles(): number {
    const how = this.memory[0x74]!;
    return cyclesOf(how >> 5, how >> 2, this.memory[0x72]!);
  }
  private get heating(): number {
    return heatingOf(this.memory[0x64 + (this.memory[0x71]! & 15)]!);
  }

  protected override write(at: number, byte: number): void {
    this.settle();
    if (at === 0xe0) {
      if (byte === 0xb6) this.start();
      return;
    }
    // Everything else is burned in or belongs to the values.
    if (at < 0x50 || at > 0x75) return;
    this.memory[at] = byte;
    if (at === 0x75) {
      this.warm.forget();
      this.press.forget();
    }
    if (at === 0x74 && (byte & 3) === 1) {
      this.begun = this.site.now();
      this.memory[0x1d] = 0x20 | (this.gasOn ? 0x40 : 0) | (this.memory[0x71]! & 15);
    }
  }

  protected override read(at: number): number {
    this.settle();
    return this.memory[at]!;
  }

  /** Lays the values down as soon as the time for them is over. */
  private settle(): void {
    if (this.begun === undefined) return;
    const [look, gas] = gasTimes(this.cycles);
    const past = this.site.now() - this.begun;
    if (past < look + (this.gasOn ? this.heating + gas : 0)) {
      if (past >= look) this.memory[0x1d]! &= ~0x20;
      return;
    }
    this.begun = undefined;
    this.memory[0x74]! &= ~3;
    this.memory[0x1d] = 0x80 | (this.memory[0x71]! & 15);
    this.lay();
  }

  private lay(): void {
    const how = this.memory[0x74]!;
    const [warm, press, wet] = [how >> 5, how >> 2, this.memory[0x72]!].map((n) => TIMES[n & 7]!) as [number, number, number];
    const slow = 2 ** ((this.memory[0x75]! >> 2) & 7);
    this.nothing();
    // More looks at the same value give finer steps, and the filter the finest.
    const put = (at: number, raw: number, times: number) => {
      const step = 2 ** (slow > 1 ? 0 : 4 - Math.log2(times));
      const n = Math.min(2 ** 20 - step, Math.round(raw / step) * step);
      this.memory.set([n >> 12, (n >> 4) & 255, (n & 15) << 4], at);
      return n;
    };
    let raw = countFor(2 ** 20 - 1, this.warm.take(this.site.sense('celsius'), slow), (n) => gasFineOf(OURS, n) / 5120);
    if (warm) raw = put(0x22, raw, warm);
    const fine = gasFineOf(OURS, raw);
    const pascals = this.press.take(this.site.sense('hectopascal') * 100, slow);
    if (press) put(0x1f, countFor(2 ** 20 - 1, pascals, (n) => gasPascalsOf(OURS, n, fine)), press);
    if (wet) this.pair(0x25, countFor(65535, this.site.sense('humidity'), (n) => gasPercentOf(OURS, n, fine)));
    if (this.gasOn) this.layGas();
    else this.memory[this.newer ? 0x2d : 0x2b]! &= ~0x30;
  }

  private layGas(): void {
    const heat = this.memory[0x5a + (this.memory[0x71]! & 15)]!;
    // It takes 20 to 30 ms until the plate is hot. Cold, the layer lets almost nothing through.
    const hot = !(this.memory[0x70]! & 8) && heat > 0 && this.heating >= 0.02;
    const ohms = hot ? layerOf(this.site.sense('gas')) : 10e6;
    let range = 0;
    let count = 1023;
    for (; range < 16; range++) {
      count = countFor(1023, ohms, (n) => ohmsOf(this.newer, n, range, OURS.slip));
      if (Math.abs(ohmsOf(this.newer, count, range, OURS.slip) / ohms - 1) < 0.01) break;
    }
    if (range === 16) range = count = 0;
    this.memory.set([count >> 2, ((count & 3) << 6) | 0x20 | (hot ? 0x10 : 0) | range], this.newer ? 0x2c : 0x2a);
  }
}

export const BOSCH_GAS = { bme680: BoschGas };
