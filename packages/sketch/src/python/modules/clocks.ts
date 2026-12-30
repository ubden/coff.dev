import { int, kind, register, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { Class, hinted, Instance, TYPE_ERROR, VALUE_ERROR, type Value } from '../value.ts';
import { given } from './board.ts';
import { tuples } from './collections.ts';
import { i2cOf, type I2c } from './i2c.ts';
import { calendar, now } from './time.ts';

/** Clocks with a battery: ds1307, ds3231 and urtc. Both chips keep the time in the same seven registers. */

const toBcd = (n: number): number => Math.floor(n / 10) * 16 + (n % 10);
const fromBcd = (byte: number): number => (byte >> 4) * 10 + (byte & 15);
/** 2000-01-01, the first day that the chips know, in milliseconds since 1970. */
const FIRST = Date.UTC(2000, 0, 1);

interface Moment {
  year: number;
  month: number;
  day: number;
  /** 0 is Monday. */
  weekday: number;
  hour: number;
  minute: number;
  second: number;
}

class Clock extends Instance {
  readonly i2c: I2c;
  readonly address: number;
  constructor(cls: Class, i2c: I2c, address: number) {
    super(cls);
    this.i2c = i2c;
    this.address = address;
  }
  read(m: Runner, at: number, count: number): number[] {
    return this.i2c.from(m, this.address, at, count);
  }
  get(m: Runner): Moment {
    const [s, min, h, wd, d, mo, y] = this.read(m, 0, 7) as [number, number, number, number, number, number, number];
    // With this bit the chip counts to twelve, twice a day.
    const hour = h & 0x40 ? (fromBcd(h & 0x1f) % 12) + (h & 0x20 ? 12 : 0) : fromBcd(h & 0x3f);
    return { year: 2000 + fromBcd(y), month: fromBcd(mo & 0x1f), day: fromBcd(d & 0x3f), weekday: (wd & 7) - 1, hour, minute: fromBcd(min & 0x7f), second: fromBcd(s & 0x7f) };
  }
  set(m: Runner, t: Moment): void {
    if (t.year < 2000 || t.year > 2099 || t.month < 1 || t.month > 12 || t.day < 1 || t.day > 31 || t.hour > 23 || t.minute > 59 || t.second > 59)
      hinted(VALUE_ERROR, 'Tarih ve saat bu sırayla yazılır: (yıl, ay, gün, haftanın günü, saat, dakika, saniye, 0). Yıl 2000 ile 2099 arasında olur.', 'Date and time go in this order: (year, month, day, day of the week, hour, minute, second, 0). The year is from 2000 to 2099.', '');
    this.i2c.into(m, this.address, 0, [toBcd(t.second), toBcd(t.minute), toBcd(t.hour), (t.weekday % 7) + 1, toBcd(t.day), toBcd(t.month), toBcd(t.year - 2000)]);
  }
  celsius(m: Runner): Value {
    const [whole, part] = this.read(m, 0x11, 2) as [number, number];
    return m.float(((whole << 24) >> 24) + (part >> 6) / 4);
  }
}
const places = (m: Runner, v: Value, least: number): number[] => {
  const list = m.items(v);
  if (!list || list.length < least) hinted(TYPE_ERROR, 'Tarih ve saat bir demet ile verilir: (2026, 5, 23, 5, 14, 30, 0, 0)', 'Date and time are given as a tuple: (2026, 5, 23, 5, 14, 30, 0, 0)', '');
  return list!.map(int);
};
/** Year, month, day, day of the week, hour, minute, second: the order of machine.RTC. */
const fromTuple = (m: Runner, v: Value): Moment => {
  const [year, month, day, weekday, hour, minute, second] = places(m, v, 7) as [number, number, number, number, number, number, number];
  return { year, month, day, weekday, hour, minute, second };
};
/** The order of time.localtime. */
const fromLocal = (m: Runner, v: Value): Moment => {
  const [year, month, day, hour, minute, second, weekday] = places(m, v, 7) as [number, number, number, number, number, number, number];
  return { year, month, day, weekday, hour, minute, second };
};
const inOrder = (t: Moment): number[] => [t.year, t.month, t.day, t.weekday, t.hour, t.minute, t.second, 0];

const common: Table = {
  'datetime(datetime=None)': (m: Runner, c: Clock, v: Value) => (given(v) ? c.set(m, fromTuple(m, v)) : m.tuple(inOrder(c.get(m)))),
};
const make = (_: Runner, cls: Class, i2c: Value, address: Value) => new Clock(cls, i2cOf(i2c, 'I2C(0, sda=Pin(4), scl=Pin(5))'), int(address));

register('ds1307', {
  DS1307: kind('DS1307(i2c, addr=0x68)', make, {
    ...common,
    // The highest bit of the seconds stops a DS1307. A DS3231 has no such bit.
    'halt(val=None)': (m: Runner, c: Clock, v: Value) => {
      const [s] = c.read(m, 0, 1) as [number];
      if (v === null) return (s & 0x80) !== 0;
      c.i2c.into(m, c.address, 0, [(s & 0x7f) | (m.truth(v) ? 0x80 : 0)]);
      return undefined;
    },
  }),
});
const warm = (m: Runner, c: Clock) => c.celsius(m);
register('ds3231', {
  DS3231: kind('DS3231(i2c, addr=0x68)', make, {
    ...common,
    'get_time(set_rtc=False)': (m: Runner, c: Clock) => {
      const t = c.get(m);
      return m.tuple([t.year, t.month, t.day, t.hour, t.minute, t.second, t.weekday, 0]);
    },
    'set_time|save_time(tt=None)': (m: Runner, c: Clock, v: Value) => c.set(m, fromLocal(m, given(v) ? v : calendar(m, now(m)))),
    'temperature|get_temperature()': warm,
  }),
});

const DATE = tuples('DateTimeTuple', ['year', 'month', 'day', 'weekday', 'hour', 'minute', 'second', 'millisecond']);
const dated = (m: Runner, t: Moment): Value => DATE.make!(m, DATE, inOrder(t), new Map());
register('urtc', {
  DateTimeTuple: DATE,
  'datetime_tuple(year=None, month=None, day=None, weekday=None, hour=None, minute=None, second=None, millisecond=None)': (m: Runner, ...v: Value[]) => DATE.make!(m, DATE, v, new Map()),
  /** Seconds since the start of the year 2000. */
  'tuple2seconds(datetime)': (m: Runner, v: Value) => {
    const t = fromTuple(m, v);
    return (Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second) - FIRST) / 1000;
  },
  'seconds2tuple(seconds)': (m: Runner, v: Value) => {
    const d = new Date(FIRST + int(v) * 1000);
    return dated(m, { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), weekday: (d.getUTCDay() + 6) % 7, hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds() });
  },
  ...Object.fromEntries(
    ['DS3231', 'DS1307'].map((name) => [
      name,
      kind(`${name}(i2c, address=0x68)`, make, {
        'datetime(datetime=None)': (m: Runner, c: Clock, v: Value) => (given(v) ? c.set(m, fromTuple(m, v)) : dated(m, c.get(m))),
        ...(name === 'DS3231' && { 'get_temperature()': warm, 'lost_power()': (m: Runner, c: Clock) => (c.read(m, 0x0f, 1)[0]! & 0x80) !== 0 }),
      }),
    ]),
  ),
});
