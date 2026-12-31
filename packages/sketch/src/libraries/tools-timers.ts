import { memory, pulse, takes } from '../core.ts';
import type { Library } from '../library.ts';
import { FnRef, type Machine } from '../machine.ts';
import { background, forget } from './tools-help.ts';

/** A timer inside the board that calls a function again and again while the program does something else. */
class Beat {
  us = 1_000_000;
  run: unknown;
  place: number | undefined;

  start(m: Machine): void {
    this.stop(m);
    if (!(this.run instanceof FnRef)) return;
    const { run, us } = this;
    let due = m.time + us;
    this.place = background(m, () => {
      if (m.time < due) return;
      due = Math.max(due + us, m.time);
      m.call(run);
    });
  }
  stop(m: Machine): void {
    forget(m, this.place);
    this.place = undefined;
  }
}

/** One of each kind for every run of a program. */
const beats = (): ((m: Machine) => Beat & { duty: Map<number, number> }) => {
  const all = new WeakMap<Machine, Beat & { duty: Map<number, number> }>();
  return (m) => all.get(m) ?? (all.set(m, Object.assign(new Beat(), { duty: new Map<number, number>() })), all.get(m)!);
};
const one = beats();
const two = beats();

/** Pins that hang on the first timer. */
const PWM_PINS: Partial<Record<string, readonly number[]>> = { atmega328p: [9, 10], atmega2560: [11, 12, 13], atmega32u4: [9, 10, 11] };

const every = (m: Machine, us: number): void => {
  const beat = one(m);
  beat.us = Math.max(1, us);
  if (beat.place !== undefined) beat.start(m);
  for (const [pin, duty] of beat.duty) pulse(m, pin, duty / 1024, 1e6 / beat.us);
};
const wave = (m: Machine, pin: number, duty: number, us: number): void => {
  takes(m, 10);
  const pins = PWM_PINS[m.world.chip.model];
  if (pins && !pins.includes(pin)) return m.world.note(`timer1 ${pin}`, `Timer1 yalnız şu pinlerde PWM yapabilir: ${pins.join(', ')}. ${pin} numaralı pinde bir şey değişmez.`, `Timer1 can only do PWM on these pins: ${pins.join(', ')}. Nothing changes on pin ${pin}.`);
  one(m).duty.set(pin, Math.max(0, Math.min(1024, duty)));
  if (us > 0) every(m, us);
  else pulse(m, pin, duty / 1024, 1e6 / one(m).us);
};

/** TimerOne: a function that runs at a fixed time, and PWM with a frequency of one's own choice. */
export const TIMER_ONE: Library = {
  classes: {
    TimerOne: {
      make: { '()': () => ({}) },
      methods: {
        'void initialize(unsigned long us = 1000000)': (m: Machine, _: object, us: number) => {
          takes(m, 6);
          // From here on analogWrite cannot use these pins as before.
          for (const n of PWM_PINS[m.world.chip.model] ?? []) memory(m).taken.set(n, 'TimerOne');
          every(m, us);
        },
        'void setPeriod(unsigned long us)': (m: Machine, _: object, us: number) => every(m, us),
        'void attachInterrupt(function run)': (m: Machine, _: object, run: unknown) => (Object.assign(one(m), { run }), one(m).start(m)),
        'void attachInterrupt(function run, unsigned long us)': (m: Machine, _: object, run: unknown, us: number) => (Object.assign(one(m), { run }), every(m, us), one(m).start(m)),
        'void detachInterrupt()': (m: Machine) => ((one(m).run = undefined), one(m).stop(m)),
        'void start()': (m: Machine) => one(m).start(m),
        'void restart()': (m: Machine) => one(m).start(m),
        'void resume()': (m: Machine) => one(m).start(m),
        'void stop()': (m: Machine) => one(m).stop(m),
        'void pwm(uint8_t pin, unsigned int duty)': (m: Machine, _: object, pin: number, duty: number) => wave(m, pin, duty, 0),
        'void pwm(uint8_t pin, unsigned int duty, unsigned long us)': (m: Machine, _: object, pin: number, duty: number, us: number) => wave(m, pin, duty, us),
        'void setPwmDuty(uint8_t pin, unsigned int duty)': (m: Machine, _: object, pin: number, duty: number) => wave(m, pin, duty, 0),
        'void disablePwm(uint8_t pin)': (m: Machine, _: object, pin: number) => void (one(m).duty.delete(pin) && pulse(m, pin, 0)),
      },
    },
  },
  objects: { Timer1: ['TimerOne', () => ({})] },
};

/** MsTimer2: the same for whole milliseconds. */
export const MS_TIMER: Library = {
  functions: {
    'void MsTimer2_set(unsigned long ms, function run)': (m: Machine, ms: number, run: unknown) => void Object.assign(two(m), { us: Math.max(1, ms) * 1000, run }),
    'void MsTimer2_start()': (m: Machine) => two(m).start(m),
    'void MsTimer2_stop()': (m: Machine) => two(m).stop(m),
  },
  code: `
class MsTimer2 {
 public:
  static void set(unsigned long ms, void (*run)()) { MsTimer2_set(ms, run); }
  static void start() { MsTimer2_start(); }
  static void stop() { MsTimer2_stop(); }
};`,
};

const DAY = 86_400;
/** Seconds since 1970 when the program began. Until somebody sets the time it is midnight of that first day. */
const clocks = new WeakMap<Machine, { at: number; set: boolean }>();
const clock = (m: Machine) => clocks.get(m) ?? (clocks.set(m, { at: 0, set: false }), clocks.get(m)!);
const seconds = (m: Machine): number => (takes(m, 20), Math.floor(clock(m).at + m.time / 1e6) >>> 0);
const setClock = (m: Machine, to: number): void => void clocks.set(m, { at: to - Math.floor(m.time / 1e6), set: true });
const parts = (t: number): Record<string, number> => {
  const d = new Date(t * 1000);
  const hour = d.getUTCHours();
  return { hour, hourFormat12: hour % 12 || 12, isAM: Number(hour < 12), isPM: Number(hour >= 12), minute: d.getUTCMinutes(), second: d.getUTCSeconds(), day: d.getUTCDate(), weekday: d.getUTCDay() + 1, month: d.getUTCMonth() + 1, year: d.getUTCFullYear() };
};
const DAYS = ['Err', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const name = (list: string[], from = 0, to?: number) => (_m: Machine, i: number) => (list[i] ?? '').slice(from, to);

/** TimeLib: the time of day, counted by the board itself. */
export const TIME_LIB: Library = {
  functions: {
    ...Object.fromEntries(Object.keys(parts(0)).flatMap((what) => [
      [`int ${what}()`, (m: Machine) => parts(seconds(m))[what]!],
      [`int ${what}(time_t t)`, (m: Machine, t: number) => (takes(m, 60), parts(t)[what]!)],
    ])),
    'time_t now()': seconds,
    'void setTime(time_t t)': setClock,
    'void setTime(int hour, int minute, int second, int day, int month, int year)': (m: Machine, h: number, min: number, s: number, d: number, mon: number, y: number) =>
      setClock(m, Date.UTC(y < 100 ? 2000 + y : y, mon - 1, d, h, min, s) / 1000),
    'void adjustTime(long seconds)': (m: Machine, by: number) => void (clock(m).at += by),
    'int timeStatus()': (m: Machine) => (clock(m).set ? 2 : 0),
    'text dayStr(uint8_t day)': name(DAYS),
    'text dayShortStr(uint8_t day)': name(DAYS, 0, 3),
    'text monthStr(uint8_t month)': name(MONTHS),
    'text monthShortStr(uint8_t month)': name(MONTHS, 0, 3),
    'time_t TimeLib_make(int year, int month, int day, int hour, int minute, int second)': (_m: Machine, y: number, mon: number, d: number, h: number, min: number, s: number) => Date.UTC(1970 + y, mon - 1, d, h, min, s) / 1000,
  },
  constants: { timeNotSet: 0, timeNeedsSync: 1, timeSet: 2, SECS_PER_MIN: ['unsigned long', 60], SECS_PER_HOUR: ['unsigned long', 3600], SECS_PER_DAY: ['unsigned long', DAY], dowSunday: 1, dowMonday: 2, dowTuesday: 3, dowWednesday: 4, dowThursday: 5, dowFriday: 6, dowSaturday: 7 },
  code: `
struct tmElements_t { uint8_t Second; uint8_t Minute; uint8_t Hour; uint8_t Wday; uint8_t Day; uint8_t Month; uint8_t Year; };
time_t makeTime(const tmElements_t &t) { return TimeLib_make(t.Year, t.Month, t.Day, t.Hour, t.Minute, t.Second); }
void breakTime(time_t time, tmElements_t &t) {
  t.Second = second(time); t.Minute = minute(time); t.Hour = hour(time);
  t.Wday = weekday(time); t.Day = day(time); t.Month = month(time); t.Year = year(time) - 1970;
}`,
};

/** Ultrasonic: distance sensors with four pins or with three. The numbers are microseconds for each unit. */
export const ULTRASONIC: Library = {
  constants: { CM: 28, INC: 71 },
  code: `
class Ultrasonic {
  uint8_t out; uint8_t in; unsigned long most;
 public:
  Ultrasonic(uint8_t pin) : out(pin), in(pin), most(20000) { pinMode(pin, OUTPUT); }
  Ultrasonic(uint8_t trigger, uint8_t echo, unsigned long timeout = 20000) : out(trigger), in(echo), most(timeout) { pinMode(out, OUTPUT); pinMode(in, INPUT); }
  unsigned long heard(unsigned long wait) {
    if (out == in) pinMode(out, OUTPUT);
    digitalWrite(out, LOW); delayMicroseconds(2);
    digitalWrite(out, HIGH); delayMicroseconds(10);
    digitalWrite(out, LOW);
    if (out == in) pinMode(in, INPUT);
    return pulseIn(in, HIGH, wait);
  }
  unsigned int read(uint8_t unit = CM) { return heard(most) / unit / 2; }
  // The library of Seeed has the same name and class, for a sensor with one signal pin.
  long MeasureInCentimeters(unsigned long timeout = 1000000) { return heard(timeout) / 29 / 2; }
  long MeasureInMillimeters(unsigned long timeout = 1000000) { return heard(timeout) * 5 / 29; }
  long MeasureInInches(unsigned long timeout = 1000000) { return heard(timeout) / 74 / 2; }
  unsigned int distanceRead(uint8_t unit = CM) { return read(unit); }
  void setTimeout(unsigned long us) { most = us; }
  void setMaxDistance(unsigned long cm) { most = cm * CM * 2; }
};`,
};

/** HCSR04: a decimal number of centimetres, below zero when nothing comes back. */
export const HCSR04: Library = {
  code: `
class UltraSonicDistanceSensor {
  uint8_t out; uint8_t in; unsigned int most; unsigned long timeout;
 public:
  UltraSonicDistanceSensor(uint8_t trigger, uint8_t echo, unsigned int maxCm = 400, unsigned long maxUs = 0) : out(trigger), in(echo), most(maxCm), timeout(maxUs) { pinMode(out, OUTPUT); pinMode(in, INPUT); }
  float measureDistanceCm() { return measureDistanceCm(19.307); }
  float measureDistanceCm(float celsius) {
    float speed = 0.03313 + 0.0000606 * celsius;
    unsigned long wait = most * 2 / speed + 1500;
    if (timeout > 0 && timeout < wait) wait = timeout;
    digitalWrite(out, LOW); delayMicroseconds(2);
    digitalWrite(out, HIGH); delayMicroseconds(10);
    digitalWrite(out, LOW);
    float cm = pulseIn(in, HIGH, wait) / 2.0 * speed;
    return cm == 0 || cm > most ? -1.0 : cm;
  }
};`,
};
