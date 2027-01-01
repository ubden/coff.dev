import { digital, memory, mode, onlyListens, write } from '../../core.ts';
import { field, int, kind, MISSING, type Table } from '../native.ts';
import { allPinNames } from '../pin-names.ts';
import type { Runner } from '../runner.ts';
import { ATTRIBUTE_ERROR, bare, Class, hinted, Instance, isInt, OS_ERROR, raise, VALUE_ERROR, type Named, type Value } from '../value.ts';
import { core, each, familyOf, given, type Family } from './board.ts';

/** machine.Pin and machine.Signal. The constants are not the same numbers on the three ports. */
const NUMBERS: Record<Family, { IN: number; OUT: number; OPEN_DRAIN: number; PULL_UP: number; PULL_DOWN?: number; IRQ_RISING: number; IRQ_FALLING: number } & Record<string, number>> = {
  rp2040: { IN: 0, OUT: 1, OPEN_DRAIN: 2, ALT: 3, PULL_UP: 1, PULL_DOWN: 2, IRQ_RISING: 8, IRQ_FALLING: 4, ALT_SPI: 1, ALT_UART: 2, ALT_I2C: 3, ALT_PWM: 4, ALT_SIO: 5, ALT_PIO0: 6, ALT_PIO1: 7 },
  esp32: { IN: 1, OUT: 3, OPEN_DRAIN: 7, PULL_UP: 2, PULL_DOWN: 1, IRQ_RISING: 1, IRQ_FALLING: 2, WAKE_LOW: 4, WAKE_HIGH: 5, DRIVE_0: 0, DRIVE_1: 1, DRIVE_2: 2, DRIVE_3: 3 },
  esp8266: { IN: 0, OUT: 1, OPEN_DRAIN: 2, PULL_UP: 1, IRQ_RISING: 1, IRQ_FALLING: 2 },
};

/** Numbers of the pins that a chip has. Not all of them lead outside on every board. */
const SETS: Record<string, readonly (readonly [from: number, to: number])[]> = {
  rp2040: [[0, 29]],
  rp2350: [[0, 29]],
  esp32: [[0, 23], [25, 27], [32, 39]],
  'esp32-s2': [[0, 21], [26, 46]],
  'esp32-s3': [[0, 21], [26, 48]],
  'esp32-c3': [[0, 21]],
  'esp32-c5': [[0, 28]],
  'esp32-c6': [[0, 30]],
  'esp32-h2': [[0, 27]],
  esp8266: [[0, 5], [9, 10], [12, 16]],
};
const has = (m: Runner, n: number): boolean => {
  const { model, family } = m.world.chip;
  const key = Object.keys(SETS).filter((k) => model.startsWith(k)).sort((a, b) => b.length - a.length)[0] ?? family;
  return (SETS[key] ?? []).some(([a, b]) => n >= a && n <= b);
};

/** The light of the Pico W hangs on its WiFi chip. That pin has a number of its own in Coff. */
export const WIFI_PIN = 64;

type Way = 'IN' | 'OUT' | 'OPEN_DRAIN' | 'ALT';

export class Pin extends Instance {
  readonly n: number;
  way: Way = 'IN';
  /** What else uses the pin: PWM, I2C, SPI, UART. */
  alt = '';
  up = false;
  down = false;
  /** What the program has written last. */
  out: 0 | 1 = 0;
  irq: Irq | undefined;
  /** Nobody has said yet what the pin is for. */
  fresh = true;
  constructor(cls: Class, n: number) {
    super(cls);
    this.n = n;
  }
  get outside(): boolean {
    return this.n >= WIFI_PIN;
  }

  /** Tells the circuit what the pin does now. */
  show(m: Runner): void {
    const c = core(m);
    this.fresh = false;
    if (this.way === 'OUT') {
      memory(c).high.set(this.n, this.out);
      return mode(c, this.n, 'out');
    }
    mode(c, this.n, this.up ? 'up' : this.down ? 'down' : 'in');
    // An open drain only pulls down or lets go.
    if (this.way === 'OPEN_DRAIN' && !this.out && m.world.chip.pins.has(this.n)) m.world.drive(this.n, 'low');
  }
  set(m: Runner, v: boolean): void {
    this.out = v ? 1 : 0;
    if (this.way === 'OUT') write(core(m), this.n, this.out);
    else if (this.way === 'OPEN_DRAIN') this.show(m);
    else if (this.way === 'IN') {
      const { n } = this;
      // Programs for a keypad write the value that its resistor gives an input anyway. That changes nothing, and nobody expects it to.
      if (this.up || this.down ? v === this.up : !v && !this.fresh) return;
      m.world.note(`mode ${n}`, `${n} numaralı pin çıkış değil, bu yüzden bir şey değişmiyor. Pin(${n}, Pin.OUT) yaz.`, `Pin ${n} is no output, so nothing changes. Write Pin(${n}, Pin.OUT).`);
    }
  }
  get(m: Runner): 0 | 1 {
    // An RP2040 wakes up with its resistors to ground switched on.
    if (this.fresh && familyOf(m) === 'rp2040') mode(core(m), this.n, 'down');
    if (m.world.chip.pins.has(this.n)) return digital(core(m), this.n) ? 1 : 0;
    return this.way === 'OUT' ? this.out : this.up ? 1 : 0;
  }
  /** Something else takes the pin over, such as PWM. */
  lend(alt: string): void {
    this.way = 'ALT';
    this.alt = alt;
    this.fresh = false;
  }
}

const pinsOf = (m: Runner): Map<number, Pin> => m.keep('pins', () => new Map<number, Pin>());

/** The pin with a number. There is one object for each, however often a program writes `Pin(15)`. */
export function pinAt(m: Runner, n: number): Pin {
  const all = pinsOf(m);
  let p = all.get(n);
  if (!p) all.set(n, (p = new Pin(PIN[familyOf(m)], n)));
  return p;
}

/** Finds a pin the way the board does: by an object, a number or a name. */
export function pinOf(m: Runner, v: Value): Pin {
  const o = bare(v);
  if (o instanceof Pin) return o;
  const family = familyOf(m);
  if (typeof o === 'string') {
    const { named } = m.world.chip;
    const at = named?.get(o);
    if (at !== undefined) return pinAt(m, at);
    if (family !== 'rp2040' && named) {
      const list = [...named.keys()].slice(0, 8).join(', ');
      hinted(VALUE_ERROR, `"${o}" adında bir pin yok. Bu kartın adları şöyle: ${list}... Pinin numarası da yazılır: Pin(2)`, `There is no pin called "${o}". The names of this board are ${list}... The number of the pin works, too: Pin(2)`, 'invalid pin');
    }
    if (family !== 'rp2040') {
      const digits = /(\d+)$/.exec(o)?.[1];
      hinted(VALUE_ERROR, `Bu kartta pinin adı değil numarası yazılır${digits ? `. Kartın üzerinde ${o} yazan pinin numarası başka olabilir: pin sayfasında GPIO sözcüğünün yanındaki sayıya bak` : ''}. Örnek: Pin(2)`, `On this board pins go by their number, not by a name${digits ? `. The pin marked ${o} may have another number: look for the one next to GPIO` : ''}. Example: Pin(2)`, 'invalid pin');
    }
    if (o === 'LED') return pinAt(m, m.world.chip.pins.has(WIFI_PIN) ? WIFI_PIN : 25);
    const wifi = /^WL_GPIO([0-2])$/.exec(o);
    if (wifi && m.world.chip.pins.has(WIFI_PIN)) return pinAt(m, WIFI_PIN + Number(wifi[1]));
    const n = Number(/^(?:GP|GPIO)(\d+)$/.exec(o)?.[1] ?? NaN);
    if (has(m, n)) return pinAt(m, n);
    const own = [...m.world.chip.pins].find(([, p]) => p.id === o);
    if (own && m.world.chip.model.startsWith('rp2350')) return pinAt(m, own[0]);
    return hinted(VALUE_ERROR, `"${o}" adında bir pin yok. Pinin numarası yazılır: Pin(15). Kartın kendi ışığı için Pin("LED") yazılır.`, `There is no pin called "${o}". Write the number of the pin: Pin(15). For the light on the board write Pin("LED").`, `unknown named pin "${o}"`);
  }
  if (!isInt(o)) return raise(VALUE_ERROR, 'invalid pin');
  const n = Number(o);
  if (!has(m, n))
    hinted(
      VALUE_ERROR,
      family === 'rp2040' ? `${n} numaralı bir pin yok. Numara, kartın üzerinde GP yazısının yanındaki sayıdır: GP15 için Pin(15).` : `Bu çipte ${n} numaralı bir pin yok. Numara, pin sayfasında GPIO yazısının yanındaki sayıdır.`,
      family === 'rp2040' ? `There is no pin ${n}. The number is the one next to GP on the board: Pin(15) for GP15.` : `This chip has no pin ${n}. The number is the one next to GPIO in the picture of the pins.`,
      'invalid pin',
    );
  if (family === 'rp2040' && n === 25 && m.world.chip.pins.has(WIFI_PIN)) m.world.note('pin 25', 'Bu kartın ışığı 25 numaralı pinde değil, WiFi çipinde. Şöyle yaz: Pin("LED", Pin.OUT)', 'The light of this board is not on pin 25 but on the WiFi chip. Write Pin("LED", Pin.OUT).');
  if (m.world.chip.flash?.includes(n)) m.world.note(`flash ${n}`, `${n} numaralı pin kartın kendi belleğine bağlı. Gerçek kart bu pin kullanılınca durur.`, `Pin ${n} is wired to the memory of the board. A real board stops when it is used.`);
  return pinAt(m, n);
}

/** Modules that are written in Python set up the pin themselves. With a number instead of a pin they stop. */
export function pinObject(m: Runner, v: Value, example: (n: number) => string): Pin {
  if (!isInt(v)) return pinOf(m, v);
  const words = example(Number(v));
  return hinted(ATTRIBUTE_ERROR, `Burada pinin numarası yetmez, Pin nesnesi gerekir: ${words}`, `The number of the pin is not enough here, it has to be a Pin: ${words}`, "'int' object has no attribute 'init'");
}

/** `Pin(...)` and `pin.init(...)`. */
function set(m: Runner, p: Pin, how: Value, pull: Value, value: Value, alt: Value): void {
  const family = familyOf(m);
  const k = NUMBERS[family];
  if (how !== null) {
    const h = int(how);
    if (family === 'esp32' && h !== k.IN && onlyListens(m, p.n) && (h === k.OUT || h === k.OPEN_DRAIN))
      hinted(VALUE_ERROR, `${p.n} numaralı pin yalnız giriş olabilir. Çıkış için başka bir pin seç.`, `Pin ${p.n} can only be an input. Choose another pin for an output.`, 'pin can only be input');
    const next: Way | undefined = h === k.IN ? 'IN' : h === k.OUT ? 'OUT' : h === k.OPEN_DRAIN ? 'OPEN_DRAIN' : undefined;
    p.way = next ?? 'ALT';
    p.alt = next ? '' : 'SIO';
    if (next === 'OPEN_DRAIN' && value === MISSING) p.out = 1;
  }
  if (pull !== MISSING || family !== 'esp32') {
    const bits = given(pull) ? int(pull) : 0;
    if (bits && p.outside) raise(VALUE_ERROR, 'pulls are not supported for external pins');
    if (bits && family === 'esp8266' && p.n === 16) hinted(VALUE_ERROR, '16 numaralı pinin içinde direnç yok. Dışarıdan bir direnç tak ya da başka bir pin seç.', 'Pin 16 has no resistor inside. Add one outside, or choose another pin.', "Pin(16) doesn't support pull");
    p.up = (bits & k.PULL_UP) !== 0;
    p.down = k.PULL_DOWN !== undefined && (bits & k.PULL_DOWN) !== 0;
    if (bits && onlyListens(m, p.n)) {
      p.up = p.down = false;
      m.world.note(`pull ${p.n}`, `${p.n} numaralı pinin içinde direnç yok, PULL_UP ve PULL_DOWN burada bir işe yaramaz. Dışarıdan bir direnç tak ya da başka bir pin seç.`, `Pin ${p.n} has no resistor inside, so PULL_UP and PULL_DOWN do nothing here. Add a resistor outside, or choose another pin.`);
    }
  }
  if (given(value)) p.out = m.truth(value) ? 1 : 0;
  if (p.way === 'ALT' && alt !== MISSING) p.alt = Object.entries(k).find(([name, n]) => name.startsWith('ALT_') && n === int(alt))?.[0].slice(4) ?? 'SIO';
  if (p.way !== 'ALT') p.show(m);
}

// ---- interrupts

/** What a pin calls when it changes. */
class Irq extends Instance {
  readonly pin: Pin;
  handler: Value = null;
  trigger = 0;
  last: 0 | 1 = 0;
  flags = 0;
  constructor(pin: Pin) {
    super(IRQ);
    this.pin = pin;
  }
}
const IRQ = kind('irq', undefined, {
  'flags()': (_: Runner, self: Irq) => self.flags,
  'trigger(trigger=None, /)': (_: Runner, self: Irq, t: Value) => {
    const before = self.trigger;
    if (t !== null) self.trigger = int(t);
    return before;
  },
});

/** Looks whether one of the pins has changed that the program wants to hear about. */
class Lookout {
  readonly list = new Set<Irq>();
  readonly look = (m: Runner): void => {
    for (const irq of this.list) {
      const now = irq.pin.get(m);
      if (now === irq.last) continue;
      irq.last = now;
      const k = NUMBERS[familyOf(m)];
      const flag = now ? k.IRQ_RISING : k.IRQ_FALLING;
      if (!(irq.trigger & flag)) continue;
      irq.flags = flag;
      m.interrupt(irq.handler, irq.pin);
    }
  };
}

function listen(m: Runner, p: Pin, handler: Value, trigger: Value): Irq {
  if (familyOf(m) === 'esp8266' && p.n === 16) hinted(OS_ERROR, '16 numaralı pin program kesemez. Başka bir pin seç.', 'Pin 16 cannot interrupt the program. Choose another pin.', 95);
  if (p.outside) raise(VALUE_ERROR, 'expecting a regular GPIO Pin');
  const irq = (p.irq ??= new Irq(p));
  if (handler === MISSING && trigger === MISSING) return irq;
  const k = NUMBERS[familyOf(m)];
  irq.handler = handler === MISSING ? null : handler;
  irq.trigger = trigger === MISSING ? k.IRQ_FALLING | k.IRQ_RISING : int(trigger);
  irq.last = p.get(m);
  const out = m.keep(Lookout, () => new Lookout());
  if (irq.handler === null) out.list.delete(irq);
  else out.list.add(irq);
  if (out.list.size) m.watchers.add(out.look);
  else m.watchers.delete(out.look);
  return irq;
}

// ---- the class

const value = (m: Runner, self: Pin, v: Value) => (v === MISSING ? self.get(m) : self.set(m, m.truth(v)));
const on = (m: Runner, self: Pin) => self.set(m, true);
const off = (m: Runner, self: Pin) => self.set(m, false);

/** `Pin.board.D5` on the boards with a chip of Espressif that have names. */
const BOARD = new Instance(kind('board', undefined, Object.fromEntries(allPinNames.map((name) => [name, field((m: Runner) => pinOf(m, name))]))));
/** `Pin.board.LED`, `Pin.cpu.GPIO15`. */
const NAMES = new Instance(
  kind('board', undefined, {
    ...Object.fromEntries(['LED', ...Array.from({ length: 30 }, (_, i) => [`GP${i}`, `GPIO${i}`]).flat()].map((name) => [name, field((m: Runner) => pinOf(m, name))])),
  }),
);

const shown = (p: Pin): string => {
  if (p.outside) return `Pin(WL_GPIO${p.n - WIFI_PIN}, mode=${p.way})`;
  // How the chip wakes up, by its data sheet: function 31 is "none".
  if (p.fresh) return `Pin(GPIO${p.n}, mode=ALT, pull=PULL_DOWN, alt=31)`;
  const pull = [p.up && 'PULL_UP', p.down && 'PULL_DOWN'].filter(Boolean).join('|');
  return `Pin(GPIO${p.n}, mode=${p.way}${pull ? `, pull=${pull}` : ''}${p.alt ? `, alt=${p.alt}` : ''})`;
};

const PIN = each((family) => {
  const pico = family === 'rp2040';
  // On the ESP32 a pull that is not given stays as it is.
  const pull = family === 'esp32' ? '...' : 'None';
  const table: Table = {
    ...NUMBERS[family],
    [`init(mode=None, pull=${pull}, *, value=..., ${pico ? 'alt=...' : 'drive=None, hold=None'})`]: (m: Runner, self: Pin, how: Value, p: Value, v: Value, alt: Value) => set(m, self, how, p, v, pico ? alt : MISSING),
    'value(x=..., /)': value,
    '__call__(x=..., /)': value,
    ...(pico ? { 'on|high()': on, 'off|low()': off } : { 'on()': on, 'off()': off }),
    'toggle()': (m: Runner, self: Pin) => self.set(m, !self.out),
    'irq(handler=..., trigger=..., *, wake=None, hard=False)': listen,
    '__str__()': (_: Runner, self: Pin) => (pico ? shown(self) : `Pin(${self.n})`),
    ...(pico ? { board: NAMES, cpu: NAMES } : family === 'esp32' && { board: BOARD }),
  };
  table['__repr__()'] = table['__str__()'];
  const cls: Class = kind(
    `Pin(id, mode=None, pull=${pull}, *, value=..., ${pico ? 'alt=...' : 'drive=None, hold=None'})`,
    (m: Runner, _: Class, id: Value, how: Value, p: Value, v: Value, alt: Value) => {
      const pin = pinOf(m, id);
      if (how !== null || given(p) || v !== MISSING) set(m, pin, how, p, v, pico ? alt : MISSING);
      return pin;
    },
    table,
  );
  return cls;
});

/** A pin whose 1 may mean "off", for example a light that the pin pulls down. */
class Signal extends Instance {
  readonly pin: Pin;
  readonly invert: boolean;
  constructor(cls: Class, pin: Pin, invert: boolean) {
    super(cls);
    this.pin = pin;
    this.invert = invert;
  }
  set(m: Runner, v: boolean): void {
    this.pin.set(m, v !== this.invert);
  }
}
const through = (m: Runner, self: Signal, v: Value) => (v === MISSING ? self.pin.get(m) ^ (self.invert ? 1 : 0) : self.set(m, m.truth(v)));
export const SIGNAL = kind(
  'Signal(pin, *args, **named)',
  (m: Runner, cls: Class, pin: Value, args: Value[], named: Named) => {
    const invert = m.truth(named.get('invert') ?? false);
    const rest = new Map([...named].filter(([k]) => k !== 'invert'));
    const p = pinOf(m, pin);
    if (args.length || rest.size) PIN[familyOf(m)].make!(m, PIN[familyOf(m)], [p, ...args], rest);
    return new Signal(cls, p, invert);
  },
  {
    'value(x=..., /)': through,
    '__call__(x=..., /)': through,
    'on()': (m: Runner, self: Signal) => self.set(m, true),
    'off()': (m: Runner, self: Signal) => self.set(m, false),
  },
);

/** The class for a board. */
export const pinClass = (m: Runner | undefined): Class => PIN[m ? familyOf(m) : 'rp2040'];
