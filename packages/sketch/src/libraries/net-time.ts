import { putChars } from '../core.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine, type World } from '../machine.ts';
import { askedFor, bornOf, wokenBy } from '../sleep.ts';
import { STRING } from '../types.ts';
import { chars, clock, hostOf, poll, until } from './net-base.ts';
import { wayOut } from './net-why.ts';

/** Seconds that a time server needs for its answer. */
const ANSWER = 0.05;

/** When the clock moves by an hour: week 5 means the last one of the month. */
interface Turn {
  month: number;
  week: number;
  day: number;
  /** Seconds after midnight. */
  at: number;
}
interface Zone {
  /** Seconds that the clock is ahead of Greenwich. */
  offset: number;
  name: string;
  summer?: { offset: number; name: string; from: Turn; to: Turn };
}
interface Clock {
  zone: Zone;
  /** The time since 1970 minus the time of the circuit. Undefined: nobody has told the board what time it is. */
  ahead: number | undefined;
  asked: boolean;
  server: string;
  /** adjtime(…): the seconds that are still to be made good, and since when. */
  slew?: { from: number; rest: number };
}
const clocks = new WeakMap<Machine, Clock>();
/** The clock goes on while the chip sleeps, and when the program starts the board again. */
const nights = new WeakMap<World, { ahead: number; born: number }>();
/** What the last program on this chip knew of the time. After the button or the plug nobody knows anything. */
const carried = (m: Machine): number | undefined => {
  const night = nights.get(m.world);
  return (wokenBy(m) || askedFor(m)) && night?.born === bornOf(m) ? night.ahead : undefined;
};
const clockIn = (m: Machine): Clock => {
  let c = clocks.get(m);
  if (!c) clocks.set(m, (c = { zone: { offset: 0, name: 'GMT' }, ahead: carried(m), asked: false, server: '' }));
  return c;
};

/** Sets the clock of the board: seconds since 1970. */
export function setClock(m: Machine, seconds: number): void {
  const ahead = seconds - clock(m);
  clockIn(m).ahead = ahead;
  delete clockIn(m).slew;
  nights.set(m.world, { ahead, born: bornOf(m) });
}

/** A clock that is set slowly gains or loses 1/64 second with each second. */
const SLOWLY = 1 / 64;
/** What adjtime(…) has done so far. Gives the seconds that are left. */
function slewed(m: Machine): number {
  const c = clockIn(m);
  if (!c.slew) return 0;
  const { from, rest } = c.slew;
  const step = Math.min(Math.abs(rest), (clock(m) - from) * SLOWLY) * Math.sign(rest);
  c.ahead = (c.ahead ?? 0) + step;
  nights.set(m.world, { ahead: c.ahead, born: bornOf(m) });
  c.slew = { from: clock(m), rest: rest - step };
  if (Math.abs(c.slew.rest) < 1e-6) delete c.slew;
  return c.slew?.rest ?? 0;
}
/** Sets the clock bit by bit, so that no moment comes twice and none is left out. False: that is too far. */
export function slewClock(m: Machine, seconds: number): boolean {
  if (Math.abs(Math.trunc(seconds)) > 2146) return false;
  slewed(m);
  const c = clockIn(m);
  c.ahead ??= -bornOf(m);
  c.slew = { from: clock(m), rest: seconds };
  return true;
}
export const clockLeft = (m: Machine): number => slewed(m);

/** Whether a time server can be reached: over the network at home, not over one that a board has opened. */
export function timeServer(m: Machine, server = clockIn(m).server): boolean {
  const { net } = m.world;
  net.tend(clock(m));
  const { link } = hostOf(m);
  if (!link || !wayOut(m.world, hostOf(m), 'time', server || 'pool.ntp.org')) return false;
  m.world.note('time from', 'Saat burada internetten değil, bilgisayarının saatinden gelir. Gerçek kartta internetteki bir saat sunucusundan gelir.', 'The time here comes from the clock of your computer, not from the internet. On a real board it comes from a time server on the internet.');
  return true;
}

/** Seconds since 1970, as the board has them. Without a time server it counts from its start. */
export function clockNow(m: Machine): number {
  const c = clockIn(m);
  const { link } = hostOf(m);
  // The board asks by itself again and again until it is in a network.
  if (c.ahead === undefined && c.asked && link && clock(m) >= link.since + ANSWER && timeServer(m)) setClock(m, m.world.net.time(hostOf(m), c.server, clock(m) - ANSWER));
  if (c.slew) slewed(m);
  return (c.ahead ?? -bornOf(m)) + clock(m);
}
const now = (m: Machine): number => Math.floor(clockNow(m));

const utc = (year: number, month: number, day: number): number => Date.UTC(year, month, day) / 1000;
/** Moment of the turn in a year, by the clock on the wall. */
function turnIn(year: number, t: Turn): number {
  const first = new Date(Date.UTC(year, t.month - 1, 1)).getUTCDay();
  let day = 1 + ((t.day - first + 7) % 7) + (t.week - 1) * 7;
  if (day > new Date(Date.UTC(year, t.month, 0)).getUTCDate()) day -= 7;
  return utc(year, t.month - 1, day) + t.at;
}
/** Seconds that the clock is ahead at this moment, and whether it is summer time. */
function zoneAt(z: Zone, time: number): { offset: number; summer: boolean; name: string } {
  if (z.summer) {
    const year = new Date((time + z.offset) * 1000).getUTCFullYear();
    const from = turnIn(year, z.summer.from) - z.offset;
    const to = turnIn(year, z.summer.to) - z.summer.offset;
    if (from < to ? time >= from && time < to : time >= from || time < to) return { offset: z.summer.offset, summer: true, name: z.summer.name };
  }
  return { offset: z.offset, summer: false, name: z.name };
}
/** Reads a zone as in `CET-1CEST,M3.5.0,M10.5.0/3`: names, hours behind Greenwich, and the days on which it changes. */
export function readZone(text: string): Zone {
  const hours = (h: string | undefined) => {
    const p = /^([+-]?)(\d+)(?::(\d+))?(?::(\d+))?$/.exec(h ?? '');
    return p ? (p[1] === '-' ? -1 : 1) * (Number(p[2]) * 3600 + Number(p[3] ?? 0) * 60 + Number(p[4] ?? 0)) : 0;
  };
  const word = '(<[^>]+>|[A-Za-z]+)';
  const m = new RegExp(`^${word}([+-]?[\\d:]+)(?:${word}([+-]?[\\d:]+)?(?:,M(\\d+)\\.(\\d)\\.(\\d)(?:/([+-]?[\\d:]+))?,M(\\d+)\\.(\\d)\\.(\\d)(?:/([+-]?[\\d:]+))?)?)?$`).exec(text);
  if (!m) return { offset: 0, name: 'UTC' };
  const bare = (name: string) => name.replace(/[<>]/g, '');
  const offset = -hours(m[2]) || 0;
  const zone: Zone = { offset, name: bare(m[1]!) };
  const turn = (i: number): Turn => ({ month: Number(m[i]), week: Number(m[i + 1]), day: Number(m[i + 2]), at: m[i + 3] ? hours(m[i + 3]) : 7200 });
  if (m[3] && m[5]) zone.summer = { name: bare(m[3]), offset: m[4] ? -hours(m[4]) : offset + 3600, from: turn(5), to: turn(9) };
  return zone;
}

/** The parts of a moment in the order of `struct tm`. */
function parts(time: number, offset: number, summer = false): number[] {
  const d = new Date((time + offset) * 1000);
  const day = Math.round((utc(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - utc(d.getUTCFullYear(), 0, 1)) / 86400);
  return [d.getUTCSeconds(), d.getUTCMinutes(), d.getUTCHours(), d.getUTCDate(), d.getUTCMonth(), d.getUTCFullYear() - 1900, d.getUTCDay(), day, Number(summer)];
}
const here = (m: Machine, time: number): number[] => {
  const z = zoneAt(clockIn(m).zone, time);
  return parts(time, z.offset, z.summer);
};

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Writes a moment after a pattern such as "%H:%M". The names of days and months are English, as on the board. */
export function writeTime(pattern: string, [sec, min, hour, day, month, year, week, yearDay]: number[], zone = 'GMT', offset = 0): string {
  const two = (n: number, sign = '0') => String(n).padStart(2, sign);
  const full = year! + 1900;
  const noon = hour! % 12 || 12;
  const sunday = Math.floor((yearDay! + 7 - week!) / 7);
  const monday = Math.floor((yearDay! + 7 - ((week! + 6) % 7)) / 7);
  const z = Math.abs(offset) / 60;
  const each: Record<string, () => string> = {
    a: () => DAYS[week!]!.slice(0, 3),
    A: () => DAYS[week!]!,
    b: () => MONTHS[month!]!.slice(0, 3),
    h: () => MONTHS[month!]!.slice(0, 3),
    B: () => MONTHS[month!]!,
    c: () => `${DAYS[week!]!.slice(0, 3)} ${MONTHS[month!]!.slice(0, 3)} ${two(day!, ' ')} ${two(hour!)}:${two(min!)}:${two(sec!)} ${full}`,
    C: () => two(Math.floor(full / 100)),
    d: () => two(day!),
    D: () => `${two(month! + 1)}/${two(day!)}/${two(full % 100)}`,
    e: () => two(day!, ' '),
    F: () => `${full}-${two(month! + 1)}-${two(day!)}`,
    H: () => two(hour!),
    I: () => two(noon),
    j: () => String(yearDay! + 1).padStart(3, '0'),
    m: () => two(month! + 1),
    M: () => two(min!),
    n: () => '\n',
    p: () => (hour! < 12 ? 'AM' : 'PM'),
    r: () => `${two(noon)}:${two(min!)}:${two(sec!)} ${hour! < 12 ? 'AM' : 'PM'}`,
    R: () => `${two(hour!)}:${two(min!)}`,
    S: () => two(sec!),
    t: () => '\t',
    T: () => `${two(hour!)}:${two(min!)}:${two(sec!)}`,
    u: () => String(week || 7),
    U: () => two(sunday),
    w: () => String(week),
    W: () => two(monday),
    x: () => `${two(month! + 1)}/${two(day!)}/${two(full % 100)}`,
    X: () => `${two(hour!)}:${two(min!)}:${two(sec!)}`,
    y: () => two(full % 100),
    Y: () => String(full),
    z: () => `${offset < 0 ? '-' : '+'}${two(Math.floor(z / 60))}${two(z % 60)}`,
    Z: () => zone,
    '%': () => '%',
  };
  return pattern.replace(/%(.)/g, (all, sign: string) => each[sign]?.() ?? all);
}
/** The same for the zone of the board. */
const written = (m: Machine, pattern: string, tm: number[]): string => {
  const { zone } = clockIn(m);
  const z = tm[8] && zone.summer ? zone.summer : zone;
  return writeTime(pattern, tm, z.name, z.offset);
};

const list = (m: Machine, r: unknown): number[] => (r instanceof Ref ? (r.at[r.i] as number[]) : m.stop('Bu adres hiçbir yeri göstermiyor (nullptr).', 'This address points at nothing (nullptr).'));
const give = (m: Machine, to: unknown, from: number[]): Ref => {
  list(m, to).splice(0, 9, ...from);
  return to as Ref;
};
/** The place in which localtime keeps its answer: the next call writes over it. */
const kept = new WeakMap<Machine, Ref>();
const shared = (m: Machine): Ref => {
  let r = kept.get(m);
  if (!r) kept.set(m, (r = new Ref([new Array<number>(9).fill(0)], 0)));
  return r;
};
const start = (m: Machine, zone: Zone, server: string): number => {
  const c = clockIn(m);
  Object.assign(c, { zone, server });
  c.asked = true;
  now(m);
  return 0;
};
/** Before 2016 the board cannot know the time. That is how the core looks at it as well. */
const known = (time: number): boolean => time > 1_451_606_400;

/** The clock of the C language, set over the network. */
export const TIME: Library = {
  code: `struct tm { int tm_sec; int tm_min; int tm_hour; int tm_mday; int tm_mon; int tm_year; int tm_wday; int tm_yday; int tm_isdst; };
#if CONFIG_ESP_MAIN_TASK_STACK_SIZE
struct timeval { time_t tv_sec; long tv_usec; };
#else
struct timeval { long tv_sec; long tv_usec; };
#endif`,
  functions: {
    'void configTime(long offset, int summer, text server, text server2 = "", text server3 = "")': (m: Machine, offset: number, summer: number, server: string) => start(m, { offset: offset + summer, name: '' }, server),
    'void configTime(text zone, text server, text server2 = "", text server3 = "")': (m: Machine, zone: string, server: string) => start(m, readZone(zone), server),
    'void configTzTime(text zone, text server, text server2 = "", text server3 = "")': (m: Machine, zone: string, server: string) => start(m, readZone(zone), server),
    'int setenv(text name, text value, int over)': (m: Machine, name: string, value: string) => {
      if (name === 'TZ') clockIn(m).zone = readZone(value);
      return 0;
    },
    'void tzset()': () => 0,
    'bool getLocalTime(tm* to, uint32_t ms = 5000)': (m: Machine, to: unknown, ms: number) => {
      const end = m.time + ms * 1000;
      const look = () => {
        const time = now(m);
        if (known(time)) {
          give(m, to, here(m, time));
          return 1;
        }
        if (m.time < end) return undefined;
        if (!clockIn(m).asked) m.world.note('configTime', 'Kart saati bilmiyor. Önce configTime(3 * 3600, 0, "pool.ntp.org"); yaz: 3 saat Türkiye içindir.', 'The board does not know the time. Write configTime(3600, 0, "pool.ntp.org"); first: the first number is the seconds ahead of Greenwich.');
        else if (!hostOf(m).link) m.world.note('time wifi', 'Kart saati alamadı, çünkü WiFi bağlı değil.', 'The board got no time because the WiFi is not connected.');
        return 0;
      };
      return look() ?? poll(m, look);
    },
    'time_t time(time_t* to)': (m: Machine, to: unknown) => {
      const time = now(m);
      if (to instanceof Ref) to.at[to.i] = time;
      return time;
    },
    'tm* localtime(const time_t* time)': (m: Machine, r: Ref) => give(m, shared(m), here(m, r.at[r.i] as number)),
    'tm* gmtime(const time_t* time)': (m: Machine, r: Ref) => give(m, shared(m), parts(r.at[r.i] as number, 0)),
    'tm* localtime_r(const time_t* time, tm* to)': (m: Machine, r: Ref, to: unknown) => give(m, to, here(m, r.at[r.i] as number)),
    'tm* gmtime_r(const time_t* time, tm* to)': (m: Machine, r: Ref, to: unknown) => give(m, to, parts(r.at[r.i] as number, 0)),
    'time_t mktime(tm* from)': (m: Machine, from: unknown) => {
      const [sec, min, hour, day, month, year] = list(m, from) as [number, number, number, number, number, number];
      const wall = Date.UTC(year + 1900, month, day, hour, min, sec) / 1000;
      const { zone } = clockIn(m);
      const time = wall - zoneAt(zone, wall - zone.offset).offset;
      give(m, from, here(m, time));
      return time;
    },
    'double difftime(time_t a, time_t b)': (_m: Machine, a: number, b: number) => a - b,
    'size_t strftime(char* to, size_t room, text pattern, const tm* from)': (m: Machine, to: unknown, room: number, pattern: string, from: unknown) => {
      const text = written(m, pattern, list(m, from));
      // A text that does not fit is not written at all.
      if (text.length + 1 > room) return 0;
      putChars(m, to, text, room);
      return text.length;
    },
    'char* asctime(const tm* from)': (m: Machine, from: unknown) => chars(`${writeTime('%c', list(m, from))}\n`),
    'char* ctime(const time_t* time)': (m: Machine, r: Ref) => chars(`${writeTime('%c', here(m, r.at[r.i] as number))}\n`),
    'int gettimeofday(timeval* to, void* zone)': (m: Machine, to: Ref) => {
      const time = clockNow(m);
      (to.at[to.i] as number[]).splice(0, 2, Math.floor(time), Math.floor((time % 1) * 1e6));
      return 0;
    },
    'int adjtime(const timeval* by, timeval* left)': (m: Machine, by: unknown, left: unknown) => {
      if (left instanceof Ref) {
        const rest = clockLeft(m);
        Object.assign(left.at[left.i] as number[], [Math.trunc(rest), Math.round((rest % 1) * 1e6)]);
      }
      const [s, us] = by instanceof Ref ? (by.at[by.i] as number[]) : [];
      return s === undefined || slewClock(m, s + us! / 1e6) ? 0 : -1;
    },
    'int settimeofday(const timeval* from, void* zone)': (m: Machine, from: Ref) => {
      const [seconds, micros] = from.at[from.i] as [number, number];
      setClock(m, seconds + micros / 1e6);
      return 0;
    },
  },
  // `Serial.println(&timeinfo, "%H:%M")` is a special of the ESP32. It works on displays as well.
  printing: (print) => ({
    'size_t print(tm* time, text pattern)': (m: Machine, self: unknown, from: unknown, pattern: string) => print(m, ...([self, written(m, pattern, list(m, from)), STRING] as never[])),
    'size_t println(tm* time, text pattern)': (m: Machine, self: unknown, from: unknown, pattern: string) => print(m, ...([self, `${written(m, pattern, list(m, from))}\r\n`, STRING] as never[])),
  }),
};

/** Asks for the time and counts on by itself in between. */
class NtpClock {
  offset: number;
  /** Seconds between two questions. */
  every: number;
  private ahead: number | undefined;
  private asked = -Infinity;
  begun = false;
  server: string;
  constructor(offset = 0, every = 60000, server = 'pool.ntp.org') {
    this.offset = offset;
    this.every = every / 1000;
    this.server = server;
  }
  set(): number {
    return Number(this.ahead !== undefined);
  }
  update(m: Machine, force = false): number {
    const at = clock(m);
    if (!this.begun) {
      this.begun = true;
      m.world.note('ntp begin', 'timeClient.begin(); satırını setup içine yaz.', 'Write timeClient.begin(); in setup.');
    }
    if (!force && at - this.asked < this.every) return 0;
    if (!timeServer(m)) {
      if (!hostOf(m).link) m.world.note('time wifi', 'Kart saati alamadı, çünkü WiFi bağlı değil.', 'The board got no time because the WiFi is not connected.');
      // It waits a second for the answer.
      return until(m, at + 1);
    }
    this.asked = at;
    return until(m, at + ANSWER, () => {
      this.ahead = m.world.net.time(hostOf(m), this.server, at) - clock(m);
      return 1;
    });
  }
  /** Seconds since 1970 with the offset. */
  time(m: Machine): number {
    return Math.max(0, Math.floor((this.ahead === undefined ? m.time / 1e6 : this.ahead + clock(m)) + this.offset));
  }
}
const part = (at: number) => (m: Machine, c: NtpClock) => parts(c.time(m), 0)[at];
export const NTP_CLIENT: Library = {
  needs: ['WiFiUdp.h'],
  classes: {
    NTPClient: {
      make: {
        '(WiFiUDP udp)': () => new NtpClock(),
        '(WiFiUDP udp, long offset)': (_m: Machine, _u: unknown, offset: number) => new NtpClock(offset),
        '(WiFiUDP udp, text server)': (_m: Machine, _u: unknown, s: string) => new NtpClock(0, 60000, s),
        '(WiFiUDP udp, text server, long offset)': (_m: Machine, _u: unknown, s: string, offset: number) => new NtpClock(offset, 60000, s),
        '(WiFiUDP udp, text server, long offset, unsigned long every)': (_m: Machine, _u: unknown, s: string, offset: number, every: number) => new NtpClock(offset, every, s),
      },
      methods: {
        'void begin()': (_m: Machine, c: NtpClock) => void (c.begun = true),
        'void begin(int port)': (_m: Machine, c: NtpClock) => void (c.begun = true),
        'bool update()': (m: Machine, c: NtpClock) => c.update(m),
        'bool forceUpdate()': (m: Machine, c: NtpClock) => c.update(m, true),
        'bool isTimeSet()': (_m: Machine, c: NtpClock) => c.set(),
        'int getDay()': part(6),
        'int getHours()': part(2),
        'int getMinutes()': part(1),
        'int getSeconds()': part(0),
        'void setTimeOffset(int offset)': (_m: Machine, c: NtpClock, offset: number) => void (c.offset = offset),
        'void setUpdateInterval(unsigned long every)': (_m: Machine, c: NtpClock, every: number) => void (c.every = every / 1000),
        'void setPoolServerName(text name)': (_m: Machine, c: NtpClock, name: string) => void (c.server = name),
        'String getFormattedTime()': (m: Machine, c: NtpClock) => writeTime('%T', parts(c.time(m), 0)),
        'unsigned long getEpochTime()': (m: Machine, c: NtpClock) => c.time(m),
        'void end()': (_m: Machine, c: NtpClock) => void (c.begun = false),
      },
    },
  },
};
