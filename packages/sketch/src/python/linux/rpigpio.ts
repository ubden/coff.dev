import { callable, given } from '../modules/board.ts';
import { wait, type Steps } from '../later.ts';
import { computer, float, int, kind } from '../native.ts';
import type { Runner } from '../runner.ts';
import { Dict, hinted, Instance, isInt, raise, RUNTIME_ERROR, Tuple, TYPE_ERROR, VALUE_ERROR, type Class, type Value } from '../value.ts';
import { LATE } from './clock.ts';
import { RUNTIME_WARNING } from './errors.ts';
import { Caller, FIXED, HEADER, headerOf, hear, lineAt, mishap, POWER, waiting, warn, WAVES, type Line, type Pull } from './pins.ts';

/** RPi.GPIO 0.7.1. Names, texts and limits come from its documentation and from what it prints on a board. */

const [OUT, IN, OFF, DOWN, UP, RISING, FALLING, BOTH, BOARD, BCM] = [0, 1, 20, 21, 22, 31, 32, 33, 10, 11];

interface Event {
  edge: number;
  /** Shortest time between two of them in microseconds. */
  bounce: number;
  last: number;
  seen: boolean;
  calls: Value[];
  stop: () => void;
}
interface State {
  mode: number | undefined;
  warnings: boolean;
  /** What `setup` made of the pins, by the number of the chip. */
  ways: Map<number, number>;
  events: Map<number, Event>;
  waves: Map<number, Pwm>;
  caller: Caller;
}
const stateOf = (m: Runner): State =>
  m.keep('RPi.GPIO', () => {
    const s: State = {
      mode: undefined, warnings: true, ways: new Map(), events: new Map(), waves: new Map(),
      // It prints the mistake and goes on with the next event.
      caller: new Caller((_, e) => (mishap(m, e, '', 'Bu, add_event_detect ile verilen işlevin içinde oldu. Program yine de sürer.', 'It happened in the function that add_event_detect got. The program goes on all the same.'), true)),
    };
    waiting(m, () => (s.events.size ? 'add_event_detect' : s.waves.size ? 'GPIO.PWM' : undefined));
    if (m.world.chip.model === '5') m.world.note('gpio 5', "Raspberry Pi 5'te RPi.GPIO'nun kendisi çalışmaz. Yerine rpi-lgpio kurulur (sudo apt install python3-rpi-lgpio), program aynı kalır. Yeni programlar için gpiozero daha uygundur.", 'RPi.GPIO itself does not work on a Raspberry Pi 5. Install rpi-lgpio in its place (sudo apt install python3-rpi-lgpio), the program stays the same. For new programs gpiozero is the better choice.');
    return s;
  });

/** The number of the chip for a channel, after `setmode`. */
function gpioOf(m: Runner, v: Value): number {
  const { mode } = stateOf(m);
  if (mode === undefined)
    hinted(RUNTIME_ERROR, 'Önce pinlerin hangi sayıyla yazılacağını seç: GPIO.setmode(GPIO.BCM) (GPIO17 için 17) ya da GPIO.setmode(GPIO.BOARD) (kartta 11. sıradaki pin için 11).', 'First choose which numbers the pins have: GPIO.setmode(GPIO.BCM) (17 for GPIO17) or GPIO.setmode(GPIO.BOARD) (11 for the 11th pin of the header).', 'Please set pin numbering mode using GPIO.setmode(GPIO.BOARD) or GPIO.setmode(GPIO.BCM)');
  const n = int(v);
  const words = 'The channel sent is invalid on a Raspberry Pi';
  if (mode === BCM) {
    if (n >= 0 && n <= 27) return n;
    if (n >= 28 && n <= 53) hinted(VALUE_ERROR, `GPIO${n} kartın dışına çıkmaz. BCM düzeninde pinler 0 ile 27 arasındadır.`, `GPIO${n} does not lead out of the board. With BCM the pins go from 0 to 27.`, words);
    return hinted(VALUE_ERROR, `${n} diye bir pin yok. BCM düzeninde pinler 0 ile 27 arasındadır: GPIO17 için 17 yaz.`, `There is no pin ${n}. With BCM the pins go from 0 to 27: write 17 for GPIO17.`, words);
  }
  const gpio = HEADER.get(n);
  if (gpio !== undefined) return gpio;
  if (n in POWER) hinted(VALUE_ERROR, `BOARD düzeninde ${n}. pin ${POWER[n]} pinidir, sinyal vermez.${n <= 27 && headerOf(n) ? ` GPIO${n} demek istediysen ${headerOf(n)} yaz.` : ''}`, `With BOARD pin ${n} is ${POWER[n]}. It carries no signal.${n <= 27 && headerOf(n) ? ` If you mean GPIO${n}, write ${headerOf(n)}.` : ''}`, words);
  return hinted(VALUE_ERROR, `${n} diye bir pin yok. BOARD düzeninde pinler kartta 1 ile 40 arasında sayılır.`, `There is no pin ${n}. With BOARD the pins are counted from 1 to 40.`, words);
}
/** One channel, or a list or tuple of them. */
function channels(v: Value): Value[] {
  if (isInt(v)) return [v];
  const all = Array.isArray(v) ? v : v instanceof Tuple ? v.items : undefined;
  if (!all?.every((c) => isInt(c))) raise(TYPE_ERROR, 'Channel must be an integer or list/tuple of integers');
  return all as Value[];
}
const nameOf = (v: Value): string => String(Number(v));

function* setup(m: Runner, channel: Value, direction: Value, pull: Value, initial: Value): Steps {
  const s = stateOf(m);
  const list = channels(channel);
  const way = int(direction);
  const pud = int(pull);
  if (way !== IN && way !== OUT) hinted(VALUE_ERROR, 'setup() ikinci sırada GPIO.OUT (çıkış) ya da GPIO.IN (giriş) ister.', 'The second value of setup() has to be GPIO.OUT or GPIO.IN.', 'An invalid direction was passed to setup()');
  if (way === OUT && pud !== OFF) raise(VALUE_ERROR, 'pull_up_down parameter is not valid for outputs');
  if (way === IN && int(initial) !== -1) raise(VALUE_ERROR, 'initial parameter is not valid for inputs');
  if (pud !== OFF && pud !== UP && pud !== DOWN) raise(VALUE_ERROR, 'Invalid value for pull_up_down - should be either PUD_OFF, PUD_UP or PUD_DOWN');
  for (const c of list) {
    const n = gpioOf(m, c);
    const line = lineAt(m, n);
    m.took(20);
    if (s.warnings && way === IN && pud !== OFF && FIXED(n)) yield* warn(m, 'A physical pull up resistor is fitted on this channel!', RUNTIME_WARNING);
    // A pin that is still an input counts as free.
    if (s.warnings && line.way && line.way !== 'in' && (line.way !== 'out' || !s.ways.has(n))) yield* warn(m, 'This channel is already in use, continuing anyway.  Use GPIO.setwarnings(False) to disable warnings.', RUNTIME_WARNING);
    if (way === OUT) {
      // Without `initial` the chip gives what its register held before.
      if (!s.waves.has(n) || int(initial) !== -1) line.output(m, int(initial) === -1 ? line.out : int(initial) ? 1 : 0);
    } else line.input(m, (pud === UP ? 'up' : pud === DOWN ? 'down' : 'off') satisfies Pull);
    s.ways.set(n, way);
  }
  return null;
}

function put(m: Runner, channel: Value, state: Value): void {
  const s = stateOf(m);
  const list = channels(channel);
  const many = Array.isArray(state) ? state : state instanceof Tuple ? state.items : undefined;
  if (many && many.length !== list.length) raise(RUNTIME_ERROR, 'Number of channels != number of values');
  for (const [i, c] of list.entries()) {
    const n = gpioOf(m, c);
    if (s.ways.get(n) !== OUT) hinted(RUNTIME_ERROR, `${nameOf(c)} numaralı pin çıkış değil. Önce GPIO.setup(${nameOf(c)}, GPIO.OUT) yaz.`, `Pin ${nameOf(c)} is no output. First write GPIO.setup(${nameOf(c)}, GPIO.OUT).`, 'The GPIO channel has not been set up as an OUTPUT');
    m.took(3);
    lineAt(m, n).set(m, m.truth(many ? many[i] : state) ? 1 : 0);
  }
}
function take(m: Runner, channel: Value): number {
  const n = gpioOf(m, channel);
  if (!stateOf(m).ways.has(n)) hinted(RUNTIME_ERROR, `${nameOf(channel)} numaralı pin hazır değil. Önce GPIO.setup(${nameOf(channel)}, GPIO.IN) yaz.`, `Pin ${nameOf(channel)} is not set up. First write GPIO.setup(${nameOf(channel)}, GPIO.IN).`, 'You must setup() the GPIO channel first');
  m.took(3);
  return lineAt(m, n).get(m);
}

function* cleanup(m: Runner, channel: Value): Steps {
  const s = stateOf(m);
  if (!s.ways.size) {
    if (s.warnings) yield* warn(m, 'No channels have been set up yet - nothing to clean up!  Try cleaning up at the end of your program instead!', RUNTIME_WARNING);
    return null;
  }
  const all = given(channel) ? channels(channel).map((c) => gpioOf(m, c)) : [...s.ways.keys()];
  for (const n of all) {
    forget(s, n);
    s.waves.get(n)?.stop(m);
    s.waves.delete(n);
    if (!s.ways.delete(n)) continue;
    lineAt(m, n).free(m);
  }
  if (!given(channel)) s.mode = undefined;
  return null;
}

// ---- events

const EDGE = 'The edge must be set to RISING, FALLING or BOTH';
const forget = (s: State, n: number): void => {
  s.events.get(n)?.stop();
  s.events.delete(n);
};
function detect(m: Runner, n: number, edge: number, bounce: number, calls: Value[], channel: Value): Event {
  const s = stateOf(m);
  const e: Event = { edge, bounce, last: -Infinity, seen: false, calls, stop: () => undefined };
  e.stop = hear(m, n, (level, time) => {
    if (edge !== BOTH && (edge === RISING) !== (level === 1)) return;
    // What comes sooner after the last one is the bouncing of the contacts.
    if (time - e.last <= bounce) return;
    e.last = time;
    e.seen = true;
    for (const fn of e.calls) s.caller.add(m, fn, channel);
  });
  s.events.set(n, e);
  return e;
}
const listening = (m: Runner, channel: Value): number => {
  const n = gpioOf(m, channel);
  if (stateOf(m).ways.get(n) !== IN) hinted(RUNTIME_ERROR, `${nameOf(channel)} numaralı pin giriş değil. Önce GPIO.setup(${nameOf(channel)}, GPIO.IN) yaz.`, `Pin ${nameOf(channel)} is no input. First write GPIO.setup(${nameOf(channel)}, GPIO.IN).`, 'You must setup() the GPIO channel as an input first');
  return n;
};
const bounceOf = (v: Value): number => (!given(v) || v === -666 ? -1 : int(v) > 0 ? int(v) * 1000 : raise(VALUE_ERROR, 'Bouncetime must be greater than 0'));

// ---- pulses made by a thread

class Pwm extends Instance {
  readonly channel: Value;
  readonly line: Line;
  hertz: number;
  duty = 0;
  going = false;
  constructor(cls: Class, channel: Value, line: Line, hertz: number) {
    super(cls);
    this.channel = channel;
    this.line = line;
    this.hertz = hertz;
  }
  /**
   * A thread sets the pin, sleeps, sets it back and sleeps again. Linux wakes it up a little late every time, so both halves are
   * longer than asked for: 1000 Hz come out as about 900 Hz.
   */
  show(m: Runner): void {
    if (!this.going) return;
    const period = 1e6 / this.hertz;
    const high = period * this.duty;
    if (this.duty <= 0 || this.duty >= 1) return this.line.pulse(m, this.duty, this.hertz);
    const real = period + 2 * LATE;
    this.line.pulse(m, (high + LATE) / real, 1e6 / real);
    if (this.hertz > 2000) m.world.note(`pwm ${this.line.n}`, `GPIO.PWM ${this.hertz} Hz istiyor, ama darbeleri bir program yapıyor. Linux onu her seferinde biraz geç uyandırır, gerçekte yaklaşık ${Math.round(1e6 / real)} Hz çıkar. Daha hızlısını yalnız çipin kendi PWM pinleri yapar: ${WAVES.map((n) => `GPIO${n}`).join(', ')}.`, `GPIO.PWM asks for ${this.hertz} Hz, but a program makes these pulses. Linux wakes it up a little late every time, so about ${Math.round(1e6 / real)} Hz come out. Only the PWM pins of the chip itself are faster: ${WAVES.map((n) => `GPIO${n}`).join(', ')}.`);
  }
  stop(m: Runner): void {
    if (!this.going) return;
    this.going = false;
    this.line.set(m, 0);
  }
}
const share = (v: Value): number => ((d) => (d >= 0 && d <= 100 ? d / 100 : raise(VALUE_ERROR, 'dutycycle must have a value from 0.0 to 100.0')))(float(v));
const hertzOf = (v: Value): number => ((f) => (f > 0 ? f : raise(VALUE_ERROR, 'frequency must be greater than 0.0')))(float(v));
const PWM = kind(
  'PWM(channel, frequency, /)',
  (m: Runner, cls: Class, channel: Value, frequency: Value) => {
    const s = stateOf(m);
    const n = gpioOf(m, channel);
    // An object that nobody holds any more is gone on a real board, and its pulses with it.
    m.part();
    if (s.waves.has(n)) hinted(RUNTIME_ERROR, `${nameOf(channel)} numaralı pin için bir PWM zaten var. Onu bir kez, döngüden önce oluştur ve ChangeDutyCycle ile değiştir.`, `There is a PWM for pin ${nameOf(channel)} already. Make it once, before the loop, and change it with ChangeDutyCycle.`, 'A PWM object already exists for this GPIO channel');
    if (s.ways.get(n) !== OUT) hinted(RUNTIME_ERROR, `${nameOf(channel)} numaralı pin çıkış değil. Önce GPIO.setup(${nameOf(channel)}, GPIO.OUT) yaz.`, `Pin ${nameOf(channel)} is no output. First write GPIO.setup(${nameOf(channel)}, GPIO.OUT).`, 'You must setup() the GPIO channel as an output first');
    const p = new Pwm(cls, channel, lineAt(m, n), hertzOf(frequency));
    s.waves.set(n, p);
    m.weak.add(s.waves);
    m.watch(p, () => {
      p.stop(m);
      s.waves.delete(n);
    });
    return p;
  },
  {
    'start(dutycycle, /)': (m: Runner, self: Pwm, v: Value) => {
      self.duty = share(v);
      self.going = true;
      self.show(m);
    },
    'ChangeDutyCycle(dutycycle, /)': (m: Runner, self: Pwm, v: Value) => {
      self.duty = share(v);
      m.took(5);
      self.show(m);
    },
    'ChangeFrequency(frequency, /)': (m: Runner, self: Pwm, v: Value) => {
      self.hertz = hertzOf(v);
      self.show(m);
    },
    'stop()': (m: Runner, self: Pwm) => self.stop(m),
  },
);

// ---- the module

/** What the older revision codes say, by the board. */
const REVISIONS: Record<string, readonly [type: string, processor: string, code: string]> = {
  '1-model-b-plus': ['B+', 'BCM2835', '000010'], '2-model-b': ['Pi 2 Model B', 'BCM2836', 'a01041'], '3-model-a-plus': ['Pi 3 Model A+', 'BCM2837', '9020e0'], '3-model-b': ['Pi 3 Model B', 'BCM2837', 'a02082'], '4-model-b': ['Pi 4 Model B', 'BCM2711', 'c03115'], '5': ['Pi 5 Model B', 'BCM2712', 'd04170'], zero: ['Zero', 'BCM2835', '900093'], 'zero-w': ['Zero W', 'BCM2835', '9000c1'], 'zero-2-w': ['Zero 2 W', 'BCM2837', '902120'],
};
/** The code that /proc/cpuinfo shows. */
export const revisionOf = (m: Runner): string => (REVISIONS[m.world.chip.model] ?? REVISIONS['4-model-b']!)[2];

computer('RPi', { __file__: '/usr/lib/python3/dist-packages/RPi/__init__.py' });
computer('RPi.GPIO', (m) => {
  const [type, processor, code] = REVISIONS[m?.world.chip.model ?? ''] ?? REVISIONS['4-model-b']!;
  const info = new Dict();
  for (const [k, v] of Object.entries({ P1_REVISION: 3, REVISION: code, TYPE: type, MANUFACTURER: 'Sony', PROCESSOR: processor, RAM: 'Unknown' })) info.set(k, v);
  return {
    VERSION: '0.7.1', RPI_REVISION: 3, RPI_INFO: info, PWM,
    OUT, IN, LOW: 0, HIGH: 1, PUD_OFF: OFF, PUD_DOWN: DOWN, PUD_UP: UP, RISING, FALLING, BOTH, BOARD, BCM, UNKNOWN: -1, SERIAL: 40, SPI: 41, I2C: 42, HARD_PWM: 43,
    'setmode(mode, /)': (m: Runner, mode: Value) => {
      const s = stateOf(m);
      const n = int(mode);
      if (s.mode !== undefined && s.mode !== n) hinted(VALUE_ERROR, 'Program pinleri iki ayrı düzende sayamaz. GPIO.BCM ya da GPIO.BOARD, yalnız birini kullan.', 'A program cannot count the pins in two ways. Use either GPIO.BCM or GPIO.BOARD.', 'A different mode has already been set!');
      if (n !== BOARD && n !== BCM) raise(VALUE_ERROR, 'An invalid mode was passed to setmode()');
      s.mode = n;
    },
    'getmode()': (m: Runner) => stateOf(m).mode ?? null,
    'setwarnings(gpio_warnings, /)': (m: Runner, v: Value) => void (stateOf(m).warnings = m.truth(v)),
    'setup(channel, direction, pull_up_down=20, initial=-1)': setup,
    'output(channel, value, /)': put,
    'input(channel, /)': take,
    'cleanup(channel=None)': cleanup,
    'gpio_function(channel, /)': (m: Runner, channel: Value) => {
      const { way } = lineAt(m, gpioOf(m, channel));
      return way === 'out' ? OUT : way === 'I2C' ? 42 : way === 'SPI' ? 41 : way === 'SERIAL' ? 40 : IN;
    },
    'add_event_detect(channel, edge, callback=None, bouncetime=None)': (m: Runner, channel: Value, edge: Value, fn: Value, bounce: Value) => {
      const n = listening(m, channel);
      const k = int(edge);
      if (k !== RISING && k !== FALLING && k !== BOTH) raise(VALUE_ERROR, EDGE);
      if (fn !== null && !callable(m, fn)) hinted(TYPE_ERROR, 'callback bir işlev ister. İşlevin adını parantezsiz yaz: callback=basildi', 'callback wants a function. Write its name without brackets: callback=pressed', 'Parameter must be callable');
      const wait = bounceOf(bounce);
      if (stateOf(m).events.has(n)) hinted(RUNTIME_ERROR, `${nameOf(channel)} numaralı pini zaten bir add_event_detect dinliyor. Her pin için bir tane olur; iki yön için GPIO.BOTH yaz.`, `An add_event_detect listens to pin ${nameOf(channel)} already. Every pin has one of them; write GPIO.BOTH for both directions.`, 'Conflicting edge detection already enabled for this GPIO channel');
      detect(m, n, k, wait, fn === null ? [] : [fn], channel);
    },
    'add_event_callback(channel, callback)': (m: Runner, channel: Value, fn: Value) => {
      const n = listening(m, channel);
      const e = stateOf(m).events.get(n);
      if (!callable(m, fn)) raise(TYPE_ERROR, 'Parameter must be callable');
      if (!e) return raise(RUNTIME_ERROR, 'Add event detection using add_event_detect first before adding a callback');
      e.calls.push(fn);
      return null;
    },
    'remove_event_detect(channel, /)': (m: Runner, channel: Value) => forget(stateOf(m), gpioOf(m, channel)),
    'event_detected(channel, /)': (m: Runner, channel: Value) => {
      const e = stateOf(m).events.get(gpioOf(m, channel));
      const seen = e?.seen ?? false;
      if (e) e.seen = false;
      m.took(5);
      return seen;
    },
    *'wait_for_edge(channel, edge, bouncetime=None, timeout=None)'(m: Runner, channel: Value, edge: Value, bounce: Value, timeout: Value): Steps {
      const n = listening(m, channel);
      const s = stateOf(m);
      const k = int(edge);
      if (k !== RISING && k !== FALLING && k !== BOTH) raise(VALUE_ERROR, EDGE);
      const pause = bounceOf(bounce);
      if (timeout !== null && int(timeout) <= 0) raise(VALUE_ERROR, 'Timeout must be greater than 0');
      if (s.events.get(n)?.calls.length) raise(RUNTIME_ERROR, 'Conflicting edge detection events already exist for this GPIO channel');
      forget(s, n);
      const e = detect(m, n, k, pause, [], channel);
      try {
        const v = yield* wait(timeout === null ? Infinity : m.time + int(timeout) * 1000, () => (e.seen ? true : undefined));
        return v === true ? channel : null;
      } finally {
        forget(s, n);
      }
    },
  };
});
