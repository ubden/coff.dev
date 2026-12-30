import { takes } from '../core.ts';
import type { LibClass, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { put } from './measure-link.ts';

/** Age of something that never came. */
const NEVER = 4294967295;
/** Metres from the middle of the earth to the ground, as both libraries count. */
const EARTH = 6372795;
const WINDS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

/** A text as the list of letters that a `const char*` points at. */
const letters = (text: string): Ref => new Ref([...Array.from(text, (c) => c.charCodeAt(0)), 0], 0);

/** One value out of the sentences: when it came, and whether the program has looked at it since. */
class Value<T> {
  now: T;
  /** Read from the sentence that is still coming in. */
  next: T;
  valid = false;
  updated = false;
  private at = 0;
  constructor(start: T) {
    this.now = this.next = start;
  }
  /** The sentence is whole and right. */
  take(m: Machine): void {
    this.now = this.next;
    this.valid = this.updated = true;
    this.at = m.time;
  }
  look(): T {
    this.updated = false;
    return this.now;
  }
  age = (m: Machine): number => (this.valid ? Math.floor((m.time - this.at) / 1000) : NEVER);
}

/** Degrees as whole billionths, so that no digit gets lost. */
type Place = readonly [latitude: number, longitude: number];

/** Reads `3955.50600` and `N` as billionths of a degree. */
function billionths(text: string, side: string): number {
  const dot = text.indexOf('.') < 0 ? text.length : text.indexOf('.');
  const all = Number(text.slice(0, dot - 2)) * 1e9 + Math.round((Number(text.slice(dot - 2)) * 1e9) / 60);
  return side === 'S' || side === 'W' ? -all : all;
}
const hundredths = (text: string): number => Math.round(Number(text) * 100);

/** Reads the sentences of a receiver letter by letter. */
class Reader {
  readonly place = new Value<Place>([0, 0]);
  /** Day, month and year as one number: 301226. */
  readonly date = new Value(0);
  /** Hour, minute, second and hundredths as one number: 14300500. */
  readonly clock = new Value(0);
  /** Hundredths of a knot, of a degree, of a metre. */
  readonly speed = new Value(0);
  readonly course = new Value(0);
  readonly altitude = new Value(0);
  readonly satellites = new Value(0);
  readonly exact = new Value(0);
  /** Words that the program wants by their place in a sentence. */
  readonly customs: Custom[] = [];
  chars = 0;
  good = 0;
  bad = 0;
  fixes = 0;
  /** The last sentence knew the place. */
  fixed = false;
  private line = '';

  /** True when a sentence is complete and its check sum is right. */
  encode(m: Machine, c: number): boolean {
    takes(m, 25, 0.4);
    this.chars++;
    const letter = String.fromCharCode(c & 255);
    if (letter === '$') this.line = '$';
    else if (letter !== '\r' && letter !== '\n') this.line = this.line ? (this.line + letter).slice(0, 200) : '';
    else if (this.line) {
      const line = this.line;
      this.line = '';
      return this.read(m, line);
    }
    return false;
  }

  private read(m: Machine, line: string): boolean {
    takes(m, 400, 4);
    const [all, , words, sum] = /^(\$)(.*)\*([0-9A-Fa-f]{2})$/.exec(line) ?? [];
    let own = 0;
    for (const c of words ?? '') own ^= c.charCodeAt(0);
    if (!all || own !== parseInt(sum!, 16)) {
      // A sentence without a check sum counts as nothing at all.
      if (all) this.bad++;
      return false;
    }
    this.good++;
    const parts = words!.split(',');
    const at = (i: number): string => parts[i] ?? '';
    const into = <T>(value: Value<T>, text: string, read: (text: string) => T): void => {
      if (text) value.next = read(text);
    };
    const kind = /^G[PN](RMC|GGA)$/.exec(parts[0]!)?.[1];
    this.fixed = false;
    if (kind) {
      const [north, east] = kind === 'RMC' ? [3, 5] : [2, 4];
      into(this.clock, at(1), hundredths);
      if (at(north) && at(east)) this.place.next = [billionths(at(north), at(north + 1)), billionths(at(east), at(east + 1))];
      this.fixed = kind === 'RMC' ? at(2) === 'A' : Number(at(6)) > 0;
      this.clock.take(m);
    }
    if (this.fixed) {
      this.fixes++;
      this.place.take(m);
    }
    if (kind === 'RMC') {
      into(this.speed, at(7), hundredths);
      into(this.course, at(8), hundredths);
      into(this.date, at(9), Number);
      this.date.take(m);
      if (this.fixed) {
        this.speed.take(m);
        this.course.take(m);
      }
    }
    if (kind === 'GGA') {
      into(this.satellites, at(7), Number);
      into(this.exact, at(8), hundredths);
      into(this.altitude, at(9), hundredths);
      this.satellites.take(m);
      this.exact.take(m);
      if (this.fixed) this.altitude.take(m);
    }
    for (const c of this.customs) {
      if (c.sentence !== parts[0] || c.term >= parts.length) continue;
      c.value.next = at(c.term);
      c.value.take(m);
    }
    return true;
  }
}

class Custom {
  readonly value = new Value('');
  sentence = '';
  term = 0;
  begin(reader: Reader, sentence: string, term: number): void {
    this.sentence = sentence;
    this.term = term;
    reader.customs.push(this);
  }
}

const rad = (degrees: number): number => (degrees * Math.PI) / 180;
/** The way along the ground between two places. */
function distance(m: Machine, lat1: number, lng1: number, lat2: number, lng2: number): number {
  takes(m, 1500, 3);
  const h = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 2 * EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}
/** The direction in which the way to the second place begins. 0 is north, 90 east. */
function heading(m: Machine, lat1: number, lng1: number, lat2: number, lng2: number): number {
  takes(m, 1500, 3);
  const turn = rad(lng2 - lng1);
  const angle = Math.atan2(Math.sin(turn) * Math.cos(rad(lat2)), Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(turn));
  return ((angle * 180) / Math.PI + 360) % 360;
}
const wind = (_m: Machine, course: number): Ref => letters(WINDS[Math.round(course / 22.5) % 16]!);

/** Knots in other units: kilometres, miles and metres. */
const [KMPH, MPH, MPS] = [1.852, 1.15077945, 0.51444444];

/** What every value of the library can tell, and then the ways to read it. */
const valueClass = <T>(methods: Record<string, (v: T, m: Machine) => unknown>, raw = ''): LibClass => ({
  make: {},
  methods: {
    'bool isValid()': (_m: Machine, v: Value<T>) => Number(v.valid),
    'bool isUpdated()': (_m: Machine, v: Value<T>) => Number(v.updated),
    'uint32_t age()': (m: Machine, v: Value<T>) => (takes(m, 2, 0.1), v.age(m)),
    ...(raw && { [`${raw} value()`]: (_m: Machine, v: Value<T>) => v.look() }),
    ...Object.fromEntries(Object.entries(methods).map(([name, read]) => [name, (m: Machine, v: Value<T>) => (takes(m, 15, 0.1), read(v.look(), m))])),
  },
});
/** Whole degrees, the rest in billionths, and whether it lies in the south or west. */
const rawOf = (all: number): unknown[] => [Math.floor(Math.abs(all) / 1e9), Math.round(Math.abs(all) % 1e9), Number(all < 0)];
const digits = (n: number, from: number): number => Math.floor(n / from) % 100;

const PLUS: Library = {
  code: 'struct RawDegrees { uint16_t deg; uint32_t billionths; bool negative; };',
  functions: {
    'double TinyGPSPlus::distanceBetween(double lat1, double lng1, double lat2, double lng2)': distance,
    'double TinyGPSPlus::courseTo(double lat1, double lng1, double lat2, double lng2)': heading,
    'const char* TinyGPSPlus::cardinal(double course)': wind,
    'const char* TinyGPSPlus::libraryVersion()': () => letters('1.0.3'),
  },
  classes: {
    TinyGPSLocation: valueClass<Place>({
      'double lat()': ([lat]) => lat / 1e9,
      'double lng()': ([, lng]) => lng / 1e9,
      'RawDegrees rawLat()': ([lat]) => rawOf(lat),
      'RawDegrees rawLng()': ([, lng]) => rawOf(lng),
    }),
    TinyGPSDate: valueClass<number>({ 'uint16_t year()': (n) => 2000 + digits(n, 1), 'uint8_t month()': (n) => digits(n, 100), 'uint8_t day()': (n) => digits(n, 10_000) }, 'uint32_t'),
    TinyGPSTime: valueClass<number>({ 'uint8_t hour()': (n) => digits(n, 1e6), 'uint8_t minute()': (n) => digits(n, 10_000), 'uint8_t second()': (n) => digits(n, 100), 'uint8_t centisecond()': (n) => digits(n, 1) }, 'uint32_t'),
    TinyGPSSpeed: valueClass<number>({ 'double knots()': (n) => n / 100, 'double mph()': (n) => (n / 100) * MPH, 'double mps()': (n) => (n / 100) * MPS, 'double kmph()': (n) => (n / 100) * KMPH }, 'int32_t'),
    TinyGPSCourse: valueClass<number>({ 'double deg()': (n) => n / 100 }, 'int32_t'),
    TinyGPSAltitude: valueClass<number>({ 'double meters()': (n) => n / 100, 'double miles()': (n) => n / 160_934.4, 'double kilometers()': (n) => n / 100_000, 'double feet()': (n) => n / 30.48 }, 'int32_t'),
    TinyGPSInteger: valueClass<number>({}, 'uint32_t'),
    TinyGPSHDOP: valueClass<number>({ 'double hdop()': (n) => n / 100 }, 'int32_t'),
    TinyGPSPlus: {
      make: { '()': () => new Reader() },
      methods: {
        'bool encode(char c)': (m: Machine, g: Reader, c: number) => Number(g.encode(m, c)),
        'uint32_t charsProcessed()': (_m: Machine, g: Reader) => g.chars,
        'uint32_t sentencesWithFix()': (_m: Machine, g: Reader) => g.fixes,
        'uint32_t failedChecksum()': (_m: Machine, g: Reader) => g.bad,
        'uint32_t passedChecksum()': (_m: Machine, g: Reader) => g.good,
        'double distanceBetween(double lat1, double lng1, double lat2, double lng2)': (m: Machine, _g: Reader, ...v: [number, number, number, number]) => distance(m, ...v),
        'double courseTo(double lat1, double lng1, double lat2, double lng2)': (m: Machine, _g: Reader, ...v: [number, number, number, number]) => heading(m, ...v),
        'const char* cardinal(double course)': (m: Machine, _g: Reader, course: number) => wind(m, course),
        'const char* libraryVersion()': () => letters('1.0.3'),
      },
      fields: {
        'TinyGPSLocation location': (g: Reader) => g.place,
        'TinyGPSDate date': (g: Reader) => g.date,
        'TinyGPSTime time': (g: Reader) => g.clock,
        'TinyGPSSpeed speed': (g: Reader) => g.speed,
        'TinyGPSCourse course': (g: Reader) => g.course,
        'TinyGPSAltitude altitude': (g: Reader) => g.altitude,
        'TinyGPSInteger satellites': (g: Reader) => g.satellites,
        'TinyGPSHDOP hdop': (g: Reader) => g.exact,
      },
    },
    TinyGPSCustom: {
      make: {
        '()': () => new Custom(),
        '(TinyGPSPlus gps, text sentence, int term)': (_m: Machine, reader: Reader, sentence: string, term: number) => {
          const one = new Custom();
          one.begin(reader, sentence, term);
          return one;
        },
      },
      methods: {
        'void begin(TinyGPSPlus gps, text sentence, int term)': (_m: Machine, c: Custom, reader: Reader, sentence: string, term: number) => c.begin(reader, sentence, term),
        'bool isValid()': (_m: Machine, c: Custom) => Number(c.value.valid),
        'bool isUpdated()': (_m: Machine, c: Custom) => Number(c.value.updated),
        'uint32_t age()': (m: Machine, c: Custom) => c.value.age(m),
        'const char* value()': (_m: Machine, c: Custom) => letters(c.value.look()),
      },
    },
  },
};

/** The older library. It writes what it knows to the addresses that it gets, and one number each means "unknown". */
const NO_ANGLE = 999999999;
const known = <T>(v: Value<number>, right: (n: number) => T, unknown: T): T => (v.valid ? right(v.now) : unknown);
const OLD: Library = {
  constants: Object.fromEntries(
    Object.entries({ GPS_INVALID_AGE: ['uint32_t', NEVER], GPS_INVALID_ANGLE: ['long', NO_ANGLE], GPS_INVALID_ALTITUDE: ['long', NO_ANGLE], GPS_INVALID_DATE: ['uint32_t', 0], GPS_INVALID_TIME: ['uint32_t', NEVER], GPS_INVALID_SPEED: ['uint32_t', NO_ANGLE], GPS_INVALID_SATELLITES: ['int', 255], GPS_INVALID_HDOP: ['uint32_t', NEVER], GPS_INVALID_F_ANGLE: ['float', 1000], GPS_INVALID_F_ALTITUDE: ['float', 1e6], GPS_INVALID_F_SPEED: ['float', -1] } as Record<string, [string, number]>).map(([name, v]) => [`TinyGPS::${name}`, v]),
  ),
  functions: {
    'float TinyGPS::distance_between(float lat1, float lng1, float lat2, float lng2)': distance,
    'float TinyGPS::course_to(float lat1, float lng1, float lat2, float lng2)': heading,
    'const char* TinyGPS::cardinal(float course)': wind,
  },
  classes: {
    TinyGPS: {
      make: { '()': () => new Reader() },
      methods: {
        // Only sentences that know the place count here.
        'bool encode(char c)': (m: Machine, g: Reader, c: number) => Number(g.encode(m, c) && g.fixed),
        'void get_position(long* latitude, long* longitude, unsigned long* age = 0)': (m: Machine, g: Reader, lat: unknown, lng: unknown, age: unknown) => {
          put(lat, g.place.valid ? Math.trunc(g.place.now[0] / 1000) : NO_ANGLE);
          put(lng, g.place.valid ? Math.trunc(g.place.now[1] / 1000) : NO_ANGLE);
          put(age, g.place.age(m));
        },
        'void f_get_position(float* latitude, float* longitude, unsigned long* age = 0)': (m: Machine, g: Reader, lat: unknown, lng: unknown, age: unknown) => {
          put(lat, g.place.valid ? Math.fround(g.place.now[0] / 1e9) : 1000);
          put(lng, g.place.valid ? Math.fround(g.place.now[1] / 1e9) : 1000);
          put(age, g.place.age(m));
        },
        'void get_datetime(unsigned long* date, unsigned long* time, unsigned long* age = 0)': (m: Machine, g: Reader, date: unknown, time: unknown, age: unknown) => {
          put(date, g.date.now);
          put(time, g.clock.valid ? g.clock.now : NEVER);
          put(age, g.clock.age(m));
        },
        'void crack_datetime(int* year, uint8_t* month, uint8_t* day, uint8_t* hour, uint8_t* minute, uint8_t* second, uint8_t* hundredths = 0, unsigned long* age = 0)': (m: Machine, g: Reader, ...to: unknown[]) => {
          const [d, t] = [g.date.now, g.clock.now];
          [2000 + digits(d, 1), digits(d, 100), digits(d, 10_000), digits(t, 1e6), digits(t, 10_000), digits(t, 100), digits(t, 1), g.clock.age(m)].forEach((v, i) => put(to[i], v));
        },
        'void stats(unsigned long* chars, unsigned short* good, unsigned short* failed)': (_m: Machine, g: Reader, ...to: unknown[]) => [g.chars, g.fixes, g.bad].forEach((v, i) => put(to[i], v)),
        'long altitude()': (_m: Machine, g: Reader) => known(g.altitude, (n) => n, NO_ANGLE),
        'unsigned long course()': (_m: Machine, g: Reader) => known(g.course, (n) => n, NO_ANGLE),
        'unsigned long speed()': (_m: Machine, g: Reader) => known(g.speed, (n) => n, NO_ANGLE),
        'unsigned short satellites()': (_m: Machine, g: Reader) => known(g.satellites, (n) => n || 255, 255),
        'unsigned long hdop()': (_m: Machine, g: Reader) => known(g.exact, (n) => n, NEVER),
        'float f_altitude()': (_m: Machine, g: Reader) => known(g.altitude, (n) => n / 100, 1e6),
        'float f_course()': (_m: Machine, g: Reader) => known(g.course, (n) => n / 100, 1000),
        'float f_speed_knots()': (_m: Machine, g: Reader) => known(g.speed, (n) => n / 100, -1),
        'float f_speed_mph()': (_m: Machine, g: Reader) => known(g.speed, (n) => (n / 100) * MPH, -1),
        'float f_speed_mps()': (_m: Machine, g: Reader) => known(g.speed, (n) => (n / 100) * MPS, -1),
        'float f_speed_kmph()': (_m: Machine, g: Reader) => known(g.speed, (n) => (n / 100) * KMPH, -1),
      },
    },
  },
};

/** Libraries that read the sentences of a satellite receiver. */
export const PLACES: Record<string, Library> = { 'TinyGPS++.h': PLUS, 'TinyGPSPlus.h': PLUS, 'TinyGPS.h': OLD };
