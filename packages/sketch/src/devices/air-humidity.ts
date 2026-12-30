import type { Text } from '@coff/catalog';
import { checkByte, Commands, countOf, EARLY, packed, room } from './air-words.ts';
import { Device } from './device.ts';
import { numberOf } from './talk-line.ts';

/** Seconds for one measurement by its fineness: high, medium and low. */
const SHT3_TIMES = [15e-3, 6e-3, 4e-3] as const;
/** Second byte of the command for one measurement: with the wire held (0x2C) and without (0x24). */
const SHT3_ONCE: Record<number, readonly number[]> = { 0x2c: [0x06, 0x0d, 0x10], 0x24: [0x00, 0x0b, 0x16] };
/** Measurements in a second when it goes on by itself, by the first byte, and the second bytes for high, medium and low. */
const SHT3_OFTEN: Record<number, readonly [often: number, fine: readonly number[]]> = {
  0x20: [0.5, [0x32, 0x24, 0x2f]],
  0x21: [1, [0x30, 0x26, 0x2d]],
  0x22: [2, [0x36, 0x20, 0x2b]],
  0x23: [4, [0x34, 0x22, 0x29]],
  0x27: [10, [0x37, 0x21, 0x2a]],
};
/** It answers faster to quick changes with this command and measures four times in a second. */
const SHT3_ART = 0x2b32;

/** SHT30, SHT31 and SHT35 for temperature and humidity. The limits for its pin ALERT are left out. */
class Sht3x extends Commands {
  /** The soft reset for everybody on the wires. */
  override general(bytes: readonly number[]): boolean {
    return bytes[0] === 0x06 && this.receive([0x30, 0xa2]);
  }

  private state = 0x8010;
  /** Seconds between two values that it measures by itself, and since when. */
  private pause = 0;
  private from = 0;
  private given = 0;

  override start(): void {
    super.start();
    // Bit 15: something new for the pin ALERT, bit 4: it has started.
    Object.assign(this, { state: 0x8010, pause: 0, from: 0, given: 0 });
    const alert = this.job('out');
    if (alert) this.site.drive(alert, 'low');
  }

  override feel(): void {
    // At ground the pin holds the chip in its start. It does not even hear its address then.
    if (this.awake) return;
    this.start();
    this.advice = { tr: 'SHT3x cevap vermiyor, çünkü RST pini toprağa bağlı. Pini boş bırak ya da 1 yap.', en: 'The SHT3x does not answer because its pin RST is at ground. Leave the pin free or make it 1.' };
  }
  override edge(pin: string, high: boolean): void {
    if (pin !== this.job('reset')) return;
    if (high) this.advice = undefined;
    else this.feel();
  }
  private get awake(): boolean {
    return this.high('reset', true);
  }
  override get ownAddress(): number | undefined {
    return this.awake ? undefined : -1;
  }

  private values(): number[] {
    return packed([countOf((this.site.sense('celsius') + 45) / 175), countOf(this.site.sense('humidity') / 100)]);
  }

  protected obey([high, low]: readonly number[]): boolean {
    if (low === undefined) return false;
    const order = (high! << 8) | low;
    const fine = SHT3_ONCE[high!]?.indexOf(low) ?? -1;
    const often = order === SHT3_ART ? 4 : SHT3_OFTEN[high!]?.[1].includes(low) ? SHT3_OFTEN[high!]![0] : 0;
    if (fine >= 0) {
      // 0x2C holds the clock wire until the values are there, so nobody can come too early.
      this.answer(this.values(), high === 0x2c ? 0 : SHT3_TIMES[fine]!);
      this.pause = 0;
    } else if (often) {
      this.answer();
      // The first value is there after one measurement, each other one after a pause.
      Object.assign(this, { pause: 1 / often, from: this.site.now() + SHT3_TIMES[0] - 1 / often, given: 0 });
    } else if (order === 0xe000) {
      const round = this.pause && Math.floor((this.site.now() - this.from) / this.pause);
      const fresh = round > this.given;
      this.given = Math.max(this.given, round);
      this.answer(fresh ? this.values() : undefined);
    } else if (order === 0x3093) this.pause = 0;
    else if (order === 0x30a2) {
      this.start();
      this.rest(1e-3);
    } else if (order === 0xf32d) this.answer(packed([this.state]));
    else if (order === 0x3041) this.state &= ~0x8c10;
    else if (order === 0x306d) this.state |= 0x2000;
    else if (order === 0x3066) this.state &= ~0x2000;
    // Two words that together are the number of this very chip.
    else if (order === 0x3780 || order === 0x3682) this.answer(packed([numberOf(this.site.uid) >>> 16, numberOf(this.site.uid) & 0xffff]));
    else return false;
    return true;
  }

  protected override early(): void {
    this.advice = EARLY('SHT3x', 15);
  }
}

/**
 * Seconds and amperes for each command of the SHT4x that measures, and by how many degrees its heater makes the
 * chip warmer meanwhile. The maker measured these degrees on a board of its own (note about the heater, table 1).
 */
const SHT4_ORDERS: Record<number, readonly [seconds: number, amps: number, degrees: number]> = {
  0xfd: [8.3e-3, 0, 0],
  0xf6: [4.5e-3, 0, 0],
  0xe0: [1.6e-3, 0, 0],
  0x39: [1.1, 0.06, 50],
  0x32: [0.11, 0.06, 29],
  0x2f: [1.1, 0.033, 31],
  0x24: [0.11, 0.033, 16],
  0x1e: [1.1, 6e-3, 6],
  0x15: [0.11, 6e-3, 3],
};
/** Seconds after which it has followed two thirds of a change of temperature. */
const SHT4_SLOW = 2;

/** SHT40, SHT41 and SHT45. */
class Sht4x extends Commands {
  /** The soft reset for everybody on the wires. */
  override general(bytes: readonly number[]): boolean {
    return bytes[0] === 0x06 && this.receive([0x94]);
  }

  private warm = 0;
  /** How much warmer than the air its heater has made it, and when the heater went off. */
  private extra = 0;
  private off = 0;

  override start(): void {
    super.start();
    this.warm = this.extra = this.off = 0;
  }
  protected obey([order]: readonly number[]): boolean {
    const how = SHT4_ORDERS[order!];
    if (how) {
      const [seconds, amps, degrees] = how;
      const now = this.site.now();
      const left = this.extra * Math.exp(-Math.max(0, now - this.off) / SHT4_SLOW);
      const extra = Math.max(left, degrees);
      if (degrees) Object.assign(this, { extra, off: now + seconds });
      // Warm air can hold more water, so the same water is a smaller share of it.
      const air = this.site.sense('celsius');
      const wet = (this.site.sense('humidity') * room(air)) / room(air + extra);
      this.answer(packed([countOf((air + extra + 45) / 175), countOf((wet + 6) / 125)]), seconds);
      if (amps) {
        this.site.load(amps);
        this.warm = this.site.now() + seconds;
      }
    } else if (order === 0x89) this.answer(packed([numberOf(this.site.uid) >>> 16, numberOf(this.site.uid) & 0xffff]));
    else if (order === 0x94) this.rest(1e-3);
    else return false;
    return true;
  }
  override act(): void {
    if (!this.warm || this.site.now() < this.warm) return;
    this.warm = 0;
    this.site.load((this.site.item.limits?.supplyMilliamps?.value ?? 0.32) / 1000);
  }
  protected override early(seconds: number): void {
    this.advice = EARLY('SHT4x', seconds > 0.1 ? 1100 : seconds > 0.01 ? 110 : 10);
  }
}

/** Seconds for one measurement by the setting for fineness: 12/14, 8/12, 10/13 and 11/11 bits. */
const SI_WET = [12e-3, 3.1e-3, 4.5e-3, 7e-3] as const;
const SI_WARM = [10.8e-3, 3.8e-3, 6.2e-3, 2.4e-3] as const;
/** The HTU21D and the SHT20 and SHT21 take longer. */
const HTU_WET = [16e-3, 3e-3, 5e-3, 8e-3] as const;
const HTU_WARM = [50e-3, 13e-3, 25e-3, 7e-3] as const;
const WET_BITS = [12, 8, 10, 11] as const;
const WARM_BITS = [14, 12, 13, 11] as const;

/**
 * Si7021, HTU21D, SHT20 and SHT21, which all listen to the same commands. The register for the strength of
 * the heater and the electronic name belong to the Si7021.
 */
class Si7021 extends Commands {
  private readonly si = (this.site.item.chip ?? '').includes('Si70');
  private setting = 0;
  private heat = 0;
  private lastWarm = 0;

  override start(): void {
    super.start();
    Object.assign(this, { setting: this.si ? 0x3a : 0x02, heat: 0, lastWarm: 0 });
  }

  /** A measured share in 16 bits. The two lowest bits say what it is, and fewer bits make rough steps. */
  private count(share: number, bits: number, mark: number): number {
    return Math.max(0, Math.min(2 ** bits - 1, Math.round(share * 2 ** bits))) * 2 ** (16 - bits) | mark;
  }
  private get fine(): number {
    return ((this.setting >> 6) & 2) | (this.setting & 1);
  }

  protected obey([order, value]: readonly number[]): boolean {
    const [wetTimes, warmTimes] = this.si ? [SI_WET, SI_WARM] : [HTU_WET, HTU_WARM];
    const warm = () => this.count((this.site.sense('celsius') + 46.85) / 175.72, WARM_BITS[this.fine]!, 0);
    const give = (count: number, seconds: number) => {
      const pair = [count >> 8, count & 255];
      this.answer([...pair, checkByte(pair, 0)], seconds);
    };
    // 0xE3 and 0xE5 hold the clock wire until the value is there.
    if (order === 0xe3 || order === 0xf3) give(warm(), order === 0xe3 ? 0 : warmTimes[this.fine]!);
    else if (order === 0xe5 || order === 0xf5) {
      this.lastWarm = warm();
      const wet = this.count((this.site.sense('humidity') + 6) / 125, WET_BITS[this.fine]!, 2);
      give(wet, order === 0xe5 ? 0 : wetTimes[this.fine]! + (this.si ? warmTimes[this.fine]! : 0));
    } else if (order === 0xe0 && this.si) this.answer([this.lastWarm >> 8, this.lastWarm & 255]);
    else if (order === 0xfe) {
      this.start();
      this.rest(15e-3);
    } else if (order === 0xe7) this.answer([this.setting]);
    else if (order === 0xe6) {
      if (value !== undefined) this.setting = (this.setting & ~0x85) | (value & 0x85);
    } else if (order === 0x11 && this.si) this.answer([this.heat]);
    else if (order === 0x51 && this.si) this.heat = (value ?? this.heat) & 15;
    else if (order === 0xfa && value === 0x0f) this.answer(this.name(numberOf(this.site.uid), 1));
    // Its first byte says which chip it is: 0x15 is the Si7021.
    else if (order === 0xfc && value === 0xc9) this.answer(this.si ? this.name(0x15ffb5ff, 2) : this.name(0x324854, 2));
    else if (order === 0x84 && value === 0xb8 && this.si) this.answer([0x20]);
    else return false;
    return true;
  }

  /** Four bytes of the name, with a check byte after each one or after each two. */
  private name(value: number, each: number): number[] {
    const bytes = [24, 16, 8, 0].map((shift) => (value >>> shift) & 255);
    return bytes.flatMap((byte, i) => ((i + 1) % each ? [byte] : [byte, checkByte(bytes.slice(0, i + 1), 0)]));
  }
  protected override early(): void {
    this.advice = EARLY(this.si ? 'Si7021' : 'HTU21D', this.si ? 25 : 50);
  }
}

/** Words of the HDC1080 that never change. */
const MAKER = 0x5449;
const KIND = 0x1050;
const HDC_EARLY: Text = {
  tr: 'HDC1080 ölçüm bitmeden okundu ve cevap vermedi. Ölçülecek değerin adresini (0x00) yazdıktan sonra 15 ms bekle, ancak sonra oku.',
  en: 'The HDC1080 was read before its measurement was over and gave no answer. After writing the address of the value (0x00) wait 15 ms and only then read it.',
};

/** The HDC1080. Naming the place of a value starts its measurement. */
class Hdc1080 extends Device {
  private place = 0;
  private setting = 0x1000;
  private ready = 0;
  private warm = 0;
  private wet = 0;

  override start(): void {
    Object.assign(this, { place: 0, setting: 0x1000, ready: 0, warm: 0, wet: 0 });
    this.advice = undefined;
  }

  override receive([place, high, low]: readonly number[]): boolean {
    if (place === undefined) return true;
    this.place = place;
    if (place <= 1) {
      const both = (this.setting & 0x1000) > 0;
      // The values have 14 bits, or fewer with a rough setting.
      const [warmBits, wetBits] = [this.setting & 0x400 ? 11 : 14, [14, 11, 8, 8][(this.setting >> 8) & 3]!];
      const count = (share: number, bits: number) => Math.max(0, Math.min(2 ** bits - 1, Math.round(share * 2 ** bits))) * 2 ** (16 - bits);
      if (both || !place) this.warm = count((this.site.sense('celsius') + 40) / 165, warmBits);
      if (both || place) this.wet = count(this.site.sense('humidity') / 100, wetBits);
      const [long, longWet] = [warmBits > 11 ? 6.35e-3 : 3.65e-3, { 14: 6.5e-3, 11: 3.85e-3, 8: 2.5e-3 }[wetBits]!];
      this.ready = this.site.now() + (both || !place ? long : 0) + (both || place ? longWet : 0);
      return true;
    }
    if (place === 2 && low !== undefined) {
      if (high! & 0x80) this.start();
      else this.setting = (high! & 0x37) << 8;
    }
    return place === 2 || place >= 0xfb;
  }

  override request(count: number): number[] {
    if (this.place <= 1 && this.site.now() < this.ready - 1e-6) {
      this.advice = HDC_EARLY;
      return [];
    }
    this.advice = undefined;
    const mine = numberOf(this.site.uid);
    const words = this.place === 0 ? [this.warm, this.wet] : [{ 1: this.wet, 2: this.setting, 0xfb: mine >>> 16, 0xfc: mine & 0xffff, 0xfd: 0x8000, 0xfe: MAKER, 0xff: KIND }[this.place] ?? 0xffff];
    const bytes = words.flatMap((w) => [w >> 8, w & 255]);
    return Array.from({ length: count }, (_, i) => bytes[i] ?? 255);
  }
}

export const HUMIDITY = { sht3x: Sht3x, sht4x: Sht4x, si7021: Si7021, hdc1080: Hdc1080 };
