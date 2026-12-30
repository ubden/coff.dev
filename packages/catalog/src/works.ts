import type { SenseName } from './senses.ts';

/**
 * How a chip works while it has power. The behaviour itself is written once for each name; an item says
 * which of its pins has which job and how strong its outputs are.
 */
export interface Works {
  as: WorksName;
  /** Pin or pins for each job, see WORKS. */
  pins?: Record<string, string | string[]>;
  /** For "gates": what each output shows of its inputs, for example {"1Y": ["nand", "1A", "1B"]}. */
  gates?: Record<string, [GateName, ...string[]]>;
  /** Share of the supply at which an input turns to 1 and back to 0, or fixed volts. Without it both are at half the supply. */
  levels?: { up: number; down: number; of?: 'supply' | 'volts' };
  /** Inputs that something inside keeps at 1 while nothing is connected, for example a jumper on the module. */
  open?: string[];
  /** Strength of the outputs at one supply voltage or at several. */
  drive?: Drive[];
  /** For "sensor": what its output pins show. */
  gives?: Record<string, Gives>;
  /** For motors that go to a place. */
  turns?: Turns;
  /**
   * For "motor": turns in a minute without a load at some voltages, small ones first. The first pair is the
   * voltage at which it just stands still, so it has 0 turns. Above the last pair it goes on along the same line.
   */
  spins?: [volts: number, turns: number][];
  /** For "photodiode": microamperes that light lets through, at some values of `lux`. Flat outside. */
  light?: [lux: number, microamps: number][];
  /** For "step-driver": the parts of a step by the number at `size`: [1, 2, 4, 8, …]. */
  sizes?: number[];
  /** For "step-driver": the amperes to which the small knob on the board sets the current of a coil. */
  amps?: number;
  /** Id of an entry in sources. */
  source: string;
  /** Page, table or section in that source. */
  where?: string;
}

/**
 * What an output loses inside the chip: pairs of volts and the milliamps that flow then, small ones first.
 * A first pair with 0 mA says that nothing flows below these volts.
 */
export interface Drive {
  /** Supply voltage for which the numbers hold. */
  supply: number;
  /** Towards plus, while the output is 1. Missing: the output only pulls to ground. */
  high?: [volts: number, milliamps: number][];
  /** Towards ground, while the output is 0. */
  low?: [volts: number, milliamps: number][];
}

/** An output that shows what a sensor measures. */
export interface Gives {
  /** What it measures. It has to be in `senses`. */
  of: SenseName;
  /** Volts on the pin at some values, small values first. Straight on in between, and flat outside. */
  at: [value: number, volts: number][];
  /** The volts are shares of the supply: 1 is all of it. */
  share?: true;
  /** Resistance of the output. */
  ohms: number;
  /** Resistance while it pulls to ground, where that is another one: an open collector with a resistor to plus. */
  sinks?: number;
  /** Seconds that the output keeps its largest value, for example after somebody moved. */
  holds?: number;
  /** Seconds after `holds` in which it notices nothing. */
  rests?: number;
  /** Times in a second that the output goes to its first value and back, as the signal of a microphone does. */
  swings?: number;
}

export interface Turns {
  /** Servo: microseconds of the pulse at both ends. */
  pulse?: [from: number, to: number];
  /** Servo: degrees between both ends. Stepper: degrees of one full step at the shaft. */
  degrees: number;
  /** Degrees in a second when it goes as fast as it can. */
  speed: number;
}

export const GATES = ['not', 'copy', 'and', 'nand', 'or', 'nor', 'xor', 'xnor'] as const;
export type GateName = (typeof GATES)[number];

/** Number of pins for a job: exactly one, a list, or none when the chip has no such pin. */
type Job = 'one' | 'many' | 'maybe' | 'some';

/** The behaviours and the jobs their pins can have. Lists that belong together have the same length. */
export const WORKS = {
  /** Logic gates, see `gates`. */
  gates: {},
  /** The 555 timer. */
  timer: { trigger: 'one', threshold: 'one', control: 'one', reset: 'one', discharge: 'one', out: 'one' },
  /** One output after the other is 1, for example CD4017. */
  'ring-counter': { clock: 'one', stop: 'maybe', reset: 'maybe', out: 'many', carry: 'maybe' },
  /** Bits go in one after the other and come out side by side, for example 74HC595. */
  'shift-out': { data: 'one', clock: 'one', latch: 'one', clear: 'maybe', off: 'maybe', out: 'many', next: 'maybe' },
  /** Bits go in side by side and come out one after the other, for example 74HC165. The first pin of `in` comes out last. */
  'shift-in': { load: 'one', clock: 'one', stop: 'maybe', data: 'maybe', in: 'many', out: 'one', inverse: 'maybe' },
  /** The number at `select` (lowest bit first) pulls one output to 0, for example 74HC138. */
  decoder: { select: 'many', on: 'some', off: 'some', out: 'many' },
  /** Shows a digit on seven segments, for example CD4511. `in`: lowest bit first; `out`: a to g. */
  'digit-driver': { in: 'many', test: 'maybe', blank: 'maybe', hold: 'maybe', out: 'many' },
  /** Takes over its data input at a rising clock, for example 74HC74. `set` and `clear` work at 0. */
  'flip-flops': { data: 'many', clock: 'many', set: 'some', clear: 'some', out: 'many', inverse: 'some' },
  /** Pulls its output to ground while plus is lower than minus. */
  comparators: { plus: 'many', minus: 'many', out: 'many' },
  /** Operational amplifiers. */
  amplifiers: { plus: 'many', minus: 'many', out: 'many' },
  /** Pulls its output to ground while the input is 1, with a diode to `common`: ULN2003. */
  'pull-downs': { in: 'many', out: 'many', common: 'maybe' },
  /** Connects each output to plus or to ground. `power`: the pin that feeds the outputs; `on`: one enable pin for each output. */
  'half-bridges': { in: 'many', on: 'some', power: 'one', out: 'many' },
  /**
   * Bridges for motors, two inputs and two outputs each: 1 and 0 turn it, 0 and 1 turn it back, twice 0 lets
   * go, twice 1 brakes. `speed`: one pin for each bridge that brakes at 0; `on`: lets go of everything at 0.
   */
  'h-bridges': { in: 'many', out: 'many', speed: 'some', on: 'maybe', power: 'one' },
  /** Connects one of `ways` with `common`, chosen by the number at `select` (lowest bit first). `drive` gives the resistance. */
  selector: { select: 'many', off: 'maybe', common: 'one', ways: 'many' },
  /** Shows what it measures as a voltage, see `gives`. */
  sensor: {},
  /** A pulse at `trigger` sends a sound, and `echo` is 1 for as long as the sound is under way. */
  ranger: { trigger: 'one', echo: 'one' },
  /** Goes to the place that the length of the pulses says, see `turns`. */
  servo: { signal: 'one' },
  /** The coils in the order of the steps. With `common` they share one leg, otherwise each coil has two ends one after the other. */
  stepper: { coils: 'many', common: 'maybe' },
  /** A motor that runs as long as there is a voltage, see `spins`. The current it takes comes from its limits. */
  motor: { plus: 'one', minus: 'one' },
  /** Lets a current through from its cathode to its anode that grows with the light, see `light`. */
  photodiode: { anode: 'one', cathode: 'one' },
  /**
   * Moves the current in two coils on by one step at each pulse. `size`: pins that choose smaller steps, lowest
   * bit first; `fault`: joined to `sleep` with 10 kΩ on the board, so it is 1 while the driver is awake.
   */
  'step-driver': { step: 'one', direction: 'one', size: 'some', off: 'maybe', sleep: 'maybe', reset: 'maybe', fault: 'maybe', power: 'one', out: 'many' },
  /** Two contacts to ground that close one after the other while the knob turns. */
  encoder: { a: 'one', b: 'one' },
  /** Joins each pin of `high` with its partner of `low`, two sides with different voltages. */
  'level-shifter': { high: 'many', low: 'many', above: 'one', below: 'one' },
} as const satisfies Record<string, Record<string, Job>>;

/**
 * Parts that understand messages. The circuit only knows that they need current; what they do with the
 * bytes is written in packages/sketch/src/devices. Pins of I2C and SPI are found by their functions.
 */
export const DEVICES = {
  // Displays and lights
  ssd1306: {},
  sh1106: {},
  hd44780: { select: 'one', write: 'maybe', enable: 'one', data: 'many', contrast: 'maybe', light: 'maybe' },
  /** The same with a small chip behind it that turns I2C into those pins. */
  'hd44780-i2c': {},
  tm1637: { clock: 'one', data: 'one' },
  max7219: { data: 'one', clock: 'one', select: 'one', next: 'maybe', nextClock: 'maybe', nextSelect: 'maybe' },
  /** Lights in a row, each with a chip of its own. */
  ws2812: { data: 'one', next: 'maybe' },
  st7735: { command: 'one', select: 'maybe', reset: 'maybe', light: 'maybe' },
  st7789: { command: 'one', select: 'maybe', reset: 'maybe', light: 'maybe' },
  ili9341: { command: 'one', select: 'maybe', reset: 'maybe', light: 'maybe', touchSelect: 'maybe', touchIrq: 'maybe' },
  ssd1681: { command: 'one', select: 'maybe', reset: 'maybe', busy: 'maybe' },
  // Sensors
  dht: { data: 'one' },
  ds18b20: { data: 'one' },
  mcp3008: { in: 'many', reference: 'one' },
  bme280: {},
  bmp280: {},
  aht20: {},
  bh1750: {},
  mpu6050: {},
  as5600: { out: 'maybe' },
  vl53l0x: {},
  tcs34725: {},
  apds9960: {},
  max30102: {},
  ads1115: { in: 'many' },
  ina219: { plus: 'one', minus: 'one' },
  hx711: { data: 'one', clock: 'one' },
  // Clocks, storage, more pins and the rest
  ds3231: { out: 'maybe' },
  pca9685: { out: 'many', off: 'maybe' },
  mfrc522: { select: 'one', reset: 'maybe' },
  'ir-receiver': { out: 'one' },
  // Memories and chips with more pins
  '24lc256': { protect: 'maybe' },
  mcp23017: { out: 'many', reset: 'maybe' },
  pcf8574: { out: 'many' },
  'sd-card': { select: 'one' },
  // Parts with a serial line
  'hc-05': { out: 'maybe', key: 'maybe' },
  'hc-12': { set: 'maybe' },
  gps: {},
  dfplayer: { out: 'maybe', speaker: 'many' },
  // Radio
  nrf24l01: { enable: 'one', out: 'maybe' },
  sx1278: { reset: 'maybe', out: 'maybe' },
} as const satisfies Record<string, Record<string, Job>>;

export type DeviceName = keyof typeof DEVICES;
export type WorksName = keyof typeof WORKS | DeviceName;

/** The part understands messages. */
export const isDevice = (works: Works): works is Works & { as: DeviceName } => Object.hasOwn(DEVICES, works.as);

/** Pins an item names for a job, as a list. */
export const jobOf = (works: Works, job: string): string[] => {
  const pins = works.pins?.[job];
  return pins === undefined ? [] : typeof pins === 'string' ? [pins] : pins;
};

/** Checks what the item says about its behaviour. */
export function checkWorks(works: Works, pins: ReadonlySet<string>, senses: ReadonlySet<string>, bad: (what: string) => void): void {
  const all: Record<string, Record<string, Job>> = { ...WORKS, ...DEVICES };
  const jobs = Object.hasOwn(all, works.as) ? all[works.as] : undefined;
  if (!jobs) return bad(`unknown behaviour "${works.as}"`);
  for (const key of Object.keys(works)) if (!['as', 'pins', 'gates', 'levels', 'open', 'drive', 'gives', 'turns', 'spins', 'light', 'sizes', 'amps', 'source', 'where'].includes(key)) bad(`unknown field "${key}"`);
  for (const job of Object.keys(works.pins ?? {})) if (!Object.hasOwn(jobs, job)) bad(`"${works.as}" has no pin for "${job}"`);
  for (const [job, count] of Object.entries(jobs)) {
    const list = jobOf(works, job);
    if (count === 'one' && list.length !== 1) bad(`needs one pin for "${job}"`);
    if (count === 'many' && !list.length) bad(`needs pins for "${job}"`);
    if (count === 'maybe' && list.length > 1) bad(`"${job}" is one pin`);
    for (const id of list) if (!pins.has(id)) bad(`pin "${id}" does not exist`);
  }
  const lists = (SIDE_BY_SIDE[works.as] ?? []).map((job) => [job, jobOf(works, job).length] as const).filter(([, count]) => count);
  if (lists.some(([, count]) => count !== lists[0]![1])) bad(`these need the same number of pins: ${lists.map(([job]) => job).join(', ')}`);
  const wide = jobOf(works, 'select').length;
  if (wide && jobOf(works, works.as === 'selector' ? 'ways' : 'out').length > 2 ** wide) bad('there are more outputs than "select" can count');
  if ((works.as === 'gates') !== !!works.gates) bad('"gates" belongs to the behaviour "gates"');
  for (const [out, [gate, ...inputs]] of Object.entries(works.gates ?? {})) {
    if (!(GATES as readonly string[]).includes(gate)) bad(`unknown gate "${gate}"`);
    if (gate === 'not' || gate === 'copy' ? inputs.length !== 1 : inputs.length < 2) bad(`the gate at "${out}" has the wrong number of inputs`);
    for (const id of [out, ...inputs]) if (!pins.has(id)) bad(`pin "${id}" does not exist`);
  }
  if (works.levels) {
    const { up, down, of } = works.levels;
    if (!(up > 0) || !(down > 0) || down > up || (of !== 'volts' && up >= 1)) bad('"levels" needs "up" and a smaller "down"');
  }
  for (const id of works.open ?? []) if (!pins.has(id)) bad(`pin "${id}" does not exist`);
  if (NEEDS_DRIVE.has(works.as) && !works.drive?.length) bad('"drive" is missing');
  if ((works.as === 'sensor') !== !!works.gives) bad('"gives" belongs to the behaviour "sensor"');
  for (const [out, g] of Object.entries(works.gives ?? {})) {
    if (!pins.has(out)) bad(`pin "${out}" does not exist`);
    if (!senses.has(g.of)) bad(`"${out}" shows "${g.of}", which is not in "senses"`);
    for (const key of Object.keys(g)) if (!['of', 'at', 'share', 'ohms', 'sinks', 'holds', 'rests', 'swings'].includes(key)) bad(`unknown field "${key}" at "${out}"`);
    if (!(g.ohms > 0)) bad(`"${out}" needs the resistance of the output`);
    for (const key of ['sinks', 'holds', 'rests', 'swings'] as const) if (g[key] !== undefined && !(g[key] > 0)) bad(`"${key}" at "${out}" has to be larger than 0`);
    if ((g.rests && !g.holds) || (g.swings && g.holds)) bad(`"${out}" cannot do both: "rests" goes with "holds", and "swings" stands alone`);
    if (!(g.at?.length >= 2) || g.at.some(([x, v], i) => !(v >= 0) || (g.share && v > 1) || (i > 0 && x <= g.at[i - 1]![0]))) bad(`"${out}" needs two pairs or more with rising values`);
  }
  if (['servo', 'stepper'].includes(works.as) !== !!works.turns) bad('"turns" belongs to a servo or a stepper');
  if (works.turns) {
    const { pulse, degrees, speed } = works.turns;
    if (!(degrees > 0) || !(speed > 0) || (works.as === 'servo') !== !!pulse || (pulse && !(pulse[0] < pulse[1]))) bad('"turns" needs "degrees", "speed" and for a servo a rising "pulse"');
  }
  if ((works.as === 'motor') !== !!works.spins) bad('"spins" belongs to the behaviour "motor"');
  if (works.spins && (works.spins.length < 2 || works.spins[0]![1] !== 0 || !rises(works.spins))) bad('"spins" needs two rising pairs or more, and the first one has 0 turns');
  if ((works.as === 'photodiode') !== !!works.light) bad('"light" belongs to the behaviour "photodiode"');
  if (works.light && (works.light.length < 2 || !rises(works.light) || !senses.has('lux'))) bad('"light" needs two rising pairs or more, and "lux" in "senses"');
  if (works.amps !== undefined && (works.as !== 'step-driver' || !(works.amps > 0))) bad('"amps" is the current of a "step-driver"');
  for (const d of works.drive ?? []) {
    if (!(d.supply > 0)) bad('"drive" needs the supply voltage');
    if (!d.high && !d.low) bad('"drive" needs "high" or "low"');
    for (const list of [d.high, d.low]) {
      if (!list) continue;
      if (!list.some(([, mA]) => mA > 0)) bad('"drive" needs a pair with a current');
      list.forEach(([volts, mA], i) => {
        const before = list[i - 1];
        if (!(volts > 0) || !(mA >= 0) || (before && (volts <= before[0] || mA <= before[1]))) bad('the pairs in "drive" have to rise');
      });
    }
  }
}

/** Both numbers of each pair are larger than those of the pair before. */
const rises = (pairs: readonly (readonly [number, number])[]): boolean => pairs.every(([x, y], i) => x >= 0 && y >= 0 && (i === 0 || (x > pairs[i - 1]![0] && y > pairs[i - 1]![1])));

/** Behaviours that make no sense without the strength of their outputs. */
const NEEDS_DRIVE: ReadonlySet<string> = new Set(['gates', 'timer', 'ring-counter', 'shift-out', 'shift-in', 'decoder', 'digit-driver', 'flip-flops', 'comparators', 'amplifiers', 'pull-downs', 'half-bridges', 'h-bridges', 'selector', 'step-driver']);

/** Jobs whose lists belong together: the first pin of one goes with the first pin of the others. */
const SIDE_BY_SIDE: Partial<Record<WorksName, string[]>> = {
  'flip-flops': ['data', 'clock', 'set', 'clear', 'out', 'inverse'],
  comparators: ['plus', 'minus', 'out'],
  amplifiers: ['plus', 'minus', 'out'],
  'pull-downs': ['in', 'out'],
  'half-bridges': ['in', 'on', 'out'],
  'h-bridges': ['in', 'out'],
  'level-shifter': ['high', 'low'],
};
