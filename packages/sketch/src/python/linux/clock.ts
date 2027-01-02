import { computer, float, int, text } from '../native.ts';
import { tuples } from '../modules/collections.ts';
import type { Runner } from '../runner.ts';
import { repr } from '../show.ts';
import { Float, isInt, raise, Tuple, TYPE_ERROR, typeOf, VALUE_ERROR, whole, type Value } from '../value.ts';

/** time and datetime. The clock of the board shows what the clock of the computer shows. */

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Linux wakes a program up to 50 microseconds late: the timer slack in the manual of prctl. */
export const LATE = 50;
export const now = (m: Runner): number => m.clock + m.time / 1e6;

/** Seconds that the clock on the wall is ahead of the world time at this moment. */
const ahead = (m: Runner | undefined, seconds: number): number => m?.world.net.ahead(seconds) ?? 0;
/** `+03`, as Linux calls a zone without letters of its own. */
const zoneName = (offset: number): string => {
  if (!offset) return 'UTC';
  const [h, min] = [Math.floor(Math.abs(offset) / 3600), Math.floor((Math.abs(offset) % 3600) / 60)];
  return `${offset < 0 ? '-' : '+'}${String(h).padStart(2, '0')}${min ? String(min).padStart(2, '0') : ''}`;
};

const PARTS = tuples('time.struct_time', ['tm_year', 'tm_mon', 'tm_mday', 'tm_hour', 'tm_min', 'tm_sec', 'tm_wday', 'tm_yday', 'tm_isdst']);
const parts = (seconds: number): Tuple => {
  const d = new Date(Math.floor(seconds) * 1000);
  const year = d.getUTCFullYear();
  return new Tuple([year, d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), (d.getUTCDay() + 6) % 7, Math.floor((d.getTime() - Date.UTC(year, 0, 1)) / 86_400_000) + 1, 0], PARTS);
};
const local = (m: Runner, seconds: number): Tuple => parts(seconds + ahead(m, seconds));

const two = (n: number, width = 2, fill = '0'): string => String(n).padStart(width, fill);
/** Writes a moment after a pattern such as `%d.%m.%Y %H:%M`. `t`: the nine numbers of struct_time; `micro` and `offset` only for datetime. */
function write(pattern: string, t: readonly number[], micro = 0, offset?: number, zone?: string): string {
  const [y, mo, d, h, mi, s, week, day] = t as [number, number, number, number, number, number, number, number];
  const one: Record<string, () => string> = {
    Y: () => String(y), y: () => two(y % 100), m: () => two(mo), d: () => two(d), e: () => two(d, 2, ' '), H: () => two(h), I: () => two(h % 12 || 12), M: () => two(mi), S: () => two(s), f: () => two(micro, 6), j: () => two(day, 3), p: () => (h < 12 ? 'AM' : 'PM'),
    A: () => DAYS[week]!, a: () => DAYS[week]!.slice(0, 3), B: () => MONTHS[mo - 1]!, b: () => MONTHS[mo - 1]!.slice(0, 3), h: () => MONTHS[mo - 1]!.slice(0, 3), w: () => String((week + 1) % 7), u: () => String(week + 1),
    F: () => write('%Y-%m-%d', t), T: () => write('%H:%M:%S', t), R: () => write('%H:%M', t), D: () => write('%m/%d/%y', t), c: () => write('%a %b %e %H:%M:%S %Y', t), x: () => write('%m/%d/%y', t), X: () => write('%H:%M:%S', t), r: () => write('%I:%M:%S %p', t),
    U: () => two(Math.floor((day + 6 - ((week + 1) % 7)) / 7)), W: () => two(Math.floor((day + 6 - week) / 7)),
    z: () => (offset === undefined ? '' : `${offset < 0 ? '-' : '+'}${two(Math.floor(Math.abs(offset) / 3600))}${two(Math.floor((Math.abs(offset) % 3600) / 60))}`), Z: () => zone ?? '', s: () => String(Date.UTC(y, mo - 1, d, h, mi, s) / 1000), n: () => '\n', t: () => '\t', '%': () => '%',
  };
  // `%-d` leaves the zero in front away.
  return pattern.replace(/%(-?)([a-zA-Z%])/g, (all, bare: string, c: string) => ((v) => (v === undefined ? all : bare ? v.replace(/^[0 ]+(?=.)/, '') : v))(one[c]?.()));
}

/** Reads a moment. Gives year, month, day, hour, minute, second, microsecond and the offset in seconds or None. */
function read(words: string, pattern: string): (number | null)[] {
  const got: Record<string, string> = {};
  const kinds: Record<string, string> = { Y: '\\d{4}', y: '\\d\\d', m: '1[0-2]|0?[1-9]', d: '3[01]|[12]\\d|0?[1-9]| [1-9]', H: '2[0-3]|[01]\\d|\\d', I: '1[0-2]|0?[1-9]', M: '[0-5]\\d|\\d', S: '6[01]|[0-5]\\d|\\d', f: '\\d{1,6}', p: '[AaPp][Mm]', j: '\\d{1,3}', b: MONTHS.map((x) => x.slice(0, 3)).join('|'), B: MONTHS.join('|'), a: DAYS.map((x) => x.slice(0, 3)).join('|'), A: DAYS.join('|'), w: '[0-6]', z: '[+-]\\d\\d:?\\d\\d|Z', Z: '[A-Za-z]*' };
  const order: string[] = [];
  const full = pattern.replaceAll('%T', '%H:%M:%S').replaceAll('%F', '%Y-%m-%d').replaceAll('%R', '%H:%M').replaceAll('%D', '%m/%d/%y').replaceAll('%X', '%H:%M:%S').replaceAll('%x', '%m/%d/%y').replaceAll('%c', '%a %b %d %H:%M:%S %Y');
  const re = full.replace(/%(.)|(\s+)|([\\^$.*+?()[\]{}|])/g, (_, c?: string, space?: string, sign?: string) => {
    if (space) return '\\s+';
    if (sign) return `\\${sign}`;
    if (c === '%') return '%';
    order.push(c!);
    return `(${kinds[c!] ?? raise(VALUE_ERROR, `'${c}' is a bad directive in format '${pattern}'`)})`;
  });
  const m = new RegExp(`^${re}`, 'i').exec(words) ?? raise(VALUE_ERROR, `time data ${repr(words)} does not match format ${repr(pattern)}`);
  if (m[0].length < words.length) raise(VALUE_ERROR, `unconverted data remains: ${words.slice(m[0].length)}`);
  order.forEach((c, i) => (got[c] = m[i + 1]!));
  const month = got['b'] ?? got['B'];
  const mo = month ? MONTHS.findIndex((x) => x.slice(0, 3).toLowerCase() === month.slice(0, 3).toLowerCase()) + 1 : Number(got['m'] ?? 1);
  const y = got['Y'] ? Number(got['Y']) : got['y'] ? Number(got['y']) + (Number(got['y']) < 69 ? 2000 : 1900) : 1900;
  const h = got['I'] ? (Number(got['I']) % 12) + (/^p/i.test(got['p'] ?? '') ? 12 : 0) : Number(got['H'] ?? 0);
  const d = Number(got['d'] ?? 1);
  if (d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) raise(VALUE_ERROR, `day is out of range for month`);
  const z = got['z'];
  const offset = z === undefined ? null : /^z$/i.test(z) ? 0 : (z[0] === '-' ? -1 : 1) * (Number(z.slice(1, 3)) * 3600 + Number(z.slice(-2)) * 60);
  return [y, mo, d, h, Number(got['M'] ?? 0), Number(got['S'] ?? 0), Number((got['f'] ?? '0').padEnd(6, '0')), offset];
}
const numbers = (m: Runner, v: Value): number[] => {
  const t = v === null ? local(m, now(m)) : v;
  return t instanceof Tuple && t.items.length >= 9 ? t.items.map(int) : raise(TYPE_ERROR, 'Tuple or struct_time argument required');
};
const seconds = (m: Runner, v: Value): number => (v === null ? now(m) : float(v));

/** Seconds between the start of Linux and that of the program. time.monotonic() counts them too. */
export const BOOTED = 30;
const passed = (scale: number) => (m: Runner) => (scale === 1 ? new Float(m.time / 1e6 + BOOTED) : whole(Math.floor((m.time / 1e6 + BOOTED) * 1e9)));
/** The time that the program itself has worked. Sleeping does not count, and Python needs about 0.02 s to start. */
const worked = (scale: number) => (m: Runner) => ((us) => (scale === 1 ? new Float(us / 1e6) : whole(Math.floor(us * 1000))))(20_000 + m.time - m.keep('slept', () => ({ us: 0 })).us);
computer('time', (m) => {
  const offset = ahead(m, m ? now(m) : 0);
  return {
    struct_time: PARTS, tzname: new Tuple([zoneName(offset), zoneName(offset)]), timezone: -offset, altzone: -offset, daylight: 0,
    CLOCK_MONOTONIC: 1, CLOCK_REALTIME: 0,
    'sleep(seconds, /)': (m: Runner, v: Value) => {
      if (!(v instanceof Float) && !isInt(v)) raise(TYPE_ERROR, `'${typeOf(v).name}' object cannot be interpreted as an integer`);
      const s = float(v);
      if (s < 0) raise(VALUE_ERROR, 'sleep length must be non-negative');
      m.keep('slept', () => ({ us: 0 })).us += s * 1e6;
      m.sleep(s * 1e6 + (s ? LATE : 1));
    },
    'time()': (m: Runner) => new Float(now(m)),
    'time_ns()': (m: Runner) => whole(Math.floor(m.clock * 1e6 + m.time) * 1000),
    'monotonic()': passed(1), 'perf_counter()': passed(1), 'process_time()': worked(1), 'thread_time()': worked(1),
    'monotonic_ns()': passed(1e9), 'perf_counter_ns()': passed(1e9), 'process_time_ns()': worked(1e9),
    'clock_gettime(clock, /)': (m: Runner, clock: Value) => new Float(clock === 0 ? now(m) : m.time / 1e6 + 30),
    'localtime(seconds=None, /)': (m: Runner, v: Value) => local(m, seconds(m, v)),
    'gmtime(seconds=None, /)': (m: Runner, v: Value) => parts(seconds(m, v)),
    'mktime(tuple, /)': (m: Runner, v: Value) => {
      const [y, mo, d, h, mi, s] = numbers(m, v) as [number, number, number, number, number, number];
      const t = Date.UTC(y, mo - 1, d, h, mi, s) / 1000;
      return new Float(t - ahead(m, t));
    },
    'strftime(format, tuple=None, /)': (m: Runner, f: Value, v: Value) => write(text(f), numbers(m, v), 0, ahead(m, now(m)), zoneName(ahead(m, now(m)))),
    "strptime(string, format='%a %b %d %H:%M:%S %Y', /)": (_: Runner, v: Value, f: Value) => {
      const [y, mo, d, h, mi, s] = read(text(v), text(f)) as number[] as [number, number, number, number, number, number];
      return new Tuple([...parts(Date.UTC(y, mo - 1, d, h, mi, s) / 1000).items.slice(0, 8), -1], PARTS);
    },
    'asctime(tuple=None, /)': (m: Runner, v: Value) => write('%c', numbers(m, v)),
    'ctime(seconds=None, /)': (m: Runner, v: Value) => write('%c', local(m, seconds(m, v)).items as number[]),
  };
});

const DAY = 86_400_000;
/** Days since the first of January in the year 1, which is day 1. */
const ORDINAL = 719_163;
const dayOf = (y: number, mo: number, d: number): number => {
  const t = new Date(0);
  t.setUTCFullYear(y, mo - 1, d);
  return t.getTime() / DAY + ORDINAL;
};
computer('datetime', {
  MINYEAR: 1, MAXYEAR: 9999,
  '_day(y, m, d)': (_: Runner, y: Value, mo: Value, d: Value) => dayOf(int(y), int(mo), int(d)),
  '_date(n)': (_: Runner, n: Value) => ((d) => new Tuple([d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()]))(new Date((int(n) - ORDINAL) * DAY)),
  '_length(y, m)': (_: Runner, y: Value, mo: Value) => new Date(Date.UTC(2000 + (int(y) % 400), int(mo), 0)).getUTCDate(),
  '_now()': (m: Runner) => new Tuple([Math.floor(now(m)), Math.floor((now(m) % 1) * 1e6)]),
  '_ahead(seconds)': (m: Runner, s: Value) => ahead(m, float(s)),
  '_zone(offset)': (_: Runner, s: Value) => zoneName(int(s)),
  '_write(pattern, date, time, micro, offset, zone)': (m: Runner, f: Value, date: Value, time: Value, micro: Value, offset: Value, zone: Value) => {
    const [y, mo, d] = m.items(date)!.map(int) as [number, number, number];
    const day = dayOf(y, mo, d);
    return write(text(f), [y, mo, d, ...m.items(time)!.map(int), (((day + 6) % 7) + 7) % 7, day - dayOf(y, 1, 1) + 1, 0], int(micro), offset === null ? undefined : int(offset), zone === null ? undefined : text(zone));
  },
  '_read(words, pattern)': (_: Runner, v: Value, f: Value) => new Tuple(read(text(v), text(f))),
}, `
class timedelta:
    def __init__(self, days=0, seconds=0, microseconds=0, milliseconds=0, minutes=0, hours=0, weeks=0):
        whole = (days + weeks * 7) * 86400 + seconds + minutes * 60 + hours * 3600
        if isinstance(whole, int) and isinstance(microseconds, int) and isinstance(milliseconds, int):
            us = whole * 1000000 + milliseconds * 1000 + microseconds
        else:
            us = round(whole * 1000000 + milliseconds * 1000 + microseconds)
        self._us = us
    days = property(lambda self: self._us // 86400000000)
    seconds = property(lambda self: self._us % 86400000000 // 1000000)
    microseconds = property(lambda self: self._us % 1000000)
    def total_seconds(self):
        return self._us / 1000000
    def __add__(self, other):
        return timedelta(microseconds=self._us + other._us) if isinstance(other, timedelta) else NotImplemented
    __radd__ = __add__
    def __sub__(self, other):
        return timedelta(microseconds=self._us - other._us) if isinstance(other, timedelta) else NotImplemented
    def __mul__(self, n):
        return timedelta(microseconds=round(self._us * n)) if isinstance(n, (int, float)) else NotImplemented
    __rmul__ = __mul__
    def __truediv__(self, n):
        return self._us / n._us if isinstance(n, timedelta) else timedelta(microseconds=round(self._us / n))
    def __floordiv__(self, n):
        return self._us // n._us if isinstance(n, timedelta) else timedelta(microseconds=self._us // n)
    def __mod__(self, other):
        return timedelta(microseconds=self._us % other._us)
    def __neg__(self):
        return timedelta(microseconds=-self._us)
    def __pos__(self):
        return self
    def __abs__(self):
        return timedelta(microseconds=abs(self._us))
    def __bool__(self):
        return self._us != 0
    def __eq__(self, other):
        return isinstance(other, timedelta) and self._us == other._us
    def __lt__(self, other):
        return self._us < other._us if isinstance(other, timedelta) else NotImplemented
    def __le__(self, other):
        return self._us <= other._us if isinstance(other, timedelta) else NotImplemented
    def __gt__(self, other):
        return self._us > other._us if isinstance(other, timedelta) else NotImplemented
    def __ge__(self, other):
        return self._us >= other._us if isinstance(other, timedelta) else NotImplemented
    def __hash__(self):
        return hash(self._us)
    def __repr__(self):
        parts = [f'{n}={v}' for n, v in (('days', self.days), ('seconds', self.seconds), ('microseconds', self.microseconds)) if v]
        return f"datetime.timedelta({', '.join(parts) or '0'})"
    def __str__(self):
        s = self.seconds
        text = f'{s // 3600}:{s // 60 % 60:02}:{s % 60:02}'
        if self.microseconds:
            text += f'.{self.microseconds:06}'
        d = self.days
        return f"{d} day{'' if abs(d) == 1 else 's'}, {text}" if d else text

timedelta.min = timedelta(-999999999)
timedelta.max = timedelta(999999999, 86399, 999999)
timedelta.resolution = timedelta(microseconds=1)

class tzinfo:
    pass

class timezone(tzinfo):
    def __init__(self, offset, name=None):
        if not isinstance(offset, timedelta):
            raise TypeError(f'timezone() argument 1 must be datetime.timedelta, not {type(offset).__name__}')
        self._offset = offset
        self._name = name
    def utcoffset(self, dt):
        return self._offset
    def dst(self, dt):
        return None
    def tzname(self, dt):
        if self._name is not None:
            return self._name
        if not self._offset:
            return 'UTC'
        s = int(self._offset.total_seconds())
        return f"UTC{'-' if s < 0 else '+'}{abs(s) // 3600:02}:{abs(s) // 60 % 60:02}"
    def __eq__(self, other):
        return isinstance(other, timezone) and self._offset == other._offset
    def __hash__(self):
        return hash(self._offset)
    def __repr__(self):
        return 'datetime.timezone.utc' if self is timezone.utc else f'datetime.timezone({self._offset!r})'
    def __str__(self):
        return self.tzname(None)

timezone.utc = timezone(timedelta(0))
UTC = timezone.utc

def _check(y, m, d):
    if not 1 <= y <= 9999:
        raise ValueError(f'year {y} is out of range')
    if not 1 <= m <= 12:
        raise ValueError('month must be in 1..12')
    if not 1 <= d <= _length(y, m):
        raise ValueError('day is out of range for month')

class date:
    def __init__(self, year, month, day):
        _check(year, month, day)
        self.year = year
        self.month = month
        self.day = day
    @classmethod
    def today(cls):
        s = _now()[0]
        return cls.fromordinal(719163 + (s + _ahead(s)) // 86400)
    @classmethod
    def fromordinal(cls, n):
        return cls(*_date(n))
    @classmethod
    def fromtimestamp(cls, t):
        return cls.fromordinal(719163 + int((t + _ahead(t)) // 86400))
    @classmethod
    def fromisoformat(cls, text):
        y, m, d = _read(text, '%Y-%m-%d')[:3]
        return cls(y, m, d)
    def toordinal(self):
        return _day(self.year, self.month, self.day)
    def weekday(self):
        return (self.toordinal() + 6) % 7
    def isoweekday(self):
        return self.weekday() + 1
    def isocalendar(self):
        first = lambda y: _day(y, 1, 4) - (_day(y, 1, 4) + 6) % 7
        n, y = self.toordinal(), self.year
        if n < first(y):
            y -= 1
        elif n >= first(y + 1):
            y += 1
        return (y, (n - first(y)) // 7 + 1, self.isoweekday())
    def replace(self, year=None, month=None, day=None):
        return type(self)(year or self.year, month or self.month, day or self.day)
    def timetuple(self):
        import time
        return time.strptime(self.isoformat(), '%Y-%m-%d')
    def isoformat(self):
        return f'{self.year:04}-{self.month:02}-{self.day:02}'
    __str__ = isoformat
    def strftime(self, format):
        return _write(format, (self.year, self.month, self.day), (0, 0, 0), 0, None, None)
    def ctime(self):
        return self.strftime('%c')
    def __format__(self, spec):
        return self.strftime(spec) if spec else str(self)
    def __repr__(self):
        return f'datetime.date({self.year}, {self.month}, {self.day})'
    def __add__(self, other):
        return type(self).fromordinal(self.toordinal() + other.days) if isinstance(other, timedelta) else NotImplemented
    __radd__ = __add__
    def __sub__(self, other):
        if isinstance(other, timedelta):
            return type(self).fromordinal(self.toordinal() - other.days)
        return timedelta(self.toordinal() - other.toordinal()) if isinstance(other, date) else NotImplemented
    def _key(self):
        return (self.year, self.month, self.day)
    def __eq__(self, other):
        return type(self) is type(other) and self._key() == other._key()
    def __lt__(self, other):
        return self._key() < other._key()
    def __le__(self, other):
        return self._key() <= other._key()
    def __gt__(self, other):
        return self._key() > other._key()
    def __ge__(self, other):
        return self._key() >= other._key()
    def __hash__(self):
        return hash(self._key())

class time:
    def __init__(self, hour=0, minute=0, second=0, microsecond=0, tzinfo=None):
        if not 0 <= hour <= 23:
            raise ValueError('hour must be in 0..23')
        if not 0 <= minute <= 59:
            raise ValueError('minute must be in 0..59')
        if not 0 <= second <= 59:
            raise ValueError('second must be in 0..59')
        self.hour = hour
        self.minute = minute
        self.second = second
        self.microsecond = microsecond
        self.tzinfo = tzinfo
    @classmethod
    def fromisoformat(cls, text):
        h, m, s = _read(text, '%H:%M:%S' if text.count(':') == 2 else '%H:%M')[3:6]
        return cls(h, m, s)
    def isoformat(self, timespec='auto'):
        text = f'{self.hour:02}:{self.minute:02}'
        if timespec != 'minutes':
            text += f':{self.second:02}'
        if timespec == 'microseconds' or (timespec == 'auto' and self.microsecond):
            text += f'.{self.microsecond:06}'
        elif timespec == 'milliseconds':
            text += f'.{self.microsecond // 1000:03}'
        return text
    def __str__(self):
        return self.isoformat()
    def strftime(self, format):
        return _write(format, (1900, 1, 1), (self.hour, self.minute, self.second), self.microsecond, None, None)
    def replace(self, hour=None, minute=None, second=None, microsecond=None):
        pick = lambda a, b: b if a is None else a
        return time(pick(hour, self.hour), pick(minute, self.minute), pick(second, self.second), pick(microsecond, self.microsecond))
    def __format__(self, spec):
        return self.strftime(spec) if spec else str(self)
    def __repr__(self):
        more = [self.second] if self.second or self.microsecond else []
        more += [self.microsecond] if self.microsecond else []
        return f"datetime.time({', '.join(str(n) for n in [self.hour, self.minute] + more)})"
    def _key(self):
        return (self.hour, self.minute, self.second, self.microsecond)
    def __eq__(self, other):
        return isinstance(other, time) and self._key() == other._key()
    def __lt__(self, other):
        return self._key() < other._key()
    def __le__(self, other):
        return self._key() <= other._key()
    def __gt__(self, other):
        return self._key() > other._key()
    def __ge__(self, other):
        return self._key() >= other._key()
    def __hash__(self):
        return hash(self._key())

class datetime(date):
    def __init__(self, year, month, day, hour=0, minute=0, second=0, microsecond=0, tzinfo=None):
        super().__init__(year, month, day)
        time.__init__(self, hour, minute, second, microsecond, tzinfo)
    @classmethod
    def _make(cls, us, tz=None):
        days, us = divmod(us, 86400000000)
        s, us = divmod(us, 1000000)
        y, m, d = _date(719163 + days)
        return cls(y, m, d, s // 3600, s // 60 % 60, s % 60, us, tz)
    @classmethod
    def now(cls, tz=None):
        s, us = _now()
        ahead = _ahead(s) if tz is None else int(tz.utcoffset(None).total_seconds())
        return cls._make((s + ahead) * 1000000 + us, tz)
    @classmethod
    def today(cls):
        return cls.now()
    @classmethod
    def utcnow(cls):
        s, us = _now()
        return cls._make(s * 1000000 + us)
    @classmethod
    def fromtimestamp(cls, t, tz=None):
        ahead = _ahead(t) if tz is None else tz.utcoffset(None).total_seconds()
        return cls._make(round((t + ahead) * 1000000), tz)
    @classmethod
    def combine(cls, date, time, tzinfo=None):
        return cls(date.year, date.month, date.day, time.hour, time.minute, time.second, time.microsecond, tzinfo)
    @classmethod
    def strptime(cls, text, format):
        *parts, offset = _read(text, format)
        return cls(*parts, None if offset is None else timezone(timedelta(seconds=offset)))
    @classmethod
    def fromisoformat(cls, text):
        body = text.replace('T', ' ')
        form = '%Y-%m-%d'
        if ' ' in body:
            form += ' %H:%M:%S' if body.count(':') >= 2 else ' %H:%M'
            if '.' in body:
                form += '.%f'
            if body[-1] == 'Z' or body[-6] in '+-':
                form += '%z'
        return cls.strptime(body, form)
    def date(self):
        return date(self.year, self.month, self.day)
    def time(self):
        return time(self.hour, self.minute, self.second, self.microsecond)
    def _us(self):
        return ((self.toordinal() - 719163) * 86400 + self.hour * 3600 + self.minute * 60 + self.second) * 1000000 + self.microsecond
    def utcoffset(self):
        return None if self.tzinfo is None else self.tzinfo.utcoffset(self)
    def tzname(self):
        return None if self.tzinfo is None else self.tzinfo.tzname(self)
    def timestamp(self):
        us = self._us()
        off = self.utcoffset()
        return (us - (_ahead(us / 1000000) * 1000000 if off is None else off._us)) / 1000000
    def astimezone(self, tz=None):
        t = self.timestamp()
        if tz is None:
            tz = timezone(timedelta(seconds=_ahead(t)), _zone(_ahead(t)))
        return type(self).fromtimestamp(t, tz)
    def replace(self, year=None, month=None, day=None, hour=None, minute=None, second=None, microsecond=None, tzinfo=...):
        pick = lambda a, b: b if a is None else a
        return type(self)(pick(year, self.year), pick(month, self.month), pick(day, self.day), pick(hour, self.hour), pick(minute, self.minute), pick(second, self.second), pick(microsecond, self.microsecond), self.tzinfo if tzinfo is ... else tzinfo)
    def timetuple(self):
        import time
        return time.strptime(self.strftime('%Y-%m-%d %H:%M:%S'), '%Y-%m-%d %H:%M:%S')
    def isoformat(self, sep='T', timespec='auto'):
        text = date.isoformat(self) + sep + time.isoformat(self, timespec)
        off = self.utcoffset()
        if off is not None:
            s = int(off.total_seconds())
            text += f"{'-' if s < 0 else '+'}{abs(s) // 3600:02}:{abs(s) // 60 % 60:02}"
        return text
    def __str__(self):
        return self.isoformat(' ')
    def strftime(self, format):
        off = self.utcoffset()
        return _write(format, (self.year, self.month, self.day), (self.hour, self.minute, self.second), self.microsecond, None if off is None else int(off.total_seconds()), self.tzname())
    def __repr__(self):
        parts = [self.year, self.month, self.day, self.hour, self.minute]
        if self.second or self.microsecond:
            parts.append(self.second)
        if self.microsecond:
            parts.append(self.microsecond)
        zone = '' if self.tzinfo is None else f', tzinfo={self.tzinfo!r}'
        return f"datetime.datetime({', '.join(map(str, parts))}{zone})"
    def __add__(self, other):
        return type(self)._make(self._us() + other._us, self.tzinfo) if isinstance(other, timedelta) else NotImplemented
    __radd__ = __add__
    def __sub__(self, other):
        if isinstance(other, timedelta):
            return type(self)._make(self._us() - other._us, self.tzinfo)
        if not isinstance(other, datetime):
            return NotImplemented
        if (self.tzinfo is None) != (other.tzinfo is None):
            raise TypeError("can't subtract offset-naive and offset-aware datetimes")
        return timedelta(microseconds=self._key() - other._key())
    def _key(self):
        off = self.utcoffset()
        return self._us() - (0 if off is None else off._us)
`);

