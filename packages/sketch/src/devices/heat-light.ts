import { Device } from './device.ts';
import { Registers } from './measure-registers.ts';

/** Rounds that a chip repeats by itself: it knows the moment of the next result. */
class Beat {
  /** The moment of the next result, in seconds. */
  due = Infinity;
  start(now: number, seconds: number): void {
    this.due = now + seconds;
  }
  stop(): void {
    this.due = Infinity;
  }
  /** Whether a result is there. Then the next round has begun. */
  over(now: number, seconds: number): boolean {
    if (now < this.due) return false;
    // After a long pause only the last round counts.
    this.due += (Math.floor((now - this.due) / seconds) + 1) * seconds;
    return true;
  }
}

/** A count that fits into its place. */
const count = (value: number, most = 65535): number => Math.min(most, Math.max(0, Math.round(value)));

// ---------- VEML7700 ----------

/** Lux for one count with gain 2 and 800 ms, from the data sheet of 2024. Older sheets say 0.0036. */
const FINEST = 0.0042;
/**
 * In strong light the chip counts too little. The maker gives a formula that makes it good again: this is
 * what the formula makes of a value.
 */
const straight = (x: number): number => (((6.0135e-13 * x - 9.3924e-9) * x + 8.1488e-5) * x + 1.0023) * x;
/** The other way: what the chip says at this light. The formula only goes up, so halving finds the place. */
function bent(lux: number): number {
  let [low, high] = [0, lux];
  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2;
    if (straight(middle) < lux) low = middle;
    else high = middle;
  }
  return low;
}
/**
 * The second channel sees more colors than an eye does. The maker measured 5880 beside 4227 counts in
 * daylight. Under an old light bulb it would be more than twice as much.
 */
const WHITE = 5880 / 4227;

/** Milliseconds for one measurement by the bits 9 to 6. */
const TIMES: Record<number, number> = { 12: 25, 8: 50, 0: 100, 1: 200, 2: 400, 3: 800 };
const GAINS = [1, 2, 1 / 8, 1 / 4];

/** The VEML7700: brightness as an eye sees it. It has no alarm pin, a program has to ask for the alarm. */
export class Veml7700 extends Device {
  private readonly words = new Uint16Array(8);
  private place = 0;
  private readonly beat = new Beat();
  /** How many values in a row were beyond a limit: above and below. */
  private beyond = [0, 0];

  override start(): void {
    this.words.fill(0);
    // It sleeps until a program wakes it.
    this.words[0] = 1;
    this.words[7] = 0xc481;
    this.place = 0;
    this.beat.stop();
  }

  private get time(): number {
    return (TIMES[(this.words[0]! >> 6) & 15] ?? 100) / 1000;
  }
  /** Seconds from one result to the next one, with the pause for saving power. */
  private get round(): number {
    const saving = this.words[3]!;
    return this.time + (saving & 1 ? 0.5 * 2 ** ((saving >> 1) & 3) : 0);
  }

  override act(): void {
    if (!this.beat.over(this.site.now(), this.round)) return;
    const { words } = this;
    const one = (((FINEST * 2) / GAINS[(words[0]! >> 11) & 3]!) * 0.8) / this.time;
    const counts = bent(this.site.sense('lux')) / one;
    words[4] = count(counts);
    words[5] = count(counts * WHITE);
    if (!(words[0]! & 2)) return;
    const needed = 1 << ((words[0]! >> 4) & 3);
    [words[4]! > words[1]!, words[4]! < words[2]!].forEach((out, i) => {
      this.beyond[i] = out ? this.beyond[i]! + 1 : 0;
      if (this.beyond[i]! >= needed) words[6]! |= 0x4000 << i;
    });
  }

  override receive(bytes: readonly number[]): boolean {
    if (!bytes.length) return true;
    this.place = bytes[0]! & 7;
    // Each place takes two bytes, the low one first.
    if (bytes.length < 3 || this.place > 3) return true;
    this.words[this.place] = bytes[1]! | (bytes[2]! << 8);
    if (this.place > 0 && this.place < 3) return true;
    this.beyond = [0, 0];
    // It needs 2.5 ms to wake up. New settings start a new measurement.
    if (this.words[0]! & 1) this.beat.stop();
    else this.beat.start(this.site.now(), this.time + 0.0025);
    return true;
  }
  override request(wanted: number): number[] {
    const value = this.words[this.place]!;
    // The sheet does not say when the alarm goes away. Here it does when a program has read it.
    if (this.place === 6) this.words[6] = 0;
    return Array.from({ length: wanted }, (_, i) => (i % 2 ? value >> 8 : value & 255));
  }
}

/** An alarm pin that only pulls to GND. Boards without a resistor for it have the function SINK at the pin. */
function pull(chip: Device, pin: string | undefined, low: boolean): void {
  if (pin === undefined) return;
  const bare = chip.site.item.pins.find((p) => p.id === pin)?.functions?.includes('SINK');
  chip.site.drive(pin, low ? 'low' : bare ? undefined : 'up');
}

// ---------- TSL2561 ----------

/**
 * One eye of the TSL2561 sees light and warmth (infrared), the other one mostly warmth. The simulator takes
 * the light of a white lamp, where the second eye counts 0.11 of the first one. The formula of the maker
 * then gives the counts for one lux, with the long time of 402 ms and the high gain.
 */
const INFRARED = 0.11;
const PER_LUX = 1 / (0.0304 - 0.062 * INFRARED ** 1.4);
/** Seconds of the three measuring times, and the highest count each of them can reach. */
const LOOKS = [
  { time: 0.0137, share: 0.034, most: 5047 },
  { time: 0.101, share: 0.252, most: 37177 },
  { time: 0.402, share: 1, most: 65535 },
] as const;

/** Left out: the alarm answer at the address 0x0c, which another way of the alarm needs. */
export class Tsl2561 extends Registers {
  private readonly beat = new Beat();
  /** How many values in a row were outside of the limits. */
  private outside = 0;
  /** A program that measures as long as it likes has begun at this moment. */
  private since: number | undefined;
  /** The next byte is the number of bytes that follow, as SMBus wants it. */
  private block = false;

  override start(): void {
    this.fresh({ 0x01: 0x02, 0x0a: 0x50 });
    this.beat.stop();
    this.outside = 0;
    this.since = undefined;
    this.block = false;
    pull(this, this.job('out'), false);
  }

  /** The leg Addr tells three addresses apart: on GND, open, on plus. */
  override get ownAddress(): number | undefined {
    const leg = this.site.item.pins.find((p) => p.functions?.includes('I2C address'))?.id;
    if (leg === undefined) return undefined;
    const level = this.site.level(leg);
    return level === undefined ? 0x39 : level > 0.5 ? 0x49 : 0x29;
  }

  override receive(bytes: readonly number[]): boolean {
    const [order = 0, ...rest] = bytes;
    // Each message starts with an order. Its top bit is always 1.
    if (!(order & 0x80)) return true;
    if (order & 0x40) pull(this, this.job('out'), false);
    this.block = (order & 0x1f) === 0x1b;
    return super.receive([this.block ? 0x0c : order & 15, ...rest]);
  }
  override request(wanted: number): number[] {
    if (!this.block) return super.request(wanted);
    this.block = false;
    return [4, ...super.request(wanted - 1)];
  }
  protected override next(at: number): number {
    return (at + 1) & 15;
  }

  private get look(): (typeof LOOKS)[number] | undefined {
    return LOOKS[this.memory[1]! & 3];
  }
  private count(share: number, most: number): void {
    const all = this.site.sense('lux') * PER_LUX * share * (this.memory[1]! & 16 ? 1 : 1 / 16);
    this.pairLow(0x0c, count(all, most));
    this.pairLow(0x0e, count(all * INFRARED, most));
    this.alarm();
  }
  override act(): void {
    const look = this.look;
    if (look && this.beat.over(this.site.now(), look.time)) this.count(look.share, look.most);
  }

  private alarm(): void {
    const { memory } = this;
    const [low, high, all] = [2, 4, 12].map((at) => memory[at]! + 256 * memory[at + 1]!) as [number, number, number];
    this.outside = all <= low || all > high ? this.outside + 1 : 0;
    if (memory[6]! & 0x30 && this.outside >= (memory[6]! & 15)) pull(this, this.job('out'), true);
  }

  protected override write(at: number, byte: number): void {
    // From the place 7 on they can only be read.
    if (at > 6) return;
    const before = this.memory[at]!;
    this.memory[at] = byte;
    const now = this.site.now();
    if (at === 6) {
      if ((byte & 0x30) === 0x30) pull(this, this.job('out'), true);
      else if (!(byte & 0x30)) pull(this, this.job('out'), false);
    }
    if (at > 1) return;
    // The program starts and stops the measurement by hand.
    if (at === 1 && !this.look && (byte ^ before) & 8) {
      if (byte & 8) this.since = now;
      else if (this.since !== undefined) this.count((now - this.since) / 0.402, 65535);
    }
    // It works only while both bits are set. New settings start a new measurement.
    if ((this.memory[0]! & 3) === 3 && this.look) {
      if (byte !== before || at === 1) this.beat.start(now, this.look.time);
    } else this.beat.stop();
  }
}

// ---------- TSL2591 ----------

/** How much the second eye, which sees only infrared, counts of the first one under a white lamp. */
const SECOND_EYE = 0.166;
/** Gain by the bits 5 and 4. */
const STEPS_2591 = [1, 25, 428, 9876];
/**
 * Counts for one lux, one millisecond and gain 1. The data sheet does not tell it in lux. This is what the
 * formula with the factor 408 needs that all libraries use.
 */
const PER_LUX_2591 = 1 / (408 * (1 - SECOND_EYE) ** 2);
/** How many values in a row have to be outside, by the four bits for it. 0: every value gives the alarm. */
const IN_A_ROW = [0, 1, 2, 3, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60];

/** The TSL2591: two eyes like the TSL2561, but for a much wider range of light. */
export class Tsl2591 extends Registers {
  private readonly beat = new Beat();
  private outside = 0;

  override start(): void {
    this.fresh({ 0x12: 0x50 });
    this.beat.stop();
    this.outside = 0;
    this.show();
  }

  private get time(): number {
    return 0.1 * ((this.memory[1]! & 7) + 1);
  }
  /** An alarm is always noted in the status. The leg shows it only when that is switched on. */
  private show(): void {
    const [on, status] = [this.memory[0]!, this.memory[0x13]!];
    pull(this, this.job('out'), !!((on & 0x10 && status & 0x10) || (on & 0x80 && status & 0x20)));
  }

  override receive(bytes: readonly number[]): boolean {
    const [order = 0, ...rest] = bytes;
    // Bits 7 to 5 tell the kind of the order: 101 names a place, 111 does something at once.
    if (order >> 5 === 5) return super.receive([order & 31, ...rest]);
    if (order >> 5 !== 7) return true;
    const what = order & 31;
    if (what === 4) this.memory[0x13]! |= 0x30;
    if (what === 6 || what === 7) this.memory[0x13]! &= ~0x10;
    if (what === 10 || what === 7) this.memory[0x13]! &= ~0x20;
    this.show();
    return true;
  }
  protected override next(at: number): number {
    return (at + 1) & 31;
  }
  protected override write(at: number, byte: number): void {
    // From the place 0x0d on they can only be read.
    if (at > 0x0c) return;
    if (at === 1 && byte & 0x80) return this.start();
    const before = this.memory[0]!;
    this.memory[at] = byte;
    if (at > 1) return;
    if ((this.memory[0]! & 3) !== 3) this.beat.stop();
    else if (at === 1 || (before & 3) !== 3) {
      // The bit for a finished value counts from here on.
      this.memory[0x13]! &= ~1;
      this.beat.start(this.site.now(), this.time);
    }
    this.show();
  }

  override act(): void {
    const { memory } = this;
    if (!this.beat.over(this.site.now(), this.time)) return;
    const all = this.site.sense('lux') * PER_LUX_2591 * this.time * 1000 * STEPS_2591[(memory[1]! >> 4) & 3]!;
    const most = memory[1]! & 7 ? 65535 : 37888;
    this.pairLow(0x14, count(all, most));
    this.pairLow(0x16, count(all * SECOND_EYE, most));
    memory[0x13]! |= 1;
    const at = (place: number) => memory[place]! + 256 * memory[place + 1]!;
    const beyond = (place: number) => at(0x14) < at(place) || at(0x14) > at(place + 2);
    this.outside = beyond(4) ? this.outside + 1 : 0;
    const needed = IN_A_ROW[memory[0x0c]! & 15]!;
    if (this.outside >= needed) memory[0x13]! |= 0x10;
    // The second pair of limits does not wait for several values.
    if (beyond(8)) memory[0x13]! |= 0x20;
    this.show();
    // With this bit it sleeps after an alarm until a program wakes it.
    if (memory[0]! & 0x40 && memory[0x13]! & 0x30) {
      memory[0]! &= ~1;
      this.beat.stop();
    }
  }
}

// ---------- LTR390 ----------

/** Seconds for one measurement and the highest count, by the bits for the resolution: 20 down to 13 bit. */
const FINE = [[0.4, 20], [0.2, 19], [0.1, 18], [0.05, 17], [0.025, 16], [0.0125, 13]] as const;
/** Seconds from one measurement to the next one. */
const RATES = [0.025, 0.05, 0.1, 0.2, 0.5, 1, 2, 2];
const GAINS_390 = [1, 3, 6, 9, 18];
/** Counts for one step of the UV index, with the gain 18 and 20 bit. */
const PER_INDEX = 2300;

/** The LTR390 measures the UV light of the sun or the brightness, one after the other, never both. */
export class Ltr390 extends Registers {
  private readonly beat = new Beat();
  private outside = 0;

  override start(): void {
    this.fresh({ 0x04: 0x22, 0x05: 1, 0x06: 0xb2, 0x07: 0x20, 0x19: 0x10, 0x21: 0xff, 0x22: 0xff, 0x23: 0x0f });
    this.beat.stop();
    this.outside = 0;
    pull(this, this.job('out'), false);
  }

  private get fine(): (typeof FINE)[number] {
    return FINE[(this.memory[4]! >> 4) & 7] ?? FINE[2];
  }
  /** A rate that is too fast for the resolution becomes as fast as possible. */
  private get round(): number {
    return Math.max(this.fine[0], RATES[this.memory[4]! & 7]!);
  }

  protected override read(at: number): number {
    const value = this.memory[at]!;
    // Reading the status clears it, the alarm on the leg too.
    if (at === 7) {
      this.memory[7] = 0;
      pull(this, this.job('out'), false);
    }
    return value;
  }
  protected override write(at: number, byte: number): void {
    if (at > 5 && at < 0x19) return;
    if (at === 0 && byte & 0x10) return this.start();
    this.memory[at] = byte;
    if (at > 5) return;
    // It needs 5 ms to wake up. New settings start a new measurement.
    if (this.memory[0]! & 2) this.beat.start(this.site.now(), this.fine[0] + 0.005);
    else this.beat.stop();
  }

  override act(): void {
    const { memory } = this;
    if (!this.beat.over(this.site.now(), this.round)) return;
    const [time, bits] = this.fine;
    const power = (GAINS_390[memory[5]! & 7] ?? 18) * (time / 0.1);
    const uv = !!(memory[0]! & 8);
    const value = count(uv ? (this.site.sense('uv') * PER_INDEX * power) / (18 * 4) : (this.site.sense('lux') * power) / 0.6, 2 ** bits - 1);
    const at = uv ? 0x10 : 0x0d;
    for (let i = 0; i < 3; i++) memory[at + i] = (value >> (8 * i)) & 255;
    memory[7]! |= 8;
    // The alarm looks at one of the two kinds of light.
    if (!(memory[0x19]! & 4) || (memory[0x19]! >> 4 & 3) !== (uv ? 3 : 1)) return;
    const limit = (place: number) => memory[place]! + 256 * memory[place + 1]! + 65536 * (memory[place + 2]! & 15);
    this.outside = value > limit(0x21) || value < limit(0x24) ? this.outside + 1 : 0;
    if (this.outside <= memory[0x1a]! >> 4) return;
    memory[7]! |= 0x10;
    pull(this, this.job('out'), true);
  }
}

// ---------- AS7341 ----------

/**
 * What the eyes of the AS7341 count under a warm white lamp, with gain 64 and 27.8 ms, from the data sheet:
 * F1 to F8 from violet to deep red, then the one without a filter and the one for infrared.
 */
const WARM_WHITE = [55, 110, 210, 390, 590, 840, 1350, 1070, 1750, 112];
/**
 * The data sheet gives that lamp 107.67 microwatts for a square centimetre. A white LED makes about 330
 * lumens of a watt, our guess, so this is as bright as 355 lux.
 */
const LAMP_LUX = 355;
/**
 * How the three color sliders go into the eyes: red, green and blue. The eyes from 415 to 445 nm follow
 * blue, 480 nm lies between blue and green, 515 and 555 nm follow green, 590 nm lies between green and red,
 * 630 and 680 nm follow red. The clear eye takes all three. Infrared follows only the brightness.
 */
const MIX = [[0, 0, 1], [0, 0, 1], [0, 0.5, 0.5], [0, 1, 0], [0, 1, 0], [0.5, 0.5, 0], [1, 0, 0], [1, 0, 0], [1 / 3, 1 / 3, 1 / 3]];
/** Gain beside the setting 64 times, by its number: typical values of the data sheet. */
const GAINS_7341 = [0.008, 0.016, 0.032, 0.065, 0.125, 0.25, 0.5, 1, 2, 3.95, 7.75];
/**
 * There are more eyes than counters. A list of 20 bytes says which eye goes to which counter, two eyes for
 * each byte, the lower half first. Most colors have two eyes that work together. -1: nothing is there.
 */
const EYES = [[-1, 2], [0, -1], [-1, -1], [-1, 7], [5, -1], [1, 3], [-1, 4], [6, -1], [-1, 8], [-1, 4], [6, -1], [-1, -1], [-1, 1], [3, -1], [7, 5], [-1, 2], [0, -1], [-1, 8], [-1, -1], [9, -1]].flat();

/**
 * The AS7341 splits light into eight colors. Left out: measuring in step with a signal on GPIO, the store for
 * many values (FIFO), the automatic gain and the look for a flickering lamp: lamps here never flicker.
 */
export class As7341 extends Registers {
  private readonly beat = new Beat();
  /** Which counter each eye feeds, from 1 to 6. 0: none. */
  private readonly paths = new Uint8Array(40);
  private outside = 0;

  override start(): void {
    this.fresh({ 0x74: 4, 0x92: 0x24, 0xaa: 9, 0xaf: 0x10, 0xca: 0xe7, 0xcb: 3, 0xcf: 0x99 });
    this.paths.fill(0);
    this.beat.stop();
    this.outside = 0;
    this.show();
  }

  /** Counter steps of one measurement. One takes 2.78 microseconds and can count one. */
  private get steps(): number {
    return (this.memory[0x81]! + 1) * (this.memory[0xca]! + 256 * this.memory[0xcb]! + 1);
  }
  /** Seconds from one measurement to the next one. */
  private get round(): number {
    const { memory } = this;
    const pause = memory[0x80]! & 8 ? (memory[0x83]! + 1) * 2.78e-3 * (memory[0xa9]! & 4 ? 16 : 1) : 0;
    return Math.max(this.steps * 2.78e-6, pause);
  }

  private show(): void {
    const [status, on] = [this.memory[0x93]!, this.memory[0xf9]!];
    pull(this, this.job('out'), !!((status & 0x80 && on & 0x80) || (status & 8 && on & 8)));
  }

  /**
   * The places from 0x60 to 0x74 are open only while the bit for them is set, and the places from 0x80
   * only while it is not. The place with this bit is always open.
   */
  private open(at: number): boolean {
    const low = !!(this.memory[0xa9]! & 0x10);
    const open = at < 0x60 || at === 0xa9 || at < 0x75 === low;
    this.advice = open || !low
      ? undefined
      : {
          tr: 'AS7341\'in 0xA9 adresindeki 4. bit 1 olarak kalmış. Bu bit 1 iken 0x80 ve sonraki adresler kapalıdır. LED ayarından sonra bu biti yine 0 yap.',
          en: 'Bit 4 at the address 0xA9 of the AS7341 was left at 1. While it is 1, the addresses from 0x80 on are closed. Set this bit back to 0 after you have set the LED.',
        };
    return open;
  }
  protected override read(at: number): number {
    return this.open(at) ? this.memory[at]! : 0;
  }
  protected override write(at: number, byte: number): void {
    const { memory } = this;
    if (!this.open(at) || (at > 0x87 && at < 0xa9 && at !== 0x93)) return;
    if (at === 0x93) {
      // Writing a 1 clears an alarm.
      memory[at]! &= ~byte;
      if (byte & 8) memory[0xa4] = 0;
      return this.show();
    }
    const before = memory[at]!;
    memory[at] = at === 0xdb ? before & ~byte : byte;
    if (at === 0xf9) this.show();
    if (at !== 0x80) return;
    if (byte & 0x10) {
      this.route();
      memory[at]! &= ~0x10;
    }
    // The look for flickering light is over at once: it worked for 100 and for 120 times a second, and found nothing.
    if (byte & 0x40) memory[0xdb] = 0x2c;
    if ((byte & 3) !== 3) this.beat.stop();
    else if ((before & 3) !== 3) {
      memory[0xa3]! &= ~0x50;
      this.beat.start(this.site.now(), this.steps * 2.78e-6);
    }
  }
  /** Joins the eyes to the counters or tells how they are joined. */
  private route(): void {
    const { memory, paths } = this;
    const order = (memory[0xaf]! >> 3) & 3;
    paths.forEach((way, i) => {
      const [at, up] = [i >> 1, i & 1 ? 4 : 0];
      if (order === 0) paths[i] = 0;
      if (order === 1) memory[at] = (memory[at]! & (15 << (4 - up))) | (way << up);
      if (order === 2) paths[i] = (memory[at]! >> up) & 7;
    });
  }

  override act(): void {
    const { memory } = this;
    if (!this.beat.over(this.site.now(), this.round)) return;
    const { steps } = this;
    const light = [this.site.sense('red'), this.site.sense('green'), this.site.sense('blue')].map((n) => n / 100) as [number, number, number];
    const power = (this.site.sense('lux') / LAMP_LUX) * (steps / 10000) * (GAINS_7341[memory[0xaa]! & 31] ?? GAINS_7341[10]!);
    const seen = WARM_WHITE.map((n, eye) => n * power * (MIX[eye]?.reduce((sum, part, i) => sum + part * light[i]!, 0) ?? 1));
    const sums = [0, 0, 0, 0, 0, 0, 0];
    EYES.forEach((eye, i) => {
      // The two halves of a color share its count.
      if (eye >= 0) sums[this.paths[i]!]! += seen[eye]! / EYES.filter((e) => e === eye).length;
    });
    const most = Math.min(65535, steps);
    const full = sums.slice(1).some((n) => n >= most);
    for (let i = 0; i < 6; i++) this.pairLow(0x95 + 2 * i, count(sums[i + 1]!, most));
    memory[0x94] = (full ? 0x80 : 0) | (memory[0xaa]! & 15);
    memory[0xa3] = 0x40 | (full ? 0x10 : 0);
    if (full && memory[0xf9]! & 0x80) memory[0x93]! |= 0x80;
    this.alarm();
    this.show();
  }
  private alarm(): void {
    const { memory } = this;
    const at = (place: number) => memory[place]! + 256 * memory[place + 1]!;
    const value = at(0x95 + 2 * Math.min(4, memory[0xb5]! & 7));
    const [low, high] = [value < at(0x84), value > at(0x86)];
    this.outside = low || high ? this.outside + 1 : 0;
    if (!(memory[0xf9]! & 8) || this.outside < IN_A_ROW[memory[0xbd]! & 15]!) return;
    memory[0x93]! |= 8;
    memory[0xa4] = (high ? 0x20 : 0) | (low ? 0x10 : 0);
  }
}
