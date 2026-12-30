import { listed, takes } from '../core.ts';
import { Ds1307, Pcf8523, Pcf8563 } from '../devices/bus-clock.ts';
import type { Device } from '../devices/device.ts';
import { Ds3231 } from '../devices/tools-clock.ts';
import type { LibClass, Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { BusLink } from './bus-link.ts';
import { chars } from './net-base.ts';
import type { TwoWire } from './wire.ts';

const toBcd = (n: number): number => Math.floor(n / 10) * 16 + (n % 10);
const fromBcd = (byte: number): number => (byte >> 4) * 10 + (byte & 15);

/** A date with a time as RTClib.h keeps it. */
interface Day {
  readonly parts: readonly number[];
  readonly weekday: number;
}
/** Makes such a date. */
type MakeDay = (m: Machine, year: number, month: number, day: number, hour: number, minute: number, second: number) => unknown;

/** The class of RTClib.h for each clock chip. */
const CLASSES: [abstract new (...values: never[]) => Device, string][] = [[Ds3231, 'RTC_DS3231'], [Ds1307, 'RTC_DS1307'], [Pcf8523, 'RTC_PCF8523'], [Pcf8563, 'RTC_PCF8563']];

/** Where a chip keeps its time. `order`: the places of seconds, minutes, hours, date, day of the week, month and year. */
interface Plan {
  name: string;
  address: number;
  from: number;
  order: readonly [number, number, number, number, number, number, number];
  /** Number of Sunday in the week. */
  sunday: number;
}

class Clock extends BusLink {
  readonly plan: Plan;
  constructor(plan: Plan) {
    super(plan.name.replace('RTC_', ''), plan.address);
    this.plan = plan;
  }

  start(m: Machine, wire?: TwoWire): number {
    if (!this.begin(m, this.address, wire)) return 0;
    const right = CLASSES.find(([, name]) => name === this.plan.name)![0];
    const other = this.stranger(m, right);
    const name = other && CLASSES.find(([kind]) => other instanceof kind)?.[1];
    // Two clocks of different makers share an address, and each keeps its time in other places.
    if (name) m.world.note(`clock ${this.plan.name}`, `Devredeki saat çipi başka: programda ${this.plan.name} yerine ${name} yaz. Yoksa tarih ve saat yanlış okunur.`, `The circuit has another clock chip: write ${name} instead of ${this.plan.name} in the program. Otherwise date and time come out wrong.`);
    return 1;
  }

  now(m: Machine, make: MakeDay): unknown {
    takes(m, 40);
    const { from, order } = this.plan;
    // Without a clock on the wires every bit reads as 1.
    const bytes = this.read(m, from, 7, 255);
    const [second, minute, hour, date, , month, year] = order.map((i) => bytes[i]!) as [number, number, number, number, number, number, number];
    return make(m, 2000 + fromBcd(year), fromBcd(month & 0x1f), fromBcd(date & 0x3f), fromBcd(hour & 0x3f), fromBcd(minute & 0x7f), fromBcd(second & 0x7f));
  }

  adjust(m: Machine, d: Day): void {
    takes(m, 60);
    const { from, order, sunday } = this.plan;
    const [year, month, date, hour, minute, second] = d.parts as [number, number, number, number, number, number];
    const bytes = new Array<number>(7).fill(0);
    const values = [toBcd(second), toBcd(minute), toBcd(hour), toBcd(date), d.weekday || sunday, toBcd(month), toBcd(year % 100)];
    order.forEach((place, i) => (bytes[place] = values[i]!));
    this.send(m, from, ...bytes);
  }
}

const HOLD = 0x20;
/** Functions that all these clocks have. */
const common = (make: MakeDay): LibClass['methods'] => ({
  'bool begin()': (m: Machine, c: Clock) => c.start(m),
  'bool begin(TwoWire wire)': (m: Machine, c: Clock, wire: TwoWire) => c.start(m, wire),
  'DateTime now()': (m: Machine, c: Clock) => c.now(m, make),
});
/** Functions of the two clocks that have a bit for standing still. */
const halting: LibClass['methods'] = {
  'bool lostPower()': (m: Machine, c: Clock) => c.byte(m, c.plan.from, 255) >> 7,
  'void start()': (m: Machine, c: Clock) => void c.change(m, 0, HOLD, 0),
  'void stop()': (m: Machine, c: Clock) => void c.change(m, 0, HOLD, HOLD),
  'uint8_t isrunning()': (m: Machine, c: Clock) => Number(!(c.byte(m, 0, 255) & HOLD)),
};

const TIMER = 0x0f;

/**
 * The clocks for the header RTClib.h: DS1307 with everything it can do, PCF8523 and PCF8563.
 * `make`: how that header makes a date.
 */
export const clocksOf = (make: MakeDay): Record<string, LibClass> => ({
  RTC_DS1307: {
    make: { '()': () => new Clock({ name: 'RTC_DS1307', address: 0x68, from: 0, order: [0, 1, 2, 4, 3, 5, 6], sunday: 7 }) },
    methods: {
      ...common(make),
      'void adjust(DateTime time)': (m: Machine, c: Clock, d: Day) => c.adjust(m, d),
      // The highest bit of the seconds says that this clock stands still.
      'uint8_t isrunning()': (m: Machine, c: Clock) => Number(!(c.byte(m, 0, 255) & 0x80)),
      'int readSqwPinMode()': (m: Machine, c: Clock) => c.byte(m, 7) & 0x93,
      'void writeSqwPinMode(int mode)': (m: Machine, c: Clock, mode: number) => void c.send(m, 7, mode & 255),
      // The memory lies behind the eight places of the clock.
      'uint8_t readnvram(uint8_t address)': (m: Machine, c: Clock, at: number) => c.byte(m, 8 + at, 255),
      'void readnvram(uint8_t* to, uint8_t size, uint8_t address)': (m: Machine, c: Clock, to: Ref, size: number, at: number) => c.read(m, 8 + at, size, 255).forEach((byte, i) => (to.at[to.i + i] = byte)),
      'void writenvram(uint8_t address, uint8_t data)': (m: Machine, c: Clock, at: number, byte: number) => void c.send(m, 8 + at, byte),
      'void writenvram(uint8_t address, uint8_t* from, uint8_t size)': (m: Machine, c: Clock, at: number, from: Ref, size: number) => void c.send(m, 8 + at, ...listed(from, size)),
    },
  },
  RTC_PCF8523: {
    make: { '()': () => new Clock({ name: 'RTC_PCF8523', address: 0x68, from: 3, order: [0, 1, 2, 3, 4, 5, 6], sunday: 0 }) },
    methods: {
      ...common(make),
      ...halting,
      'void adjust(DateTime time)': (m: Machine, c: Clock, d: Day) => {
        c.adjust(m, d);
        // From now on it changes over to the coin cell when the supply goes.
        c.send(m, 2, 0);
      },
      'bool initialized()': (m: Machine, c: Clock) => Number((c.byte(m, 2, 255) & 0xe0) !== 0xe0),
      'int readSqwPinMode()': (m: Machine, c: Clock) => (c.byte(m, TIMER) >> 3) & 7,
      'void writeSqwPinMode(int mode)': (m: Machine, c: Clock, mode: number) => void c.send(m, TIMER, (mode & 7) << 3),
      'void enableSecondTimer()': (m: Machine, c: Clock) => {
        c.change(m, 0, 4, 4);
        // Short pulses, and no square wave on the same pin.
        c.change(m, TIMER, 0xb8, 0xb8);
      },
      'void disableSecondTimer()': (m: Machine, c: Clock) => void c.change(m, 0, 4, 0),
      'void enableCountdownTimer(int step, uint8_t periods)': (m: Machine, c: Clock, step: number, periods: number) => countdown(m, c, step, periods, 0),
      'void enableCountdownTimer(int step, uint8_t periods, uint8_t width)': countdown,
      'void disableCountdownTimer()': (m: Machine, c: Clock) => void c.change(m, TIMER, 1, 0),
      'void deconfigureAllTimers()': (m: Machine, c: Clock) => {
        c.change(m, 0, 4, 0);
        c.change(m, 1, 7, 0);
        c.change(m, TIMER, 0xc7, 0);
        c.send(m, 0x10, 7);
        c.send(m, 0x12, 7);
        c.send(m, 0x13, 0);
      },
      // The clock here is exact, so the setting is only kept.
      'void calibrate(int mode, int8_t offset)': (m: Machine, c: Clock, mode: number, offset: number) => void c.send(m, 0x0e, (mode & 0x80) | (offset & 0x7f)),
    },
  },
  RTC_PCF8563: {
    make: { '()': () => new Clock({ name: 'RTC_PCF8563', address: 0x51, from: 2, order: [0, 1, 2, 3, 4, 5, 6], sunday: 0 }) },
    methods: {
      ...common(make),
      ...halting,
      'void adjust(DateTime time)': (m: Machine, c: Clock, d: Day) => c.adjust(m, d),
      'int readSqwPinMode()': (m: Machine, c: Clock) => c.byte(m, 0x0d) & 0x83,
      'void writeSqwPinMode(int mode)': (m: Machine, c: Clock, mode: number) => void c.send(m, 0x0d, mode & 255),
    },
  },
});

function countdown(m: Machine, c: Clock, step: number, periods: number, width: number): void {
  c.change(m, TIMER, 1, 0);
  c.change(m, 1, 0x21, 0x01);
  c.send(m, 0x12, ((width & 7) << 4) | (step & 7));
  c.send(m, 0x13, periods);
  c.change(m, TIMER, 0x79, 0x79);
}

/** Names of the settings for the pin of each clock and for the timer of the PCF8523. */
export const CLOCK_NAMES = `enum Ds1307SqwPinMode { DS1307_OFF = 0x00, DS1307_ON = 0x80, DS1307_SquareWave1HZ = 0x10, DS1307_SquareWave4kHz = 0x11, DS1307_SquareWave8kHz = 0x12, DS1307_SquareWave32kHz = 0x13 };
enum Pcf8523SqwPinMode { PCF8523_OFF = 7, PCF8523_SquareWave1HZ = 6, PCF8523_SquareWave32HZ = 5, PCF8523_SquareWave1kHz = 4, PCF8523_SquareWave4kHz = 3, PCF8523_SquareWave8kHz = 2, PCF8523_SquareWave16kHz = 1, PCF8523_SquareWave32kHz = 0 };
enum PCF8523TimerClockFreq { PCF8523_Frequency4kHz = 0, PCF8523_Frequency64Hz = 1, PCF8523_FrequencySecond = 2, PCF8523_FrequencyMinute = 3, PCF8523_FrequencyHour = 4 };
enum PCF8523TimerIntPulse { PCF8523_LowPulse3x64Hz = 0, PCF8523_LowPulse4x64Hz = 1, PCF8523_LowPulse5x64Hz = 2, PCF8523_LowPulse6x64Hz = 3, PCF8523_LowPulse8x64Hz = 4, PCF8523_LowPulse10x64Hz = 5, PCF8523_LowPulse12x64Hz = 6, PCF8523_LowPulse14x64Hz = 7 };
enum Pcf8523OffsetMode { PCF8523_TwoHours = 0x00, PCF8523_OneMinute = 0x80 };
enum Pcf8563SqwPinMode { PCF8563_SquareWaveOFF = 0x00, PCF8563_SquareWave1Hz = 0x83, PCF8563_SquareWave32Hz = 0x82, PCF8563_SquareWave1kHz = 0x81, PCF8563_SquareWave32kHz = 0x80 };`;

const two = (n: number): string => String(n).padStart(2, '0');
/** An alarm does not look at this value. */
const NO_ALARM = 99;

/** The clock of the header Rtc_Pcf8563.h. It fetches everything at once and then hands out the pieces. */
class OldClock extends BusLink {
  time = { second: 0, minute: 0, hour: 0, day: 0, weekday: 0, month: 0, year: 0, century: 0, low: 0 };
  /** Both places for the settings, and the alarm. */
  states = [0, 0];
  ring = [NO_ALARM, NO_ALARM, NO_ALARM, NO_ALARM];
  timer = [0, 0];

  constructor() {
    super('PCF8563', 0x51);
    // This library has no first step of its own.
    this.begun = true;
  }
  /** It starts the wires itself. */
  private ready(m: Machine): void {
    const wires = this.wires(m);
    if (!wires.of(m).begun) wires.begin(m);
  }
  put(m: Machine, at: number, ...bytes: number[]): void {
    this.ready(m);
    this.send(m, at, ...bytes);
  }

  fetch(m: Machine): void {
    this.ready(m);
    const all = this.read(m, 0, 16, 255);
    const at = (i: number, mask: number) => fromBcd(all[i]! & mask);
    this.states = all.slice(0, 2);
    this.time = { second: at(2, 0x7f), minute: at(3, 0x7f), hour: at(4, 0x3f), day: at(5, 0x3f), weekday: all[6]! & 7, month: at(7, 0x1f), year: at(8, 255), century: all[7]! >> 7, low: all[2]! >> 7 };
    this.ring = [0x7f, 0x3f, 0x3f, 0x07].map((mask, i) => (all[9 + i]! & 0x80 ? NO_ALARM : at(9 + i, mask)));
    this.timer = all.slice(14, 16);
  }

  setTime(m: Machine, hour: number, minute: number, second: number): void {
    this.put(m, 2, toBcd(second), toBcd(minute), toBcd(hour));
  }
  setDate(m: Machine, day: number, weekday: number, month: number, century: number, year: number): void {
    this.put(m, 5, toBcd(day), weekday & 7, toBcd(month) | (century ? 0x80 : 0), toBcd(year));
  }
  status(m: Machine, keep: number, bits: number): void {
    this.fetch(m);
    // Writing a 1 to a flag leaves it as it is.
    this.put(m, 1, (this.states[1]! & keep) | bits);
  }
}

const piece = (name: keyof OldClock['time']) => (m: Machine, c: OldClock): number => (takes(m, 2), c.time[name]);
const TIME_FORMS = { RTCC_TIME_HMS: 1, RTCC_TIME_HM: 2 };
const DATE_FORMS = { RTCC_DATE_WORLD: 1, RTCC_DATE_ASIA: 2, RTCC_DATE_US: 4 };

/** Belongs to the header Rtc_Pcf8563.h. */
export const OLD_PCF8563: Library = {
  classes: {
    Rtc_Pcf8563: {
      make: { '()': () => new OldClock() },
      methods: {
        'void initClock()': (m: Machine, c: OldClock) => {
          c.put(m, 0, 0, 0, 0, 0, 0, 1, 1, 1, 0, 0x80, 0x80, 0x80, 0x80, 0, 0);
        },
        'void zeroClock()': (m: Machine, c: OldClock) => {
          c.put(m, 0, 0, 0, 0, 0, 0, 1, 1, 1, 0, 0x80, 0x80, 0x80, 0x80, 0, 0);
        },
        'void clearStatus()': (m: Machine, c: OldClock) => c.put(m, 0, 0, 0),
        'uint8_t readStatus2()': (m: Machine, c: OldClock) => (c.fetch(m), c.states[1]!),
        'void clearVoltLow()': (m: Machine, c: OldClock) => (c.fetch(m), c.put(m, 2, toBcd(c.time.second))),
        'void setTime(uint8_t hour, uint8_t minute, uint8_t second)': (m: Machine, c: OldClock, hour: number, minute: number, second: number) => c.setTime(m, hour, minute, second),
        'void setDate(uint8_t day, uint8_t weekday, uint8_t month, bool century, uint8_t year)': (m: Machine, c: OldClock, day: number, weekday: number, month: number, century: number, year: number) => c.setDate(m, day, weekday, month, century, year),
        'void setDateTime(uint8_t day, uint8_t weekday, uint8_t month, bool century, uint8_t year, uint8_t hour, uint8_t minute, uint8_t second)': (m: Machine, c: OldClock, ...v: number[]) => {
          c.setTime(m, v[5]!, v[6]!, v[7]!);
          c.setDate(m, v[0]!, v[1]!, v[2]!, v[3]!, v[4]!);
        },
        ...Object.fromEntries(['getDateTime', 'getDate', 'getTime', 'getAlarm'].map((name) => [`void ${name}()`, (m: Machine, c: OldClock) => c.fetch(m)])),
        'uint8_t getSecond()': piece('second'),
        'uint8_t getMinute()': piece('minute'),
        'uint8_t getHour()': piece('hour'),
        'uint8_t getDay()': piece('day'),
        'uint8_t getWeekday()': piece('weekday'),
        'uint8_t getMonth()': piece('month'),
        'uint8_t getYear()': piece('year'),
        'bool getCentury()': piece('century'),
        'bool getVoltLow()': piece('low'),
        'uint8_t getStatus1()': (_m: Machine, c: OldClock) => c.states[0]!,
        'uint8_t getStatus2()': (_m: Machine, c: OldClock) => c.states[1]!,
        'const char* formatTime(uint8_t style = 1)': (m: Machine, c: OldClock, style: number) => {
          c.fetch(m);
          takes(m, 30);
          const { hour, minute, second } = c.time;
          return chars(style === TIME_FORMS.RTCC_TIME_HM ? `${two(hour)}:${two(minute)}` : `${two(hour)}:${two(minute)}:${two(second)}`);
        },
        'const char* formatDate(uint8_t style = 4)': (m: Machine, c: OldClock, style: number) => {
          c.fetch(m);
          takes(m, 40);
          const { day, month, century } = c.time;
          const year = `${century ? 19 : 20}${two(c.time.year)}`;
          return chars(style === DATE_FORMS.RTCC_DATE_ASIA ? `${year}-${two(month)}-${two(day)}` : style === DATE_FORMS.RTCC_DATE_WORLD ? `${two(day)}-${two(month)}-${year}` : `${two(month)}/${two(day)}/${year}`);
        },
        'void setAlarm(uint8_t minute, uint8_t hour, uint8_t day, uint8_t weekday)': (m: Machine, c: OldClock, ...v: number[]) => {
          const most = [59, 23, 31, 6];
          c.put(m, 9, ...v.map((value, i) => (value === NO_ALARM ? 0x80 : toBcd(Math.min(value, most[i]!)))));
          c.status(m, 0x17, 0x02);
        },
        'void enableAlarm()': (m: Machine, c: OldClock) => c.status(m, 0x17, 0x02),
        'void clearAlarm()': (m: Machine, c: OldClock) => c.status(m, 0x15, 0),
        'void resetAlarm()': (m: Machine, c: OldClock) => c.status(m, 0x17, 0),
        'bool alarmEnabled()': (m: Machine, c: OldClock) => (c.fetch(m), (c.states[1]! >> 1) & 1),
        'bool alarmActive()': (m: Machine, c: OldClock) => (c.fetch(m), (c.states[1]! >> 3) & 1),
        ...Object.fromEntries(['Minute', 'Hour', 'Day', 'Weekday'].map((name, i) => [`uint8_t getAlarm${name}()`, (_m: Machine, c: OldClock) => c.ring[i]!])),
        'void setTimer(uint8_t value, uint8_t frequency, bool pulsed)': (m: Machine, c: OldClock, value: number, frequency: number, pulsed: number) => {
          c.put(m, 0x0e, 0x80 | (frequency & 3), value);
          c.status(m, 0x0b, (pulsed ? 0x10 : 0) | 0x01);
        },
        'void enableTimer()': (m: Machine, c: OldClock) => c.status(m, 0x1a, 0x01),
        'void clearTimer()': (m: Machine, c: OldClock) => (c.status(m, 0x1a, 0), c.put(m, 0x0e, 0x03)),
        'void resetTimer()': (m: Machine, c: OldClock) => c.status(m, 0x1b, 0),
        'bool timerEnabled()': (m: Machine, c: OldClock) => (c.fetch(m), Number((c.states[1]! & 1) !== 0 && (c.timer[0]! & 0x80) !== 0)),
        'bool timerActive()': (m: Machine, c: OldClock) => (c.fetch(m), (c.states[1]! >> 2) & 1),
        'uint8_t getTimerControl()': (_m: Machine, c: OldClock) => c.timer[0]!,
        'uint8_t getTimerValue()': (_m: Machine, c: OldClock) => c.timer[1]!,
        'void setSquareWave(uint8_t frequency)': (m: Machine, c: OldClock, frequency: number) => c.put(m, 0x0d, frequency),
        'void clearSquareWave()': (m: Machine, c: OldClock) => c.put(m, 0x0d, 0),
        'unsigned long getTimestamp()': (m: Machine, c: OldClock) => {
          c.fetch(m);
          const { day, month, year, century, hour, minute, second } = c.time;
          return Date.UTC((century ? 1900 : 2000) + year, month - 1, day, hour, minute, second) / 1000;
        },
      },
    },
  },
  constants: { ...TIME_FORMS, ...DATE_FORMS, RTCC_NO_ALARM: NO_ALARM, TMR_4096HZ: 0, TMR_64Hz: 1, TMR_1Hz: 2, TMR_1MIN: 3, SQW_DISABLE: 0, SQW_32KHZ: 0x80, SQW_1024HZ: 0x81, SQW_32HZ: 0x82, SQW_1HZ: 0x83 },
  needs: ['Wire.h'],
};
