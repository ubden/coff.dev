import type { LibClass } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import type { Wires } from './m5-inner.ts';
import { TIME } from './net-time.ts';

// M5.Rtc: a BM8563 or PCF8563, which keeps the time while the board is off. All numbers in it have four bits for each digit.

const ADDRESS = 0x51;
const digits = (n: number): number => (Math.trunc(n / 10) << 4) | (n % 10);
const number = (byte: number): number => (byte >> 4) * 10 + (byte & 15);

/** Hours, minutes, seconds. */
export type Time = [number, number, number];
/** Year, month, day, day of the week from Sunday = 0. */
export type Day = [number, number, number, number];

export class Rtc {
  wires: Wires | undefined;
  /** Set when the chip answers. */
  on = false;

  begin(m: Machine, wires = this.wires): number {
    this.wires = wires;
    // It stops what may be left of a test, as the library does.
    this.on = !!wires?.pins && wires.tell(m, ADDRESS, []) && wires.tell(m, ADDRESS, [0x00, 0x00, 0x00]) && wires.tell(m, ADDRESS, [0x0e, 0x03]);
    return Number(this.on);
  }
  private there(m: Machine): boolean {
    if (!this.on) m.world.note('m5 rtc', 'Bu kartın içinde saat çipi yok, bu yüzden M5.Rtc saat vermez. StickC Plus2 içinde bir tane vardır; başka kartlara Unit RTC takılır ve cfg.external_rtc = true; yazılır.', 'There is no clock chip inside of this board, so M5.Rtc gives no time. The StickC Plus2 has one; on other boards plug in a Unit RTC and write cfg.external_rtc = true;');
    return this.on;
  }

  read(m: Machine, register: number, count: number): number[] | undefined {
    return this.there(m) ? this.wires!.fetch(m, ADDRESS, register, count) : undefined;
  }
  write(m: Machine, register: number, ...bytes: number[]): number {
    return Number(this.there(m) && this.wires!.tell(m, ADDRESS, [register, ...bytes]));
  }

  now(m: Machine): { day: Day; time: Time } | undefined {
    const b = this.read(m, 0x02, 7);
    if (!b) return undefined;
    const [second, minute, hour, date, week, month, year] = b as [number, number, number, number, number, number, number];
    return { time: [number(hour & 0x3f), number(minute & 0x7f), number(second & 0x7f)], day: [(month & 0x80 ? 1900 : 2000) + number(year), number(month & 0x1f), number(date & 0x3f), week & 7] };
  }

  set(m: Machine, day: Day | undefined, time: Time | undefined): number {
    const between = (n: number, least: number, most: number): boolean => n >= least && n <= most;
    if (!day && !time) return 0;
    if (time && !(between(time[0], 0, 23) && between(time[1], 0, 59) && between(time[2], 0, 59))) return this.wrong(m);
    if (day && !(between(day[0], 1900, 2099) && between(day[1], 1, 12) && between(day[2], 1, 31))) return this.wrong(m);
    if (time && !this.write(m, 0x02, digits(time[2]), digits(time[1]), digits(time[0]))) return 0;
    if (!day) return 1;
    const [year, month, date] = day;
    const week = between(day[3], 0, 6) ? day[3] : new Date(Date.UTC(year, month - 1, date)).getUTCDay();
    return this.write(m, 0x05, digits(date), week, digits(month) | (year < 2000 ? 0x80 : 0), digits(year % 100));
  }
  private wrong(m: Machine): number {
    m.world.note('m5 rtc value', 'Saat ayarlanmadı: verilen tarihte ya da saatte olamayacak bir sayı var.', 'The clock was not set: the date or the time has a number that cannot be.');
    return 0;
  }

  /** The timer of the chip counts seconds up to 255, above 270 whole minutes. Gives the milliseconds that it really takes. */
  timer(m: Machine, ms: number): number | undefined {
    const control = this.read(m, 0x01, 1)?.[0];
    if (control === undefined) return undefined;
    if (ms <= 0) return this.write(m, 0x01, control & ~0x05) && this.write(m, 0x0e, 0x03) ? 0 : undefined;
    const minutes = ms >= 270_000;
    const count = Math.max(1, Math.min(255, Math.round(ms / (minutes ? 60_000 : 1000))));
    this.write(m, 0x0e, minutes ? 0x83 : 0x82);
    this.write(m, 0x0f, count);
    return this.write(m, 0x01, (control | 0x01) & ~0x04) ? count * (minutes ? 60_000 : 1000) : undefined;
  }

  /** Minutes, hours, day and day of the week. A number below 0 stands for any. */
  alarm(m: Machine, day: Day | undefined, time: Time | undefined): number {
    const parts = [time?.[1] ?? -1, time?.[0] ?? -1, day?.[2] ?? -1, day?.[3] ?? -1];
    const any = parts.every((n) => n < 0);
    const control = this.read(m, 0x01, 1)?.[0];
    if (control === undefined || !this.write(m, 0x09, ...parts.map((n) => (n < 0 ? 0x80 : digits(n))))) return 0;
    return this.write(m, 0x01, any ? control & ~0x0a : (control | 0x02) & ~0x08);
  }

  rang(m: Machine): number {
    return Number(((this.read(m, 0x01, 1)?.[0] ?? 0) & 0x0c) !== 0);
  }
  quiet(m: Machine): number {
    const control = this.read(m, 0x01, 1)?.[0];
    return control === undefined ? 0 : this.write(m, 0x01, control & ~0x0c);
  }
  /** The timer and the alarm stop as well. */
  silent(m: Machine): number {
    return Number(this.alarm(m, undefined, undefined) && this.timer(m, 0) !== undefined && this.quiet(m));
  }
}

const at = <T>(r: unknown): T | undefined => (r instanceof Ref ? (r.at[r.i] as T) : undefined);
/** Puts new numbers into a struct of the program. */
const put = (r: Ref, values: unknown[]): void => void (r.at[r.i] = values);
/** From `struct tm`, which counts years from 1900 and months from 0. */
const parts = (tm: number[]): [Day, Time] => [[tm[5]! + 1900, tm[4]! + 1, tm[3]!, tm[6]!], [tm[2]!, tm[1]!, tm[0]!]];
const NO_DAY: Day = [-1, -1, -1, -1];
const NO_TIME: Time = [-1, -1, -1];

export const RTC: LibClass = {
  make: { '()': () => new Rtc() },
  methods: {
    'bool begin()': (m: Machine, c: Rtc) => c.begin(m),
    'bool init()': (m: Machine, c: Rtc) => c.begin(m),
    'bool isEnabled()': (_m: Machine, c: Rtc) => Number(c.on),
    'rtc_datetime_t getDateTime()': (m: Machine, c: Rtc, now = c.now(m)) => [now?.day ?? NO_DAY, now?.time ?? NO_TIME],
    'rtc_date_t getDate()': (m: Machine, c: Rtc) => c.now(m)?.day ?? NO_DAY,
    'rtc_time_t getTime()': (m: Machine, c: Rtc) => c.now(m)?.time ?? NO_TIME,
    'bool getDateTime(rtc_datetime_t* to)': (m: Machine, c: Rtc, r: Ref, now = c.now(m)) => (now && put(r, [now.day, now.time]), Number(!!now)),
    'bool getDateTime(rtc_date_t* date, rtc_time_t* time)': (m: Machine, c: Rtc, d: unknown, t: unknown) => {
      const now = c.now(m);
      if (now && d instanceof Ref) put(d, now.day);
      if (now && t instanceof Ref) put(t, now.time);
      return Number(!!now);
    },
    'bool getDate(rtc_date_t* to)': (m: Machine, c: Rtc, r: Ref, now = c.now(m)) => (now && put(r, now.day), Number(!!now)),
    'bool getTime(rtc_time_t* to)': (m: Machine, c: Rtc, r: Ref, now = c.now(m)) => (now && put(r, now.time), Number(!!now)),
    'bool setDateTime(rtc_datetime_t to)': (m: Machine, c: Rtc, [day, time]: [Day, Time]) => c.set(m, day, time),
    'bool setDateTime(rtc_datetime_t* to)': (m: Machine, c: Rtc, r: Ref) => c.set(m, at<[Day, Time]>(r)?.[0], at<[Day, Time]>(r)?.[1]),
    'bool setDateTime(rtc_date_t* date, rtc_time_t* time)': (m: Machine, c: Rtc, d: unknown, t: unknown) => c.set(m, at(d), at(t)),
    'bool setDateTime(tm* to)': (m: Machine, c: Rtc, r: Ref) => (r instanceof Ref ? c.set(m, ...parts(at<number[]>(r)!)) : 0),
    'bool setDate(rtc_date_t to)': (m: Machine, c: Rtc, day: Day) => c.set(m, day, undefined),
    'bool setDate(rtc_date_t* to)': (m: Machine, c: Rtc, r: Ref) => c.set(m, at(r), undefined),
    'bool setTime(rtc_time_t to)': (m: Machine, c: Rtc, time: Time) => c.set(m, undefined, time),
    'bool setTime(rtc_time_t* to)': (m: Machine, c: Rtc, r: Ref) => c.set(m, undefined, at(r)),
    // The chip says that its battery was empty, so that the time cannot be right.
    'bool getVoltLow()': (m: Machine, c: Rtc) => Number(((c.read(m, 0x02, 1)?.[0] ?? 0) & 0x80) !== 0),
    'bool setTimerIRQ(uint32_t ms)': (m: Machine, c: Rtc, ms: number) => Number(c.timer(m, ms) !== undefined),
    'bool setTimerIRQ(uint32_t ms, uint32_t* real)': (m: Machine, c: Rtc, ms: number, r: Ref) => {
      const real = c.timer(m, ms);
      if (real !== undefined && r instanceof Ref) r.at[r.i] = real;
      return Number(real !== undefined);
    },
    'bool hasTimerIRQ()': (_m: Machine, c: Rtc) => Number(c.on),
    'bool setAlarmIRQ(rtc_time_t time)': (m: Machine, c: Rtc, time: Time) => c.alarm(m, undefined, time),
    'bool setAlarmIRQ(rtc_date_t date, rtc_time_t time)': (m: Machine, c: Rtc, day: Day, time: Time) => c.alarm(m, day, time),
    'bool setAlarmIRQ(rtc_date_t* date, rtc_time_t* time)': (m: Machine, c: Rtc, d: unknown, t: unknown) => c.alarm(m, at(d), at(t)),
    'bool setAlarmIRQ(tm* to)': (m: Machine, c: Rtc, r: Ref) => (r instanceof Ref ? c.alarm(m, ...parts(at<number[]>(r)!)) : 0),
    'bool setAlarmIRQ(int seconds)': (m: Machine) => m.stop('setAlarmIRQ(saniye) kütüphaneden kaldırıldı. Onun yerine M5.Rtc.setTimerIRQ(milisaniye); yaz.', 'setAlarmIRQ(seconds) was removed from the library. Write M5.Rtc.setTimerIRQ(milliseconds); instead.'),
    // The clock counts as the one of Greenwich, as with the library.
    'void setSystemTimeFromRtc(void* zone = 0)': (m: Machine, c: Rtc) => {
      const now = c.now(m);
      if (!now) return;
      const [[year, month, date], [hour, minute, second]] = [now.day, now.time];
      (TIME.functions!['int settimeofday(const timeval* from, void* zone)'] as (m: Machine, from: Ref) => number)(m, new Ref([[Date.UTC(year, month - 1, date, hour, minute, second) / 1000, 0]], 0));
    },
    'bool getIRQstatus()': (m: Machine, c: Rtc) => c.rang(m),
    'bool clearIRQ()': (m: Machine, c: Rtc) => c.quiet(m),
    'bool disableIRQ()': (m: Machine, c: Rtc) => c.silent(m),
  },
};
export const CLOCK_CODE = `struct rtc_time_t {
  int8_t hours; int8_t minutes; int8_t seconds;
  rtc_time_t(int8_t h = -1, int8_t m = -1, int8_t s = -1) : hours(h), minutes(m), seconds(s) {}
  bool isValid() { return hours >= 0 && hours < 24 && minutes >= 0 && minutes < 60 && seconds >= 0 && seconds < 60; }
};
struct rtc_date_t {
  int16_t year; int8_t month; int8_t date; int8_t weekDay;
  rtc_date_t(int16_t y = 2000, int8_t m = 1, int8_t d = -1, int8_t w = -1) : year(y), month(m), date(d), weekDay(w) {}
  bool isValid() { return month >= 1 && month <= 12 && date >= 1 && date <= 31; }
};
struct rtc_datetime_t {
  rtc_date_t date; rtc_time_t time;
  rtc_datetime_t() {}
  rtc_datetime_t(rtc_date_t d, rtc_time_t t) : date(d), time(t) {}
  rtc_datetime_t(tm &t) : date(t.tm_year + 1900, t.tm_mon + 1, t.tm_mday, t.tm_wday), time(t.tm_hour, t.tm_min, t.tm_sec) {}
  tm get_tm() { tm t; t.tm_sec = time.seconds; t.tm_min = time.minutes; t.tm_hour = time.hours; t.tm_mday = date.date; t.tm_mon = date.month - 1; t.tm_year = date.year - 1900; t.tm_wday = date.weekDay; t.tm_yday = 0; t.tm_isdst = 0; return t; }
  void set_tm(tm &t) { *this = rtc_datetime_t(t); }
  bool isValid() { return date.isValid() && time.isValid(); }
};`;
