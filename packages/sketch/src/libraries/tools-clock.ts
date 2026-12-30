import { charsText } from '../compile.ts';
import { putChars, takes } from '../core.ts';
import type { LibClass, Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { CLOCK_NAMES, clocksOf } from './bus-clock.ts';
import { usualWire } from './tools-help.ts';
import type { TwoWire } from './wire.ts';

const DAY = 86_400;
/** Seconds from 1970 to 2000. */
const TO_2000 = Date.UTC(2000, 0, 1) / 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const two = (n: number): string => String(n).padStart(2, '0');

/** Seconds between two moments. */
class TimeSpan {
  readonly seconds: number;
  constructor(seconds: number) {
    this.seconds = seconds | 0;
  }
}

/** A date with a time, for example 2026-12-30 18:05:00. It never changes, so copies can share it. */
class DateTime {
  /** As the program wrote it, even when there is no such day. */
  readonly parts: readonly [year: number, month: number, day: number, hour: number, minute: number, second: number];
  constructor(...parts: [year: number, month: number, day: number, hour: number, minute: number, second: number]) {
    this.parts = parts;
  }
  /** From the seconds since 1970. */
  static at(seconds: number): DateTime {
    // Years are kept with two digits, so it all ends with 2099.
    const d = new Date(Math.max(TO_2000, seconds >>> 0) * 1000);
    return new DateTime(2000 + ((d.getUTCFullYear() - 2000) % 100), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
  }
  /** From what the compiler knows: "Dec 30 2026" and "18:05:00". */
  static built(date: string, time: string): DateTime {
    const [, month = '', day = '0', year = '2000'] = /^\s*(\w+)\s+(\d+)\s+(\d+)/.exec(date) ?? [];
    const [hour = 0, minute = 0, second = 0] = time.split(':').map((n) => Number.parseInt(n, 10) || 0);
    return new DateTime(Number(year), MONTHS.indexOf(month) + 1, Number(day), hour, minute, second);
  }
  /** From "2026-12-30T18:05:00". What is missing comes from 2000-01-01 00:00:00. */
  static iso(text: string): DateTime {
    const have = text.split(/\D+/).map(Number);
    const [year, month, day, hour, minute, second] = [2000, 1, 1, 0, 0, 0].map((usual, i) => have[i] ?? usual) as [number, number, number, number, number, number];
    return new DateTime(year, month, day, hour, minute, second);
  }
  get unix(): number {
    const [year, month, day, hour, minute, second] = this.parts;
    return Date.UTC(year, month - 1, day, hour, minute, second) / 1000;
  }
  get weekday(): number {
    // 2000-01-01 was a Saturday, and Sunday is 0.
    return (((Math.floor((this.unix - TO_2000) / DAY) + 6) % 7) + 7) % 7;
  }
  get valid(): boolean {
    const [year] = this.parts;
    return year >= 2000 && year < 2100 && DateTime.at(this.unix).parts.every((p, i) => p === this.parts[i]);
  }
  get twelve(): number {
    return this.parts[3] % 12 || 12;
  }
  /** `form`: 0 for date and time, 1 for the time, 2 for the date. */
  stamp(form: number): string {
    const [year, month, day, hour, minute, second] = this.parts;
    const [date, time] = [`${year}-${two(month)}-${two(day)}`, `${two(hour)}:${two(minute)}:${two(second)}`];
    return form === 1 ? time : form === 2 ? date : `${date}T${time}`;
  }
  /** Fills in a pattern such as "DD.MM.YYYY hh:mm:ss". */
  fill(pattern: string): string {
    const [year, month, day, hour, minute, second] = this.parts;
    const half = /ap/i.test(pattern);
    const words: Record<string, string> = {
      YYYY: String(year), YY: two(year % 100), MMM: MONTHS[month - 1] ?? '', MM: two(month), DDD: DAYS[this.weekday]!, DD: two(day),
      hh: two(half ? this.twelve : hour), mm: two(minute), ss: two(second), AP: hour < 12 ? 'AM' : 'PM', ap: hour < 12 ? 'am' : 'pm',
    };
    return pattern.replace(/YYYY|YY|MMM|MM|DDD|DD|hh|mm|ss|AP|ap/g, (word) => words[word]!);
  }
}

const moment = (m: Machine, year: number, month: number, day: number, hour: number, minute: number, second: number) => (takes(m, 4), new DateTime(year < 2000 ? 2000 + (year % 100) : year, month, day, hour, minute, second));
const part = (i: number) => (_m: Machine, d: DateTime): number => d.parts[i]!;

const DATE_TIME: LibClass = {
  make: {
    '(uint32_t seconds = 946684800)': (m: Machine, seconds: number) => (takes(m, 60), DateTime.at(seconds)),
    '(uint16_t year, uint8_t month, uint8_t day, uint8_t hour = 0, uint8_t minute = 0, uint8_t second = 0)': moment,
    '(DateTime other)': (_m: Machine, other: DateTime) => other,
    '(text date, text time)': (m: Machine, date: string, time: string) => (takes(m, 60), DateTime.built(date, time)),
    '(text iso)': (m: Machine, text: string) => (takes(m, 60), DateTime.iso(text)),
  },
  methods: {
    'uint16_t year()': part(0),
    'uint8_t month()': part(1),
    'uint8_t day()': part(2),
    'uint8_t hour()': part(3),
    'uint8_t minute()': part(4),
    'uint8_t second()': part(5),
    'uint8_t twelveHour()': (_m: Machine, d: DateTime) => d.twelve,
    'uint8_t isPM()': (_m: Machine, d: DateTime) => Number(d.parts[3] >= 12),
    'uint8_t dayOfTheWeek()': (m: Machine, d: DateTime) => (takes(m, 25), d.weekday),
    'uint32_t unixtime()': (m: Machine, d: DateTime) => (takes(m, 30), d.unix >>> 0),
    'uint32_t secondstime()': (m: Machine, d: DateTime) => (takes(m, 30), (d.unix - TO_2000) >>> 0),
    'bool isValid()': (m: Machine, d: DateTime) => (takes(m, 90), Number(d.valid)),
    'char* toString(char* pattern)': (m: Machine, d: DateTime, pattern: Ref) => {
      const text = d.fill(charsText(m, pattern));
      takes(m, 20 + text.length * 8);
      putChars(m, pattern, text);
      return pattern;
    },
    'String timestamp(int form = 0)': (m: Machine, d: DateTime, form: number) => (takes(m, 80), d.stamp(form)),
    'DateTime operator+(TimeSpan span)': (m: Machine, d: DateTime, span: TimeSpan) => (takes(m, 90), DateTime.at(d.unix + span.seconds)),
    'DateTime operator-(TimeSpan span)': (m: Machine, d: DateTime, span: TimeSpan) => (takes(m, 90), DateTime.at(d.unix - span.seconds)),
    'TimeSpan operator-(DateTime other)': (m: Machine, d: DateTime, other: DateTime) => (takes(m, 60), new TimeSpan(d.unix - other.unix)),
    'bool operator<(DateTime other)': (_m: Machine, d: DateTime, other: DateTime) => Number(d.unix < other.unix),
    'bool operator>(DateTime other)': (_m: Machine, d: DateTime, other: DateTime) => Number(d.unix > other.unix),
    'bool operator<=(DateTime other)': (_m: Machine, d: DateTime, other: DateTime) => Number(d.unix <= other.unix),
    'bool operator>=(DateTime other)': (_m: Machine, d: DateTime, other: DateTime) => Number(d.unix >= other.unix),
    'bool operator==(DateTime other)': (_m: Machine, d: DateTime, other: DateTime) => Number(d.unix === other.unix),
    'bool operator!=(DateTime other)': (_m: Machine, d: DateTime, other: DateTime) => Number(d.unix !== other.unix),
  },
};

const share = (unit: number, of: number) => (m: Machine, s: TimeSpan): number => (takes(m, 12), Math.trunc(s.seconds / unit) % of);

const TIME_SPAN: LibClass = {
  make: {
    '(int32_t seconds = 0)': (_m: Machine, seconds: number) => new TimeSpan(seconds),
    '(int16_t days, int8_t hours, int8_t minutes, int8_t seconds)': (_m: Machine, days: number, hours: number, minutes: number, seconds: number) => new TimeSpan(days * DAY + hours * 3600 + minutes * 60 + seconds),
    '(TimeSpan other)': (_m: Machine, other: TimeSpan) => other,
  },
  methods: {
    'int16_t days()': share(DAY, Infinity),
    'int8_t hours()': share(3600, 24),
    'int8_t minutes()': share(60, 60),
    'int8_t seconds()': share(1, 60),
    'int32_t totalseconds()': (_m: Machine, s: TimeSpan) => s.seconds,
    'TimeSpan operator+(TimeSpan other)': (_m: Machine, s: TimeSpan, other: TimeSpan) => new TimeSpan(s.seconds + other.seconds),
    'TimeSpan operator-(TimeSpan other)': (_m: Machine, s: TimeSpan, other: TimeSpan) => new TimeSpan(s.seconds - other.seconds),
  },
};

/** I2C address of the DS3231 and of the DS1307. */
const CLOCK = 0x68;
const CONTROL = 0x0e;
const STATUS = 0x0f;
const toBcd = (n: number): number => Math.floor(n / 10) * 16 + (n % 10);
const fromBcd = (byte: number): number => (byte >> 4) * 10 + (byte & 15);

/** What a program knows about its clock chip. */
class Clock {
  wire: TwoWire | undefined;

  begin(m: Machine, wire: TwoWire): number {
    this.wire = wire;
    if (!wire.of(m).begun) wire.begin(m);
    if (wire.send(m, CLOCK, []) === 0) return 1;
    // An empty message only asks who is there. One with a byte in it also explains why nobody answers.
    wire.send(m, CLOCK, [0]);
    return 0;
  }

  private ready(m: Machine): TwoWire {
    if (!this.wire) {
      m.world.note('rtc begin', 'rtc.begin(); yazılmadığı için saatle konuşulamıyor.', 'The program cannot talk to the clock because rtc.begin(); is missing.');
      return usualWire(m);
    }
    return this.wire;
  }

  /** Without a clock on the wires every bit reads as 1. */
  read(m: Machine, place: number, count: number): number[] {
    const bytes = this.ready(m).read(m, CLOCK, place, count);
    return bytes.length ? bytes : new Array<number>(count).fill(255);
  }
  one = (m: Machine, place: number): number => this.read(m, place, 1)[0]!;

  write(m: Machine, place: number, ...bytes: number[]): void {
    this.ready(m).send(m, CLOCK, [place, ...bytes]);
  }

  now(m: Machine): DateTime {
    takes(m, 40);
    const [second, minute, hour, , day, month, year] = this.read(m, 0, 7) as [number, number, number, number, number, number, number];
    return new DateTime(2000 + fromBcd(year), fromBcd(month & 0x7f), fromBcd(day), fromBcd(hour), fromBcd(minute), fromBcd(second & 0x7f));
  }

  set(m: Machine, d: DateTime): void {
    takes(m, 60);
    const [year, month, day, hour, minute, second] = d.parts;
    // The chip counts the days of the week from 1. Sunday is 7 here.
    this.write(m, 0, toBcd(second), toBcd(minute), toBcd(hour), d.weekday || 7, toBcd(day), toBcd(month), toBcd(year % 100));
  }

  /** `form`: which parts have to fit, a bit for each one that does not matter. */
  alarm(m: Machine, second: boolean, d: DateTime, form: number): number {
    const control = this.one(m, CONTROL);
    // Without this bit the pin gives a square wave and no alarm.
    if (!(control & 4)) return 0;
    const [, , day, hour, minute, seconds] = d.parts;
    const weekly = form & (second ? 8 : 0x10);
    const values = [...(second ? [] : [seconds]), minute, hour, weekly ? d.weekday || 7 : day].map((v, i) => toBcd(v) | ((form >> i) & 1 ? 0x80 : 0));
    values[values.length - 1]! |= weekly ? 0x40 : 0;
    this.write(m, second ? 0x0b : 0x07, ...values);
    this.write(m, CONTROL, control | (second ? 2 : 1));
    return 1;
  }
}

/** The time of an alarm. An alarm has no month, so the library takes the May of 2000: there the 1st is a Monday, day 1 of the week. */
const alarmTime = (m: Machine, c: Clock, second: boolean): DateTime => {
  const bytes = c.read(m, second ? 0x0b : 0x07, second ? 3 : 4);
  const [seconds, minute, hour, day] = (second ? [0, ...bytes] : bytes) as [number, number, number, number];
  return new DateTime(2000, 5, fromBcd(day & (day & 0x40 ? 0x0f : 0x3f)), fromBcd(hour & 0x3f), fromBcd(minute & 0x7f), fromBcd(seconds & 0x7f));
};
/** Which parts of an alarm do not matter, in the numbers of its enum. */
const alarmForm = (m: Machine, c: Clock, second: boolean): number => {
  const bytes = c.read(m, second ? 0x0b : 0x07, second ? 3 : 4);
  const form = bytes.reduce((sum, byte, i) => sum | ((byte >> 7) << i), 0);
  return form | ((bytes.at(-1)! >> 6) & 1 ? (second ? 8 : 0x10) : 0);
};

const change = (m: Machine, c: Clock, place: number, mask: number, bits: number): void => c.write(m, place, (c.one(m, place) & ~mask) | bits);

const common: LibClass['methods'] = {
  'bool begin()': (m: Machine, c: Clock) => c.begin(m, usualWire(m)),
  'bool begin(TwoWire wire)': (m: Machine, c: Clock, wire: TwoWire) => c.begin(m, wire),
  'DateTime now()': (m: Machine, c: Clock) => c.now(m),
};
const DS3231: LibClass = {
  make: { '()': () => new Clock() },
  methods: {
    ...common,
    'void adjust(DateTime time)': (m: Machine, c: Clock, d: DateTime) => {
      c.set(m, d);
      change(m, c, STATUS, 0x80, 0);
    },
    'bool lostPower()': (m: Machine, c: Clock) => c.one(m, STATUS) >> 7,
    'float getTemperature()': (m: Machine, c: Clock) => {
      const [high, low] = c.read(m, 0x11, 2) as [number, number];
      return ((high << 24) >> 24) + (low >> 6) * 0.25;
    },
    'int readSqwPinMode()': (m: Machine, c: Clock) => {
      const mode = c.one(m, CONTROL) & 0x1c;
      return mode & 4 ? 0x1c : mode;
    },
    'void writeSqwPinMode(int mode)': (m: Machine, c: Clock, mode: number) => change(m, c, CONTROL, 0x1c, mode & 0x1c),
    'bool setAlarm1(DateTime time, int form)': (m: Machine, c: Clock, d: DateTime, form: number) => c.alarm(m, false, d, form),
    'bool setAlarm2(DateTime time, int form)': (m: Machine, c: Clock, d: DateTime, form: number) => c.alarm(m, true, d, form),
    'DateTime getAlarm1()': (m: Machine, c: Clock) => alarmTime(m, c, false),
    'DateTime getAlarm2()': (m: Machine, c: Clock) => alarmTime(m, c, true),
    'int getAlarm1Mode()': (m: Machine, c: Clock) => alarmForm(m, c, false),
    'int getAlarm2Mode()': (m: Machine, c: Clock) => alarmForm(m, c, true),
    'void disableAlarm(uint8_t number)': (m: Machine, c: Clock, n: number) => change(m, c, CONTROL, n & 3, 0),
    'void clearAlarm(uint8_t number)': (m: Machine, c: Clock, n: number) => change(m, c, STATUS, n & 3, 0),
    'bool alarmFired(uint8_t number)': (m: Machine, c: Clock, n: number) => (c.one(m, STATUS) >> (n - 1)) & 1,
    'void enable32K()': (m: Machine, c: Clock) => change(m, c, STATUS, 8, 8),
    'void disable32K()': (m: Machine, c: Clock) => change(m, c, STATUS, 8, 0),
    'bool isEnabled32K()': (m: Machine, c: Clock) => (c.one(m, STATUS) >> 3) & 1,
  },
};
const DS1307: LibClass = {
  make: { '()': () => new Clock() },
  methods: {
    ...common,
    'void adjust(DateTime time)': (m: Machine, c: Clock, d: DateTime) => c.set(m, d),
    // The highest bit of the seconds says that this clock stands still.
    'uint8_t isrunning()': (m: Machine, c: Clock) => Number(!(c.one(m, 0) & 0x80)),
  },
};

/** A clock that only counts the milliseconds of the board. */
class Counter {
  private from = TO_2000;
  private at = 0;
  set(m: Machine, d: DateTime): void {
    this.from = d.unix;
    this.at = Math.floor(m.time / 1000);
  }
  now = (m: Machine): DateTime => (takes(m, 60), DateTime.at(this.from + Math.floor((Math.floor(m.time / 1000) - this.at) / 1000)));
}
const MILLIS: LibClass = {
  make: { '()': () => new Counter() },
  methods: {
    'void begin(DateTime time)': (m: Machine, c: Counter, d: DateTime) => c.set(m, d),
    'void adjust(DateTime time)': (m: Machine, c: Counter, d: DateTime) => c.set(m, d),
    'DateTime now()': (m: Machine, c: Counter) => c.now(m),
  },
};

export const RTCLIB: Library = {
  classes: { TimeSpan: TIME_SPAN, DateTime: DATE_TIME, RTC_DS3231: DS3231, RTC_DS1307: DS1307, ...clocksOf(moment), RTC_Millis: MILLIS },
  code: `enum timestampOpt { TIMESTAMP_FULL, TIMESTAMP_TIME, TIMESTAMP_DATE };
enum Ds3231SqwPinMode { DS3231_OFF = 0x1C, DS3231_SquareWave1Hz = 0x00, DS3231_SquareWave1kHz = 0x08, DS3231_SquareWave4kHz = 0x10, DS3231_SquareWave8kHz = 0x18 };
enum Ds3231Alarm1Mode { DS3231_A1_PerSecond = 0x0F, DS3231_A1_Second = 0x0E, DS3231_A1_Minute = 0x0C, DS3231_A1_Hour = 0x08, DS3231_A1_Date = 0x00, DS3231_A1_Day = 0x10 };
enum Ds3231Alarm2Mode { DS3231_A2_PerMinute = 0x07, DS3231_A2_Minute = 0x06, DS3231_A2_Hour = 0x04, DS3231_A2_Date = 0x00, DS3231_A2_Day = 0x08 };
${CLOCK_NAMES}`,
  constants: { SECONDS_FROM_1970_TO_2000: ['uint32_t', TO_2000] },
  needs: ['Wire.h'],
};
