import { Lasting } from '../../lasting.ts';
import type { World } from '../../machine.ts';
import type { Runner } from '../runner.ts';
import { data, float, int, kind, MISSING, type Table } from '../native.ts';
import { Bytes, Class, hinted, Instance, raise, Tuple, TYPE_ERROR, VALUE_ERROR, type Value } from '../value.ts';
import { callable, each, familyOf, given } from './board.ts';
import { calendar, now } from './time.ts';

/** machine.Timer, machine.WDT, machine.RTC, and why the board started. */

type Alarm = ReturnType<Runner['at']>;

class Timer extends Instance {
  readonly id: number;
  periodic = true;
  /** Microseconds between two calls. */
  period = 0;
  callback: Value = null;
  /** Moment of the last call. */
  last = 0;
  private alarm: Alarm | undefined;
  constructor(cls: Class, id: number) {
    super(cls);
    this.id = id;
  }
  start(m: Runner): void {
    this.stop(m);
    this.last = m.time;
    const next = (time: number): void => {
      this.alarm = m.at(time, () => {
        this.alarm = undefined;
        this.last = time;
        // A call that comes too late does not shift the ones after it.
        if (this.periodic) next(time + this.period);
        if (this.callback !== null && !m.interrupt(this.callback, this)) m.world.note('timer full', 'Timer fonksiyonu, bir önceki çağrısı bitmeden yeniden çağrılıyor. Daha uzun bir period ver ya da fonksiyonu kısalt.', 'The function of the timer is called again before it has finished. Give it a longer period, or make the function shorter.');
      });
    };
    next(m.time + this.period);
  }
  stop(m: Runner): void {
    if (this.alarm) m.cancel(this.alarm);
    this.alarm = undefined;
  }
}

function setTimer(m: Runner, self: Timer, how: Value, callback: Value, period: Value, tick: Value, freq: Value): void {
  const family = familyOf(m);
  self.periodic = int(how) !== 0;
  if (given(freq)) {
    const hertz = float(freq);
    if (hertz <= 0) raise(VALUE_ERROR, 'invalid freq');
    self.period = 1e6 / hertz;
  } else if (given(period)) self.period = (int(period) * 1e6) / (given(tick) ? int(tick) : 1000);
  else if (family === 'rp2040') self.period = 0xffffffff * 1000;
  if (self.period < 1) self.period = 1;
  if (given(callback)) {
    if (!callable(m, callback)) hinted(VALUE_ERROR, 'callback için fonksiyonun adı parantezsiz yazılır: callback=yanson, callback=yanson() değil.', 'callback takes the name of the function without brackets: callback=blink, not callback=blink().', 'callback must be callable');
    self.callback = callback;
  } else self.callback = null;
  self.start(m);
}

const TIMER = each((family) => {
  const values = `mode=1, callback=None, period=${family === 'rp2040' ? 'None' : '-1'}, tick_hz=1000, freq=None`;
  const set = (m: Runner, self: Timer, ...v: Value[]) => setTimer(m, self, v[0], v[1], typeof v[2] === 'number' && v[2] < 0 ? null : v[2], v[3], v[4]);
  const show = (_: Runner, self: Timer) => {
    const how = self.periodic ? 'PERIODIC' : 'ONE_SHOT';
    return family === 'rp2040' ? `Timer(mode=${how}, tick_hz=1000000, period=${Math.round(self.period)})` : `Timer(${self.id}, mode=${how}, period=${Math.round(self.period / 1000)})`;
  };
  const table: Table = {
    ONE_SHOT: 0,
    PERIODIC: 1,
    [`init(*, ${values})`]: set,
    'deinit()': (m: Runner, self: Timer) => self.stop(m),
    ...(family === 'esp32' && { 'value()': (m: Runner, self: Timer) => Math.floor((m.time - self.last) / 1000) }),
    '__str__()': show,
    '__repr__()': show,
  };
  return kind(`Timer(id${family === 'esp32' ? '' : '=-1'}, *, ${values})`, (m: Runner, cls: Class, number: Value, ...v: Value[]) => {
    const id = int(number);
    if (family === 'rp2040' && id !== -1) hinted(VALUE_ERROR, 'Pico\'da Timer numarasız yazılır: Timer(period=1000, callback=...)', 'On the Pico a Timer has no number: Timer(period=1000, callback=...)', "Timer doesn't exist");
    if (family === 'esp32') {
      const count = /c3|c6|h2/.test(m.world.chip.model) ? 2 : 4;
      if (id < 0 || id >= count) hinted(VALUE_ERROR, `Bu çipte Timer numarası 0 ile ${count - 1} arasındadır: Timer(0)`, `On this chip the number of a Timer is from 0 to ${count - 1}: Timer(0)`, 'invalid Timer number');
    }
    const all = m.keep('timers', () => new Map<number, Timer>());
    let timer = id >= 0 ? all.get(id) : undefined;
    if (!timer) timer = new Timer(cls, id);
    if (id >= 0) all.set(id, timer);
    // Without any value the timer only starts with `init`.
    if (v[1] !== null || v[4] !== null || (v[2] !== null && v[2] !== -1)) set(m, timer, ...v);
    return timer;
  }, table);
});
export const timerClass = (m: Runner | undefined): Class => TIMER[m ? familyOf(m) : 'rp2040'];

// ---- why the board started

/** What a board remembers while its program starts again. */
interface Memory {
  cause: 'power' | 'button' | 'reset' | 'watchdog' | 'deep';
  /** The start of the program that this is about. */
  start: number;
  /** What ended the last sleep: 2 and 3 a pin, 4 the clock, 5 a touch. */
  reason: number;
  /** Bytes that `RTC().memory(...)` keeps. */
  memory: Uint8Array;
  /** What `esp32.NVS` keeps, by namespace. */
  readonly store: Map<string, Map<string, number | Uint8Array>>;
}
const lasting = new WeakMap<World, Memory>();
const stores = new Lasting<Memory['store']>();
export function lastingOf(m: Runner): Memory {
  let l = lasting.get(m.world);
  const start = m.world.starts ?? 0;
  if (!l) lasting.set(m.world, (l = { cause: 'power', start, reason: 0, memory: new Uint8Array(), store: stores.of(m.world, () => new Map()) }));
  // Nobody asked for this start: the person pressed the button or gave the power back.
  if (l.start < start) {
    Object.assign(l, { cause: 'button', start, reason: 0 });
    // Its button switches an ESP32 off for a moment, and the memory that stays awake forgets.
    if (m.world.chip.family === 'esp32') l.memory = new Uint8Array();
  }
  return l;
}
/** What wakes a sleeping ESP32 besides the clock, set in the module esp32. */
interface Wake {
  one: number | undefined;
  oneLevel: 0 | 1;
  some: number[];
  someLevel: 0 | 1;
  touch: boolean;
}
export const wakeOf = (m: Runner): Wake => m.keep('wake', () => ({ one: undefined, oneLevel: 0, some: [], someLevel: 0, touch: false }));

/** The program starts from its first line again. */
export function restart(m: Runner, cause: Memory['cause'], ...why: Parameters<Runner['world']['restart']>): void {
  const l = lastingOf(m);
  l.cause = cause;
  l.start = (m.world.starts ?? 0) + 1;
  if (cause !== 'deep') l.reason = 0;
  m.world.restart(...why);
  m.rest();
}

class Watchdog extends Instance {
  alarm: Alarm | undefined;
  us = 0;
}
const feed = (m: Runner, self: Watchdog) => {
  if (self.alarm) m.cancel(self.alarm);
  self.alarm = m.at(m.time + self.us, () => {
    restart(m, 'watchdog', 'wdt', 'Bekçi (WDT) kartı yeniden başlattı, çünkü wdt.feed() zamanında çağrılmadı.', 'The watchdog (WDT) started the board again because wdt.feed() was not called in time.');
  });
};
export const WDT = kind(
  'WDT(id=0, timeout=5000)',
  (m: Runner, cls: Class, id: Value, timeout: Value) => {
    if (int(id) !== 0) raise(VALUE_ERROR, `WDT(${int(id)}) doesn't exist`);
    const ms = int(timeout);
    const family = familyOf(m);
    const least = family === 'esp32' ? 1000 : 1;
    // The counter of the Pico has room for no more than this.
    const most = m.world.chip.model.startsWith('rp2350') ? 16_777 : family === 'rp2040' ? 8388 : Infinity;
    if (ms < least) raise(VALUE_ERROR, 'WDT timeout too short');
    if (ms > most) hinted(VALUE_ERROR, `WDT bu kartta en çok ${most} ms bekler.`, `The WDT of this board waits for ${most} ms at most.`, `timeout exceeds ${most}`);
    const dog = m.keep('wdt', () => new Watchdog(cls));
    dog.us = (family === 'esp8266' ? 3200 : ms) * 1000;
    feed(m, dog);
    return dog;
  },
  { 'feed()': feed },
);

// ---- the clock

const Y2K = 946_684_800;
/** Sets the clock of the board, given in seconds since 1970. */
export const setClock = (m: Runner, seconds: number): void => {
  m.clock = seconds - (familyOf(m) === 'rp2040' ? 0 : Y2K) - m.time / 1e6;
};
const RTC = each((family) => {
  const datetime = (m: Runner, _: Instance, v: Value) => {
    if (v === MISSING) {
      const [y, mo, d, h, mi, s, week] = calendar(m, now(m)).items as number[];
      return new Tuple([y, mo, d, week, h, mi, s, family === 'rp2040' ? 0 : Math.floor((((now(m) % 1) + 1) % 1) * (family === 'esp32' ? 1e6 : 1000))]);
    }
    const t = m.items(v);
    if (t?.length !== 8) hinted(t ? VALUE_ERROR : TYPE_ERROR, 'Saat sekiz sayıyla verilir: (yıl, ay, gün, haftanın günü, saat, dakika, saniye, 0)', 'The time is given with eight numbers: (year, month, day, day of the week, hours, minutes, seconds, 0)', t ? `requested length 8 but object has length ${t.length}` : 'object is not a tuple or list');
    const [y, mo, d, , h, mi, s] = t!.map((x) => int(x)) as [number, number, number, number, number, number, number];
    setClock(m, Date.UTC(y, mo - 1, d, h, mi, s) / 1000);
    return null;
  };
  const table: Table = {
    'datetime(value=..., /)': datetime,
    ...(family !== 'rp2040' && {
      // `init` has the hour where `datetime` has the day of the week.
      'init(value, /)': (m: Runner, _: Instance, v: Value) => {
        const t = m.items(v) ?? raise(TYPE_ERROR, 'object is not a tuple or list');
        const [y, mo, d, h = 0, mi = 0, s = 0] = t.map((x) => int(x)) as [number, number, number, number, number, number];
        setClock(m, Date.UTC(y, mo - 1, d, h, mi, s) / 1000);
      },
      'memory(data=..., /)': (m: Runner, _: Instance, v: Value) => {
        const l = lastingOf(m);
        if (v === MISSING) return new Bytes(l.memory.slice());
        const bytes = data(v);
        if (bytes.length > (family === 'esp32' ? 2048 : 492)) raise(VALUE_ERROR, 'buffer too long');
        l.memory = bytes.slice();
        return null;
      },
    }),
    ...(family === 'esp8266' && {
      ALARM0: 0,
      'irq(*, trigger=0, handler=None, wake=0)': () => null,
      'alarm(id, time, /)': (m: Runner, _: Instance, _id: Value, ms: Value) => void (m.keep('rtc alarm', () => ({ ms: 0 })).ms = int(ms)),
    }),
  };
  return kind('RTC(id=0)', (_: Runner, cls: Class) => new Instance(cls), table);
});
export const rtcClass = (m: Runner | undefined): Class => RTC[m ? familyOf(m) : 'esp32'];
