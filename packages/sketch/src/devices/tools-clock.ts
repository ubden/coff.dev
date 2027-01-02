import type { ClockState } from './bus-clock.ts';
import { Device } from './device.ts';

/** A number from 0 to 99 the way the chip keeps it: a hexadecimal digit for each decimal one. */
const toBcd = (n: number): number => Math.floor(n / 10) * 16 + (n % 10);
const fromBcd = (byte: number): number => (byte >> 4) * 10 + (byte & 15);

const DAY = 86_400;
/** 2000-01-01, the first day that the chip knows. */
const FIRST = Date.UTC(2000, 0, 1) / 1000;
const CONTROL = 0x0e;
const STATUS = 0x0f;
/** Frequencies of the SQW pin by the bits RS2 and RS1. */
const WAVES = [1, 1024, 4096, 8192];
/** Seconds between two measurements of the temperature, and how long one takes at most. */
const MEASURE_EVERY = 64;
const MEASURE_TIME = 0.2;

/** The clock DS3231. The coin cell on the module keeps it going while everything else is off. */
export class Ds3231 extends Device {
  /** 19 registers. The time in the first seven is worked out when somebody reads it. */
  private readonly memory = new Uint8Array(19);
  private place = 0;
  /** Seconds since 2000-01-01, and the moment at which that was so. */
  private seconds = 0;
  private at = 0;
  /** Which number the day of the week had on 2000-01-01, counted from 0. The program chooses what it means. */
  private weekday = 0;
  private twelve = false;
  private century = false;
  private used = false;
  /** Up to here the alarms are looked after, in seconds since 2000-01-01. */
  private watched = 0;
  private measured = 0;
  private converting: number | undefined;
  private wave = '';

  /** As it stands now, for a project that keeps it. */
  save(): ClockState | undefined {
    return this.used ? { seconds: this.now, day: this.weekday, still: false, memory: [...this.memory], flags: [this.twelve, this.century] } : undefined;
  }
  /** Goes on from there. `away`: seconds that went by meanwhile, in which the coin cell kept it going. */
  load(s: ClockState, away: number): void {
    this.used = true;
    this.memory.set(s.memory.slice(0, this.memory.length));
    this.seconds = this.watched = s.seconds + Math.max(0, Math.floor(away));
    this.at = this.site.now();
    this.weekday = s.day % 7;
    [this.twelve, this.century] = [!!s.flags[0], !!s.flags[1]];
  }
  /** The coin cell was out. */
  forget(): void {
    this.used = this.twelve = this.century = false;
    this.seconds = this.weekday = this.watched = 0;
    this.memory.fill(0);
    this.start();
  }
  /** The coin cell kept it going on a desk that is not there any more. */
  override resume(before: Device): void {
    const state = before instanceof Ds3231 && before.save();
    if (state) this.load(state, 0);
  }

  override start(): void {
    this.place = 0;
    this.wave = '';
    if (!this.used) {
      this.used = true;
      this.at = this.site.now();
      this.memory[CONTROL] = 0x1c;
      // The flag says that the clock stood still, so the time cannot be right.
      this.memory[STATUS] = 0x88;
    }
    this.converting = undefined;
    this.measure();
  }

  override feel(): void {
    this.act();
  }

  /** For the alarms and the SQW pin, which work without being asked. */
  override act(): void {
    this.catchUp();
    this.show();
  }

  override receive(bytes: readonly number[]): boolean {
    this.catchUp();
    this.place = bytes[0]! % 19;
    const time = this.time();
    let [timeSet, secondsSet] = [false, false];
    for (const byte of bytes.slice(1)) {
      if (this.place < 7) {
        time[this.place] = byte;
        timeSet = true;
        secondsSet ||= this.place === 0;
      } else this.write(this.place, byte);
      this.place = (this.place + 1) % 19;
    }
    if (timeSet) this.set(time, secondsSet);
    this.show();
    return true;
  }

  override request(count: number): number[] {
    this.catchUp();
    // The chip copies the time once, so that it cannot change while it is read.
    const time = this.time();
    return Array.from({ length: count }, () => {
      const byte = this.place < 7 ? time[this.place]! : this.memory[this.place]!;
      this.place = (this.place + 1) % 19;
      return byte;
    });
  }

  private write(place: number, byte: number): void {
    const { memory } = this;
    if (place >= 0x11) return;
    // A program can only clear the flags, and it cannot touch the bit that says "busy".
    if (place === STATUS) memory[STATUS] = (memory[STATUS]! & byte & 0x83) | (byte & 0x08);
    else memory[place] = byte;
    if (place === CONTROL && byte & 0x20 && this.converting === undefined) this.converting = this.site.now() + MEASURE_TIME;
  }

  /** The seconds that count now. */
  private get now(): number {
    return this.seconds + Math.floor(this.site.now() - this.at + 1e-6);
  }

  /** What the first seven registers hold. */
  private time(moment = this.now): number[] {
    const date = new Date((FIRST + moment) * 1000);
    const hour = date.getUTCHours();
    const years = date.getUTCFullYear() - 2000;
    // The bit for the century turns around whenever the year goes from 99 to 00.
    const turned = Math.floor(years / 100) % 2 === 1;
    return [
      toBcd(date.getUTCSeconds()),
      toBcd(date.getUTCMinutes()),
      this.twelve ? 0x40 | (hour >= 12 ? 0x20 : 0) | toBcd(hour % 12 || 12) : toBcd(hour),
      ((Math.floor(moment / DAY) + this.weekday) % 7) + 1,
      toBcd(date.getUTCDate()),
      toBcd(date.getUTCMonth() + 1) | (turned !== this.century ? 0x80 : 0),
      toBcd(years % 100),
    ];
  }

  private set(time: readonly number[], secondsSet: boolean): void {
    const [second, minute, hour, day, date, month, year] = time as [number, number, number, number, number, number, number];
    const now = this.site.now();
    // Only new seconds start the current second again.
    const part = secondsSet ? 0 : (now - this.at) % 1;
    this.twelve = (hour & 0x40) !== 0;
    this.century = (month & 0x80) !== 0;
    const hours = this.twelve ? (fromBcd(hour & 0x1f) % 12) + (hour & 0x20 ? 12 : 0) : fromBcd(hour & 0x3f);
    this.seconds = Date.UTC(2000 + fromBcd(year), Math.max(1, fromBcd(month & 0x1f)) - 1, Math.max(1, fromBcd(date & 0x3f)), hours, fromBcd(minute & 0x7f), fromBcd(second & 0x7f)) / 1000 - FIRST;
    this.at = now - part;
    this.weekday = (((day & 7) + 6 - (Math.floor(this.seconds / DAY) % 7)) % 7 + 7) % 7;
    this.watched = this.seconds;
  }

  /** Does what the chip did on its own since the last look: temperature and alarms. */
  private catchUp(): void {
    const now = this.site.now();
    if (this.converting !== undefined && now >= this.converting) {
      this.converting = undefined;
      this.memory[CONTROL]! &= ~0x20;
      this.measure();
    } else if (now - this.measured >= MEASURE_EVERY) this.measure();
    const { memory } = this;
    while (this.watched < this.now && (memory[STATUS]! & 3) !== 3) {
      const time = this.time(++this.watched);
      if (this.rings(time, 0x07, true)) memory[STATUS]! |= 1;
      // The second alarm has no seconds. It rings when a minute begins.
      if (time[0] === 0 && this.rings(time, 0x0b, false)) memory[STATUS]! |= 2;
    }
    this.watched = this.now;
  }

  /** Whether an alarm fits this time. The highest bit of each of its registers says "never mind this one". */
  private rings(time: readonly number[], place: number, seconds: boolean): boolean {
    const set = this.memory.subarray(place, place + (seconds ? 4 : 3));
    const day = set[set.length - 1]!;
    // The last register means a day of the week or a date.
    const have = [...time.slice(seconds ? 0 : 1, 3), day & 0x40 ? time[3]! : time[4]!];
    return have.every((value, i) => set[i]! & 0x80 || (set[i]! & (i === set.length - 1 ? 0x3f : 0x7f)) === value);
  }

  private measure(): void {
    this.measured = this.site.now();
    // Steps of a quarter degree.
    const quarters = Math.round(this.site.sense('celsius') * 4);
    this.memory[0x11] = (quarters >> 2) & 255;
    this.memory[0x12] = (quarters & 3) << 6;
  }

  /** The SQW pin only pulls down. A resistor on the module holds it up. */
  private show(): void {
    const pin = this.job('out');
    if (pin === undefined) return;
    const [control, status] = [this.memory[CONTROL]!, this.memory[STATUS]!];
    const hertz = control & 4 ? 0 : WAVES[(control >> 3) & 3]!;
    const volts = this.site.volts(this.site.item.pins.find((p) => p.kind === 'supply')!.id) ?? 0;
    const down = (control & status & 3) !== 0;
    const wave = `${hertz} ${down} ${volts.toFixed(1)}`;
    if (wave === this.wave) return;
    this.wave = wave;
    this.site.drive(pin, hertz ? { hertz, duty: 0.5 } : down ? 'low' : 'up', volts);
  }
}
