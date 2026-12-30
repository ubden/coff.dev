import { field, float, int, kind, register, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import type { Steps } from '../later.ts';
import { Class, hinted, Instance, NOT_IMPLEMENTED_ERROR, type Named, type Value } from '../value.ts';
import { given, nameOf } from './board.ts';
import { pulseOf } from './machine.ts';
import { pinOf, type Pin } from './pins.ts';
import { pwmAt, type Pwm } from './pwm.ts';

/** Things that move and things that measure moves: servo, hcsr04, rotary_irq_rp2 and rotary_irq_esp, and what there is of rp2. */

// ---- servo

/**
 * There are several modules called servo. This one knows the names of those that tutorials use:
 * write, write_angle and move turn to an angle, write_us sets the length of the pulse.
 */
class Servo extends Instance {
  readonly pwm: Pwm;
  readonly least: number;
  readonly most: number;
  readonly range: number;
  us = 0;
  constructor(cls: Class, pwm: Pwm, least: number, most: number, range: number) {
    super(cls);
    this.pwm = pwm;
    this.least = least;
    this.most = most;
    this.range = range;
  }
  length(m: Runner, us: number): void {
    this.us = us ? Math.max(this.least, Math.min(this.most, us)) : 0;
    this.pwm.setNs(m, Math.round(this.us * 1000));
  }
  turn(m: Runner, degrees: number): void {
    if (degrees < 0 || degrees > this.range) m.world.note('servo angle', `Servo 0 ile ${this.range} derece arasında döner, ${degrees} olmaz.`, `The servo turns from 0 to ${this.range} degrees, ${degrees} is not possible.`);
    this.length(m, this.least + (Math.max(0, Math.min(this.range, degrees)) * (this.most - this.least)) / this.range);
  }
  get angle(): number {
    return this.us ? Math.round(((this.us - this.least) * this.range) / (this.most - this.least)) : 0;
  }
}
const turn = (m: Runner, s: Servo, degrees: Value) => s.turn(m, float(degrees));
register('servo', {
  Servo: kind(
    'Servo(pin=None, *args, **named)',
    (m: Runner, cls: Class, first: Value, _: Value[], named: Named) => {
      const number = (names: string[], other: number) => {
        const v = names.map((n) => named.get(n)).find((x) => x !== undefined);
        return v === undefined ? other : float(v);
      };
      const pin = given(first) ? first : (named.get('pin_id') ?? null);
      if (!given(pin)) hinted(NOT_IMPLEMENTED_ERROR, 'Servonun sinyal pini yazılır. Örnek: Servo(Pin(15))', 'Write the pin of the signal wire. Example: Servo(Pin(15))', "function missing required positional argument #1");
      return new Servo(cls, pwmAt(m, pin, number(['freq'], 50)), number(['min_us'], 544), number(['max_us'], 2400), number(['angle', 'max_deg'], 180));
    },
    {
      'write|move(angle)': turn,
      'write_angle(degrees=None, radians=None)': (m: Runner, s: Servo, degrees: Value, radians: Value) => s.turn(m, given(degrees) ? float(degrees) : (float(radians) * 180) / Math.PI),
      'write_us(us)': (m: Runner, s: Servo, us: Value) => s.length(m, float(us)),
      'read()': (_: Runner, s: Servo) => s.angle,
      'read_us()': (_: Runner, s: Servo) => Math.round(s.us),
      current_angle: field((_, s: Servo) => s.angle),
      'off|deinit()': (m: Runner, s: Servo) => {
        s.us = 0;
        s.pwm.setNs(m, 0);
      },
    },
  ),
});

// ---- distance

/** Microseconds that sound needs for one centimetre. */
const PER_CM = 29.1;

class Sonar extends Instance {
  readonly trigger: Pin;
  readonly echo: Pin;
  readonly timeout: number;
  constructor(cls: Class, trigger: Pin, echo: Pin, timeout: number) {
    super(cls);
    this.trigger = trigger;
    this.echo = echo;
    this.timeout = timeout;
  }
  /** Microseconds that the sound was under way. */
  *ping(m: Runner): Steps<number> {
    const { trigger, echo } = this;
    trigger.set(m, false);
    m.pause(5);
    trigger.set(m, true);
    m.pause(10);
    trigger.set(m, false);
    const us = yield* pulseOf(m, echo.n, 1, this.timeout);
    // Two centimetres, the least that it measures, take 116 us. A wire that hangs in the air gives shorter ones.
    if (us === -2 || (us >= 0 && us < 50) || !m.world.bus.wired(echo.n)) {
      const [t, e] = [nameOf(m, trigger.n), nameOf(m, echo.n)];
      m.world.note(`echo ${echo.n}`, `Uzaklık sensörü cevap vermiyor. Programda Trig için ${t}, Echo için ${e} yazıyor: kablolar da öyle mi, sensörün elektriği var mı?`, `The distance sensor does not answer. The program uses ${t} for Trig and ${e} for Echo: are the wires the same, and does the sensor have power?`);
    }
    // Without an echo the module takes the time for 250 cm.
    return us < 0 ? Math.trunc(500 * PER_CM) : us;
  }
}
register('hcsr04', {
  HCSR04: kind(
    'HCSR04(trigger_pin, echo_pin, echo_timeout_us=30000)',
    (m: Runner, cls: Class, trigger: Value, echo: Value, timeout: Value) => {
      const [t, e] = [pinOf(m, trigger), pinOf(m, echo)];
      Object.assign(t, { way: 'OUT', alt: '', out: 0 });
      Object.assign(e, { way: 'IN', alt: '', up: false, down: false });
      t.show(m);
      e.show(m);
      return new Sonar(cls, t, e, int(timeout));
    },
    {
      *'distance_cm()'(m: Runner, s: Sonar): Steps {
        return m.float((yield* s.ping(m)) / 2 / PER_CM);
      },
      *'distance_mm()'(m: Runner, s: Sonar): Steps {
        return Math.floor(((yield* s.ping(m)) * 100) / 582);
      },
      *'_send_pulse_and_wait()'(m: Runner, s: Sonar): Steps {
        return yield* s.ping(m);
      },
    },
  ),
});

// ---- knobs that turn round and round

const [UNBOUNDED, WRAP, BOUNDED] = [1, 2, 3];
/** Pairs of the two contacts in the order in which they come when the knob is turned with the clock. */
const ROUND = [0b11, 0b01, 0b00, 0b10];

class Knob extends Instance {
  readonly clk: Pin;
  readonly dt: Pin;
  low: number;
  high: number;
  step: number;
  reverse: boolean;
  mode: number;
  readonly half: boolean;
  readonly invert: boolean;
  count: number;
  listeners: Value[] = [];
  /** Where in the round it is, and quarters since the last click. */
  private place: number;
  private quarters = 0;
  readonly look: (m: Runner) => void;
  constructor(cls: Class, m: Runner, clk: Pin, dt: Pin, how: { low: number; high: number; step: number; reverse: boolean; mode: number; half: boolean; invert: boolean }) {
    super(cls);
    this.clk = clk;
    this.dt = dt;
    this.low = this.count = how.low;
    this.high = how.high;
    this.step = how.step;
    this.reverse = how.reverse;
    this.mode = how.mode;
    this.half = how.half;
    this.invert = how.invert;
    this.place = this.where(m);
    this.look = (r) => this.feel(r);
  }
  private where(m: Runner): number {
    const flip = this.invert ? 1 : 0;
    return ROUND.indexOf(((this.clk.get(m) ^ flip) << 1) | (this.dt.get(m) ^ flip));
  }
  private feel(m: Runner): void {
    const now = this.where(m);
    const moved = (now - this.place + 4) % 4;
    if (!moved) return;
    this.place = now;
    // Two quarters at once: nobody can say which way.
    if (moved === 2) return;
    this.quarters += moved === 1 ? 1 : -1;
    // A click has four quarters. In between, the contacts may bounce.
    if (now !== 0 && !(this.half && now === 2)) return;
    const need = this.half ? 2 : 4;
    const way = Math.sign(this.quarters) * (Math.abs(this.quarters) >= need - 1 ? 1 : 0);
    this.quarters = 0;
    if (!way) return;
    const before = this.count;
    this.go(this.reverse ? -way * this.step : way * this.step);
    if (before !== this.count) for (const fn of this.listeners) m.interrupt(fn);
  }
  private go(by: number): void {
    const next = this.count + by;
    const { low, high } = this;
    if (this.mode === UNBOUNDED) this.count = next;
    else if (this.mode === WRAP) this.count = next > high ? low + (next - high - 1) : next < low ? high - (low - next - 1) : next;
    else this.count = Math.max(low, Math.min(high, next));
  }
}
const knob: Table = {
  'value()': (_: Runner, k: Knob) => k.count,
  'reset()': (_: Runner, k: Knob) => void (k.count = 0),
  'close()': (m: Runner, k: Knob) => void m.watchers.delete(k.look),
  'set(value=None, min_val=None, max_val=None, incr=None, reverse=None, range_mode=None)': (m: Runner, k: Knob, v: Value, low: Value, high: Value, step: Value, reverse: Value, mode: Value) => {
    if (v !== null) k.count = int(v);
    if (low !== null) k.low = int(low);
    if (high !== null) k.high = int(high);
    if (step !== null) k.step = int(step);
    if (reverse !== null) k.reverse = m.truth(reverse);
    if (mode !== null) k.mode = int(mode);
  },
  'add_listener(l)': (_: Runner, k: Knob, l: Value) => void k.listeners.push(l),
  'remove_listener(l)': (_: Runner, k: Knob, l: Value) => void (k.listeners = k.listeners.filter((x) => x !== l)),
};
const RANGES = { RANGE_UNBOUNDED: UNBOUNDED, RANGE_WRAP: WRAP, RANGE_BOUNDED: BOUNDED };
const ROTARY = kind('Rotary', undefined, { ...RANGES, ...knob });
const rotary: Table = {
  Rotary: ROTARY,
  RotaryIRQ: kind(
    'RotaryIRQ(pin_num_clk, pin_num_dt, min_val=0, max_val=10, incr=1, reverse=False, range_mode=1, pull_up=False, half_step=False, invert=False)',
    (m: Runner, cls: Class, clk: Value, dt: Value, low: Value, high: Value, step: Value, reverse: Value, mode: Value, up: Value, half: Value, invert: Value) => {
      const pins = [clk, dt].map((v) => {
        const p = pinOf(m, v);
        Object.assign(p, { way: 'IN', alt: '', up: m.truth(up), down: false });
        p.show(m);
        return p;
      }) as [Pin, Pin];
      const k = new Knob(cls, m, ...pins, { low: int(low), high: int(high), step: int(step), reverse: m.truth(reverse), mode: int(mode), half: m.truth(half), invert: m.truth(invert) });
      m.watchers.add(k.look);
      return k;
    },
    {},
    ROTARY,
  ),
};
register('rotary', { Rotary: ROTARY });
register('rotary_irq_rp2', rotary, ['rp2040']);
register('rotary_irq_esp', rotary, ['esp32', 'esp8266']);

// ---- rp2

const noPio = (): never => hinted(NOT_IMPLEMENTED_ERROR, "PIO, Pico'nun içindeki küçük yardımcı işlemcilerdir. Coff onları çalıştırmaz. Aynı işi bir modülle ya da Pin, PWM ve Timer ile yap. Örneğin renkli ışıklar için neopixel modülü var.", 'PIO are the small helpers inside the chip of the Pico. Coff does not run them. Use a module for the same job, or Pin, PWM and Timer. For colour lights there is the module neopixel.', 'PIO is not in Coff');
register(
  'rp2',
  {
    'asm_pio(*args, **named)': noPio,
    'StateMachine(*args, **named)': noPio,
    'DMA(*args, **named)': noPio,
    PIO: kind('PIO(*args, **named)', noPio, { IN_LOW: 0, IN_HIGH: 1, OUT_LOW: 2, OUT_HIGH: 3, SHIFT_LEFT: 0, SHIFT_RIGHT: 1, JOIN_NONE: 0, JOIN_TX: 1, JOIN_RX: 2 }),
    'bootsel_button()': () => 0,
    // The two letters of the country only change the channels of the radio.
    'country(country=None)': (m: Runner, c: Value) => {
      const kept = m.keep('country', () => ({ c: 'XX' }));
      if (typeof c === 'string') return void (kept.c = c);
      return kept.c;
    },
  },
  ['rp2040'],
);
