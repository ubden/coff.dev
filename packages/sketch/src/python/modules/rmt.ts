import { onlyListens } from '../../core.ts';
import { kindOf, Listener, LONGEST, rmt, Sender, type Pulse, type Rmt } from '../../rmt.ts';
import { wait, type Steps } from '../later.ts';
import { int, kind, MISSING } from '../native.ts';
import type { Runner } from '../runner.ts';
import { type Class, hinted, Instance, isInt, OS_ERROR, raise, type Value, VALUE_ERROR } from '../value.ts';
import { given } from './board.ts';
import { type Pin, pinOf } from './pins.ts';

/** `esp32.RMT` and `esp32.RMTRX`: signatures and errors as in esp32_rmt.c and esp32_rmtrx.c of MicroPython. */

const mine = (m: Runner): Rmt => rmt(m, m.world);
/** Microseconds between two looks at a list that is on its way. */
const PACE = 50;

/** So many blocks of memory for a number of pairs. */
function blocksFor(m: Runner, symbols: Value): number {
  const { symbols: least } = kindOf(m.world.chip.model);
  const n = given(symbols) ? int(symbols) : least;
  if (n < least || n % 2) raise(VALUE_ERROR, `num_symbols must be even and at least ${least}`);
  return Math.ceil(n / least);
}
/** The next free place for a channel. */
function room(m: Runner, n: number, blocks: number, out: boolean): void {
  const r = mine(m);
  r.drop(n);
  if (r.fits(blocks, out)) return;
  const [send, hear] = r.kind.blocks;
  const has = r.kind.shared ? send : out ? send : hear;
  hinted(OS_ERROR, `Bu çipin RMT belleğinde ${has} blok var ve hepsi dolu. Bir kanalı deinit() ile bırak ya da num_symbols değerini küçült.`, `The memory of the RMT has ${has} blocks on this chip, and all of them are taken. Let go of a channel with deinit(), or make num_symbols smaller.`, -0x105, 'ESP_ERR_NOT_FOUND');
}

class Tx extends Instance {
  /** Undefined after deinit(). */
  channel: Sender | undefined;
  readonly pin: Pin;
  readonly hertz: number;
  readonly idle: 0 | 1;
  loops = 0;
  constructor(cls: Class, pin: Pin, hertz: number, idle: 0 | 1, channel: Sender) {
    super(cls);
    this.pin = pin;
    this.hertz = hertz;
    this.idle = idle;
    this.channel = channel;
  }
}
const alive = (r: Tx): Sender => r.channel ?? raise(OS_ERROR, 'already deinitialized');
/** A list or a tuple. */
const listOf = (m: Runner, v: Value): readonly Value[] | undefined => (isInt(v) || typeof v === 'boolean' || v === null ? undefined : m.items(v));

/** The three ways to write pulses down. */
function pulsesOf(m: Runner, durations: Value, data: Value): Pulse[] {
  const [times, levels] = [listOf(m, durations), listOf(m, data)];
  const level = (v: Value): 0 | 1 => (m.truth(v) ? 1 : 0);
  if (!times && !levels) hinted(VALUE_ERROR, 'write_pulses süreler için bir liste ister: r.write_pulses((10, 20, 30), 1)', 'write_pulses takes a list of durations: r.write_pulses((10, 20, 30), 1)', "object 'int' isn't a tuple or list");
  if (times && levels && times.length !== levels.length) raise(VALUE_ERROR, 'duration and data must have same length');
  const count = (times ?? levels)!.length;
  if (!count) raise(VALUE_ERROR, 'No pulses');
  const first = levels ? 0 : level(data);
  return Array.from({ length: count }, (_, i): Pulse => {
    const ticks = int(times ? times[i]! : durations);
    if (ticks < 1 || ticks > LONGEST) m.world.note('rmt pulse', `Bir darbe 1 ile ${LONGEST} adım arasında sürebilir, listede ${ticks} var. Daha uzun süreler için resolution_hz değerini küçült.`, `A pulse can last 1 to ${LONGEST} ticks, but the list has ${ticks}. Make resolution_hz smaller for longer times.`);
    // Only 15 bits of the number get into the memory.
    return [levels ? level(levels[i]!) : ((first ^ (i & 1)) as 0 | 1), ticks & LONGEST];
  });
}

/** Whether something is on its way at the moment. */
const sends = (m: Runner, c: Sender): boolean => m.time < c.over;

function* write(m: Runner, self: Tx, durations: Value, data: Value): Steps {
  const c = alive(self);
  const list = pulsesOf(m, durations, data);
  if (sends(m, c)) {
    // The list before it goes to its end, or to the end of the round when it repeats for ever.
    const end = c.over < Infinity ? c.over : c.roundEnd(m.time);
    yield* wait(end);
  }
  const { counts, symbols } = mine(m).kind;
  if (self.loops > 1 && !counts) hinted(OS_ERROR, 'İlk ESP32 tekrarları sayamaz: loop_count(-1) ile sonsuz tekrar kullan ya da listeyi uzat.', 'The first ESP32 cannot count how often it repeats: use loop_count(-1) to repeat for ever, or make the list longer.', 95);
  if (self.loops && list.length > c.blocks * symbols * 2 - 2) hinted(OS_ERROR, `Tekrarlanan bir liste en çok ${c.blocks * symbols * 2 - 2} darbe olabilir.`, `A list that repeats can have ${c.blocks * symbols * 2 - 2} pulses at most.`, -0x102, 'ESP_ERR_INVALID_ARG');
  c.send(list, self.loops < 0 ? Infinity : self.loops || 1, m.time);
  return null;
}
function loop(m: Runner, self: Tx, count: number): void {
  const c = alive(self);
  if (count < -1) raise(VALUE_ERROR, 'arg must be -1, 0 or positive');
  if (count !== self.loops && c.looping && sends(m, c)) c.stop(m.time);
  self.loops = count;
}

const CLOCK = (m: Runner): number => mine(m).kind.clock;
/** Set by RMT.bitstream_rmt. The lights get the same pulses either way. */
const streams = new WeakMap<Runner, boolean>();
const streaming = (m: Runner, v: Value): Value => {
  if (v !== MISSING) streams.set(m, m.truth(v));
  return streams.get(m) ?? true;
};

export const RMT: Class = kind(
  'RMT(id=-1, *, pin, resolution_hz=None, clock_div=None, idle_level=False, tx_carrier=None, num_symbols=None)',
  (m: Runner, cls: Class, _id: Value, pin: Value, resolution: Value, divider: Value, idle: Value, carrier: Value, symbols: Value) => {
    if (given(resolution) && given(divider)) raise(VALUE_ERROR, 'resolution_hz and clock_div are mutually exclusive');
    if (given(resolution) && int(resolution) <= 0) raise(VALUE_ERROR, 'resolution_hz must be positive');
    if (given(divider) && (int(divider) < 1 || int(divider) > 255)) raise(VALUE_ERROR, 'clock_div must be between 1 and 255');
    const p = pinOf(m, pin);
    const r = mine(m);
    const hertz = given(divider) ? Math.floor(r.kind.clock / int(divider)) : given(resolution) ? int(resolution) : 10_000_000;
    // The clock is divided by 1 to 256.
    if (hertz > r.kind.clock || hertz < r.kind.clock / 256) hinted(OS_ERROR, `resolution_hz bu çipte ${Math.ceil(r.kind.clock / 256)} ile ${r.kind.clock} arasında olmalı. 1000000 yazarsan bir adım 1 mikrosaniyedir.`, `resolution_hz has to lie between ${Math.ceil(r.kind.clock / 256)} and ${r.kind.clock} on this chip. With 1000000 one tick is 1 microsecond.`, -0x102, 'ESP_ERR_INVALID_ARG');
    if (onlyListens(m, p.n)) hinted(OS_ERROR, `${p.n} numaralı pin yalnız giriş olabilir. Göndermek için başka bir pin seç.`, `Pin ${p.n} can only be an input. Choose another pin to send.`, -0x102, 'ESP_ERR_INVALID_ARG');
    const blocks = blocksFor(m, symbols);
    room(m, p.n, blocks, true);
    const c = r.sender(p.n, blocks, r.tickFor(hertz), m.time);
    if (given(carrier)) {
      const [freq, duty, level] = m.items(carrier) ?? [];
      if (!int(freq ?? 0)) raise(VALUE_ERROR, 'tx_carrier frequency must be >0');
      if (int(duty ?? 0) > 100) raise(VALUE_ERROR, 'tx_carrier duty must be 0..100');
      c.carrier = { hertz: int(freq!), duty: int(duty ?? 0) / 100, level: m.truth(level ?? null) ? 1 : 0 };
    }
    // It counts only from the end of the first list on.
    c.end = m.truth(idle) ? 1 : 0;
    return new Tx(cls, p, hertz, c.end, c);
  },
  {
    PULSE_MAX: LONGEST,
    'static source_freq()': (m: Runner) => CLOCK(m),
    'static bitstream_rmt(value=..., /)': streaming,
    'static bitstream_channel(value=..., /)': (m: Runner, v: Value) => {
      if (v !== MISSING && v !== null && int(v) < 0) raise(VALUE_ERROR, 'invalid channel');
      return streaming(m, v === MISSING ? v : v !== null) ? 1 : null;
    },
    'write_pulses(duration, data=True, /)': write,
    'clock_div()': (m: Runner, self: Tx) => (alive(self), Math.floor(CLOCK(m) / self.hertz)),
    *'wait_done(*, timeout=0)'(m: Runner, self: Tx, timeout: Value): Steps {
      const c = alive(self);
      const ms = int(timeout);
      if (!sends(m, c)) return true;
      if (!ms) return false;
      return (yield* wait(ms < 0 ? Infinity : m.time + ms * 1000, () => (sends(m, c) ? undefined : true), PACE)) ?? false;
    },
    'loop(enable_loop, /)': (m: Runner, self: Tx, on: Value) => loop(m, self, m.truth(on) ? -1 : 0),
    'loop_count(n, /)': (m: Runner, self: Tx, n: Value) => loop(m, self, int(n)),
    'active(value=..., /)': (m: Runner, self: Tx, on: Value) => {
      const c = alive(self);
      if (on === MISSING) return sends(m, c);
      if (m.truth(on)) raise(VALUE_ERROR, 'activate by calling write_pulses()');
      c.stop(m.time);
      return false;
    },
    'deinit|__del__()': (m: Runner, self: Tx) => {
      if (self.channel && mine(m).all.get(self.pin.n) === self.channel) mine(m).drop(self.pin.n);
      self.channel = undefined;
    },
    '__str__|__repr__()': (m: Runner, self: Tx) => (self.channel ? `RMT(pin=${self.pin.n}, source_freq=${CLOCK(m)}, resolution_hz=${self.hertz}, idle_level=${self.idle})` : 'RMT()'),
  },
);

const MOST = 0x7fffffff;
class Rx extends Instance {
  channel: Listener | undefined;
  readonly pin: Pin;
  readonly how: { symbols: number; hertz: number; min: number; max: number; minLength: number; maxLength: number; softMin: number; softMax: number };
  on = false;
  got: number[] | undefined;
  constructor(cls: Class, pin: Pin, how: Rx['how'], channel: Listener) {
    super(cls);
    this.pin = pin;
    this.how = how;
    this.channel = channel;
  }
  /** Listens for the next train of pulses. What does not fit the numbers of the program is left out without a word. */
  listen(time: number): void {
    const { symbols, hertz, softMin, softMax, minLength, maxLength } = this.how;
    this.channel!.listen(time, 2 * symbols, (all, end) => {
      // The level that stays at the end has no length.
      const pulses = all.at(-1)?.[1] ? all : all.slice(0, all.findLastIndex(([, ticks]) => ticks > 0) + 1);
      const fits = pulses.length >= minLength && pulses.length <= maxLength && pulses.every(([, ticks]) => (ticks / hertz) * 1e9 >= softMin && (ticks / hertz) * 1e9 <= softMax);
      if (fits && !this.got) this.got = pulses.map(([level, ticks]) => (level ? ticks : -ticks));
      if (this.on) this.listen(end);
    });
  }
}
const hearing = (r: Rx): Listener => r.channel ?? raise(OS_ERROR, 'already deinitialized');

export const RMTRX: Class = kind(
  `RMTRX(*, pin, num_symbols=None, min_ns=0, max_ns=0, resolution_hz=0, soft_min_len=0, soft_max_len=${MOST}, soft_min_ns=0, soft_max_ns=${MOST})`,
  (m: Runner, cls: Class, pin: Value, symbols: Value, ...rest: Value[]) => {
    const [min, max, hertz, minLength, maxLength, softMin, softMax] = rest.map((v) => int(v)) as [number, number, number, number, number, number, number];
    const blocks = blocksFor(m, symbols);
    if (min <= 0) raise(VALUE_ERROR, 'min_ns must be positive');
    if (max <= min) raise(VALUE_ERROR, 'max_ns must be bigger than min_ns');
    if (hertz <= 0) raise(VALUE_ERROR, 'resolution_hz must be positive');
    if (minLength < 0) raise(VALUE_ERROR, 'soft_min_len must be positive');
    if (minLength > maxLength) raise(VALUE_ERROR, 'soft_min_len must be less or equal than soft_max_len');
    if (softMin < 0) raise(VALUE_ERROR, 'soft_min_ns must be positive');
    if (softMin > softMax) raise(VALUE_ERROR, 'soft_min_ns must be less or equal than soft_max_ns');
    const p = pinOf(m, pin);
    const r = mine(m);
    room(m, p.n, blocks, false);
    const c = r.listener(p.n, blocks, r.tickFor(hertz), max / 1000);
    c.shortest = min / 1000;
    return new Rx(cls, p, { symbols: given(symbols) ? int(symbols) : r.kind.symbols, hertz, min, max, minLength, maxLength, softMin, softMax }, c);
  },
  {
    PULSE_MAX: LONGEST,
    'active(value=..., /)': (m: Runner, self: Rx, on: Value) => {
      if (on === MISSING) return self.on;
      const c = hearing(self);
      const { kind: chip } = mine(m);
      const now = m.truth(on);
      if (now && !self.on) {
        // The filter has a register of 8 bits that counts the clock of 80 MHz.
        const shortest = Math.floor(255e9 / chip.clock);
        if (self.how.min > shortest) hinted(OS_ERROR, `min_ns en çok ${shortest} olabilir. Daha uzun darbeleri elemek için soft_min_ns kullan.`, `min_ns can be ${shortest} at most. Use soft_min_ns to leave out longer pulses.`, -0x102, 'ESP_ERR_INVALID_ARG');
        const longest = Math.floor((chip.idle * 1e9) / self.how.hertz);
        if (self.how.max > longest) hinted(OS_ERROR, `max_ns bu resolution_hz ile en çok ${longest} olabilir. Daha uzun bir sessizlik için resolution_hz değerini küçült.`, `max_ns can be ${longest} at most with this resolution_hz. Make resolution_hz smaller for a longer silence.`, -0x102, 'ESP_ERR_INVALID_ARG');
        self.got = undefined;
        self.listen(m.time);
      }
      if (!now) {
        c.stop();
        self.got = undefined;
      }
      self.on = now;
      return now;
    },
    'get_data()': (m: Runner, self: Rx) => {
      hearing(self);
      m.world.sync(m.time);
      const { got } = self;
      self.got = undefined;
      return got ?? null;
    },
    'deinit|__del__()': (m: Runner, self: Rx) => {
      if (self.channel && mine(m).all.get(self.pin.n) === self.channel) mine(m).drop(self.pin.n);
      self.channel = undefined;
      self.on = false;
    },
    '__str__|__repr__()': (_: Runner, self: Rx) => {
      const { symbols, hertz, min, max, minLength, maxLength, softMin, softMax } = self.how;
      return `RMT RX pin=${self.pin.n} num_symbols=${symbols} resolution_hz=${hertz} min_ns=${min} max_ns=${max} soft_min_len=${minLength} soft_max_len=${maxLength} soft_min_ns=${softMin} soft_max_ns=${softMax}`;
    },
  },
);
