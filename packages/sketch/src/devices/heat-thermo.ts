import { propOf } from '@coff/catalog';
import { Device } from './device.ts';

/** Which probe is plugged into the module. Modules without this setting always have the usual one. */
const probeOf = ({ site }: Device): string => String(propOf(site.item, site.props, 'probe') ?? 'in');
const within = (n: number, low: number, high: number): number => Math.max(low, Math.min(high, n));

/**
 * A thermocouple chip that only talks: with each beat of the clock it gives the next bit of its result.
 * The probe is part of the module, so the sense "tip" is the place where its two wires touch.
 * Left out: the small error of these chips. They think that every degree gives the same voltage.
 */
abstract class Talker extends Device {
  /** The result that is being read, byte by byte. */
  private bytes: readonly number[] = [];
  private place = 0;
  /** Bits that were read by hand, with digitalWrite and shiftIn. */
  private beats = 0;
  private rose = false;
  private chosen = false;

  /** The result as bytes, frozen in the moment when CS goes low. */
  protected abstract freeze(now: number): readonly number[];
  /** CS went high again. */
  protected rest(_now: number): void {}

  override start(): void {
    Object.assign(this, { bytes: [], place: 0, beats: 0, rose: false, chosen: false });
    this.advice = undefined;
  }

  override edge(pin: string, high: boolean): void {
    const { select, clock, speaks } = this.ports[0]!;
    if (pin === select) {
      this.chosen = !high;
      Object.assign(this, { place: 0, beats: 0, rose: false });
      if (high) {
        this.rest(this.site.now());
        if (speaks) this.site.drive(speaks, undefined);
        return;
      }
      this.bytes = this.freeze(this.site.now());
    } else if (pin !== clock || !this.chosen) return;
    else if (high) {
      this.rose = true;
      return;
    } else {
      // The next bit comes when the clock falls, but the first one waits for a whole beat.
      if (!this.rose) return;
      this.rose = false;
      this.beats++;
    }
    const byte = this.bytes[this.beats >> 3] ?? 0;
    if (speaks) this.site.drive(speaks, (byte >> (7 - (this.beats & 7))) & 1 ? 'high' : 'low', this.power);
  }

  /** A 1 is as high as the supply. */
  private get power(): number {
    return Math.max(...this.site.item.pins.filter((p) => p.kind === 'supply').map((p) => this.site.volts(p.id) ?? 0));
  }

  override swap(): number | undefined {
    return this.bytes[this.place++];
  }
}

/** Longest time that the MAX6675 needs for one result, in seconds. */
const CONVERT = 0.22;

/** The MAX6675: 0 to 1023.75 degrees in steps of 0.25, for a K probe. */
export class Max6675 extends Talker {
  private value = 0;
  /** Since when it measures, and when it finished the last time. */
  private since = 0;
  private good = 0;

  override start(): void {
    super.start();
    this.value = 0;
    this.since = this.good = this.site.now();
  }

  protected freeze(now: number): readonly number[] {
    // Reading stops the measurement that runs, and the old value stays.
    if (now - this.since >= CONVERT) {
      this.value = this.measure();
      this.good = now;
      this.advice = undefined;
    } else if (now - this.good > 1)
      this.advice = {
        tr: "MAX6675 bir ölçüm için 0,22 saniye ister ve her okuma ölçümü yarıda keser. Program daha sık okuduğu için hep eski değer geliyor. Okumaların arasına delay(250); koy.",
        en: 'The MAX6675 needs 0.22 seconds for one measurement, and each reading interrupts it. The program reads more often, so it keeps getting the old value. Put delay(250); between the readings.',
      };
    return [this.value >> 8, this.value & 255];
  }
  protected override rest(now: number): void {
    this.since = now;
  }

  /** 12 bits for the temperature, then a bit for an open wire and two zeros. */
  private measure(): number {
    if (probeOf(this) === 'none') return (4095 << 3) | 4;
    return within(Math.round(this.site.sense('tip') * 4), 0, 4095) << 3;
  }
}

/** The MAX31855 needs a while after switching on, and then a moment for each result, in seconds. */
const WAKE = 0.2;
const ROUND = 0.1;

/** The MAX31855: also below zero, and it tells the temperature of its own chip too. */
export class Max31855 extends Talker {
  private bits = 0;
  private due = 0;

  override start(): void {
    super.start();
    this.bits = 0;
    this.due = this.site.now() + WAKE;
  }

  protected freeze(now: number): readonly number[] {
    // It measures all the time, but the result only changes while nobody reads it.
    if (now >= this.due) {
      this.bits = this.measure();
      this.due = now + ROUND;
    }
    return [24, 16, 8, 0].map((n) => (this.bits >>> n) & 255);
  }

  /** 14 bits for the tip in quarters of a degree, 12 bits for the chip in sixteenths, and bits for faults. */
  private measure(): number {
    const open = probeOf(this) === 'none';
    const tip = open ? 8191 : within(Math.round(this.site.sense('tip') * 4), -200 * 4, 1350 * 4);
    const chip = within(Math.round(this.site.sense('celsius') * 16), -40 * 16, 125 * 16);
    return ((tip & 0x3fff) << 18) | ((chip & 0xfff) << 4) | (open ? 0x10001 : 0);
  }
}

/** A chip with eight-bit registers over SPI. A first byte below 0x80 reads from this place on, others write. */
abstract class Book extends Device {
  protected readonly memory = new Uint8Array(128);
  private at: number | undefined;
  private writes = false;
  private first = true;

  protected fresh(values: readonly number[]): void {
    this.memory.fill(255);
    this.memory.set(values);
    this.first = true;
    this.at = undefined;
  }
  override edge(pin: string, high: boolean): void {
    if (pin !== this.ports[0]!.select) return;
    // The end of a message is the moment when a measurement starts.
    if (high) this.close();
    this.first = true;
  }
  override swap(byte: number): number | undefined {
    if (this.first) {
      this.first = false;
      this.at = byte & 127;
      this.writes = byte > 127;
      this.tick();
      return undefined;
    }
    const at = this.at!;
    this.at = (at + 1) & 127;
    if (!this.writes) return this.read(at);
    this.write(at, byte);
    return undefined;
  }
  protected read(at: number): number {
    return this.memory[at]!;
  }
  protected close(): void {}
  protected abstract write(at: number, byte: number): void;
  /** Lets the measurements happen that are due by now. */
  protected abstract tick(): void;
  override act(): void {
    this.tick();
  }
  /** The outputs are at 3.3 V at most, which is the supply of these chips. */
  protected show(pin: string | undefined, high: boolean): void {
    if (pin !== undefined) this.site.drive(pin, high ? 'high' : 'low', 3.3);
  }
}

/** Microvolts for one degree and the range of each type of probe, by its number: B, E, J, K, N, R, S and T. */
const TYPES: readonly [letter: string, volts: number, low: number, high: number][] = [
  ['B', 10.086, 250, 1820],
  ['E', 76.373, -200, 1000],
  ['J', 57.953, -210, 1200],
  ['K', 41.276, -200, 1372],
  ['N', 36.256, -200, 1300],
  ['R', 10.506, -50, 1768],
  ['S', 9.587, -50, 1768],
  ['T', 52.18, -200, 400],
];

/**
 * The MAX31856: for all usual types of probes, with limits and two outputs. In "works" the first output is
 * DRDY, which goes low when a result waits, and the second one FAULT.
 * Left out: the mode that gives the bare voltage, and voltages that are too high.
 */
export class Max31856 extends Book {
  /** End of the measurement that runs. */
  private due: number | undefined;
  private asked = false;
  private ready = false;
  private lines = '';

  override start(): void {
    this.fresh([0, 3, 0xff, 0x7f, 0xc0, 0x7f, 0xff, 0x80, 0, 0, 0, 0, 0, 0, 0, 0]);
    Object.assign(this, { due: undefined, asked: false, ready: false, lines: '' });
    this.advice = undefined;
    this.tell();
  }

  /** Seconds for one measurement. The first one after a pause takes longer. */
  private long(first: boolean): number {
    const [how, more] = [this.memory[0]!, this.memory[1]!];
    const slow = how & 1;
    const samples = 2 ** Math.min(4, (more >> 4) & 7);
    const base = first ? (slow ? 169 : 143) : slow ? 98 : 82;
    const each = (slow ? 20 : 16.67) * (first ? 2 : 1);
    const cold = how & 8 ? 1 : 0;
    const test = first ? [[0, 0], [13.3, 40], [33.4, 60], [113.4, 140]][(how >> 4) & 3]![cold]! : 0;
    return (base - 25 * cold + (samples - 1) * each + test) / 1000;
  }

  protected write(at: number, byte: number): void {
    const { memory } = this;
    if (at === 0) {
      const before = memory[0]!;
      memory[0] = byte & ~2;
      if (byte & 2 && byte & 4) memory[15] = 0;
      if (byte & 0x80) {
        memory[0]! &= ~0x40;
        if (!(before & 0x80)) this.due = this.site.now() + this.long(true);
      } else if (byte & 0x40) this.asked = true;
      else if (before & 0x80) this.due = undefined;
      this.tell();
    } else if (at < 10 || ((at === 10 || at === 11) && memory[0]! & 8)) memory[at] = at === 11 ? byte & 0xfc : byte;
  }
  protected override close(): void {
    if (this.asked) this.due = this.site.now() + this.long(true);
    this.asked = false;
  }
  protected override read(at: number): number {
    // Whoever reads the result switches the sign for new results off.
    if (at >= 10 && at <= 14 && this.ready) {
      this.ready = false;
      this.tell();
    }
    return this.memory[at]!;
  }

  protected tick(): void {
    const now = this.site.now();
    if (this.due === undefined || now < this.due) return;
    this.measure();
    if (this.memory[0]! & 0x80) {
      const each = this.long(false);
      this.due += (Math.floor((now - this.due) / each) + 1) * each;
    } else {
      this.due = undefined;
      this.memory[0]! &= ~0x40;
    }
    this.ready = true;
    this.tell();
  }

  private measure(): void {
    const { memory } = this;
    if (!(memory[0]! & 8)) {
      const own = Math.round(this.site.sense('celsius') * 64) + ((memory[9]! << 24) >> 24) * 4;
      const cold = within(own, -64 * 64, 128 * 64 - 1) * 4;
      memory[10] = (cold >> 8) & 255;
      memory[11] = cold & 0xfc;
    }
    const cold = (((memory[10]! << 24) >> 16) | memory[11]!) / 256;
    const probe = probeOf(this);
    const type = memory[1]! & 15;
    const chosen = TYPES[type] ?? TYPES[3]!;
    const real = TYPES.find(([letter]) => letter === probe) ?? TYPES[3]!;
    const [letter, volts, low, high] = chosen;
    // With the wrong type the voltage is right, but the chip makes other degrees out of it.
    const tip = real === chosen ? this.site.sense('tip') : cold + ((this.site.sense('tip') - cold) * real[1]) / volts;
    this.advice =
      real === chosen || probe === 'none'
        ? undefined
        : { tr: `Program ${letter} tipi prob seçmiş, ama modülde ${real[0]} tipi prob takılı. Bu yüzden sıcaklık yanlış çıkıyor. setThermocoupleType(MAX31856_TCTYPE_${real[0]}); yaz.`, en: `The program has chosen a probe of type ${letter}, but one of type ${real[0]} is plugged in. That is why the temperature is wrong. Write setThermocoupleType(MAX31856_TCTYPE_${real[0]});` };
    const open = probe === 'none' && (memory[0]! & 0x30) !== 0;
    if (probe !== 'none') {
      const value = Math.round(within(tip, low, high) * 128) * 32;
      memory[12] = (value >> 16) & 255;
      memory[13] = (value >> 8) & 255;
      memory[14] = value & 0xe0;
    }
    const pair = (at: number) => (((memory[at]! << 24) >> 16) | memory[at + 1]!) / 16;
    const byte = (at: number) => (memory[at]! << 24) >> 24;
    const degrees = (((memory[12]! << 24) >> 8) | (memory[13]! << 8) | memory[14]!) / 4096;
    const sticks = (memory[0]! & 4) !== 0;
    const before = memory[15]!;
    /** Without the memory a fault ends 2 degrees after the limit. */
    const kept = (bit: number) => (!sticks && before & bit ? 2 : 0);
    const faults =
      (cold < (letter === 'B' ? 0 : 'RS'.includes(letter) ? -50 : -55) || cold > 125 ? 0x80 : 0) |
      (tip < low || tip > high ? 0x40 : 0) |
      (cold > byte(3) - kept(0x20) ? 0x20 : 0) |
      (cold < byte(4) + kept(0x10) ? 0x10 : 0) |
      (degrees > pair(5) - kept(8) ? 8 : 0) |
      (degrees < pair(7) + kept(4) ? 4 : 0) |
      Number(open);
    memory[15] = sticks ? before | faults : faults;
  }

  private tell(): void {
    const fault = (this.memory[15]! & ~this.memory[2]! & 0x3f) !== 0;
    const lines = `${this.ready}${fault}`;
    if (lines === this.lines) return;
    this.lines = lines;
    const [ready, alarm] = this.jobs('out');
    this.show(ready, !this.ready);
    this.show(alarm, !fault);
  }
}

/** A platinum probe has 100 ohms at 0 degrees, and the modules compare it with 430 ohms. A PT1000 with 4300 gives the same. */
const SHARE = 100 / 430;
/** How platinum gets more resistance when it is warmer, from the standard IEC 751. */
const platinum = (t: number): number => 1 + 3.9083e-3 * t - 5.775e-7 * t * t - (t < 0 ? 4.18301e-12 * (t - 100) * t ** 3 : 0);

/**
 * The MAX31865: compares a platinum probe (PT100) with a resistor. The program makes degrees out of it.
 * Left out: the resistance of the wires, which the setting for three wires is there for, and voltages that are too high.
 */
export class Max31865 extends Book {
  private due: number | undefined;
  private asked = false;
  /** End of the search for faults. */
  private test: number | undefined;
  private ready = false;
  private line: boolean | undefined;

  override start(): void {
    this.fresh([0, 0, 0, 255, 255, 0, 0, 0]);
    Object.assign(this, { due: undefined, asked: false, test: undefined, ready: false, line: undefined });
    this.tell();
  }

  protected write(at: number, byte: number): void {
    const { memory } = this;
    if (at >= 3 && at <= 6) memory[at] = byte;
    if (at !== 0) return;
    const now = this.site.now();
    const before = memory[0]!;
    const search = (byte >> 2) & 3;
    memory[0] = byte & 0xd1;
    if (byte & 2 && !(byte & 0x2c)) {
      memory[7] = 0;
      memory[2]! &= 254;
    }
    if (byte & 0x40) {
      if (!(before & 0x40)) this.due = now + this.long(true);
      return;
    }
    if (before & 0x40) this.due = undefined;
    // Asking for a measurement and for a search at once does nothing.
    if (byte & 0x20 && !search) this.asked = true;
    else if (search && !(byte & 0x20)) {
      memory[0]! |= search << 2;
      // In the second mode the program finishes the search itself, with 3 after 2.
      this.test = search === 2 ? undefined : now + 550e-6;
    }
  }
  protected override close(): void {
    if (this.asked) {
      this.memory[0]! |= 0x20;
      this.due = this.site.now() + this.long(true);
    }
    this.asked = false;
  }
  private long(first: boolean): number {
    return (this.memory[0]! & 1 ? (first ? 62.5 : 20) : first ? 52 : 16.7) / 1000;
  }
  protected override read(at: number): number {
    if ((at === 1 || at === 2) && this.ready) {
      this.ready = false;
      this.tell();
    }
    return this.memory[at]!;
  }

  protected tick(): void {
    const { memory } = this;
    const now = this.site.now();
    if (this.test !== undefined && now >= this.test) {
      this.test = undefined;
      memory[0]! &= ~0x0c;
      if (probeOf(this) === 'none') this.fault(0x20);
    }
    if (this.due === undefined || now < this.due) return;
    this.measure();
    if (memory[0]! & 0x40) {
      const each = this.long(false);
      this.due += (Math.floor((now - this.due) / each) + 1) * each;
    } else {
      this.due = undefined;
      memory[0]! &= ~0x20;
    }
    this.ready = true;
    this.tell();
  }
  private fault(bits: number): void {
    this.memory[7]! |= bits;
    if (this.memory[7]) this.memory[2]! |= 1;
  }

  private measure(): void {
    const { memory } = this;
    const open = probeOf(this) === 'none';
    // Without the bias voltage there is nothing to measure.
    const share = !(memory[0]! & 0x80) ? 0 : open ? 1 : SHARE * platinum(within(this.site.sense('tip'), -200, 850));
    const count = within(Math.floor(share * 32768), 0, 32767);
    memory[1] = count >> 7;
    memory[2] = (count << 1) & 254;
    const limit = (at: number) => (memory[at]! << 7) | (memory[at + 1]! >> 1);
    this.fault((count >= limit(3) ? 0x80 : 0) | (count <= limit(5) ? 0x40 : 0));
  }

  private tell(): void {
    if (this.line === this.ready) return;
    this.line = this.ready;
    this.show(this.job('out'), !this.ready);
  }
}

