import type { Text } from '@coff/catalog';
import { BusChip } from './bus-chip.ts';
import type { Device, Site } from './device.ts';

/** A number from 0 to 99 the way a clock chip keeps it: a hexadecimal digit for each decimal one. */
const toBcd = (n: number): number => Math.floor(n / 10) * 16 + (n % 10);
const fromBcd = (byte: number): number => (byte >> 4) * 10 + (byte & 15);

const DAY = 86_400;
/** 2000-01-01, the first day that these chips know. */
const FIRST = Date.UTC(2000, 0, 1) / 1000;
/** So little is lost when seconds are added up. */
const TINY = 1e-6;
/** Hertz of the crystal that all of them count. */
const BEAT = 32768;
/** Volts of a coin cell that still keeps the time: the lower end of the range for VBAT of a DS1307. */
const ALIVE = 2;
/** What a loose chip says that stands still because of its crystal. */
const mute = ([a, b]: readonly string[], hertz: number | undefined): Text =>
  hertz === undefined
    ? {
        tr: `Saat ilerlemiyor, çünkü saniyeleri kristal sayar ve ${a} ile ${b} arasında kristal yok. Oraya 32,768 kHz'lik bir saat kristali tak. Hazır modüllerde kristal kartın üstündedir.`,
        en: `The clock does not go on, because a crystal counts its seconds and there is none between ${a} and ${b}. Plug in a watch crystal of 32.768 kHz there. Ready-made modules have the crystal on the board.`,
      }
    : {
        tr: `Saat ilerlemiyor, çünkü ${a} ile ${b} arasındaki kristal ona uymuyor. Çip yalnız 32,768 kHz'lik saat kristaliyle çalışır.`,
        en: `The clock does not go on, because the crystal between ${a} and ${b} does not fit. The chip only works with a watch crystal of 32.768 kHz.`,
      };

/** A moment as people write it. The day of the week counts from 0, and the program decides what 0 means. */
interface Moment {
  second: number;
  minute: number;
  hour: number;
  day: number;
  date: number;
  month: number;
  /** 0 to 99 */
  year: number;
}

/** A clock as a project keeps it. */
export interface ClockState {
  /** Seconds since 2000-01-01 on the clock. */
  seconds: number;
  /** Number of the first day in the week, as the program counts. */
  day: number;
  still: boolean;
  memory: number[];
  flags: readonly boolean[];
}

/** A chip that counts the time. It goes on counting with the coin cell on its module while the supply is off. */
abstract class ClockChip extends BusChip {
  /** Seconds since 2000-01-01, and the moment at which that was so. */
  private seconds = 0;
  private at = 0;
  /** Number of the first day in the week. */
  private first = 0;
  /** The program has stopped it. */
  protected still = false;
  protected used = false;
  /** Why its crystal does not swing. A module has the right one on board. */
  protected mute: Text | undefined;
  protected get stands(): boolean {
    return this.still || this.mute !== undefined;
  }
  /** Looks for the crystal at the legs of a loose chip. */
  protected look(): void {
    const ends = this.jobs('crystal');
    const hertz = ends.length ? this.site.crystal?.(ends[0]!, ends[1]!) : BEAT;
    const why = hertz === BEAT ? undefined : mute(ends, hertz);
    if (why?.en === this.mute?.en) return;
    this.seconds = this.now;
    this.at = this.site.now();
    this.mute = why;
  }

  /** The seconds that count now. */
  protected get now(): number {
    return this.stands ? this.seconds : this.seconds + Math.floor(this.site.now() - this.at + TINY);
  }
  /** Second at which the clock goes on to the next one, as the desk counts. */
  protected get beat(): number {
    return this.at + this.now - this.seconds;
  }

  protected moment(seconds = this.now): Moment {
    const d = new Date((FIRST + seconds) * 1000);
    return { second: d.getUTCSeconds(), minute: d.getUTCMinutes(), hour: d.getUTCHours(), day: (Math.floor(seconds / DAY) + this.first) % 7, date: d.getUTCDate(), month: d.getUTCMonth() + 1, year: d.getUTCFullYear() % 100 };
  }

  /** Sets the time. Only new seconds start the current second again. */
  protected place(t: Moment, again: boolean): void {
    const now = this.site.now();
    const part = again || this.stands ? 0 : (now - this.at + TINY) % 1;
    this.seconds = Math.max(0, Date.UTC(2000 + t.year, Math.max(1, t.month) - 1, Math.max(1, t.date), t.hour, t.minute, t.second) / 1000 - FIRST);
    this.at = now - part;
    this.first = (((t.day - Math.floor(this.seconds / DAY)) % 7) + 7) % 7;
  }

  /** Stops the clock or lets it go. */
  protected halt(still: boolean): void {
    if (still === this.still) return;
    this.seconds = this.now;
    this.at = this.site.now();
    this.still = still;
  }

  /** What else the coin cell holds up: some places of its memory, and a few things that are so or not so. */
  protected abstract readonly memory: Uint8Array;
  protected abstract flags: readonly boolean[];

  /** As it stands now, for a project that keeps it. Undefined: nothing of it lasts without the supply. */
  save(): ClockState | undefined {
    return this.used ? { seconds: this.now, day: this.first, still: this.still, memory: [...this.memory], flags: [...this.flags] } : undefined;
  }
  /** Goes on from there. `away`: seconds that went by meanwhile, in which the coin cell kept it going. */
  load(s: ClockState, away: number): void {
    this.used = true;
    this.still = s.still;
    this.seconds = s.seconds + (s.still ? 0 : Math.max(0, Math.floor(away)));
    this.at = this.site.now();
    this.first = s.day % 7;
    this.memory.set(s.memory.slice(0, this.memory.length));
    this.flags = s.flags;
  }

  /** The coin cell was out. */
  forget(): void {
    this.used = this.still = false;
    this.memory.fill(0);
    this.start();
  }

  /** Takes over the time of the same chip on a desk that is not there any more. */
  protected follow(before: ClockChip): void {
    this.seconds = before.now;
    this.at = this.site.now();
    this.first = before.first;
    this.still = before.still;
    this.used = before.used;
  }
}

/** Frequencies of the square wave of a DS1307 by its two lowest bits. */
const WAVES = [1, 4096, 8192, 32768];
const CONTROL = 7;
const CELLS = 64;
/** Volts of the coin cell. Below 1.25 times of it the chip does not talk any more, it only counts. */
const COIN = 3;
const UNSET: Text = {
  tr: 'Saat duruyor, çünkü daha ayarlanmadı. Program saati bir kez yazınca çalışmaya başlar. RTClib ile: rtc.adjust(DateTime(F(__DATE__), F(__TIME__)));',
  en: 'The clock stands still because nobody has set it yet. It starts as soon as the program writes the time once. With RTClib: rtc.adjust(DateTime(F(__DATE__), F(__TIME__)));',
};

/** The clock DS1307 with 56 bytes of memory that also live from the coin cell. */
export class Ds1307 extends ClockChip {
  /** The first seven places are the time, which is worked out when somebody reads it. */
  protected readonly memory = new Uint8Array(CELLS);
  private pointer = 0;
  private twelve = false;
  protected get flags(): readonly boolean[] {
    return [this.twelve];
  }
  protected set flags([twelve]: readonly boolean[]) {
    this.twelve = !!twelve;
  }
  /** Second at which a program first read the time of a clock that stands still. */
  private asked: number | undefined;

  override start(): void {
    super.start();
    this.pointer = 0;
    this.asked = undefined;
    // Without a coin cell it has forgotten everything while the supply was off.
    if (this.used && this.cell >= ALIVE) return;
    this.used = true;
    this.twelve = false;
    this.memory.fill(0);
    // As it comes from the shop the clock stands still until a program sets the time.
    this.still = true;
    this.place({ second: 0, minute: 0, hour: 0, day: 0, date: 1, month: 1, year: 0 }, true);
    this.memory[CONTROL] = 0x03;
  }

  /** Volts of its coin cell. A module comes with one. */
  private get cell(): number {
    const pin = this.job('battery');
    return pin === undefined ? COIN : (this.site.volts(pin) ?? 0);
  }

  protected override get busy(): boolean {
    const low = this.supply < 1.25 * this.cell;
    // Many programs look once whether it stands still and then set it. Only those that go on reading get the advice.
    const idle = this.still && this.asked !== undefined && this.site.now() - this.asked > 1;
    this.advice = low ? { tr: 'DS1307 cevap vermiyor, çünkü 5 V ister. VCC ucunu kartın 5 V pinine bağla.', en: 'The DS1307 does not answer because it needs 5 V. Connect VCC to the 5 V pin of the board.' } : idle ? UNSET : this.still ? undefined : this.mute;
    return low;
  }

  override resume(before: Device): void {
    if (!(before instanceof Ds1307)) return;
    this.follow(before);
    this.memory.set(before.memory);
    this.twelve = before.twelve;
  }

  override feel(): void {
    this.look();
    this.show();
  }

  override receive(bytes: readonly number[]): boolean {
    if (!bytes.length) return true;
    this.pointer = bytes[0]! % CELLS;
    const time = this.time();
    let set = false;
    let again = false;
    for (const byte of bytes.slice(1)) {
      if (this.pointer < CONTROL) {
        time[this.pointer] = byte;
        set = true;
        again ||= this.pointer === 0;
      } else this.memory[this.pointer] = this.pointer === CONTROL ? byte & 0x93 : byte;
      this.pointer = (this.pointer + 1) % CELLS;
    }
    if (set) this.take(time, again);
    this.show();
    return true;
  }

  override request(count: number): number[] {
    // The chip copies the time once, so that it cannot change while it is read.
    const time = this.time();
    if (this.still && this.pointer < CONTROL) this.asked ??= this.site.now();
    return Array.from({ length: count }, () => {
      const byte = this.pointer < CONTROL ? time[this.pointer]! : this.memory[this.pointer]!;
      this.pointer = (this.pointer + 1) % CELLS;
      return byte;
    });
  }

  private time(): number[] {
    const { second, minute, hour, day, date, month, year } = this.moment();
    const hours = this.twelve ? 0x40 | (hour >= 12 ? 0x20 : 0) | toBcd(hour % 12 || 12) : toBcd(hour);
    return [toBcd(second) | (this.still ? 0x80 : 0), toBcd(minute), hours, day + 1, toBcd(date), toBcd(month), toBcd(year)];
  }

  private take(time: readonly number[], again: boolean): void {
    const [second, minute, hour, day, date, month, year] = time as [number, number, number, number, number, number, number];
    this.twelve = (hour & 0x40) !== 0;
    const hours = this.twelve ? (fromBcd(hour & 0x1f) % 12) + (hour & 0x20 ? 12 : 0) : fromBcd(hour & 0x3f);
    this.halt((second & 0x80) !== 0);
    this.asked = this.advice = undefined;
    this.place({ second: fromBcd(second & 0x7f), minute: fromBcd(minute & 0x7f), hour: hours, day: ((day & 7) + 6) % 7, date: fromBcd(date & 0x3f), month: fromBcd(month & 0x1f), year: fromBcd(year) }, again);
  }

  /** The pin SQW only pulls down. A resistor outside or in the board has to hold it up. */
  private show(): void {
    const pin = this.job('out');
    if (pin === undefined) return;
    const setting = this.memory[CONTROL]!;
    if (setting & 0x10 && !this.stands) this.set(pin, { hertz: WAVES[setting & 3]!, duty: 0.5 });
    else this.set(pin, setting & 0x80 || setting & 0x10 ? undefined : 'low');
  }
}

/** Counts down from a number again and again, and says each time when it is through. */
class Countdown {
  private due = Infinity;
  private period = 0;

  /** `steps` steps of the clock with this frequency. None: it stops. */
  begin(now: number, steps: number, hertz: number): void {
    this.period = steps / hertz;
    this.due = steps ? now + this.period : Infinity;
  }
  stop(): void {
    this.due = Infinity;
  }
  /** The moment at which it was through last, if that happened since the last look. */
  past(now: number): number | undefined {
    if (now + TINY < this.due) return undefined;
    const rounds = Math.floor((now + TINY - this.due) / this.period);
    const last = this.due + rounds * this.period;
    this.due = last + this.period;
    return last;
  }
  /** Steps that are left. */
  left(now: number, hertz: number): number {
    return this.due === Infinity ? 0 : Math.ceil((this.due - now) * hertz);
  }
}

/** Places of the time and of the alarm in the memory of a chip. The two chips of one family only lie apart. */
interface Plan {
  size: number;
  /** Seconds, minutes, hours, date, day of the week, month and year. */
  time: number;
  /** Minute, hour, date and day of the week of the alarm. */
  alarm: number;
}

/** What the clocks PCF8523 and PCF8563 have in common. */
abstract class PcfClock extends ClockChip {
  protected readonly memory: Uint8Array;
  protected pointer = 0;
  private readonly plan: Plan;
  /** Up to here the alarm is looked after, in minutes since 2000-01-01. */
  private watched = 0;
  /** The time cannot be right, because the clock has stood still. */
  protected doubt = true;
  /** Second until which a short pulse on the interrupt pin lasts. */
  protected pulse = 0;

  constructor(site: Site, plan: Plan) {
    super(site);
    this.plan = plan;
    this.memory = new Uint8Array(plan.size);
  }

  override feel(): void {
    this.look();
    this.act();
  }
  override act(): void {
    this.advice = this.mute;
    this.catchUp();
    this.show();
  }

  override receive(bytes: readonly number[]): boolean {
    if (!bytes.length) return true;
    this.catchUp();
    const { size, time: from } = this.plan;
    this.pointer = bytes[0]! % size;
    const time = this.time();
    let set = false;
    let again = false;
    for (const byte of bytes.slice(1)) {
      const at = this.pointer - from;
      if (at >= 0 && at < 7) {
        time[at] = byte;
        set = true;
        again ||= at === 0;
      } else this.write(this.pointer, byte);
      this.pointer = (this.pointer + 1) % size;
    }
    if (set) this.take(time, again);
    this.show();
    return true;
  }

  override request(count: number): number[] {
    this.catchUp();
    const { size, time: from } = this.plan;
    const time = this.time();
    const out = Array.from({ length: count }, () => {
      const at = this.pointer - from;
      const byte = at >= 0 && at < 7 ? time[at]! : this.read(this.pointer);
      this.pointer = (this.pointer + 1) % size;
      return byte;
    });
    this.show();
    return out;
  }

  private time(): number[] {
    const { second, minute, hour, day, date, month, year } = this.moment();
    return [toBcd(second) | (this.doubt ? 0x80 : 0), toBcd(minute), this.hours(hour), toBcd(date), day, toBcd(month) | this.century(), toBcd(year)];
  }
  private take(time: readonly number[], again: boolean): void {
    const [second, minute, hour, date, day, month, year] = time as [number, number, number, number, number, number, number];
    this.doubt = (second & 0x80) !== 0;
    this.keepCentury(month & 0x80);
    this.place({ second: fromBcd(second & 0x7f), minute: fromBcd(minute & 0x7f), hour: this.fromHours(hour), day: (day & 7) % 7, date: fromBcd(date & 0x3f), month: fromBcd(month & 0x1f), year: fromBcd(year) }, again);
    this.watched = Math.floor(this.now / 60);
  }
  /** Hours as the chip keeps them. Only one of the two chips knows the way from 1 to 12. */
  protected hours(hour: number): number {
    return toBcd(hour);
  }
  protected fromHours(byte: number): number {
    return fromBcd(byte & 0x3f);
  }
  protected century(): number {
    return 0;
  }
  protected keepCentury(_bit: number): void {}

  /** What the chip has done on its own since the last look. */
  protected catchUp(): void {
    const minute = Math.floor(this.now / 60);
    while (this.watched < minute) {
      this.watched++;
      // It rings when the time comes to fit, not as long as it fits.
      if (this.rings(this.watched) && !this.rings(this.watched - 1)) this.alarm();
    }
    this.watched = minute;
  }
  /** Whether the alarm fits this minute. The top bit of each of its places says "never mind this one". */
  private rings(minutes: number): boolean {
    const { minute, hour, date, day } = this.moment(minutes * 60);
    const set = this.memory.subarray(this.plan.alarm, this.plan.alarm + 4);
    const have = [toBcd(minute), this.hours(hour), toBcd(date), day];
    return set.some((byte) => !(byte & 0x80)) && have.every((value, i) => set[i]! & 0x80 || (set[i]! & 0x7f) === value);
  }

  protected abstract alarm(): void;
  protected abstract write(place: number, byte: number): void;
  protected abstract read(place: number): number;
  protected abstract show(): void;

  override resume(before: Device): void {
    if (!(before instanceof PcfClock) || !before.lives) return;
    this.follow(before);
    this.memory.set(before.memory);
    this.doubt = before.doubt;
    this.watched = Math.floor(this.now / 60);
  }
  protected get flags(): readonly boolean[] {
    return [this.doubt];
  }
  protected set flags([doubt]: readonly boolean[]) {
    this.doubt = !!doubt;
  }
  override save(): ClockState | undefined {
    return this.lives ? super.save() : undefined;
  }
  override load(s: ClockState, away: number): void {
    super.load(s, away);
    this.watched = Math.floor(this.now / 60);
  }
  /** It counts on from the coin cell while the supply is off. */
  protected abstract get lives(): boolean;
}

/** Frequencies of the pin of a PCF8523. The last one means: off, the pin gives messages. */
const PCF8523_WAVES = [32768, 16384, 8192, 4096, 1024, 32, 1, 0];
/** Steps of its two timers in a second. */
const STEPS = [4096, 64, 1, 1 / 60, 1 / 3600, 1 / 3600, 1 / 3600, 1 / 3600];
/** Seconds of the short pulse of timer B. */
const PULSES = [3, 4, 5, 6, 8, 10, 12, 14].map((n) => n / 64);

/** The clock PCF8523. It only lives from the coin cell after a program has told it to. */
export class Pcf8523 extends PcfClock {
  private readonly timers = { a: new Countdown(), b: new Countdown() };
  private lastSecond = 0;

  constructor(site: Site) {
    super(site, { size: 20, time: 3, alarm: 0x0a });
  }

  override start(): void {
    super.start();
    this.pointer = 0;
    if (!this.used || !this.lives) this.fresh();
    this.used = true;
  }
  private fresh(): void {
    this.halt(false);
    this.memory.fill(0);
    this.memory.set([0x80, 0x80, 0x80, 0x80], 0x0a);
    this.memory[2] = 0xe0;
    this.memory[0x10] = this.memory[0x12] = 7;
    this.doubt = true;
    this.timers.a.stop();
    this.timers.b.stop();
    this.place({ second: 0, minute: 0, hour: 0, day: 6, date: 1, month: 1, year: 0 }, true);
  }
  /** The three bits for the battery. As it comes, it does not use one. */
  protected get lives(): boolean {
    const way = this.memory[2]! >> 5;
    return way === 0 || way === 1 || way === 4 || way === 5;
  }

  private get twelve(): boolean {
    return (this.memory[0]! & 8) !== 0;
  }
  protected override hours(hour: number): number {
    return this.twelve ? (hour >= 12 ? 0x20 : 0) | toBcd(hour % 12 || 12) : toBcd(hour);
  }
  protected override fromHours(byte: number): number {
    return this.twelve ? (fromBcd(byte & 0x1f) % 12) + (byte & 0x20 ? 12 : 0) : fromBcd(byte & 0x3f);
  }

  protected write(place: number, byte: number): void {
    const { memory } = this;
    const now = this.site.now();
    if (place === 0) {
      // This one order puts everything back to the beginning.
      if (byte === 0x58) return this.fresh();
      memory[0] = byte & ~0x50;
      this.halt((byte & 0x20) !== 0);
    } else if (place === 1) memory[1] = (memory[1]! & byte & 0x78) | (memory[1]! & 0x80) | (byte & 7);
    // A program can only clear the flag of the battery, the other one is set by the chip.
    else if (place === 2) memory[2] = (byte & 0xe3) | (memory[2]! & byte & 8);
    else memory[place] = byte;
    if (place === 0x0f || place === 0x10 || place === 0x11) {
      const way = (memory[0x0f]! >> 1) & 3;
      if (way === 1 || way === 2) this.timers.a.begin(now, memory[0x11]!, STEPS[memory[0x10]! & 7]!);
      else this.timers.a.stop();
      if (place === 0x11) memory[1]! &= ~0x80;
    }
    if (place === 0x0f || place === 0x12 || place === 0x13) {
      if (memory[0x0f]! & 1) this.timers.b.begin(now, memory[0x13]!, STEPS[memory[0x12]! & 7]!);
      else this.timers.b.stop();
    }
  }
  protected read(place: number): number {
    const { memory } = this;
    const byte = memory[place]!;
    // Whoever reads the flag of the watchdog has cleared it.
    if (place === 1) memory[1]! &= ~0x80;
    const now = this.site.now();
    if (place === 0x11 && memory[0x0f]! & 6) return this.timers.a.left(now, STEPS[memory[0x10]! & 7]!);
    if (place === 0x13 && memory[0x0f]! & 1) return this.timers.b.left(now, STEPS[memory[0x12]! & 7]!);
    return byte;
  }

  protected alarm(): void {
    this.memory[1]! |= 0x08;
  }
  protected override catchUp(): void {
    super.catchUp();
    const { memory, timers } = this;
    const now = this.site.now();
    const watch = (memory[0x0f]! & 6) === 4;
    const a = timers.a.past(now);
    if (a !== undefined) {
      memory[1]! |= watch ? 0x80 : 0x40;
      // A watchdog barks once.
      if (watch) timers.a.stop();
      if (memory[0x0f]! & 0x80 && memory[1]! & (watch ? 4 : 2)) this.pulse = a + 1 / 64;
    }
    const b = timers.b.past(now);
    if (b !== undefined) {
      memory[1]! |= 0x20;
      if (memory[0x0f]! & 0x40 && memory[1]! & 1) this.pulse = b + PULSES[(memory[0x12]! >> 4) & 7]!;
    }
    if (this.now !== this.lastSecond) {
      this.lastSecond = this.now;
      if (memory[0]! & 4) {
        memory[1]! |= 0x10;
        if (memory[0x0f]! & 0x80) this.pulse = this.beat + 1 / 64;
      }
    }
  }

  /** One pin for the square wave and for messages. It only pulls down, a resistor has to hold it up. */
  protected show(): void {
    const pin = this.job('out');
    if (pin === undefined) return;
    const [first, flags, timer] = [this.memory[0]!, this.memory[1]!, this.memory[0x0f]!];
    const hertz = PCF8523_WAVES[(timer >> 3) & 7]!;
    // A frozen clock only goes on with its three fastest waves.
    if (hertz) return this.set(pin, !this.still || hertz > 4096 ? { hertz, duty: 0.5 } : undefined);
    // Each message needs its flag and the bit that lets it through. Those of the timers and of the seconds can also be short pulses.
    const alarm = first & 2 && flags & 0x08;
    const often = !(timer & 0x80) && ((first & 4 && flags & 0x10) || (flags & 2 && flags & 0x40) || (flags & 4 && flags & 0x80));
    const second = !(timer & 0x40) && flags & 1 && flags & 0x20;
    this.set(pin, alarm || often || second || this.site.now() < this.pulse ? 'low' : undefined);
  }
}

/** Frequencies of the pin CLKOUT of a PCF8563. */
const PCF8563_WAVES = [32768, 1024, 32, 1];

/** The clock PCF8563. It lives from whatever feeds its one supply pin, on a module also from the coin cell. */
export class Pcf8563 extends PcfClock {
  private readonly timer = new Countdown();
  private hundred = 0;
  /** A loose chip, which wants a crystal, has no coin cell either: without its supply it forgets. */
  protected get lives(): boolean {
    return !this.jobs('crystal').length;
  }

  constructor(site: Site) {
    super(site, { size: 16, time: 2, alarm: 0x09 });
  }

  override start(): void {
    super.start();
    this.pointer = 0;
    if (this.used && this.lives) return;
    this.used = this.doubt = true;
    this.hundred = 0;
    this.timer.stop();
    this.halt(false);
    this.memory.fill(0);
    this.memory[0] = 0x08;
    this.memory.set([0x80, 0x80, 0x80, 0x80, 0x80, 0x03], 0x09);
    this.place({ second: 0, minute: 0, hour: 0, day: 6, date: 1, month: 1, year: 0 }, true);
  }

  /** The program decides what this bit of the month means. */
  protected override century(): number {
    return this.hundred;
  }
  protected override keepCentury(bit: number): void {
    this.hundred = bit;
  }

  protected write(place: number, byte: number): void {
    const { memory } = this;
    if (place === 1) memory[1] = (memory[1]! & byte & 0x0c) | (byte & 0x13);
    else memory[place] = byte;
    if (place === 0) this.halt((byte & 0x20) !== 0);
    if (place === 0x0e || place === 0x0f) {
      if (memory[0x0e]! & 0x80 && !this.mute) this.timer.begin(this.site.now(), memory[0x0f]!, STEPS[memory[0x0e]! & 3]!);
      else this.timer.stop();
    }
  }
  protected read(place: number): number {
    return place === 0x0f && this.memory[0x0e]! & 0x80 ? this.timer.left(this.site.now(), STEPS[this.memory[0x0e]! & 3]!) : this.memory[place]!;
  }

  protected alarm(): void {
    this.memory[1]! |= 0x08;
  }
  protected override catchUp(): void {
    super.catchUp();
    const { memory } = this;
    const through = this.timer.past(this.site.now());
    if (through === undefined) return;
    memory[1]! |= 0x04;
    if ((memory[1]! & 0x11) === 0x11) this.pulse = through + 1 / 64;
  }

  /** Two pins that only pull down: one with the square wave, one for messages. */
  protected show(): void {
    const { memory } = this;
    const out = this.job('out');
    const wave = memory[0x0d]!;
    const hertz = wave & 0x80 ? PCF8563_WAVES[wave & 3]! : 0;
    if (out !== undefined) this.set(out, hertz && !this.mute && (!this.still || hertz === BEAT) ? { hertz, duty: 0.5 } : undefined);
    const message = this.site.item.pins.find((p) => p.kind === 'output' && p.id !== out && p.id.includes('INT'))?.id;
    if (message === undefined) return;
    const flags = memory[1]!;
    const calls = (flags & 0x0a) === 0x0a || (flags & 0x15) === 0x05 || this.site.now() < this.pulse;
    this.set(message, calls ? 'low' : undefined);
  }
}
