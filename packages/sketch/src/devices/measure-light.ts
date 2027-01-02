import type { Site } from './device.ts';
import { Registers } from './measure-registers.ts';
import { FourEyes, Passing } from './more-gesture.ts';

/** Rounds that a chip repeats by itself. A result counts from the end of a round on. */
class Rounds {
  private begin = 0;
  private done = 0;
  start(now: number, first = 0): void {
    this.begin = now + first;
    this.done = 0;
  }
  /** Whether a round has ended since the last look. */
  over(now: number, seconds: number): boolean {
    const count = Math.floor((now - this.begin) / seconds);
    if (count <= this.done) return false;
    this.done = count;
    return true;
  }
}

/** Share of the light that comes back from the thing in front of the sensor. */
const shares = (site: Site): number[] => (['red', 'green', 'blue'] as const).map((color) => (site.sense(color) / 100) * site.sense('lux'));

/** Seconds for one measurement of the VL53L0X with its usual setting. */
const RANGE_TIME = 33e-3;
/** Beats in which the chip counts the time of a measurement, in seconds. */
export const RANGE_BEAT = 38.13e-6;
/** From here on too little light comes back, in millimetres. */
const FAR = 2000;

/** The VL53L0X: measures how long light takes to a thing and back. */
export class Vl53l0x extends Registers {
  private readonly sleep = this.site.item.pins.find((p) => p.id === 'XSHUT')?.id;
  private mode: 'off' | 'once' | 'on' = 'off';
  private due = 0;

  override start(): void {
    this.fresh({ 0x8a: 0x29, 0xc0: 0xee, 0xc1: 0xaa, 0xc2: 0x10 });
    this.mode = 'off';
  }

  /** While XSHUT is low nobody is there. A program can give the chip another address. */
  override get ownAddress(): number {
    return this.sleep !== undefined && (this.site.level(this.sleep) ?? 1) < 0.5 ? -1 : this.memory[0x8a]! & 127;
  }

  override edge(pin: string, high: boolean): void {
    if (pin === this.sleep && !high) this.start();
  }

  /**
   * Seconds for one measurement. The real chip adds up the times of five steps; here the whole time stands
   * in the place of the last one.
   */
  private get time(): number {
    const beats = this.memory[0x71]! * 256 + this.memory[0x72]!;
    return beats ? beats * RANGE_BEAT : RANGE_TIME;
  }

  protected override write(at: number, byte: number): void {
    if (at >= 0xc0 || at === 0x13 || at === 0x14) return;
    if (at === 0) {
      this.settle();
      const on = (byte & 6) !== 0;
      this.mode = on ? 'on' : this.mode === 'on' ? 'off' : 'once';
      this.due = this.site.now() + this.time;
      return;
    }
    if (at === 0x0b) {
      if (byte & 1) this.memory[0x13] = 0;
      return;
    }
    this.memory[at] = byte;
  }

  /** Writes down the distance when a measurement is over. */
  private settle(): void {
    const now = this.site.now();
    if (this.mode === 'off' || now < this.due) return;
    const far = Math.round(this.site.sense('centimetres') * 10);
    const lost = far > FAR;
    this.memory[0x13] = 4;
    // 11: everything is fine. 9: no light came back at the right moment.
    this.memory[0x14] = ((lost ? 9 : 11) << 3) | 1;
    this.pair(0x1e, lost ? 8190 : far);
    if (this.mode === 'once') this.mode = 'off';
    else {
      const pause = this.memory.subarray(4, 8).reduce((sum, b) => sum * 256 + b, 0) / 1000;
      const round = Math.max(this.time, pause);
      this.due += Math.ceil((now - this.due + 1e-9) / round) * round;
    }
  }

  protected override read(at: number): number {
    this.settle();
    return at === 0 ? Number(this.mode === 'on') * 2 : this.memory[at]!;
  }
}

/** Counts of each color for one lux, one millisecond and gain 1: from the formula of the maker for white light. */
const COLOR_COUNTS = 1 / (310 * (0.136 + 1 - 0.444));

/** The TCS34725: counts red, green, blue and all light together. */
export class Tcs34725 extends Registers {
  private readonly rounds = new Rounds();
  /** When it has got ready after it was switched on. */
  private warm = 0;

  override start(): void {
    this.fresh({ 0x01: 0xff, 0x03: 0xff, 0x12: 0x44 });
  }

  override receive(bytes: readonly number[]): boolean {
    const [order = 0, ...rest] = bytes;
    // Each message starts with an order. The top bit is always 1.
    if (!(order & 0x80)) return true;
    if ((order & 0x60) === 0x60) {
      if ((order & 31) === 6) this.memory[0x13]! &= ~0x10;
      return true;
    }
    return super.receive([order & 31, ...rest]);
  }
  protected override next(at: number): number {
    return (at + 1) & 31;
  }

  private get steps(): number {
    return 256 - this.memory[1]!;
  }

  private measure(): void {
    const { memory } = this;
    if ((memory[0]! & 3) !== 3) return;
    const pause = memory[0]! & 8 ? (256 - memory[3]!) * 2.4e-3 * (memory[0x0d]! & 2 ? 12 : 1) : 0;
    if (!this.rounds.over(this.site.now(), this.steps * 2.4e-3 + pause)) return;
    const gain = [1, 4, 16, 60][memory[0x0f]! & 3]!;
    const most = Math.min(65535, this.steps * 1024);
    const [red, green, blue] = shares(this.site).map((lux) => lux * this.steps * 2.4 * gain * COLOR_COUNTS) as [number, number, number];
    [red + green + blue, red, green, blue].forEach((n, i) => this.pairLow(0x14 + 2 * i, Math.min(most, Math.round(n))));
    memory[0x13]! |= 1;
    const all = memory[0x14]! + 256 * memory[0x15]!;
    if (all < memory[4]! + 256 * memory[5]! || all > memory[6]! + 256 * memory[7]!) memory[0x13]! |= 0x10;
  }

  protected override write(at: number, byte: number): void {
    if (at >= 0x12) return;
    const before = this.memory[at]!;
    const now = this.site.now();
    this.memory[at] = byte;
    if (at === 0) {
      if (!(byte & 2)) this.memory[0x13] = 0;
      if (byte & 1 && !(before & 1)) this.warm = now + 2.4e-3;
    }
    if ((at === 0 && (byte & 3) !== (before & 3)) || at === 1) this.rounds.start(now, Math.max(0, this.warm - now));
  }

  protected override read(at: number): number {
    if (at >= 0x13) this.measure();
    return this.memory[at]!;
  }
}

/** Counts for one lux, one millisecond and gain 1 of all light together: 23.6 at gain 16 for 1 µW/cm², and 300 lux of white light are 100 µW/cm². */
const CLEAR_COUNTS = 23.6 / 3 / 16 / 27.8;
/** Counts that come back from 10 cm with eight pulses of 8 µs, gain 4 and full current. */
const NEAR_COUNTS = 120;
/** Seconds between two looks at how near something is, with few pulses. */
const NEAR_TIME = 1e-3;

/** The APDS-9960: how near something is, how bright it is, which color it has, and which way a hand passes. */
export class Apds9960 extends Registers {
  private readonly bright = new Rounds();
  private readonly near = new Rounds();
  private readonly hand = new Passing(this.site);
  private readonly eyes = new FourEyes(this.memory, this.hand, (at) => this.comesBack(at));
  /** Second of the next look at the alarm pin. */
  private due = 0;

  override start(): void {
    this.fresh({ 0x81: 0xff, 0x83: 0xff, 0x8d: 0x40, 0x8e: 0x40, 0x90: 0x01, 0x92: 0xab, 0xa6: 0x40 });
    this.hand.forget();
    this.eyes.empty(this.site.now());
    this.tell();
  }

  override feel(): void {
    this.eyes.look(this.site.now());
    this.hand.feel();
  }
  /** The alarm pin is 0 while one of the switched on alarms has something to say. */
  override act(): void {
    if (this.job('out') === undefined || !(this.memory[0x80]! & 0x70) || this.site.now() < this.due) return;
    this.due = this.site.now() + 1e-3;
    if (this.memory[0x80]! & 0x20) this.measureNear();
    if (this.memory[0x80]! & 0x10) this.measureLight();
    this.tell();
  }
  private tell(): void {
    const pin = this.job('out');
    if (pin === undefined) return;
    const { memory } = this;
    this.eyes.look(this.site.now());
    const news = ((memory[0x93]! & memory[0x80]! & 0x30) !== 0) || ((memory[0xab]! & 2) !== 0 && this.eyes.ready);
    // A resistor on the module makes the 1.
    this.site.drive(pin, news ? 'low' : undefined);
  }

  private get steps(): number {
    return 256 - this.memory[0x81]!;
  }

  private measureLight(): void {
    const { memory } = this;
    if ((memory[0x80]! & 3) !== 3 || !this.bright.over(this.site.now(), this.steps * 2.78e-3)) return;
    const gain = [1, 4, 16, 64][memory[0x8f]! & 3]!;
    const most = Math.min(65535, this.steps * 1025);
    const [red, green, blue] = shares(this.site).map((lux) => (lux * this.steps * 2.78 * gain * CLEAR_COUNTS) / 3) as [number, number, number];
    [red + green + blue, red, green, blue].forEach((n, i) => this.pairLow(0x94 + 2 * i, Math.min(most, Math.round(n))));
    const all = memory[0x94]! + 256 * memory[0x95]!;
    memory[0x93]! |= 1 | (all >= most ? 0x80 : 0);
    if (all < memory[0x84]! + 256 * memory[0x85]! || all > memory[0x86]! + 256 * memory[0x87]!) memory[0x93]! |= 0x10;
  }

  /** The number for how near something is at this second. */
  private comesBack(at: number): number {
    const { memory } = this;
    const pulses = (memory[0x8e]! & 63) + 1;
    const length = 4 << (memory[0x8e]! >> 6);
    const gain = 1 << ((memory[0x8f]! >> 2) & 3);
    const current = 1 / (1 << (memory[0x8f]! >> 6));
    const boost = [1, 1.5, 2, 3][(memory[0x90]! >> 4) & 3]!;
    // Twice as far, a quarter of the light comes back.
    const back = (NEAR_COUNTS * (10 / this.hand.distance(at)) ** 2 * ((pulses * length) / 64) * gain * current * boost) / 4;
    return Math.min(255, Math.round(back));
  }
  private measureNear(): void {
    const { memory } = this;
    if ((memory[0x80]! & 5) !== 5 || !this.near.over(this.site.now(), NEAR_TIME)) return;
    memory[0x9c] = this.comesBack(this.site.now());
    memory[0x93]! |= 2;
    if (memory[0x9c]! < memory[0x89]! || memory[0x9c]! > memory[0x8b]!) memory[0x93]! |= 0x20;
  }

  protected override write(at: number, byte: number): void {
    const { memory } = this;
    if (at === 0xe5 || at === 0xe7) memory[0x93]! &= ~0x60;
    if (at === 0xe6 || at === 0xe7) memory[0x93]! &= ~0x90;
    if (at >= 0xe4) this.tell();
    if (at >= 0xe4 || at === 0xae || at === 0xaf || at === 0x92 || at === 0x93 || (at >= 0x94 && at <= 0x9c)) return;
    const before = memory[at]!;
    const now = this.site.now();
    if (at === 0x80 || (at >= 0xa0 && at <= 0xab)) this.eyes.look(now);
    memory[at] = byte;
    // This bit throws away what is stored, and goes back by itself.
    if (at === 0xab && byte & 4) {
      this.eyes.empty(now);
      memory[at]! &= ~4;
    }
    if (at === 0x80) {
      if ((byte & 3) !== (before & 3)) this.bright.start(now);
      if ((byte & 5) !== (before & 5)) this.near.start(now);
      if (!(byte & 1)) memory[0x93] = 0;
    }
    if (at === 0x81) this.bright.start(now);
  }

  /** The numbers of the eyes come round and round, as many as the program asks for. */
  protected override next(at: number): number {
    return at === 0xff ? 0xfc : super.next(at);
  }
  protected override read(at: number): number {
    if (at === 0x93 || at === 0x9c) this.measureNear();
    if (at >= 0x93 && at <= 0x9b) this.measureLight();
    if (at === 0xab || at === 0xae || at === 0xaf || at === 0x93 || at >= 0xfc) this.eyes.look(this.site.now());
    if (at >= 0xfc) {
      const count = this.eyes.take(at & 3);
      if (at === 0xff) this.tell();
      return count;
    }
    if (at === 0xae) return this.eyes.sets.length;
    if (at === 0xaf) return Number(this.eyes.ready) | (Number(this.eyes.full) << 1);
    const byte = this.memory[at]! | (at === 0x93 && this.eyes.ready ? 4 : 0);
    // Reading a result makes it old.
    if (at === 0x9c) this.memory[0x93]! &= ~2;
    if (at === 0x94) this.memory[0x93]! &= ~1;
    return byte;
  }
}
