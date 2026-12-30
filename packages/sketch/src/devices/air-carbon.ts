import type { Text } from '@coff/catalog';
import { Commands, countOf, EARLY, packed, room, unpacked } from './air-words.ts';
import { numberOf } from './talk-line.ts';

/** Commands that it also takes while it measures again and again: read, stop, pressure and "is there a value". */
const ALWAYS = new Set([0xec05, 0x3f86, 0xe000, 0xe4b8]);
/** Places for settings by the command that writes them. The command that reads them stands behind, then the first value. */
const SETTINGS: Record<number, readonly [ask: number, first: number]> = {
  0x241d: [0x2318, countOf(4 / 175)],
  0x2427: [0x2322, 0],
  0x2416: [0x2313, 1],
  0x243a: [0x233f, 400],
  0x2445: [0x2340, 44],
  0x244e: [0x234b, 156],
};
const STOPPED: Text = {
  tr: 'SCD4x ölçüm yaparken bu komutu almaz. Önce stopPeriodicMeasurement ile ölçümü durdur.',
  en: 'The SCD4x does not take this command while it is measuring. Stop the measurement with stopPeriodicMeasurement first.',
};
/** SCD40 and SCD41 for real carbon dioxide, temperature and humidity. That a real one needs a minute to follow the air is left out. */
export class Scd4x extends Commands {
  /** Seconds between two values, 0 while it rests, and since when. */
  private pause = 0;
  private from = 0;
  private given = 0;
  /** Only once: the second at which the value is there, and whether carbon dioxide belongs to it. */
  private once: { at: number; gas: boolean } | undefined;
  private asleep = false;
  private readonly settings = new Map<number, number>();
  private pressure = 1013;
  /** What the program has corrected, and how long it has measured since the power came on. */
  private shift = 0;
  private worked = 0;

  private get small(): boolean {
    return !!this.site.item.chip?.includes('SCD40');
  }

  override start(): void {
    super.start();
    Object.assign(this, { pause: 0, from: 0, given: 0, once: undefined, asleep: false, pressure: 1013, shift: 0, worked: 0 });
    for (const [set, [, first]] of Object.entries(SETTINGS)) this.settings.set(Number(set), first);
  }

  private get fresh(): boolean {
    const now = this.site.now() + 1e-6;
    if (this.once) return now >= this.once.at;
    return this.pause > 0 && Math.floor((now - this.from) / this.pause) > this.given;
  }

  private values(gas: boolean): number[] {
    const { sense } = this.site;
    // The chip warms itself. How much of that it takes off again is a setting; 4 degrees are right for this module.
    const outside = sense.call(this.site, 'celsius');
    const warm = outside + 4 - (this.settings.get(0x241d)! * 175) / 65535;
    const wet = (sense.call(this.site, 'humidity') * room(outside)) / room(warm);
    return packed([gas ? Math.max(0, Math.min(40_000, Math.round(sense.call(this.site, 'co2') + this.shift))) : 0, countOf((warm + 45) / 175), countOf(wet / 100)]);
  }

  private begin(pause: number): void {
    this.answer();
    Object.assign(this, { pause, from: this.site.now(), given: 0, once: undefined });
  }
  private end(): void {
    if (this.pause) this.worked += this.site.now() - this.from;
    this.pause = 0;
  }

  protected obey(bytes: readonly number[]): boolean {
    const order = bytes[0]! * 256 + (bytes[1] ?? 0);
    if (bytes.length < 2) return false;
    if (this.asleep) {
      // It wakes without saying so.
      if (order === 0x36f6) {
        this.asleep = false;
        this.rest(0.03);
      }
      return false;
    }
    if (this.pause && !ALWAYS.has(order)) {
      this.advice = STOPPED;
      return false;
    }
    if (this.advice === STOPPED) this.advice = undefined;
    const word = unpacked(bytes.slice(2), 1)?.[0];
    if (SETTINGS[order]) {
      if (word === undefined) return false;
      this.settings.set(order, word);
      return true;
    }
    const asked = Object.entries(SETTINGS).find(([, [ask]]) => ask === order);
    if (asked) this.answer(packed([this.settings.get(Number(asked[0]))!]), 1e-3);
    else if (order === 0x21b1) this.begin(5);
    else if (order === 0x21ac) this.begin(30);
    else if (order === 0xec05) this.read();
    else if (order === 0xe4b8) this.answer(packed([this.fresh ? 0x8006 : 0x8000]), 1e-3);
    else if (order === 0x3f86) {
      this.end();
      this.once = undefined;
      this.rest(0.5);
    } else if (order === 0xe000) {
      if (word === undefined) this.answer(packed([this.pressure]), 1e-3);
      else this.pressure = word;
    } else if (order === 0x362f && word !== undefined) this.correct(word);
    else if (order === 0x3682) this.answer(packed([0xbe02, numberOf(this.site.uid) >>> 16, numberOf(this.site.uid) & 0xffff]), 1e-3);
    else if (order === 0x202f) this.answer(packed([this.small ? 0x0440 : 0x1440]), 1e-3);
    else if (order === 0x3639) this.answer(packed([0]), 10);
    else if (order === 0x3615) this.rest(0.8);
    else if (order === 0x3632) {
      this.start();
      this.rest(1.2);
    } else if (order === 0x3646) this.rest(0.03);
    else if (order === 0x219d || order === 0x2196) return this.single(order === 0x219d);
    else if (order === 0x36e0) {
      this.answer();
      this.asleep = true;
    } else return order === 0x36f6;
    return true;
  }

  private read(): void {
    if (this.fresh) {
      const gas = this.once?.gas ?? true;
      if (this.pause) this.given = Math.floor((this.site.now() + 1e-6 - this.from) / this.pause);
      this.once = undefined;
      return this.answer(this.values(gas), 1e-3);
    }
    this.answer();
    const wait = this.pause || (this.once ? 5 : 0);
    this.advice = wait
      ? { tr: `SCD4x'in yeni değeri henüz hazır değil: her ${wait} saniyede bir ölçer, ilk değer de o kadar sonra gelir. Önce hazır olup olmadığını sor.`, en: `The SCD4x has no new value yet: it measures every ${wait} seconds and the first value takes as long. Ask first whether one is ready.` }
      : { tr: 'SCD4x ölçüm yapmıyor. Önce startPeriodicMeasurement ile başlat.', en: 'The SCD4x is not measuring. Start it with startPeriodicMeasurement first.' };
  }

  private single(gas: boolean): boolean {
    if (this.small) {
      this.advice = { tr: 'SCD40 tek ölçüm komutunu bilmez, onu yalnız SCD41 anlar. startPeriodicMeasurement kullan.', en: 'The SCD40 does not know the command for a single measurement, only the SCD41 does. Use startPeriodicMeasurement.' };
      return false;
    }
    this.answer();
    this.once = { at: this.site.now() + (gas ? 5 : 0.05), gas };
    return true;
  }

  /** The program tells it how much carbon dioxide there really is. */
  private correct(target: number): void {
    if (this.worked < 180) {
      this.advice = { tr: 'SCD4x ayarlanmadan önce en az 3 dakika ölçüm yapmış olmalı.', en: 'The SCD4x must have measured for at least 3 minutes before it can be corrected.' };
      return this.answer(packed([0xffff]), 0.4);
    }
    const by = target - Math.round(this.site.sense('co2') + this.shift);
    this.shift += by;
    this.answer(packed([(by + 0x8000) & 0xffff]), 0.4);
  }

  protected override early(seconds: number): void {
    this.advice = EARLY('SCD4x', Math.ceil(seconds * 1000));
  }
}

export const CARBON = { scd4x: Scd4x };
