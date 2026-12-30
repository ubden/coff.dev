import { BusChip, twice } from './bus-chip.ts';
import { word } from './measure-registers.ts';

/** Seconds for one measurement and how many of them make a result, by the settings that all chips here share. */
const TIMES = [140e-6, 204e-6, 332e-6, 588e-6, 1.1e-3, 2.116e-3, 4.156e-3, 8.244e-3];
const ROUNDS = [1, 4, 16, 64, 128, 256, 512, 1024];

const SETTING = 0;
/** What the alarm pin tells, and the limit for it. */
const MASK = 6;
const LIMIT = 7;
const MAKER = 0xfe;
const KIND = 0xff;

const signed = (n: number): number => (n << 16) >> 16;

/**
 * Meters for current from Texas Instruments. They measure the volts that a small resistor takes away, and the volts
 * behind it. Left out: the mean of many measurements. The last one counts, but it takes as long as all of them.
 */
abstract class Meter extends BusChip {
  protected words: Record<number, number> = {};
  private place = 0;
  private begun = 0;
  private done = 0;
  /** A new result is there. */
  protected ready = false;

  /** What the registers hold after the power came on. */
  protected abstract get fresh(): Record<number, number>;
  /** Writes down a new result. */
  protected abstract measure(setting: number): void;
  /** What happens when a program writes a register or has read it. */
  protected abstract put(place: number, value: number): void;
  protected got(_place: number): void {}
  protected get channels(): number {
    return 1;
  }

  override start(): void {
    super.start();
    this.words = this.fresh;
    this.place = 0;
    this.ready = false;
    this.begin();
    // A real board takes much longer to start than this chip, so a first result is always there.
    this.begun -= 2 * this.time;
  }
  protected begin(): void {
    this.begun = this.site.now();
    this.done = 0;
    this.ready = false;
  }

  protected get setting(): number {
    return this.words[SETTING]!;
  }
  /** Seconds for a whole result. Zero: it sleeps. */
  private get time(): number {
    const { setting } = this;
    const one = (setting & 1 ? TIMES[(setting >> 3) & 7]! : 0) + (setting & 2 ? TIMES[(setting >> 6) & 7]! : 0);
    return one * ROUNDS[(setting >> 9) & 7]! * this.channels;
  }

  protected settle(): void {
    const { time } = this;
    if (!time) return;
    const rounds = Math.floor((this.site.now() - this.begun) / time + 1e-9);
    // Without bit 2 it measures once for each order.
    if (rounds <= this.done || (!(this.setting & 4) && this.done)) return;
    this.done = rounds;
    this.ready = true;
    this.measure(this.setting);
  }
  override act(): void {
    this.settle();
  }

  /** Volts before and behind the resistor of a channel. It joins both sides, so an open one has the volts of the other. */
  protected sides(channel = 0): [before: number, behind: number] {
    const [plus, minus] = ['plus', 'minus'].map((name) => this.site.volts(this.jobs(name)[channel]!));
    return [plus ?? minus ?? 0, minus ?? plus ?? 0];
  }
  /** Nothing is connected to one of the two sides. */
  open(channel = 0): boolean {
    return ['plus', 'minus'].some((name) => this.site.volts(this.jobs(name)[channel]!) === undefined);
  }

  override receive(bytes: readonly number[]): boolean {
    const [place, high, low] = bytes;
    if (place === undefined) return true;
    this.place = place;
    if (high === undefined || low === undefined) return true;
    this.settle();
    const value = high * 256 + low;
    if (place === SETTING && value & 0x8000) this.start();
    else if (place === SETTING) {
      this.words[SETTING] = value;
      // Going to sleep keeps the news of a result.
      const { ready } = this;
      this.begin();
      this.ready = !(value & 3) && ready;
      this.put(place, value);
    } else this.put(place, value);
    return true;
  }
  override request(count: number): number[] {
    this.settle();
    const bytes = twice((this.words[this.place] ?? 0) & 0xffff, count);
    this.got(this.place);
    return bytes;
  }
}

/** The two meters with one channel share their alarm pin, which can watch one thing and tell about new results. */
abstract class OneMeter extends Meter {
  private alarm = false;

  override start(): void {
    this.alarm = false;
    super.start();
    this.show();
  }
  override feel(): void {
    this.show();
  }

  /** Looks at a new result. `load`: volts at the resistor or the current, as the chip counts them. */
  protected judge(load: number, bus: number, power: number): void {
    const { words } = this;
    const mask = words[MASK]!;
    const limit = words[LIMIT]!;
    // The highest bit wins when several are set.
    const over = mask & 0x8000 ? load > signed(limit) : mask & 0x4000 ? load < signed(limit) : mask & 0x2000 ? bus > limit : mask & 0x1000 ? bus < limit : mask & 0x0800 ? power > limit : false;
    this.alarm = over || (this.alarm && (mask & 1) !== 0);
    this.show();
  }
  protected override put(place: number, value: number): void {
    if (place === MASK) this.words[MASK] = value & 0xfc03;
    else if (place === LIMIT) this.words[LIMIT] = value;
    this.show();
  }
  /** Whether the numbers are too large for the chip. */
  protected get spills(): boolean {
    return false;
  }
  override request(count: number): number[] {
    this.settle();
    const { words } = this;
    words[MASK] = (words[MASK]! & 0xfc03) | (this.alarm ? 0x10 : 0) | (this.ready ? 8 : 0) | (this.spills ? 4 : 0);
    return super.request(count);
  }
  protected override got(place: number): void {
    if (place !== MASK) return;
    this.ready = false;
    if (this.words[MASK]! & 1) this.alarm = false;
    this.show();
  }
  /** The pin pulls to ground or lets go. */
  private show(): void {
    const pin = this.job('alert');
    if (pin === undefined) return;
    const mask = this.words[MASK] ?? 0;
    const on = this.alarm || (!!(mask & 0x0400) && this.ready);
    this.set(pin, on !== !!(mask & 2) ? 'low' : undefined);
  }
}

/** The INA226: up to 36 V, with the resistor on the module. A program tells it how large that one is, and it works out the current. */
export class Ina226 extends OneMeter {
  protected override get fresh(): Record<number, number> {
    return { [SETTING]: 0x4127, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, [MASK]: 0, [LIMIT]: 0, [MAKER]: 0x5449, [KIND]: 0x2260 };
  }
  private over = false;
  protected override get spills(): boolean {
    return this.over;
  }
  /** Its own pin for the voltage hangs in the air. */
  get loose(): boolean {
    const pin = this.job('bus');
    return pin !== undefined && this.site.volts(pin) === undefined;
  }

  protected override measure(setting: number): void {
    const { words } = this;
    const [before, behind] = this.sides();
    if (setting & 1) words[1] = word((before - behind) / 2.5e-6);
    const pin = this.job('bus');
    const volts = pin === undefined ? behind : (this.site.volts(pin) ?? 0);
    if (setting & 2) words[2] = Math.max(0, Math.min(0x7fff, Math.round(volts / 1.25e-3)));
    const current = Math.trunc((words[1]! * words[5]!) / 2048);
    const power = Math.trunc((Math.abs(current) * words[2]!) / 20_000);
    this.over = Math.abs(current) > 0x7fff || power > 0xffff;
    words[4] = word(current);
    words[3] = Math.min(0xffff, power);
    this.judge(words[1]!, words[2]!, words[3]);
  }
  protected override put(place: number, value: number): void {
    if (place === 5) this.words[5] = value & 0x7fff;
    super.put(place, value);
  }
}

/** The INA260: like the INA226, but its resistor sits in the chip, so it gives amperes at once. */
export class Ina260 extends OneMeter {
  protected override get fresh(): Record<number, number> {
    return { [SETTING]: 0x6127, 1: 0, 2: 0, 3: 0, [MASK]: 0, [LIMIT]: 0, [MAKER]: 0x5449, [KIND]: 0x2270 };
  }
  protected override measure(setting: number): void {
    const { words } = this;
    const [before, behind] = this.sides();
    if (setting & 1) words[1] = word((before - behind) / this.site.item.works!.ohms! / 1.25e-3);
    if (setting & 2) words[2] = Math.max(0, Math.min(0x7fff, Math.round(behind / 1.25e-3)));
    words[3] = Math.min(0xffff, Math.trunc((Math.abs(words[1]!) * words[2]!) / 6400));
    this.judge(words[1]!, words[2]!, words[3]);
  }
}

const SUM = 0x0d;
const SUM_LIMIT = 0x0e;
const FLAGS = 0x0f;

/** The INA3221: three channels up to 26 V. Left out: the pins PV and TC, which watch the voltages while they come up. */
export class Ina3221 extends Meter {
  protected override get fresh(): Record<number, number> {
    return { [SETTING]: 0x7127, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0x7ff8, 8: 0x7ff8, 9: 0x7ff8, 10: 0x7ff8, 11: 0x7ff8, 12: 0x7ff8, [SUM]: 0, [SUM_LIMIT]: 0x7ffe, [FLAGS]: 2, 0x10: 0x2710, 0x11: 0x2328, [MAKER]: 0x5449, [KIND]: 0x3220 };
  }
  private on = (channel: number): boolean => ((this.setting >> (14 - channel)) & 1) !== 0;
  protected override get channels(): number {
    return [0, 1, 2].filter(this.on).length;
  }

  protected override measure(setting: number): void {
    const { words } = this;
    let flags = words[FLAGS]!;
    // Alarms that need not stay go away with the next result.
    if (!(flags & 0x0400)) flags &= ~0x03c0;
    if (!(flags & 0x0800)) flags &= ~0x0038;
    let sum = 0;
    for (const i of [0, 1, 2]) {
      if (this.on(i)) {
        const [before, behind] = this.sides(i);
        // The numbers have 13 bits and stand three bits further to the front.
        if (setting & 1) words[2 * i + 1] = Math.max(-4096, Math.min(4095, Math.round((before - behind) / 40e-6))) * 8;
        if (setting & 2) words[2 * i + 2] = Math.max(0, Math.min(4095, Math.round(behind / 8e-3))) * 8;
        const load = signed(words[2 * i + 1]!);
        if (load > signed(words[2 * i + 7]!)) flags |= 0x0200 >> i;
        if (load > signed(words[2 * i + 8]!)) flags |= 0x0020 >> i;
      }
      if (flags & (0x4000 >> i)) sum += signed(words[2 * i + 1]!) / 8;
    }
    words[SUM] = word(sum * 2);
    if (words[SUM]! > signed(words[SUM_LIMIT]!)) flags |= 0x40;
    words[FLAGS] = flags;
    this.show();
  }
  protected override put(place: number, value: number): void {
    const { words } = this;
    if (place >= 7 && place <= 12) words[place] = value & 0xfff8;
    else if (place === SUM_LIMIT) words[place] = value & 0xfffe;
    else if (place === FLAGS) words[FLAGS] = (value & 0x7c00) | (words[FLAGS]! & 0x03ff);
    else if (place === 0x10 || place === 0x11) words[place] = value & 0xfff8;
  }
  override request(count: number): number[] {
    this.settle();
    this.words[FLAGS] = (this.words[FLAGS]! & ~1) | (this.ready ? 1 : 0);
    return super.request(count);
  }
  protected override got(place: number): void {
    if (place !== FLAGS) return;
    this.ready = false;
    this.words[FLAGS]! &= ~0x03f8;
    this.show();
  }
  override feel(): void {
    this.show();
  }
  /** One pin for the critical limits, on some modules one more for the warnings. */
  private show(): void {
    const flags = this.words[FLAGS]!;
    const critical = this.job('alert');
    if (critical !== undefined) this.set(critical, flags & 0x03c0 ? 'low' : undefined);
    const warning = this.site.item.pins.find((p) => p.kind === 'output' && p.id !== critical && p.id.startsWith('W'))?.id;
    if (warning !== undefined) this.set(warning, flags & 0x0038 ? 'low' : undefined);
  }
}
