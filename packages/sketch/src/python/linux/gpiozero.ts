import { shift } from '../../libraries/spi.ts';
import { closest } from '../../problem.ts';
import { core, given } from '../modules/board.ts';
import { Call, call, wait, type Steps } from '../later.ts';
import { apply, computer, data, field, float, func, int, kind, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { ATTRIBUTE_ERROR, Bound, Class, Exc, Float, Fn, Instance, isInt, made, Native, OBJECT, Raised, Tuple, TYPE, type Named, type Value } from '../value.ts';
import { NAMES } from './gpiozero-parts.ts';
import { BOOTED } from './clock.ts';
import { Caller, HEADER, headerOf, hear, lineAt, mishap, waiting, type Line, type Pull } from './pins.ts';
import { beside, until } from './work.ts';

/**
 * gpiozero 2: lights, buttons, motors and sensors in few words. Most programs for a Raspberry Pi use it.
 *
 * It is a program in Python on a real board, and it is one here as well, so that lights blink with threads and a person sees the same
 * traceback. Only the names, the limits and what they do come from https://gpiozero.readthedocs.io, the program is our own. What moves
 * pins and what has to be exact in time stands above it in TypeScript.
 */

// ---- pins

/** Numbers of wiringPi, which gpiozero takes as "WPI0". */
const WIRING = [17, 18, 27, 22, 23, 24, 25, 4, 2, 3, 8, 7, 10, 9, 11, 14, 15, , , , , 5, 6, 13, 19, 26, 12, 16, 20, 21, 0, 1];
function numberOf(v: Value): number | undefined {
  if (isInt(v)) return Number(v) >= 0 && Number(v) <= 27 ? Number(v) : undefined;
  if (typeof v !== 'string') return undefined;
  const [, way, digits] = /^(GPIO|BCM|BOARD|J8:|WPI)?(\d+)$/i.exec(v) ?? [];
  if (!digits) return undefined;
  const n = Number(digits);
  const kind = (way ?? '').toUpperCase();
  const gpio = kind === 'BOARD' || kind === 'J8:' ? HEADER.get(n) : kind === 'WPI' ? WIRING[n] : n;
  return gpio !== undefined && gpio <= 27 ? gpio : undefined;
}

class Pin extends Instance {
  readonly line: Line;
  /** Ends the listening for changes. */
  stop: (() => void) | undefined;
  constructor(line: Line) {
    super(PIN);
    this.line = line;
  }
}
/** The functions of the program that hear of a pin run in one thread of the library lgpio. A mistake in one of them ends it. */
const callers = (m: Runner): Caller =>
  m.keep('gpiozero', () => new Caller((_, e) => (mishap(m, e, 'Exception in thread Thread-1:\n', 'Bu, when_pressed gibi bir olayın çağırdığı işlevin içinde oldu. gpiozero bundan sonra hiçbir pini dinlemez. Hatayı düzelt ve programı yeniden başlat.', 'It happened in a function that an event such as when_pressed calls. From now on gpiozero listens to no pin at all. Correct the mistake and start the program again.'), false)));
const PIN = kind('Pin', undefined, {
  __module__: 'gpiozero.pins.lgpio',
  number: field((_, self: Pin) => self.line.n),
  '__repr__()': (_: Runner, self: Pin) => self.line.name,
  '__str__()': (_: Runner, self: Pin) => self.line.name,
  info: field((_, self: Pin) => new Tuple([headerOf(self.line.n), self.line.name])),
  function: field((_, self: Pin) => (self.line.way === 'out' ? 'output' : 'input')),
  state: field((m, self: Pin) => self.line.get(m), (m, self: Pin, v) => self.line.set(m, float(v) > 0 ? 1 : 0)),
  'input(pull)': (m: Runner, self: Pin, pull: Value) => self.line.input(m, pull as Pull),
  'output(state)': (m: Runner, self: Pin, v: Value) => self.line.output(m, given(v) ? (m.truth(v) ? 1 : 0) : self.line.out),
  'read()': (m: Runner, self: Pin) => (m.took(10), self.line.get(m)),
  'write(state)': (m: Runner, self: Pin, v: Value) => (m.took(10), self.line.set(m, m.truth(v) ? 1 : 0)),
  'pulse(duty, hertz)': (m: Runner, self: Pin, duty: Value, hertz: Value) => (m.took(10), self.line.pulse(m, float(duty), float(hertz))),
  /** `bounce`: seconds for which a new level has to stay before it counts, as the kernel filters it. */
  'listen(fn, bounce)': (m: Runner, self: Pin, fn: Value, bounce: Value) => {
    const { line } = self;
    const tell = (level: 0 | 1, time: number) => callers(m).add(m, fn, new Float(time / 1e6 + BOOTED), level);
    const pause = bounce === null ? 0 : float(bounce) * 1e6;
    let said = m.world.level(line.n);
    let turn = 0;
    self.stop = hear(m, line.n, (level, time) => {
      if (!pause) return tell(level, time);
      const mine = ++turn;
      m.at(time + pause, () => {
        if (mine !== turn || level === said || !self.stop) return;
        said = level;
        tell(level, m.time);
      });
    });
  },
  'deaf()': (_: Runner, self: Pin) => {
    self.stop?.();
    self.stop = undefined;
  },
  'close()': (m: Runner, self: Pin) => {
    self.stop?.();
    self.stop = undefined;
    self.line.free(m);
  },
});

// ---- work beside the program

/** What goes on in the background: a light that blinks, values of a source. */
class Job extends Instance {
  readonly name: Value;
  /** Somebody wants it to end. */
  over = false;
  /** It has come to its first pause. */
  begun = false;
  thread = 0;
  constructor(cls: Class, name: Value) {
    super(cls);
    this.name = name;
  }
}
interface Busy {
  jobs: Set<Job>;
  /** An event that calls a function of the program. */
  event: string | undefined;
}
const busyOf = (m: Runner): Busy =>
  m.keep('gpiozero busy', () => {
    const b: Busy = { jobs: new Set(), event: undefined };
    waiting(m, () => b.event ?? [...b.jobs].map((j) => j.name).find((n): n is string => typeof n === 'string'));
    return b;
  });
const JOB = kind('_Job(name)', (_: Runner, cls: Class, name: Value) => new Job(cls, name), {
  *'start(fn, *args)'(m: Runner, self: Job, fn: Value, args: Value[]): Steps {
    const { jobs } = busyOf(m);
    jobs.add(self);
    self.thread = beside(m, func('run()', function* (): Steps {
      try {
        yield* call(fn, self, ...args);
      } catch (e) {
        if (!(e instanceof Raised)) throw e;
        // A device that was closed in the meantime is no mistake.
        if (!/Closed$/.test(e.exc.cls.name)) mishap(m, e, `Exception in thread Thread-${self.thread}:\n`, 'Bu, arka planda süren bir işte oldu. O iş durdu, program sürüyor.', 'It happened in something that goes on in the background. That has stopped, the program goes on.');
      }
      self.thread = 0;
      jobs.delete(self);
      return null;
    }), true);
    // Work of the library itself, such as looking how long a button is held, keeps no device alive.
    if (self.name === null) m.weak.add(self.thread);
    // A new thread gets its turn at once, so a light that blinks is on when the program goes on.
    yield* wait(m.time + 2000, () => (self.begun || !self.thread ? true : undefined));
    return null;
  },
  over: field((_, self: Job) => self.over),
  /** Sleeps, and says whether it is time to stop. */
  *'wait(seconds)'(m: Runner, self: Job, seconds: Value): Steps {
    self.begun = true;
    if (self.over) return true;
    return (yield* wait(until(m, seconds), () => (self.over ? true : undefined))) === true;
  },
  /** Waits until it has really stopped, so that it does not move the pin once more afterwards. */
  *'stop()'(m: Runner, self: Job): Steps {
    self.over = true;
    if (self.thread && m.threads.id !== self.thread) yield* wait(Infinity, () => (self.thread ? undefined : true));
    return null;
  },
});

/** Sends the pulse of an HC-SR04 and measures its echo in seconds. None when there is none. */
function* echo(m: Runner, trigger: Pin, back: Pin): Steps {
  const [out, n] = [trigger.line, back.line.n];
  out.set(m, 1);
  m.sleep(10);
  out.set(m, 0);
  const at = (level: 0 | 1, long: number) => wait(m.time + long, () => (m.world.level(n) === level ? true : undefined), 2);
  if ((yield* at(1, 100_000)) !== true) return null;
  const from = m.time;
  if ((yield* at(0, 100_000)) !== true) return null;
  return new Float((m.time - from) / 1e6);
}
/** Empties a capacitor over the pin and measures how long it takes until the light lets it fill again. */
function* charge(m: Runner, pin: Pin, limit: Value): Steps {
  const { line } = pin;
  const most = float(limit) * 1e6;
  line.output(m, 0);
  yield* wait(m.time + 100_000);
  line.input(m, 'off');
  const from = m.time;
  yield* wait(from + most, () => (m.world.level(line.n) ? true : undefined), 5);
  return new Float(Math.min(1, (m.time - from) / most));
}

/** One of the chips with SPI: pulls its pin down, sends the bytes and gives those that come back. */
class Wires extends Instance {
  readonly pins: readonly [clock: Line, out: Line, back: Line, select: Line];
  readonly hertz: number;
  constructor(cls: Class, pins: readonly [Line, Line, Line, Line], hertz: number) {
    super(cls);
    this.pins = pins;
    this.hertz = hertz;
  }
}
const WIRES = kind('_Wires(clock, mosi, miso, select, hertz)', (m: Runner, cls: Class, clock: Value, out: Value, back: Value, select: Value, hertz: Value) => {
  const w = new Wires(cls, [lineAt(m, int(clock)), lineAt(m, int(out)), lineAt(m, int(back)), lineAt(m, int(select))], int(hertz));
  const [c, o, b, s] = w.pins;
  s.output(m, 1);
  c.output(m, 0);
  o.output(m, 0);
  b.input(m, 'off');
  for (const l of w.pins) l.way = 'SPI';
  return w;
}, {
  'transfer(bytes)': (m: Runner, self: Wires, bytes: Value) => {
    const [clock, out, back, select] = self.pins;
    select.set(m, 0);
    m.took(50);
    const got = shift(core(m), { clock: clock.n, out: out.n, in: back.n, mode: 0 }, Array.isArray(bytes) ? bytes.map((b) => int(b)) : data(bytes), self.hertz);
    select.set(m, 1);
    return got;
  },
  /** `shared`: another chip still uses the three other pins. */
  'close(shared)': (m: Runner, self: Wires, shared: Value) => {
    for (const l of m.truth(shared) ? self.pins.slice(3) : self.pins) l.free(m);
  },
});

// ---- the class of all classes

/** Once an object is made, a wrong name is a mistake and no new variable: `button.when_presed = ...` */
const META = kind('GPIOMeta', undefined, {
  *'__call__(*args, **named)'(m: Runner, cls: Class, args: Value[], named: Named): Steps {
    const o = new Instance(cls);
    // Nobody but this function holds it until it is ready.
    m.open.add(o);
    try {
      yield new Call(cls.find('__init__')!, [o, ...args], named);
    } finally {
      m.open.delete(o);
    }
    o.attrs.set('_made', true);
    // `led = LED(27)` throws away what led was before.
    m.at(m.time + 50, () => m.part());
    return o;
  },
}, TYPE);
const plain = () => OBJECT.more!.get('__setattr__') as Native;
const NAMED = func('__setattr__(self, name, value, /)', (m: Runner, self: Instance, name: string, v: Value) => {
  if (self.attrs.has('_made') && !self.attrs.has(name) && self.cls.find(name) === undefined) {
    const near = closest(name, self.cls.order.flatMap((c) => [...c.attrs.keys()]).filter((k) => !k.startsWith('_')));
    const exc = made(ATTRIBUTE_ERROR, [`'${self.cls.name}' object has no attribute '${name}'`], { about: name, of: self });
    exc.hint = { tr: `${self.cls.name} nesnesinde ${name} diye bir özellik yok.${near ? ` ${near} demek istemiş olabilirsin.` : ''}`, en: `A ${self.cls.name} has nothing called ${name}.${near ? ` Maybe you mean ${near}.` : ''}` };
    throw new Raised(exc);
  }
  return apply(m, plain(), [self, name, v]);
});

/** How many values a function must get. An event gives it none, or the device. */
function asks(m: Runner, fn: Value): number {
  if (fn instanceof Bound) return Math.max(0, asks(m, fn.fn) - 1);
  if (fn instanceof Fn) return fn.code.positional - fn.defaults.length;
  if (fn instanceof Native) return fn.way.params.slice(0, fn.way.positional).filter((p) => p.needed).length;
  const call = fn instanceof Class ? fn.find('__init__') : fn instanceof Instance ? m.method(fn, '__call__') : undefined;
  return fn instanceof Class && call instanceof Fn ? asks(m, call) - 1 : call === undefined || fn instanceof Class ? 0 : asks(m, call);
}

/** Devices that nobody holds any more. They close themselves, as `__del__` of the real library does. */
const lostOf = (m: Runner): Instance[] => m.keep('gpiozero lost', () => []);
const SWEEP = func('_sweep()', function* (m: Runner): Steps {
  m.part();
  const lost = lostOf(m);
  while (lost.length) yield* call(m.attr(lost.shift()!, 'close'));
  return null;
});

const TOOLS: Table = {
  _sweep: SWEEP,
  '_watch(device)': (m: Runner, device: Instance) => m.watch(device, () => {
    if (lostOf(m).push(device) === 1) m.interrupt(SWEEP);
  }),
  '_unwatch(device)': (m: Runner, device: Value) => m.unwatch(device),
  /** A list of all devices holds none of them. */
  '_weak(box)': (m: Runner, box: Value) => (m.weak.add(box), box),
  _Job: JOB, _Wires: WIRES,
  '_number(spec)': (_: Runner, spec: Value) => numberOf(spec) ?? null,
  '_pin(n)': (m: Runner, n: Value) => new Pin(lineAt(m, int(n))),
  '_header(n)': (_: Runner, n: Value) => headerOf(int(n)) ?? null,
  '_meta(cls)': (_: Runner, cls: Class) => {
    cls.meta = META;
    cls.attrs.set('__setattr__', NAMED);
    return cls;
  },
  '_asks(fn)': asks,
  _echo: func('_echo(trigger, echo)', echo),
  _charge: func('_charge(pin, limit)', charge),
  '_model()': (m: Runner) => m.world.chip.model,
  /** An event with a function: the program has to go on, or nobody hears it. */
  '_event(name)': (m: Runner, name: Value) => void (busyOf(m).event = name as string),
  /** Puts a sentence for the person next to an exception. */
  '_hint(exc, tr, en)': (_: Runner, exc: Exc, tr: Value, en: Value) => {
    exc.hint = { tr: tr as string, en: en as string };
    return exc;
  },
  '_note(key, tr, en)': (m: Runner, key: Value, tr: Value, en: Value) => m.world.note(`gpiozero ${key as string}`, tr as string, en as string),
};

const SOURCE = `
import atexit
from collections import OrderedDict, deque, namedtuple
from itertools import chain, count, cycle
from math import log2
from statistics import mean, median
from threading import Event, Lock
from time import monotonic, sleep
import warnings
from gpiozero.exc import ${NAMES}
from gpiozero.tones import Tone
__version__ = '2.0.1'

def _pin_of(spec):
    n = _number(spec)
    if n is None:
        raise _hint(PinInvalidPin(f'{spec!r} is not a valid pin name'), f'{spec!r} diye bir pin yok. Pinin numarası GPIO yazısının yanındaki sayıdır, 0 ile 27 arasındadır: LED(17). Karttaki sırasıyla yazmak için: LED("BOARD11")', f'There is no pin {spec!r}. Use the number next to GPIO, from 0 to 27: LED(17). By its place in the header it is LED("BOARD11")')
    return n

# ---- all devices

_owners = _weak({})
_open = _weak([])
class ValuesMixin:
    @property
    def values(self):
        while True:
            try:
                yield self.value
            except DeviceClosed:
                break
@_meta
class Device(ValuesMixin):
    pin_factory = None
    def __init__(self, *, pin_factory=None):
        if pin_factory is not None:
            self.pin_factory = pin_factory
        self._job = None
        _open.append(self)
        _watch(self)
    def __repr__(self):
        if self.closed:
            return f'<gpiozero.{type(self).__name__} object closed>'
        return f'<gpiozero.{type(self).__name__} object{self._about()}>'
    def _about(self):
        return ''
    def _check_open(self):
        if self.closed:
            raise DeviceClosed(f'{type(self).__name__} is closed or uninitialized')
    def close(self):
        if self in _open:
            _open.remove(self)
        _unwatch(self)
    @property
    def closed(self):
        return self not in _open
    @property
    def value(self):
        raise NotImplementedError
    @property
    def is_active(self):
        return bool(self.value)
    def __enter__(self):
        return self
    def __exit__(self, *args):
        self.close()
def _shutdown():
    for device in _open[::-1]:
        device.close()
atexit.register(_shutdown)

class SourceMixin:
    _source = None
    _source_job = None
    _source_delay = 0.01
    @property
    def source(self):
        return self._source
    @source.setter
    def source(self, value):
        if self._source_job:
            self._source_job.stop()
            self._source_job = None
        if getattr(value, 'values', None) is not None and not isinstance(value, (list, tuple, dict)):
            value = value.values
        self._source = value
        if value is not None:
            self._source_job = _Job('source')
            self._source_job.start(self._copy, value)
    def _copy(self, job, values):
        for v in values:
            if job.over:
                break
            self.value = v
            if job.wait(self._source_delay):
                break
    @property
    def source_delay(self):
        return self._source_delay
    @source_delay.setter
    def source_delay(self, value):
        if value < 0:
            raise ValueError('source_delay must be 0 or greater')
        self._source_delay = float(value)
    def close(self):
        self.source = None
        super().close()

# Runs steps of (state, seconds): beside the program, or the program waits for them.
def _play(device, name, put, steps, n, background):
    device._stop_blink()
    job = _Job(name)
    if background:
        device._job = job
        job.start(_steps, put, steps, n)
    else:
        _steps(job, put, steps, n)
def _steps(job, put, steps, n):
    for _ in count() if n is None else range(n):
        for state, seconds in steps:
            put(state)
            if job.wait(seconds):
                return
def _fades(on_time, off_time, fade_in_time, fade_out_time):
    steps = [(i / (fade_in_time * 25), 1 / 25) for i in range(int(fade_in_time * 25))]
    steps.append((1, on_time))
    steps += [(1 - i / (fade_out_time * 25), 1 / 25) for i in range(int(fade_out_time * 25))]
    return steps + [(0, off_time)]

class GPIODevice(Device):
    _pin = None
    def __init__(self, pin=None, *, pin_factory=None):
        super().__init__(pin_factory=pin_factory)
        if pin is None:
            self.close()
            raise _hint(GPIOPinMissing('No pin given'), f'Pinin numarası eksik: {type(self).__name__}(17)', f'The number of the pin is missing: {type(self).__name__}(17)')
        try:
            n = _pin_of(pin)
            if n in _owners:
                _sweep()
            other = _owners.get(n)
            if other is not None:
                raise _hint(GPIOPinInUse(f'pin GPIO{n} is already in use by {other!r}'), f'GPIO{n} pinini programda zaten bir {type(other).__name__} kullanıyor. Aynı pin için ikinci bir nesne yapma, döngünün içinde de yapma. İşi biten nesneyi close() bırakır.', f'{"An" if type(other).__name__.startswith(("A", "E", "I", "O", "LED", "MCP", "RGB")) else "A"} {type(other).__name__} in this program uses GPIO{n} already. Do not make a second object for the same pin, and none inside of a loop. close() lets go of one that is no longer needed.')
        except GPIOZeroError:
            super().close()
            raise
        self._pin = _pin(n)
        _owners[n] = self
    def close(self):
        super().close()
        if self._pin is not None:
            _owners.pop(self._pin.number, None)
            self._pin.close()
            self._pin = None
    @property
    def closed(self):
        return self._pin is None
    def _check_open(self):
        if self.closed:
            raise GPIODeviceClosed(f'{type(self).__name__} is closed or uninitialized')
    @property
    def pin(self):
        return self._pin
    def _read(self):
        self._check_open()
        return self._pin.read()
    @property
    def value(self):
        return self._read()
    def _about(self):
        return f' on pin {self._pin!r}, is_active={self.is_active}'

# ---- outputs

class OutputDevice(SourceMixin, GPIODevice):
    # The board of lights that makes it blink.
    _board = None
    def __init__(self, pin=None, *, active_high=True, initial_value=False, pin_factory=None):
        super().__init__(pin, pin_factory=pin_factory)
        self._active_high = bool(active_high)
        self._pin.output(None if initial_value is None else bool(initial_value) == self._active_high)
    def _read(self):
        self._check_open()
        return int((self._pin.read() == 1) == self._active_high)
    def _write(self, value):
        self._check_open()
        self._pin.write(bool(value) == self._active_high)
    def on(self):
        self._write(True)
    def off(self):
        self._write(False)
    def toggle(self):
        if self.is_active:
            self.off()
        else:
            self.on()
    @property
    def value(self):
        return self._read()
    @value.setter
    def value(self, value):
        self._write(value)
    @property
    def active_high(self):
        return self._active_high
    @active_high.setter
    def active_high(self, value):
        self._active_high = bool(value)
    def _stop_blink(self):
        if self._board is not None:
            self._board._let_go(self)
        if self._job:
            self._job.stop()
            self._job = None
    def close(self):
        if not self.closed:
            self._stop_blink()
        super().close()
    def _about(self):
        return f' on pin {self._pin!r}, active_high={self.active_high}, is_active={self.is_active}'
class DigitalOutputDevice(OutputDevice):
    @property
    def value(self):
        return self._read()
    @value.setter
    def value(self, value):
        self._stop_blink()
        self._write(value)
    def on(self):
        self._stop_blink()
        self._write(True)
    def off(self):
        self._stop_blink()
        self._write(False)
    def blink(self, on_time=1, off_time=1, n=None, background=True):
        _play(self, 'blink()', self._write, [(True, on_time), (False, off_time)], n, background)
class LED(DigitalOutputDevice):
    @property
    def is_lit(self):
        return self.is_active
class Buzzer(DigitalOutputDevice):
    beep = DigitalOutputDevice.blink

class PWMOutputDevice(OutputDevice):
    def __init__(self, pin=None, *, active_high=True, initial_value=0, frequency=100, pin_factory=None):
        if not 0 <= initial_value <= 1:
            raise OutputDeviceBadValue('initial_value must be between 0 and 1')
        super().__init__(pin, active_high=active_high, initial_value=False, pin_factory=pin_factory)
        self._state = float(initial_value)
        self._frequency = None
        self.frequency = frequency
    def _write(self, value):
        self._check_open()
        if not 0 <= value <= 1:
            raise _hint(OutputDeviceBadValue('PWM value must be between 0 and 1'), f'Parlaklık ya da hız 0 ile 1 arasında bir sayıdır, {value} olamaz. Yüzde 50 için 0.5 yazılır.', f'The brightness or speed is a number from 0 to 1, not {value}. For 50 percent write 0.5.')
        self._state = float(value)
        self._show()
    def _show(self):
        duty = self._state if self._active_high else 1 - self._state
        if self._frequency is None:
            self._pin.write(0)
        else:
            self._pin.pulse(duty, self._frequency)
    def _read(self):
        self._check_open()
        return self._state
    @property
    def value(self):
        return self._read()
    @value.setter
    def value(self, value):
        self._stop_blink()
        self._write(value)
    @property
    def is_active(self):
        return self.value != 0
    @property
    def frequency(self):
        return self._frequency
    @frequency.setter
    def frequency(self, value):
        if value is not None and not 0.1 <= value <= 10000:
            raise _hint(ValueError(f'invalid frequency {value}'), 'gpiozero bu pinlerde saniyede en çok 10000 darbe yapar.', 'gpiozero makes at most 10000 pulses a second on these pins.')
        self._frequency = value
        self._show()
    def on(self):
        self._stop_blink()
        self._write(1)
    def off(self):
        self._stop_blink()
        self._write(0)
    def toggle(self):
        self._stop_blink()
        self.value = 1 - self.value
    def blink(self, on_time=1, off_time=1, fade_in_time=0, fade_out_time=0, n=None, background=True):
        _play(self, 'blink()', self._write, _fades(on_time, off_time, fade_in_time, fade_out_time), n, background)
    def pulse(self, fade_in_time=1, fade_out_time=1, n=None, background=True):
        _play(self, 'pulse()', self._write, _fades(0, 0, fade_in_time, fade_out_time), n, background)
class PWMLED(PWMOutputDevice):
    @property
    def is_lit(self):
        return self.is_active

class TonalBuzzer(SourceMixin, Device):
    def __init__(self, pin=None, *, initial_value=None, mid_tone=Tone('A4'), octaves=1, pin_factory=None):
        if not 0 < octaves <= 9:
            raise ValueError('octaves must be between 1 and 9')
        self._mid_tone = Tone(mid_tone)
        self._octaves = octaves
        self.pwm_device = PWMOutputDevice(pin=pin, pin_factory=pin_factory)
        super().__init__(pin_factory=pin_factory)
        self._tone = None
        if initial_value is None:
            self.stop()
        else:
            self.value = initial_value
    def close(self):
        super().close()
        self.pwm_device.close()
    def play(self, tone):
        if tone is None:
            self._tone = None
            return self.pwm_device.off()
        if not isinstance(tone, Tone):
            tone = Tone(tone)
        if not self.min_tone - 0.01 <= tone <= self.max_tone + 0.01:
            raise _hint(ValueError("tone is out of the device's range"), f'TonalBuzzer yalnız {self.min_tone} ile {self.max_tone} arasındaki notaları çalar. Daha genişi için: TonalBuzzer({self.pwm_device.pin.number}, octaves=3)', f'This TonalBuzzer plays the notes from {self.min_tone} to {self.max_tone}. For more of them: TonalBuzzer({self.pwm_device.pin.number}, octaves=3)')
        self._tone = tone
        self.pwm_device.frequency = tone.frequency
        self.pwm_device.value = 0.5
    def stop(self):
        self.play(None)
    @property
    def tone(self):
        return self._tone
    @tone.setter
    def tone(self, value):
        self.play(value)
    @property
    def value(self):
        if self._tone is None:
            return None
        return log2(self._tone.frequency / self._mid_tone.frequency) / self._octaves
    @value.setter
    def value(self, value):
        if value is None:
            self.stop()
        elif -1 <= value <= 1:
            self.play(Tone.from_frequency(self._mid_tone * 2 ** (value * self._octaves)))
        else:
            raise OutputDeviceBadValue('TonalBuzzer value must be between -1 and 1, or None')
    @property
    def is_active(self):
        return self._tone is not None
    @property
    def octaves(self):
        return self._octaves
    @property
    def min_tone(self):
        return self._mid_tone.down(12 * self._octaves)
    @property
    def mid_tone(self):
        return self._mid_tone
    @property
    def max_tone(self):
        return self._mid_tone.up(12 * self._octaves)
    def _about(self):
        return f' on pin {self.pwm_device.pin!r}, ' + (f'playing {self.tone.note}' if self.is_active else 'silent')

# ---- several devices as one

class CompositeDevice(Device):
    _named = {}
    def __init__(self, *args, _order=None, pin_factory=None, **kwargs):
        for d in chain(args, kwargs.values()):
            if not isinstance(d, Device):
                raise CompositeDeviceBadDevice(f"{d} doesn't inherit from Device")
        names = sorted(kwargs) if _order is None else list(_order)
        if set(names) != set(kwargs):
            raise CompositeDeviceBadOrder('_order must include all devices specified by kwargs')
        for name in names:
            if hasattr(type(self), name):
                raise CompositeDeviceBadName(f'{name} is a reserved name')
        self._named = OrderedDict((name, kwargs[name]) for name in names)
        self._all = tuple(args) + tuple(self._named.values())
        self._tuple = namedtuple(f'{type(self).__name__}Value', [f'device_{i}' for i in range(len(args))] + names)
        super().__init__(pin_factory=pin_factory)
    def __getattr__(self, name):
        if name in self._named:
            return self._named[name]
        raise AttributeError(f"'{type(self).__name__}' object has no attribute '{name}'")
    def __len__(self):
        return len(self._all)
    def __getitem__(self, index):
        return self._all[index]
    def __iter__(self):
        return iter(self._all)
    @property
    def all(self):
        return self._all
    def close(self):
        super().close()
        for d in self._all:
            d.close()
    @property
    def namedtuple(self):
        return self._tuple
    @property
    def value(self):
        self._check_open()
        return self._tuple(*(d.value for d in self._all))
    @property
    def is_active(self):
        return any(d.is_active for d in self._all)
    def _about(self):
        rest = len(self._all) - len(self._named)
        names = ', '.join(self._named)
        return f' containing {len(self._all)} devices: {names}' + (f' and {rest} unnamed' if rest else '') if names else f' containing {rest} unnamed devices'
def _leaves(device):
    if isinstance(device, CompositeDevice):
        return [leaf for d in device for leaf in _leaves(d)]
    return [device]
class CompositeOutputDevice(SourceMixin, CompositeDevice):
    def on(self):
        for d in self._all:
            if isinstance(d, (OutputDevice, CompositeOutputDevice)):
                d.on()
    def off(self):
        for d in self._all:
            if isinstance(d, (OutputDevice, CompositeOutputDevice)):
                d.off()
    def toggle(self):
        for d in self._all:
            if isinstance(d, (OutputDevice, CompositeOutputDevice)):
                d.toggle()
    @property
    def value(self):
        self._check_open()
        return self._tuple(*(d.value for d in self._all))
    @value.setter
    def value(self, value):
        for d, v in zip(self._all, value):
            d.value = v
    def _stop_blink(self):
        if self._job:
            self._job.stop()
            self._job = None

class LEDCollection(CompositeOutputDevice):
    def __init__(self, *args, pwm=False, active_high=True, initial_value=False, _order=None, pin_factory=None, **kwargs):
        kind = PWMLED if pwm else LED
        def light(p):
            return p if isinstance(p, (LED, PWMLED, LEDCollection)) else kind(p, active_high=active_high, initial_value=initial_value, pin_factory=pin_factory)
        super().__init__(*[light(p) for p in args], _order=_order, pin_factory=pin_factory, **{name: light(p) for name, p in kwargs.items()})
        self._lights = _leaves(self)
        self._busy = []
    @property
    def leds(self):
        return tuple(self._lights)
    @property
    def active_high(self):
        return self[0].active_high
    def _let_go(self, light):
        if light in self._busy:
            self._busy.remove(light)
            light._board = None
    def _group(self, name, steps, n, background):
        for light in self._lights:
            light._stop_blink()
        self._stop_blink()
        self._busy = list(self._lights)
        for light in self._lights:
            light._board = self
        def put(state):
            for light in list(self._busy):
                light._write(state)
        _play(self, name, put, steps, n, background)
    def close(self):
        self._stop_blink()
        super().close()

class LEDBoard(LEDCollection):
    def _each(self, args, what):
        if not args:
            args = self._lights
        for i in args:
            for light in _leaves(self[i] if isinstance(i, int) else i):
                getattr(light, what)()
    def on(self, *args):
        self._each(args, 'on')
        if not args:
            self._stop_blink()
    def off(self, *args):
        self._each(args, 'off')
        if not args:
            self._stop_blink()
    def toggle(self, *args):
        self._each(args, 'toggle')
        if not args:
            self._stop_blink()
    def blink(self, on_time=1, off_time=1, fade_in_time=0, fade_out_time=0, n=None, background=True):
        if (fade_in_time or fade_out_time) and not all(isinstance(light, PWMLED) for light in self._lights):
            raise ValueError('fade_in_time must be 0 with non-PWM LEDs' if fade_in_time else 'fade_out_time must be 0 with non-PWM LEDs')
        self._group('blink()', _fades(on_time, off_time, fade_in_time, fade_out_time), n, background)
    def pulse(self, fade_in_time=1, fade_out_time=1, n=None, background=True):
        self.blink(0, 0, fade_in_time, fade_out_time, n, background)

class LEDBarGraph(LEDCollection):
    def __init__(self, *pins, pwm=False, active_high=True, initial_value=0.0, pin_factory=None):
        for pin in pins:
            if isinstance(pin, Device) and not isinstance(pin, (LED, PWMLED)):
                raise CompositeDeviceBadDevice('Only LED or PWMLED instances can be used in LEDBarGraph')
        super().__init__(*pins, pwm=pwm, active_high=active_high, pin_factory=pin_factory)
        self.value = initial_value
    @property
    def value(self):
        return self.lit_count / len(self)
    @value.setter
    def value(self, value):
        if not -1 <= value <= 1:
            raise _hint(OutputDeviceBadValue('LEDBarGraph value must be between -1 and 1'), 'LEDBarGraph -1 ile 1 arasında bir sayı alır. Yarısı için 0.5 yazılır.', 'LEDBarGraph takes a number from -1 to 1. For half of it write 0.5.')
        n = len(self)
        lights = list(self)[::-1] if value < 0 else list(self)
        for i, light in enumerate(lights):
            light.value = min(max(abs(value) * n - i, 0), 1) if isinstance(light, PWMLED) else abs(value) >= (i + 1) / n
    @property
    def lit_count(self):
        lit = sum(light.value for light in self)
        return -lit if not self[0].value and self[-1].value else lit
    @lit_count.setter
    def lit_count(self, value):
        self.value = value / len(self)

class TrafficLights(LEDBoard):
    def __init__(self, red=None, amber=None, green=None, *, yellow=None, pwm=False, initial_value=False, pin_factory=None):
        if amber is not None and yellow is not None:
            raise OutputDeviceBadValue('Only one of amber or yellow can be specified')
        middle = 'amber' if yellow is None else 'yellow'
        given = {'red': red, middle: amber if yellow is None else yellow, 'green': green}
        if None in given.values():
            raise GPIOPinMissing('Please specify pins for red, amber/yellow and green')
        super().__init__(pwm=pwm, initial_value=initial_value, _order=('red', middle, 'green'), pin_factory=pin_factory, **given)
    def __getattr__(self, name):
        if name in ('amber', 'yellow') and name not in self._named:
            name = 'yellow' if name == 'amber' else 'amber'
        return super().__getattr__(name)
class PiTraffic(TrafficLights):
    def __init__(self, *, pwm=False, initial_value=False, pin_factory=None):
        super().__init__(9, 10, 11, pwm=pwm, initial_value=initial_value, pin_factory=pin_factory)
class PiLiter(LEDBoard):
    def __init__(self, *, pwm=False, initial_value=False, pin_factory=None):
        super().__init__(4, 17, 27, 18, 22, 23, 24, 25, pwm=pwm, initial_value=initial_value, pin_factory=pin_factory)
class PiLiterBarGraph(LEDBarGraph):
    def __init__(self, *, pwm=False, initial_value=0.0, pin_factory=None):
        super().__init__(4, 17, 27, 18, 22, 23, 24, 25, pwm=pwm, initial_value=initial_value, pin_factory=pin_factory)
class TrafficLightsBuzzer(CompositeOutputDevice):
    def __init__(self, lights, buzzer, button, *, pin_factory=None):
        super().__init__(lights=lights, buzzer=buzzer, button=button, _order=('lights', 'buzzer', 'button'), pin_factory=pin_factory)

class RGBLED(SourceMixin, Device):
    def __init__(self, red=None, green=None, blue=None, *, active_high=True, initial_value=(0, 0, 0), pwm=True, pin_factory=None):
        self._leds = ()
        if None in (red, green, blue):
            raise _hint(GPIOPinMissing('red, green, and blue pins must be provided'), 'RGBLED üç pin ister: RGBLED(red=17, green=27, blue=22)', 'RGBLED wants three pins: RGBLED(red=17, green=27, blue=22)')
        kind = PWMLED if pwm else LED
        super().__init__(pin_factory=pin_factory)
        self._leds = tuple(kind(pin, active_high=active_high, pin_factory=pin_factory) for pin in (red, green, blue))
        self.value = initial_value
    def close(self):
        if self._leds:
            self._stop_blink()
        super().close()
        for led in self._leds:
            led.close()
    def _stop_blink(self):
        if self._job:
            self._job.stop()
            self._job = None
    def _write(self, value):
        for v in value:
            if not 0 <= v <= 1:
                raise _hint(OutputDeviceBadValue('each RGB color component must be between 0 and 1'), 'Renkler 0 ile 1 arasında üç sayıdır: led.color = (1, 0.5, 0). 0 ile 255 arasındaki sayıları 255 ile böl.', 'Colours are three numbers from 0 to 1: led.color = (1, 0.5, 0). Divide numbers from 0 to 255 by 255.')
            if v not in (0, 1) and isinstance(self._leds[0], LED):
                raise OutputDeviceBadValue('each RGB color component must be 0 or 1 with non-PWM RGBLEDs')
        for led, v in zip(self._leds, value):
            led._write(v)
    @property
    def value(self):
        return tuple(led.value for led in self._leds)
    @value.setter
    def value(self, value):
        self._stop_blink()
        self._write(value)
    @property
    def is_active(self):
        return self.value != (0, 0, 0)
    is_lit = is_active
    @property
    def color(self):
        from colorzero import Color
        return Color(*map(float, self.value))
    @color.setter
    def color(self, value):
        self.value = value
    @property
    def red(self):
        return self.value[0]
    @red.setter
    def red(self, value):
        self.value = (value, *self.value[1:])
    @property
    def green(self):
        return self.value[1]
    @green.setter
    def green(self, value):
        self.value = (self.value[0], value, self.value[2])
    @property
    def blue(self):
        return self.value[2]
    @blue.setter
    def blue(self, value):
        self.value = (*self.value[:2], value)
    def on(self):
        self.value = (1, 1, 1)
    def off(self):
        self.value = (0, 0, 0)
    def toggle(self):
        self.value = tuple(1 - v for v in self.value)
    def blink(self, on_time=1, off_time=1, fade_in_time=0, fade_out_time=0, on_color=(1, 1, 1), off_color=(0, 0, 0), n=None, background=True):
        if isinstance(self._leds[0], LED) and (fade_in_time or fade_out_time):
            raise ValueError('fade_in_time must be 0 with non-PWM RGBLEDs' if fade_in_time else 'fade_out_time must be 0 with non-PWM RGBLEDs')
        steps = [(tuple(a + (b - a) * share for a, b in zip(off_color, on_color)), seconds) for share, seconds in _fades(on_time, off_time, fade_in_time, fade_out_time)]
        _play(self, 'blink()', self._write, steps, n, background)
    def pulse(self, fade_in_time=1, fade_out_time=1, on_color=(1, 1, 1), off_color=(0, 0, 0), n=None, background=True):
        self.blink(0, 0, fade_in_time, fade_out_time, on_color, off_color, n, background)

# ---- motors

class Motor(SourceMixin, CompositeDevice):
    def __init__(self, forward=None, backward=None, *, enable=None, pwm=True, pin_factory=None):
        if forward is None or backward is None:
            raise _hint(GPIOPinMissing('forward and backward pins must be provided'), 'Motor iki pin ister: Motor(forward=4, backward=14)', 'Motor wants two pins: Motor(forward=4, backward=14)')
        kind = PWMOutputDevice if pwm else DigitalOutputDevice
        devices = OrderedDict([('forward_device', kind(forward, pin_factory=pin_factory)), ('backward_device', kind(backward, pin_factory=pin_factory))])
        if enable is not None:
            devices['enable_device'] = DigitalOutputDevice(enable, initial_value=True, pin_factory=pin_factory)
        super().__init__(_order=devices.keys(), pin_factory=pin_factory, **devices)
    @property
    def value(self):
        return self.forward_device.value - self.backward_device.value
    @value.setter
    def value(self, value):
        if not -1 <= value <= 1:
            raise OutputDeviceBadValue('Motor value must be between -1 and 1')
        if value > 0:
            self.forward(value)
        elif value < 0:
            self.backward(-value)
        else:
            self.stop()
    @property
    def is_active(self):
        return self.value != 0
    def _check(self, speed, word):
        if not 0 <= speed <= 1:
            raise _hint(ValueError(f'{word} speed must be between 0 and 1'), f'Hız 0 ile 1 arasında bir sayıdır, {speed} olamaz. Yarı hız için 0.5 yazılır.', f'The speed is a number from 0 to 1, not {speed}. Write 0.5 for half of it.')
        if isinstance(self[0], DigitalOutputDevice) and speed not in (0, 1):
            raise ValueError(f'{word} speed must be 0 or 1 with non-PWM Motors')
    def forward(self, speed=1):
        self._check(speed, 'forward')
        self.backward_device.off()
        self.forward_device.value = speed
    def backward(self, speed=1):
        self._check(speed, 'backward')
        self.forward_device.off()
        self.backward_device.value = speed
    def reverse(self):
        self.value = -self.value
    def stop(self):
        self.forward_device.off()
        self.backward_device.off()
class PhaseEnableMotor(SourceMixin, CompositeDevice):
    def __init__(self, phase=None, enable=None, *, pwm=True, pin_factory=None):
        if phase is None or enable is None:
            raise _hint(GPIOPinMissing('phase and enable pins must be provided'), 'PhaseEnableMotor iki pin ister: PhaseEnableMotor(phase=20, enable=21)', 'PhaseEnableMotor wants two pins: PhaseEnableMotor(phase=20, enable=21)')
        kind = PWMOutputDevice if pwm else DigitalOutputDevice
        super().__init__(_order=('phase_device', 'enable_device'), phase_device=DigitalOutputDevice(phase, pin_factory=pin_factory), enable_device=kind(enable, pin_factory=pin_factory), pin_factory=pin_factory)
    @property
    def value(self):
        return -self.enable_device.value if self.phase_device.is_active else self.enable_device.value
    @value.setter
    def value(self, value):
        if not -1 <= value <= 1:
            raise OutputDeviceBadValue('Motor value must be between -1 and 1')
        if value > 0:
            self.forward(value)
        elif value < 0:
            self.backward(-value)
        else:
            self.stop()
    @property
    def is_active(self):
        return self.value != 0
    def _check(self, speed, word):
        if not 0 <= speed <= 1:
            raise _hint(ValueError(f'{word} speed must be between 0 and 1'), f'Hız 0 ile 1 arasında bir sayıdır, {speed} olamaz. Yarı hız için 0.5 yazılır.', f'The speed is a number from 0 to 1, not {speed}. Write 0.5 for half of it.')
    def forward(self, speed=1):
        self._check(speed, 'forward')
        self.enable_device.off()
        self.phase_device.off()
        self.enable_device.value = speed
    def backward(self, speed=1):
        self._check(speed, 'backward')
        self.enable_device.off()
        self.phase_device.on()
        self.enable_device.value = speed
    def reverse(self):
        self.value = -self.value
    def stop(self):
        self.enable_device.off()
class Robot(SourceMixin, CompositeDevice):
    def __init__(self, left=None, right=None, *, pwm=True, pin_factory=None):
        def motor(m, word):
            if isinstance(m, (Motor, PhaseEnableMotor)):
                return m
            if isinstance(m, (tuple, list)) and len(m) in (2, 3):
                return Motor(m[0], m[1], enable=m[2] if len(m) == 3 else None, pwm=pwm, pin_factory=pin_factory)
            raise _hint(GPIOPinMissing('left and right motor pins must be provided'), 'Robot iki motor ister: Robot(left=Motor(4, 14), right=Motor(17, 18))', 'Robot wants two motors: Robot(left=Motor(4, 14), right=Motor(17, 18))')
        super().__init__(_order=('left_motor', 'right_motor'), left_motor=motor(left, 'left'), right_motor=motor(right, 'right'), pin_factory=pin_factory)
    @property
    def value(self):
        return super().value
    @value.setter
    def value(self, value):
        self.left_motor.value, self.right_motor.value = value
    def _curve(self, speed, curve_left, curve_right):
        if not 0 <= curve_left <= 1:
            raise ValueError('curve_left must be between 0 and 1')
        if not 0 <= curve_right <= 1:
            raise ValueError('curve_right must be between 0 and 1')
        if curve_left and curve_right:
            raise ValueError("curve_left and curve_right can't be used at the same time")
        return speed * (1 - curve_left), speed * (1 - curve_right)
    def forward(self, speed=1, *, curve_left=0, curve_right=0):
        left, right = self._curve(speed, curve_left, curve_right)
        self.left_motor.forward(left)
        self.right_motor.forward(right)
    def backward(self, speed=1, *, curve_left=0, curve_right=0):
        left, right = self._curve(speed, curve_left, curve_right)
        self.left_motor.backward(left)
        self.right_motor.backward(right)
    def left(self, speed=1):
        self.right_motor.forward(speed)
        self.left_motor.backward(speed)
    def right(self, speed=1):
        self.left_motor.forward(speed)
        self.right_motor.backward(speed)
    def reverse(self):
        self.left_motor.reverse()
        self.right_motor.reverse()
    def stop(self):
        self.left_motor.stop()
        self.right_motor.stop()
class PhaseEnableRobot(Robot):
    def __init__(self, left=None, right=None, *, pwm=True, pin_factory=None):
        warnings.warn(DeprecationWarning('PhaseEnableRobot is deprecated; please use Robot directly with PhaseEnableMotor objects'))
        super().__init__(*(PhaseEnableMotor(*m, pwm=pwm, pin_factory=pin_factory) for m in (left, right)), pin_factory=pin_factory)
class RyanteckRobot(Robot):
    def __init__(self, *, pwm=True, pin_factory=None):
        super().__init__((17, 18), (22, 23), pwm=pwm, pin_factory=pin_factory)
class CamJamKitRobot(Robot):
    def __init__(self, *, pwm=True, pin_factory=None):
        super().__init__((9, 10), (7, 8), pwm=pwm, pin_factory=pin_factory)

class Servo(SourceMixin, Device):
    def __init__(self, pin=None, *, initial_value=0.0, min_pulse_width=1/1000, max_pulse_width=2/1000, frame_width=20/1000, pin_factory=None):
        if min_pulse_width >= max_pulse_width:
            raise ValueError('min_pulse_width must be less than max_pulse_width')
        if max_pulse_width >= frame_width:
            raise ValueError('max_pulse_width must be less than frame_width')
        self._frame_width = frame_width
        self._min = min_pulse_width
        self._range = max_pulse_width - min_pulse_width
        self._at = None
        self.pwm_device = PWMOutputDevice(pin, frequency=int(1 / frame_width), pin_factory=pin_factory)
        super().__init__(pin_factory=pin_factory)
        if type(pin_factory or Device.pin_factory).__name__ != 'PiGPIOFactory':
            message = PWMSoftwareFallback('To reduce servo jitter, use the pigpio pin factory.See https://gpiozero.readthedocs.io/en/stable/api_output.html#servo for more info')
            warnings._say(message, PWMSoftwareFallback, '/usr/lib/python3/dist-packages/gpiozero/output_devices.py', 1532, 'warnings.warn(PWMSoftwareFallback(')
        try:
            self.value = initial_value
        except ValueError:
            self.close()
            raise
    @property
    def frame_width(self):
        return self._frame_width
    @property
    def min_pulse_width(self):
        return self._min
    @property
    def max_pulse_width(self):
        return self._min + self._range
    @property
    def pulse_width(self):
        return None if self._at is None else self._min + (self._at + 1) / 2 * self._range
    @pulse_width.setter
    def pulse_width(self, value):
        self.value = (value - self._min) / self._range * 2 - 1
    def min(self):
        self.value = -1
    def mid(self):
        self.value = 0
    def max(self):
        self.value = 1
    def detach(self):
        self.value = None
    @property
    def value(self):
        return self._at
    @value.setter
    def value(self, value):
        if value is None:
            self._at = None
            self.pwm_device.frequency = None
        elif -1 <= value <= 1:
            self._at = float(value)
            self.pwm_device._state = self.pulse_width / self._frame_width
            self.pwm_device.frequency = int(1 / self._frame_width)
        else:
            raise _hint(OutputDeviceBadValue('Servo value must be between -1 and 1, or None'), 'Servo -1 (bir uç) ile 1 (öteki uç) arasında bir sayı alır. Açıyı derece ile yazmak için AngularServo kullan.', 'Servo takes a number from -1 (one end) to 1 (the other end). To give the angle in degrees use AngularServo.')
    @property
    def is_active(self):
        return self.value is not None
    def close(self):
        super().close()
        self.pwm_device.close()
    def __len__(self):
        return 1
    def __getitem__(self, i):
        return (self.pwm_device,)[i]
    def _about(self):
        return ' containing 1 devices: pwm_device'
class AngularServo(Servo):
    def __init__(self, pin=None, *, initial_angle=0.0, min_angle=-90, max_angle=90, min_pulse_width=1/1000, max_pulse_width=2/1000, frame_width=20/1000, pin_factory=None):
        self._min_angle = min_angle
        self._angular_range = max_angle - min_angle
        if initial_angle is None:
            first = None
        elif min(min_angle, max_angle) <= initial_angle <= max(min_angle, max_angle):
            first = 2 * (initial_angle - min_angle) / self._angular_range - 1
        else:
            raise OutputDeviceBadValue(f'AngularServo angle must be between {min_angle} and {max_angle}, or None')
        super().__init__(pin, initial_value=first, min_pulse_width=min_pulse_width, max_pulse_width=max_pulse_width, frame_width=frame_width, pin_factory=pin_factory)
    @property
    def min_angle(self):
        return self._min_angle
    @property
    def max_angle(self):
        return self._min_angle + self._angular_range
    @property
    def angle(self):
        return None if self._at is None else self._angular_range * ((self._at + 1) / 2) + self._min_angle
    @angle.setter
    def angle(self, angle):
        if angle is None:
            self.value = None
        elif min(self.min_angle, self.max_angle) <= angle <= max(self.min_angle, self.max_angle):
            self.value = max(-1.0, min(1.0, 2 * (angle - self._min_angle) / self._angular_range - 1))
        else:
            raise _hint(OutputDeviceBadValue(f'AngularServo angle must be between {self.min_angle} and {self.max_angle}, or None'), f'Bu servonun açısı {self.min_angle} ile {self.max_angle} arasındadır. 0 ile 180 için: AngularServo({self.pwm_device.pin.number}, min_angle=0, max_angle=180)', f'The angle of this servo goes from {self.min_angle} to {self.max_angle}. For 0 to 180: AngularServo({self.pwm_device.pin.number}, min_angle=0, max_angle=180)')

# ---- inputs

def _wrap(device, name, fn, before):
    if fn is None:
        if before is None:
            warnings.warn(CallbackSetToNone('The callback was set to None. This may have been unintentional e.g. btn.when_pressed = pressed() instead of btn.when_pressed = pressed'))
            _note('none', f'{name} için işlev yerine None verildi, bu yüzden bir şey çağrılmaz. İşlevin adını parantezsiz yaz: {name} = basildi', f'{name} got None in place of a function, so nothing is called. Write the name of the function without brackets: {name} = pressed')
        return None
    if not callable(fn):
        raise _hint(BadEventHandler('value must be None or a callable'), f'{name} bir işlev ister. İşlevin adını parantezsiz yaz: {name} = basildi', f'{name} wants a function. Write its name without brackets: {name} = pressed')
    n = _asks(fn)
    if n > 1:
        raise _hint(BadEventHandler('value must be a callable which accepts up to one mandatory parameter'), f'{name} için verilen işlev en çok bir değer alabilir. Fazlası için lambda kullan: {name} = lambda: islev(a, b)', f'The function for {name} may take one value at most. For more of them use a lambda: {name} = lambda: function(a, b)')
    _event(name)
    if n == 0:
        return fn
    def call():
        fn(device)
    return call
class EventsMixin:
    def __init__(self, *args, **kwargs):
        self._active_event = Event()
        self._inactive_event = Event()
        self._calls = {}
        self._was = None
        self._since = monotonic()
        super().__init__(*args, **kwargs)
    def _on(self, key, name, fn):
        self._calls[key] = (fn, _wrap(self, name, fn, self._get(key)))
    def _get(self, key):
        return self._calls.get(key, (None, None))[0]
    def _call(self, key):
        fn = self._calls.get(key, (None, None))[1]
        if fn:
            fn()
    def wait_for_active(self, timeout=None):
        return self._active_event.wait(timeout)
    def wait_for_inactive(self, timeout=None):
        return self._inactive_event.wait(timeout)
    @property
    def when_activated(self):
        return self._get('on')
    @when_activated.setter
    def when_activated(self, value):
        self._on('on', 'when_activated', value)
    @property
    def when_deactivated(self):
        return self._get('off')
    @when_deactivated.setter
    def when_deactivated(self, value):
        self._on('off', 'when_deactivated', value)
    @property
    def active_time(self):
        return monotonic() - self._since if self._active_event.is_set() else None
    @property
    def inactive_time(self):
        return monotonic() - self._since if self._inactive_event.is_set() else None
    def _fire_events(self, ticks, active):
        active = bool(active)
        before, self._was = self._was, active
        if before == active:
            return
        if active:
            self._inactive_event.clear()
            self._active_event.set()
        else:
            self._active_event.clear()
            self._inactive_event.set()
        # What is true at the start is no event: nothing is called, and a button that is down already is not held.
        if before is not None:
            self._since = ticks
            self._fire(active)
    def _fire(self, active):
        self._call('on' if active else 'off')
class HoldMixin(EventsMixin):
    def __init__(self, *args, **kwargs):
        self._hold_time = 1
        self._hold_repeat = False
        self._held_from = None
        self._hold_job = None
        super().__init__(*args, **kwargs)
    def close(self):
        if self._hold_job:
            self._hold_job.stop()
        super().close()
    def _fire(self, active):
        if not active:
            self._held_from = None
        super()._fire(active)
        # The time of holding begins when the function behind when_pressed is done.
        if active:
            self._begin_hold()
    def _begin_hold(self):
        if self._hold_job:
            self._hold_job.stop()
        self._held_from = None
        self._hold_job = _Job(None)
        self._hold_job.start(self._hold)
    def _hold(self, job):
        while not job.over and not self._inactive_event.wait(self._hold_time):
            if job.over:
                return
            if self._held_from is None:
                self._held_from = monotonic()
            self._call('held')
            if not self._hold_repeat:
                self._inactive_event.wait()
                break
        self._held_from = None
    @property
    def when_held(self):
        return self._get('held')
    @when_held.setter
    def when_held(self, value):
        self._on('held', 'when_held', value)
    @property
    def hold_time(self):
        return self._hold_time
    @hold_time.setter
    def hold_time(self, value):
        if value < 0:
            raise ValueError('hold_time must be 0 or greater')
        self._hold_time = float(value)
    @property
    def hold_repeat(self):
        return self._hold_repeat
    @hold_repeat.setter
    def hold_repeat(self, value):
        self._hold_repeat = bool(value)
    @property
    def is_held(self):
        return self._held_from is not None
    @property
    def held_time(self):
        return None if self._held_from is None else monotonic() - self._held_from

class InputDevice(GPIODevice):
    def __init__(self, pin=None, *, pull_up=False, active_state=None, pin_factory=None):
        super().__init__(pin, pin_factory=pin_factory)
        name = repr(self._pin)
        try:
            if pull_up is None and active_state is None:
                raise PinInvalidState(f'Pin {name} is defined as floating, but "active_state" is not defined')
            if pull_up is not None and active_state is not None:
                raise PinInvalidState(f'Pin {name} is not floating, but "active_state" is not None')
            if self._pin.number in (2, 3) and pull_up is not True:
                raise _hint(PinFixedPull(f'{name} has a physical pull-up resistor'), f'{name} pininin kartta 3.3 V\\'a giden sabit bir direnci var, bu yüzden pull_up=True dışında bir şey seçilmez. Bu sensör için başka bir pin kullan.', f'{name} has a fixed resistor to 3.3 V on the board, so only pull_up=True works with it. Use another pin for this sensor.')
        except GPIOZeroError:
            self.close()
            raise
        self._pull_up = pull_up
        self._active_state = (not pull_up) if active_state is None else bool(active_state)
        self._pin.input('off' if pull_up is None else 'up' if pull_up else 'down')
    def _read(self):
        self._check_open()
        return int((self._pin.read() == 1) == self._active_state)
    @property
    def pull_up(self):
        return self._pull_up
    @property
    def active_state(self):
        return self._active_state
    def _about(self):
        return f' on pin {self._pin!r}, pull_up={self.pull_up}, is_active={self.is_active}'
class DigitalInputDevice(EventsMixin, InputDevice):
    def __init__(self, pin=None, *, pull_up=False, active_state=None, bounce_time=None, pin_factory=None):
        super().__init__(pin, pull_up=pull_up, active_state=active_state, pin_factory=pin_factory)
        if bounce_time is not None and bounce_time < 0:
            self.close()
            raise PinInvalidBounce('bounce must be 0 or greater')
        self._fire_events(monotonic(), self.is_active)
        self._pin.listen(self._changed, bounce_time)
    def _changed(self, ticks, state):
        if not self.closed:
            self._fire_events(ticks, (state == 1) == self._active_state)
class Button(HoldMixin, DigitalInputDevice):
    def __init__(self, pin=None, *, pull_up=True, active_state=None, bounce_time=None, hold_time=1, hold_repeat=False, pin_factory=None):
        super().__init__(pin, pull_up=pull_up, active_state=active_state, bounce_time=bounce_time, pin_factory=pin_factory)
        self.hold_time = hold_time
        self.hold_repeat = hold_repeat
    is_pressed = Device.is_active
    pressed_time = EventsMixin.active_time
    wait_for_press = EventsMixin.wait_for_active
    wait_for_release = EventsMixin.wait_for_inactive
    @property
    def when_pressed(self):
        return self._get('on')
    @when_pressed.setter
    def when_pressed(self, value):
        self._on('on', 'when_pressed', value)
    @property
    def when_released(self):
        return self._get('off')
    @when_released.setter
    def when_released(self, value):
        self._on('off', 'when_released', value)

class SmoothedInputDevice(EventsMixin, InputDevice):
    def __init__(self, pin=None, *, pull_up=False, active_state=None, threshold=0.5, queue_len=5, sample_wait=0.0, partial=False, average=median, ignore=None, pin_factory=None):
        self._queue_job = None
        super().__init__(pin, pull_up=pull_up, active_state=active_state, pin_factory=pin_factory)
        if queue_len < 1:
            self.close()
            raise BadQueueLen('queue_len must be at least one')
        self._threshold = float(threshold)
        self._queue = deque(maxlen=queue_len)
        self._full = Event()
        self._sample_wait = sample_wait
        self._partial = bool(partial)
        self._average = average
        self._ignore = ignore or ()
    def _begin(self):
        self._queue_job = _Job(None)
        self._queue_job.start(self._sample)
    def _sample(self, job):
        while not job.over:
            v = self._read()
            if v not in self._ignore:
                self._queue.append(v)
            if len(self._queue) == self._queue.maxlen:
                self._full.set()
            if self._queue and (self._partial or self._full.is_set()):
                self._fire_events(monotonic(), self.is_active)
            if job.wait(self._sample_wait):
                return
    def close(self):
        if self._queue_job:
            self._queue_job.stop()
            self._queue_job = None
        super().close()
    @property
    def queue_len(self):
        return self._queue.maxlen
    @property
    def partial(self):
        return self._partial
    @property
    def value(self):
        self._check_open()
        if not self._partial:
            self._full.wait()
        return self._average(list(self._queue)) if self._queue else 0.0
    @property
    def threshold(self):
        return self._threshold
    @threshold.setter
    def threshold(self, value):
        if not 0 < value < 1:
            raise InputDeviceError('threshold must be between zero and one exclusive')
        self._threshold = float(value)
    @property
    def is_active(self):
        return self.value > self._threshold
    def _about(self):
        return f' on pin {self._pin!r}, pull_up={self.pull_up}' + (f', is_active={self.is_active}' if self._partial or self._full.is_set() else '')
class LineSensor(SmoothedInputDevice):
    def __init__(self, pin=None, *, pull_up=False, active_state=None, queue_len=5, sample_rate=100, threshold=0.5, partial=False, pin_factory=None):
        super().__init__(pin, pull_up=pull_up, active_state=active_state, threshold=threshold, queue_len=queue_len, sample_wait=1 / sample_rate, partial=partial, average=mean, pin_factory=pin_factory)
        self._begin()
    @property
    def line_detected(self):
        return not self.is_active
    @property
    def when_line(self):
        return self._get('off')
    @when_line.setter
    def when_line(self, value):
        self._on('off', 'when_line', value)
    @property
    def when_no_line(self):
        return self._get('on')
    @when_no_line.setter
    def when_no_line(self, value):
        self._on('on', 'when_no_line', value)
    wait_for_line = EventsMixin.wait_for_inactive
    wait_for_no_line = EventsMixin.wait_for_active
class MotionSensor(SmoothedInputDevice):
    def __init__(self, pin=None, *, pull_up=False, active_state=None, queue_len=1, sample_rate=10, threshold=0.5, partial=False, pin_factory=None):
        super().__init__(pin, pull_up=pull_up, active_state=active_state, threshold=threshold, queue_len=queue_len, sample_wait=1 / sample_rate, partial=partial, average=mean, pin_factory=pin_factory)
        self._begin()
    motion_detected = SmoothedInputDevice.is_active
    @property
    def when_motion(self):
        return self._get('on')
    @when_motion.setter
    def when_motion(self, value):
        self._on('on', 'when_motion', value)
    @property
    def when_no_motion(self):
        return self._get('off')
    @when_no_motion.setter
    def when_no_motion(self, value):
        self._on('off', 'when_no_motion', value)
    wait_for_motion = EventsMixin.wait_for_active
    wait_for_no_motion = EventsMixin.wait_for_inactive
class LightSensor(SmoothedInputDevice):
    def __init__(self, pin=None, *, queue_len=5, charge_time_limit=0.01, threshold=0.1, partial=False, pin_factory=None):
        self._charge_time_limit = charge_time_limit
        super().__init__(pin, threshold=threshold, queue_len=queue_len, sample_wait=0.0, partial=partial, average=mean, pin_factory=pin_factory)
        self._begin()
    def _read(self):
        self._check_open()
        return 1.0 - _charge(self._pin, self._charge_time_limit)
    @property
    def charge_time_limit(self):
        return self._charge_time_limit
    light_detected = SmoothedInputDevice.is_active
    @property
    def when_light(self):
        return self._get('on')
    @when_light.setter
    def when_light(self, value):
        self._on('on', 'when_light', value)
    @property
    def when_dark(self):
        return self._get('off')
    @when_dark.setter
    def when_dark(self, value):
        self._on('off', 'when_dark', value)
    wait_for_light = EventsMixin.wait_for_active
    wait_for_dark = EventsMixin.wait_for_inactive
class DistanceSensor(SmoothedInputDevice):
    # Metres that sound goes in a second at 20 degrees.
    speed_of_sound = 343.26
    def __init__(self, echo=None, trigger=None, *, queue_len=9, max_distance=1, threshold_distance=0.3, partial=False, pin_factory=None):
        self._trigger = None
        if echo is None or trigger is None:
            raise _hint(GPIOPinMissing('must provide both echo and trigger pins'), 'DistanceSensor iki pin ister: DistanceSensor(echo=24, trigger=23)', 'DistanceSensor wants two pins: DistanceSensor(echo=24, trigger=23)')
        if max_distance <= 0:
            raise ValueError('invalid maximum distance (must be positive)')
        self._max_distance = max_distance
        self._trigger = GPIODevice(trigger, pin_factory=pin_factory)
        self._trigger.pin.output(0)
        try:
            super().__init__(echo, pull_up=False, queue_len=queue_len, sample_wait=0.06, partial=partial, ignore=(None,), pin_factory=pin_factory)
            self.threshold = threshold_distance / max_distance
        except GPIOZeroError:
            self._trigger.close()
            raise
        self._begin()
    def close(self):
        super().close()
        if self._trigger is not None:
            self._trigger.close()
    def _read(self):
        self._check_open()
        seconds = _echo(self._trigger.pin, self._pin)
        if seconds is None:
            warnings.warn(DistanceSensorNoEcho('no echo received'))
            return 1.0
        return min(1.0, seconds * self.speed_of_sound / 2 / self._max_distance)
    @property
    def max_distance(self):
        return self._max_distance
    @max_distance.setter
    def max_distance(self, value):
        if value <= 0:
            raise ValueError('invalid maximum distance (must be positive)')
        t = self.threshold_distance
        self._max_distance = value
        self.threshold_distance = t
    @property
    def threshold_distance(self):
        return self.threshold * self.max_distance
    @threshold_distance.setter
    def threshold_distance(self, value):
        self.threshold = value / self.max_distance
    @property
    def distance(self):
        return self.value * self._max_distance
    @property
    def trigger(self):
        return self._trigger.pin
    @property
    def echo(self):
        return self._pin
    @property
    def when_out_of_range(self):
        return self._get('on')
    @when_out_of_range.setter
    def when_out_of_range(self, value):
        self._on('on', 'when_out_of_range', value)
    @property
    def when_in_range(self):
        return self._get('off')
    @when_in_range.setter
    def when_in_range(self, value):
        self._on('off', 'when_in_range', value)
    wait_for_out_of_range = EventsMixin.wait_for_active
    wait_for_in_range = EventsMixin.wait_for_inactive

class ButtonBoard(HoldMixin, CompositeDevice):
    def __init__(self, *args, pull_up=True, active_state=None, bounce_time=None, hold_time=1, hold_repeat=False, _order=None, pin_factory=None, **kwargs):
        def button(p):
            return p if isinstance(p, (Button, ButtonBoard)) else Button(p, pull_up=pull_up, active_state=active_state, bounce_time=bounce_time, hold_time=hold_time, hold_repeat=hold_repeat, pin_factory=pin_factory)
        super().__init__(*(button(p) for p in args), _order=_order, pin_factory=pin_factory, **{name: button(p) for name, p in kwargs.items()})
        self.hold_time = hold_time
        self.hold_repeat = hold_repeat
        for b in _leaves(self):
            def changed(ticks, state, b=b):
                DigitalInputDevice._changed(b, ticks, state)
                if not self.closed:
                    self._fire_events(ticks, self.is_active)
                    self._call('changed')
            b._pin.deaf()
            b._pin.listen(changed, bounce_time)
        self._fire_events(monotonic(), self.is_active)
    @property
    def pull_up(self):
        return self[0].pull_up
    @property
    def when_changed(self):
        return self._get('changed')
    @when_changed.setter
    def when_changed(self, value):
        self._on('changed', 'when_changed', value)
    is_pressed = CompositeDevice.is_active
    pressed_time = EventsMixin.active_time
    wait_for_press = EventsMixin.wait_for_active
    wait_for_release = EventsMixin.wait_for_inactive
    when_pressed = Button.when_pressed
    when_released = Button.when_released

class RotaryEncoder(EventsMixin, CompositeDevice):
    # What follows when the shaft turns clockwise: a goes low first. 2 stands for a, 1 for b.
    _NEXT = {0: 2, 2: 3, 3: 1, 1: 0}
    def __init__(self, a, b, *, bounce_time=None, max_steps=16, threshold_steps=(0, 0), wrap=False, pin_factory=None):
        if max_steps < 0:
            raise ValueError('max_steps must be 0 or greater')
        self._max_steps = int(max_steps)
        self._threshold = tuple(int(s) for s in threshold_steps)
        self._wrap = bool(wrap)
        self._steps = 0
        self._quarter = 0
        self._turned = {'any': Event(), 'cw': Event(), 'ccw': Event()}
        super().__init__(a=InputDevice(a, pull_up=True, pin_factory=pin_factory), b=InputDevice(b, pull_up=True, pin_factory=pin_factory), _order=('a', 'b'), pin_factory=pin_factory)
        self._edge = self._all[0]._read() * 2 + self._all[1]._read()
        for d, bit in zip(self, (2, 1)):
            d._pin.listen(self._watch(bit), bounce_time)
        self._fire_events(monotonic(), self.is_active)
    def _watch(self, bit):
        # The level at the moment of the edge counts: a slow function of the program may have held this up.
        return lambda ticks, state: self._moved(ticks, self._edge & ~bit if state else self._edge | bit)
    def _moved(self, ticks, now):
        if self.closed or now == self._edge:
            return
        # A step counts when both signals have gone through all four states.
        self._quarter += 1 if self._NEXT[self._edge] == now else -1 if self._NEXT[now] == self._edge else 0
        self._edge = now
        if now:
            return
        way = 1 if self._quarter >= 3 else -1 if self._quarter <= -3 else 0
        self._quarter = 0
        if way:
            self._turn(ticks, way)
    def _turn(self, ticks, way):
        s = self._steps + way
        if self._max_steps:
            if self._wrap and abs(s) > self._max_steps:
                s = -self._max_steps * way
            s = max(-self._max_steps, min(self._max_steps, s))
        self._steps = s
        for key in ('any', 'cw' if way > 0 else 'ccw'):
            self._turned[key].set()
            self._turned[key] = Event()
            self._call(key)
        self._fire_events(ticks, self.is_active)
    @property
    def steps(self):
        return self._steps
    @steps.setter
    def steps(self, value):
        value = int(value)
        self._steps = max(-self._max_steps, min(self._max_steps, value)) if self._max_steps else value
    @property
    def max_steps(self):
        return self._max_steps
    @property
    def wrap(self):
        return self._wrap
    @property
    def threshold_steps(self):
        return self._threshold
    @property
    def value(self):
        return self._steps / self._max_steps if self._max_steps else 0
    @value.setter
    def value(self, value):
        self.steps = int(max(-1, min(1, float(value))) * self._max_steps)
    @property
    def is_active(self):
        return self._threshold[0] <= self._steps <= self._threshold[1]
    def wait_for_rotate(self, timeout=None):
        return self._turned['any'].wait(timeout)
    def wait_for_rotate_clockwise(self, timeout=None):
        return self._turned['cw'].wait(timeout)
    def wait_for_rotate_counter_clockwise(self, timeout=None):
        return self._turned['ccw'].wait(timeout)
    @property
    def when_rotated(self):
        return self._get('any')
    @when_rotated.setter
    def when_rotated(self, value):
        self._on('any', 'when_rotated', value)
    @property
    def when_rotated_clockwise(self):
        return self._get('cw')
    @when_rotated_clockwise.setter
    def when_rotated_clockwise(self, value):
        self._on('cw', 'when_rotated_clockwise', value)
    @property
    def when_rotated_counter_clockwise(self):
        return self._get('ccw')
    @when_rotated_counter_clockwise.setter
    def when_rotated_counter_clockwise(self, value):
        self._on('ccw', 'when_rotated_counter_clockwise', value)

# ---- chips that measure volts

class SPIDevice(Device):
    def __init__(self, *, pin_factory=None, **spi_args):
        self._spi = None
        pins = {'clock_pin': 11, 'mosi_pin': 10, 'miso_pin': 9, 'select_pin': 8}
        port, device = spi_args.pop('port', None), spi_args.pop('device', None)
        by_pin = {k: spi_args.pop(k) for k in list(spi_args) if k in pins}
        if spi_args:
            raise SPIBadArgs(f"unrecognized keyword argument {next(iter(spi_args))}")
        if by_pin and (port is not None or device is not None):
            raise SPIBadArgs('You must specify either SPI port and device, or clock, mosi, miso and select pins; combinations of the two schemes (e.g. port and clock_pin) are not permitted')
        if (port or 0) != 0 or (device or 0) not in (0, 1):
            raise SPIBadArgs(f'device {device} must be 0 or 1' if (port or 0) == 0 else f'port {port} is not a valid SPI port')
        pins['select_pin'] = 7 if device == 1 else 8
        pins.update((k, _pin_of(v)) for k, v in by_pin.items())
        usual = [pins[k] for k in ('clock_pin', 'mosi_pin', 'miso_pin')] == [11, 10, 9] and pins['select_pin'] in (7, 8)
        if not usual:
            warnings.warn(SPISoftwareFallback('failed to initialize hardware SPI, falling back to software (error was: ports can only be used with the hardware pins)'))
        # Several channels of one chip share it.
        if pins['select_pin'] in _owners:
            _sweep()
        used = _owners.get(pins['select_pin'])
        if used is not None and not (isinstance(used, SPIDevice) and used._pins == pins):
            raise GPIOPinInUse(f"pin GPIO{pins['select_pin']} is already in use by {used!r}")
        super().__init__(pin_factory=pin_factory)
        self._pins = pins
        _owners[pins['select_pin']] = self
        self._spi = used._spi if used is not None else _Wires(pins['clock_pin'], pins['mosi_pin'], pins['miso_pin'], pins['select_pin'], 500000 if usual else 100000)
    def close(self):
        super().close()
        if self._spi is not None:
            others = [d for d in _open if isinstance(d, SPIDevice)]
            same = [d for d in others if d._spi is self._spi]
            if same:
                _owners[self._pins['select_pin']] = same[0]
            else:
                _owners.pop(self._pins['select_pin'], None)
                self._spi.close(bool(others))
            self._spi = None
    def _about(self):
        p = self._pins
        return f" using SPI(clock_pin={p['clock_pin']}, mosi_pin={p['mosi_pin']}, miso_pin={p['miso_pin']}, select_pin={p['select_pin']})"
class AnalogInputDevice(SPIDevice):
    def __init__(self, bits, *, max_voltage=3.3, pin_factory=None, **spi_args):
        if bits is None:
            raise InputDeviceError('you must specify the bit resolution of the device')
        if max_voltage <= 0:
            raise InputDeviceError('max_voltage must be positive')
        self._bits = bits
        self._max_voltage = float(max_voltage)
        super().__init__(pin_factory=pin_factory, **spi_args)
    @property
    def bits(self):
        return self._bits
    @property
    def raw_value(self):
        self._check_open()
        return self._read()
    @property
    def value(self):
        return self.raw_value / (2 ** self._bits - 1)
    @property
    def voltage(self):
        return self.value * self._max_voltage
    @property
    def max_voltage(self):
        return self._max_voltage
class MCP3xxx(AnalogInputDevice):
    channels = 8
    def __init__(self, channel=0, bits=10, *, differential=False, max_voltage=3.3, pin_factory=None, **spi_args):
        if not 0 <= channel < self.channels:
            raise _hint(SPIBadChannel(f'channel must be between 0 and {self.channels - 1}'), f'Bu çipin kanalları 0 ile {self.channels - 1} arasındadır: {type(self).__name__}(channel=0)', f'The channels of this chip go from 0 to {self.channels - 1}: {type(self).__name__}(channel=0)')
        self._channel = channel
        self._differential = bool(differential)
        super().__init__(bits, max_voltage=max_voltage, pin_factory=pin_factory, **spi_args)
    @property
    def channel(self):
        return self._channel
    @property
    def differential(self):
        return self._differential
    # Bytes to send and how the answer lies in them: figures in the data sheets of Microchip.
    def _read(self):
        ask = (0 if self._differential else 8) | self._channel
        if self._bits == 10:
            r = self._spi.transfer([1, ask << 4, 0])
            return (r[1] & 3) << 8 | r[2]
        r = self._spi.transfer([4 | ask >> 2, (ask & 3) << 6, 0])
        return (r[1] & 15) << 8 | r[2]
    def _about(self):
        return f"{super()._about()}, channel={self._channel}, bits={self._bits}"
class _Two(MCP3xxx):
    channels = 2
    def _read(self):
        ask = 0b01001000 | (0 if self._differential else 1) << 5 | self._channel << 4
        if self._bits == 10:
            r = self._spi.transfer([ask, 0])
            return (r[0] & 3) << 8 | r[1]
        r = self._spi.transfer([1, ask << 2 & 255, 0])
        return (r[1] & 15) << 8 | r[2]
class _One(MCP3xxx):
    channels = 1
    def __init__(self, *, max_voltage=3.3, pin_factory=None, **spi_args):
        super().__init__(0, self._BITS, differential=True, max_voltage=max_voltage, pin_factory=pin_factory, **spi_args)
    def _read(self):
        r = self._spi.transfer([0, 0])
        both = (r[0] & 31) << 8 | r[1]
        if self._BITS == 13:
            return both - 8192 if both & 4096 else both
        return both >> 13 - self._BITS
class _Signed(MCP3xxx):
    def __init__(self, channel=0, *, differential=False, max_voltage=3.3, pin_factory=None, **spi_args):
        super().__init__(channel, 12, differential=differential, max_voltage=max_voltage, pin_factory=pin_factory, **spi_args)
    def _read(self):
        if not self._differential:
            return super()._read()
        ask = self._channel
        r = self._spi.transfer([4 | ask >> 2, (ask & 3) << 6, 0])
        both = (r[1] & 31) << 8 | r[2]
        return both - 8192 if both & 4096 else both
class MCP3001(_One):
    _BITS = 10
class MCP3201(_One):
    _BITS = 12
class MCP3301(_One):
    _BITS = 13
    @property
    def value(self):
        return self.raw_value / 4095
class MCP3002(_Two):
    def __init__(self, channel=0, *, differential=False, max_voltage=3.3, pin_factory=None, **spi_args):
        super().__init__(channel, 10, differential=differential, max_voltage=max_voltage, pin_factory=pin_factory, **spi_args)
class MCP3202(_Two):
    def __init__(self, channel=0, *, differential=False, max_voltage=3.3, pin_factory=None, **spi_args):
        super().__init__(channel, 12, differential=differential, max_voltage=max_voltage, pin_factory=pin_factory, **spi_args)
class MCP3008(MCP3xxx):
    def __init__(self, channel=0, *, differential=False, max_voltage=3.3, pin_factory=None, **spi_args):
        super().__init__(channel, 10, differential=differential, max_voltage=max_voltage, pin_factory=pin_factory, **spi_args)
class MCP3004(MCP3008):
    channels = 4
class MCP3208(MCP3xxx):
    def __init__(self, channel=0, *, differential=False, max_voltage=3.3, pin_factory=None, **spi_args):
        super().__init__(channel, 12, differential=differential, max_voltage=max_voltage, pin_factory=pin_factory, **spi_args)
class MCP3204(MCP3208):
    channels = 4
class MCP3304(_Signed):
    pass
class MCP3302(_Signed):
    channels = 4

# ---- what the board knows about itself

class InternalDevice(EventsMixin, Device):
    def __init__(self, *, event_delay=1.0, pin_factory=None):
        self._event_delay = event_delay
        self._poll = None
        super().__init__(pin_factory=pin_factory)
        self._fire_events(monotonic(), self.is_active)
    def _on(self, key, name, fn):
        super()._on(key, name, fn)
        if self._poll is None:
            self._poll = _Job(None)
            self._poll.start(self._look)
    def _look(self, job):
        while not job.wait(self._event_delay):
            self._fire_events(monotonic(), self.is_active)
    def close(self):
        if self._poll:
            self._poll.stop()
        super().close()
class CPUTemperature(InternalDevice):
    def __init__(self, sensor_file='/sys/class/thermal/thermal_zone0/temp', *, min_temp=0.0, max_temp=100.0, threshold=80.0, event_delay=5.0, pin_factory=None):
        if min_temp >= max_temp:
            raise ValueError('max_temp must be greater than min_temp')
        self.sensor_file = sensor_file
        self.min_temp = min_temp
        self.max_temp = max_temp
        self.threshold = threshold
        super().__init__(event_delay=event_delay, pin_factory=pin_factory)
    @property
    def temperature(self):
        with open(self.sensor_file) as f:
            return float(f.read().strip()) / 1000
    @property
    def value(self):
        return (self.temperature - self.min_temp) / (self.max_temp - self.min_temp)
    @property
    def is_active(self):
        return self.temperature > self.threshold
class LoadAverage(InternalDevice):
    def __init__(self, load_average_file='/proc/loadavg', *, min_load_average=0.0, max_load_average=1.0, threshold=0.8, minutes=5, event_delay=10.0, pin_factory=None):
        if minutes not in (1, 5, 15):
            raise ValueError('minutes must be 1, 5 or 15')
        self._which = (1, 5, 15).index(minutes)
        self.min_load_average = min_load_average
        self.max_load_average = max_load_average
        self.threshold = threshold
        super().__init__(event_delay=event_delay, pin_factory=pin_factory)
    @property
    def load_average(self):
        from os import getloadavg
        return getloadavg()[self._which]
    @property
    def value(self):
        return (self.load_average - self.min_load_average) / (self.max_load_average - self.min_load_average)
    @property
    def is_active(self):
        return self.load_average > self.threshold
class DiskUsage(InternalDevice):
    def __init__(self, filesystem='/', *, threshold=90.0, event_delay=30.0, pin_factory=None):
        self.filesystem = filesystem
        self.threshold = threshold
        super().__init__(event_delay=event_delay, pin_factory=pin_factory)
    @property
    def usage(self):
        return self.value * 100
    @property
    def value(self):
        from shutil import disk_usage
        total, used, free = disk_usage(self.filesystem)
        return used / total
    @property
    def is_active(self):
        return self.usage > self.threshold
class TimeOfDay(InternalDevice):
    def __init__(self, start_time, end_time, *, utc=True, event_delay=5.0, pin_factory=None):
        from datetime import time
        if not isinstance(start_time, time) or not isinstance(end_time, time):
            raise ValueError('start_time and end_time must be datetime.time instances')
        if start_time == end_time:
            raise ValueError('end_time cannot equal start_time')
        self.start_time = start_time
        self.end_time = end_time
        self.utc = utc
        super().__init__(event_delay=event_delay, pin_factory=pin_factory)
    @property
    def value(self):
        from datetime import datetime, timezone
        now = (datetime.now(timezone.utc) if self.utc else datetime.now()).time()
        if self.start_time < self.end_time:
            return int(self.start_time <= now <= self.end_time)
        return int(not self.end_time < now < self.start_time)
class PingServer(InternalDevice):
    def __init__(self, host, *, event_delay=10.0, pin_factory=None):
        raise _hint(NotImplementedError('PingServer'), 'PingServer Linux\\'un ping komutunu çalıştırır, Coff\\'ta böyle bir komut yok.', 'PingServer runs the command ping of Linux, which does not exist in Coff.')

# ---- seven segments

_FONT = {' ': 0, '-': 64, '0': 63, '1': 6, '2': 91, '3': 79, '4': 102, '5': 109, '6': 125, '7': 7, '8': 127, '9': 111, 'A': 119, 'B': 124, 'C': 57, 'D': 94, 'E': 121, 'F': 113, 'G': 61, 'H': 118, 'I': 48, 'J': 30, 'L': 56, 'N': 84, 'O': 63, 'P': 115, 'R': 80, 'S': 109, 'T': 120, 'U': 62, 'Y': 110, '_': 8, '=': 72}
class LEDCharDisplay(LEDCollection):
    def __init__(self, *pins, dp=None, font=None, pwm=False, active_high=True, initial_value=' ', pin_factory=None):
        if len(pins) != 7:
            raise _hint(PinInvalidPin('LEDCharDisplay needs the pins of 7 segments'), 'LEDCharDisplay yedi parçanın pinlerini a\\'dan g\\'ye sırayla ister. Nokta için dp=... yazılır.', 'LEDCharDisplay wants the pins of the seven segments in the order from a to g. The point is given with dp=...')
        named = {} if dp is None else {'dp': dp}
        super().__init__(*pins, pwm=pwm, active_high=active_high, pin_factory=pin_factory, **named)
        self.font = font or {c: tuple(bits >> i & 1 for i in range(7)) for c, bits in _FONT.items()}
        self._point = dp is not None
        self._value = None
        self.value = initial_value
    @property
    def value(self):
        return self._value
    @value.setter
    def value(self, value):
        text = str(value)
        point = text.endswith('.') and len(text) > 1
        char = (text[:-1] if point else text).upper()
        if char not in self.font:
            raise ValueError(f'{value!r} is not a character that the font has')
        self._value = value
        for light, on in zip(self._all, self.font[char]):
            light.value = on
        if self._point:
            self.dp.value = point

from gpiozero.pins.lgpio import LGPIOFactory
Device.pin_factory = LGPIOFactory()
`;
computer('gpiozero', () => ({ ...TOOLS }), SOURCE);

// ---- what moves the pins underneath

/** Programs name one of them mostly because of servos. Here all of them do the same, only the note about jitter differs. */
computer('gpiozero.pins', {}, `
class Factory:
    def __init__(self, *args, **kwargs):
        pass
    def close(self):
        pass
    def reset(self):
        pass
    def ticks(self):
        from time import monotonic
        return monotonic()
    def pin(self, name):
        from gpiozero import _pin, _pin_of
        return _pin(_pin_of(name))
    def __repr__(self):
        return f'<{type(self).__module__}.{type(self).__name__} object>'
`);
for (const [module, names] of Object.entries({ lgpio: ['LGPIOFactory'], rpigpio: ['RPiGPIOFactory'], native: ['NativeFactory'], pigpio: ['PiGPIOFactory'], mock: ['MockFactory'] }))
  computer(`gpiozero.pins.${module}`, () => ({ '_model()': (m: Runner) => m.world.chip.model, '_note(tr, en)': (m: Runner, tr: Value, en: Value) => m.world.note('pigpio', tr as string, en as string) }), `
from gpiozero.pins import Factory
${names.map((name) => `class ${name}(Factory):
    def __init__(self, host=None, port=None):
        ${name === 'PiGPIOFactory' ? `if _model() == '5':
            _note("pigpio Raspberry Pi 5'te çalışmaz. pin_factory satırını sil, gpiozero kendisi doğru olanı seçer.", 'pigpio does not work on a Raspberry Pi 5. Remove the line with pin_factory, gpiozero chooses the right one by itself.')
        else:
            _note("Gerçek kartta pigpio'nun arka planda çalışması gerekir: sudo pigpiod", 'On a real board pigpio has to run in the background: sudo pigpiod')` : 'pass'}
`).join('')}`);
