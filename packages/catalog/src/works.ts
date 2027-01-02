import type { SenseName } from './senses.ts';
import { checkMore, type Cell, type Closes, type Hears, type Warms } from './works-more.ts';

/**
 * How a chip works while it has power. The behaviour itself is written once for each name; an item says
 * which of its pins has which job and how strong its outputs are.
 */
export interface Works {
  as: WorksName;
  /** Pin or pins for each job, see WORKS. */
  pins?: Record<string, string | string[]>;
  /**
   * What an output shows of the inputs, for example {"1Y": ["nand", "1A", "1B"]}. Goes with every chip that switches.
   * A name with a dot in front, ".x", is a wire inside the chip: later gates and `pins` can use it like an input.
   */
  gates?: Record<string, [GateName, ...string[]]>;
  /** Pins that work the other way round: inputs that count as 1 while they are at ground, and outputs that show the opposite. */
  inverts?: string[];
  /** Outputs that let go while an input is 1, for example {"OE": ["1Y", "2Y"]}. */
  frees?: Record<string, string[]>;
  /** For "counter": inputs that only do something at the next clock. */
  waits?: string[];
  /** For "counter": how many numbers it counts through, one for all or one for each clock. Without it as many as its outputs can show. */
  counts?: number | number[];
  /** For "counter": the bit that each output shows, lowest is 0, where a counter does not bring out all of them. */
  places?: number[];
  /** For "digit-driver" and "digit-counter": 6 and 9 have their tails. */
  tails?: true;
  /** For "one-shots": the pulse ends when the capacitor has this share of the supply. */
  until?: number;
  /** For "amplifiers" with a fixed amplification. The output rests at half the supply or at `reference`. */
  gain?: number;
  /** For `amplifiers` and `comparators`: the volts that their inputs have to stay above ground and below the supply to be understood. Below zero where they may go beyond. */
  reach?: [overGround: number, underSupply: number];
  /** For a `thyristor`: it passes current in either direction, as a triac does. */
  both?: true;
  /** For "shunt": the volts it holds between `reference` and `anode`. For "signal": the most volts above or below zero that it can give. */
  volts?: number;
  /** For "current-sensor": the share of the supply that its output moves for each ampere. */
  perAmp?: number;
  /** For "current-sensor" the resistance on the way of the current, for "signal" the one at its output, for "pull-downs" the one in front of each input (2700 without it). */
  ohms?: number;
  /** Share of the supply at which an input turns to 1 and back to 0, or fixed volts. Without it both are at half the supply. */
  levels?: { up: number; down: number; of?: 'supply' | 'volts' };
  /** Inputs that something inside keeps at 1 while nothing is connected, for example a jumper on the module. */
  open?: string[];
  /** Strength of the outputs at one supply voltage or at several. */
  drive?: Drive[];
  /** For "sensor" and "pin-sensor": what its output pins show. For "load-cell": how far `up` comes above `down`, as a share of its supply. */
  gives?: Record<string, Gives>;
  /** For "sensor": plus and minus of the light that it looks at, where the item has one. Without it the sensor is dark, as if it felt its largest value. */
  lamp?: [plus: string, minus: string];
  /** For motors that go to a place. */
  turns?: Turns;
  /**
   * For "motor": turns in a minute without a load at some voltages, small ones first. The first pair is the
   * voltage at which it just stands still, so it has 0 turns. Above the last pair it goes on along the same line.
   */
  spins?: [volts: number, turns: number][];
  /**
   * For "motor": the milliamps it takes at the voltage `at`, `free` when nothing holds its shaft and `held` when the shaft
   * cannot turn. With them it is a real motor: it takes much while it starts, more the harder it has to work, and
   * makes a voltage itself while it turns. Without them it takes the current of its limits all the time, as a fan with
   * a chip inside does. `torque`: newton-millimetres that hold it at that voltage, for motors with gears that move
   * something (1 kg·cm is 98 of them).
   */
  draws?: { at: number; free: number; held: number; torque?: number };
  /**
   * For a "motor" with two sensors on its back, at the pins `a` and `b`: how often the two of them change together
   * while the shaft turns once. `a` changes first when the motor turns the way it does with plus at `plus`. For a fan
   * with a wire for its speed at the pin `tacho`: how often that wire changes in one turn. It only pulls to ground.
   */
  steps?: number;
  /**
   * For "fuse": the amperes that it always holds, those at which it always trips, `fast` as amperes and the seconds
   * after which it has tripped with them, and the watts that keep it hot after that.
   */
  trips?: { holds: number; at: number; fast: [amps: number, seconds: number]; watts: number };
  /**
   * For a "fuse" with a wire that melts: from how many times its rated current on it does so. It stays open then until
   * somebody puts in a new one. `fuseMilliamps`, `meltEnergy` and `coldOhms` are among its limits.
   */
  melts?: number;
  /**
   * For "eeprom": how many bytes it holds, how many of them go into one page, and how long storing a page takes at most.
   * `addresses`: how many addresses in a row it answers at, for the small ones up to 2048 bytes. Each of them shows the next
   * 256 bytes, and then it starts again from the first. An "fram" needs only the bytes.
   */
  stores?: { bytes: number; page?: number; milliseconds?: number; addresses?: number };
  /** For "sensor": what it does until it is warm, see `Warms`. */
  warms?: Warms;
  /** For "ranger": the shortest pulse it understands and what it says at the ends of its range. */
  hears?: Hears;
  /** For "felt-contact": what closes it. */
  closes?: Closes;
  /** For "gas-cell": its resistance. `ohms` is the one of its heater. */
  cell?: Cell;
  /** For "heat-diode": volts for each kelvin. */
  perKelvin?: number;
  /** For "ir-receiver": the carrier it is made for, 38,000 without it. For "crystal": how often it swings in a second. */
  hertz?: number;
  /** For "ir-receiver": it also answers to light that never pauses. Most of them take that for a lamp and ignore it. */
  steady?: true;
  /** For "phototransistor" and "photodiode": microamperes for each milliwatt on a square centimetre, from the infrared lights on the same desk. */
  sees?: number;
  /** For `shift-out`: `clear` empties the outputs at once too, and not only the row behind them. */
  wipes?: true;
  /** For "mcp4131": the number of steps from one end to the other, 128 without it. */
  taps?: number;
  /** For "solenoid": the voltage at which its rod starts to move, and the one that still holds it after that. */
  pulls?: { at: number; holds: number };
  /** For "flasher": how often it blinks in a second and the milliamps while it shines, both at some voltages between its legs. */
  blinks?: { hertz: [volts: number, hertz: number][]; milliamps: [volts: number, milliamps: number][] };
  /** For "photodiode", "phototransistor" and "solar": microamperes that light makes, at some values of `lux`. Flat outside. */
  light?: [lux: number, microamps: number][];
  /** For "step-driver": the parts of a step by the number at `size`: [1, 2, 4, 8, …]. */
  sizes?: number[];
  /**
   * Inputs that are the small light of an optocoupler, each with the pin at which its current comes out again and the
   * ohms in front of the light, 0 for one of its `leds`. They are measured against that pin and touch nothing else in the part.
   * The current of an input that is one of `inverts` comes in at `back` and goes out at the input: 0 makes the light shine.
   */
  lights?: Record<string, [back: string, ohms: number]>;
  /** For "step-driver": the amperes to which the small knob on the board sets the current of a coil. */
  amps?: number;
  /** For "st7735" with 80x160 dots: the newer glass, which wants the command for inverting, has blue where the older one has red, and begins at another place. */
  glass?: 'ips';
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
  /** Only for these outputs, where the chip has some that are stronger or weaker than the others. Nothing else in `drive` holds for them then. */
  pins?: string[];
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
  /** Volts that always stay between the output and the supply, as a light sensor with a transistor needs them for itself. */
  below?: number;
  /** Resistance of the output. */
  ohms: number;
  /** Resistance while it pulls to ground, where that is another one: an open collector with a resistor to plus. */
  sinks?: number;
  /** Seconds that the output keeps its largest value, for example after somebody moved. */
  holds?: number;
  /** Seconds after `holds` in which it notices nothing. */
  rests?: number;
  /** Times in a second that the output goes up to its value and down by the same amount on the other side of its first one, as the signal of a microphone does, or a spring that touches its contact again and again. It never goes below zero. */
  swings?: number;
  /** With `swings`: seconds at its value each time, where that is not half of the time. */
  lasts?: number;
  /** For two pairs in `at`: the output jumps to the second value when it is reached and stays there until the first one is, as a switch for magnets does. */
  snaps?: true;
  /** With `snaps`: values below zero do the same as those above, as with a switch that answers to both poles. */
  both?: true;
}

export interface Turns {
  /** Servo: microseconds of the pulse at both ends. For one without an end those of full speed one way and the other. */
  pulse?: [from: number, to: number];
  /** Servo without an end: how many microseconds around the middle of `pulse` leave it standing still. */
  still?: number;
  /** Servo: degrees between both ends, 360 without an end. Stepper: degrees of one full step at the shaft. */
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
  /** The 555 timer. A 556 has two of them. */
  timer: { trigger: 'many', threshold: 'many', control: 'many', reset: 'many', discharge: 'many', out: 'many' },
  /** One output after the other is 1, for example CD4017. */
  'ring-counter': { clock: 'one', stop: 'maybe', reset: 'maybe', out: 'many', carry: 'maybe' },
  /**
   * Bits go in one after the other and come out side by side, for example 74HC595. The outputs change when `latch`
   * rises, or all the time while `follow` is 1. With neither of them every clock shows, as in a 74HC164. The bit that
   * goes in is 1 when all pins of `data` are. `clear` works at 0.
   */
  'shift-out': { data: 'many', clock: 'one', latch: 'maybe', follow: 'maybe', clear: 'maybe', off: 'maybe', out: 'many', next: 'maybe' },
  /** Bits go in side by side and come out one after the other, for example 74HC165. The first pin of `in` comes out last. */
  'shift-in': { load: 'one', clock: 'one', stop: 'maybe', data: 'maybe', in: 'many', out: 'one', inverse: 'maybe' },
  /** The number at `select` (lowest bit first) pulls one output to 0, for example 74HC138. */
  decoder: { select: 'many', on: 'some', off: 'some', out: 'many' },
  /** Shows a digit on seven segments, for example CD4511. `in`: lowest bit first; `out`: a to g. */
  'digit-driver': { in: 'many', test: 'maybe', blank: 'maybe', hold: 'maybe', out: 'many' },
  /** Shows how often its clock has risen since `clear` was 1, as a digit on seven segments: CD4026. `carry` is 1 for the first five. */
  'digit-counter': { clock: 'one', stop: 'maybe', clear: 'maybe', on: 'maybe', out: 'many', carry: 'maybe' },
  /** Takes over its data input at a rising clock, for example 74HC74. `set` and `clear` work at 0. One clock for all is named once for each. */
  'flip-flops': { data: 'many', clock: 'many', set: 'some', clear: 'some', out: 'many', inverse: 'some' },
  /** At a rising clock `j` sets it, `k` clears it, and both together change it over: CD4027. `set` and `clear` work at 0. */
  'jk-flip-flops': { j: 'many', k: 'many', clock: 'many', set: 'some', clear: 'some', out: 'many', inverse: 'some' },
  /** Its outputs follow `data` while `open` is 1 and keep what they had after that: 74HC573. Or `set` and `clear` change them at 1: CD4043. */
  latches: { data: 'some', open: 'some', set: 'some', clear: 'some', out: 'many', inverse: 'some' },
  /**
   * Counts the rising clocks, one counter for each pin of `clock`. The other lists have the pins of the first counter
   * first. It counts while all of `on` are 1 and all of `stop` are 0, backwards while `down` is 1, and `back` is a second
   * clock that always counts backwards; each of the two counts only while the other is 1. `clear` works at 1, `load` takes over `in` at 1. `carry` is 1 at the last number
   * while the last pin of `on` is 1. With `back` the first `carry` belongs to `clock`, the second to `back`, and they
   * wait until that clock is 0.
   */
  counter: { clock: 'many', back: 'maybe', on: 'some', stop: 'some', clear: 'some', load: 'maybe', in: 'some', down: 'maybe', out: 'many', carry: 'some' },
  /** Shows the input that `select` names (lowest bit first), or 0 while `off` is 1. `in` has all ways of the first output first: 74HC157. */
  'data-selector': { select: 'many', off: 'some', in: 'many', out: 'many', inverse: 'some' },
  /**
   * A pulse whose length a resistor and a capacitor set, for example CD4538. `start` begins it by rising, again and
   * again if it likes, `clear` ends it at 1. The chip empties the capacitor at `timing`; the pulse ends when it is back at `until`.
   */
  'one-shots': { start: 'many', clear: 'some', timing: 'many', out: 'many', inverse: 'some' },
  /** Pulls its output to ground while plus is lower than minus. */
  comparators: { plus: 'many', minus: 'many', out: 'many' },
  /** Operational amplifiers, or with `gain` amplifiers that are finished inside. */
  amplifiers: { plus: 'many', minus: 'many', out: 'many', reference: 'some' },
  /** Lets just as much through from `cathode` to `anode` as it takes to hold `volts` at `reference`: TL431. */
  shunt: { cathode: 'one', anode: 'one', reference: 'one' },
  /** The same for a voltage that grows with the temperature, see `perKelvin`: LM335. A resistor has to feed it. */
  'heat-diode': { cathode: 'one', anode: 'one' },
  /** Swings `hertz` times in a second for a chip that asks for it. It carries no steady current. */
  crystal: { a: 'one', b: 'one' },
  /** Pulls its output to ground while the input is 1, with a diode to `common`: ULN2003. */
  'pull-downs': { in: 'many', out: 'many', common: 'maybe' },
  /** Connects its output to `power` while the input is 1, with a diode to ground: UDN2981. */
  'pull-ups': { in: 'many', out: 'many', power: 'one' },
  /** Connects each output to plus or to ground. `power`: the pin that feeds the outputs; `on`: one enable pin for each output. */
  'half-bridges': { in: 'many', on: 'some', power: 'one', out: 'many' },
  /**
   * Bridges for motors, two inputs and two outputs each: 1 and 0 turn it, 0 and 1 turn it back, twice 0 lets
   * go, twice 1 brakes. `speed`: one pin for each bridge that brakes at 0; `on`: lets go of everything at 0.
   */
  'h-bridges': { in: 'many', out: 'many', speed: 'some', on: 'maybe', power: 'one' },
  /**
   * Opens when enough current goes into its gate and stays open until the current from `anode` to `cathode` ends. With
   * `both` it passes current in either direction, and those two are MT2 and MT1. Without `gate` the light in `leds`
   * opens it, and `gateMilliamps` is the current through that light.
   */
  thyristor: { gate: 'maybe', anode: 'one', cathode: 'one' },
  /** Connects one of `ways` with `common`, chosen by the number at `select` (lowest bit first). `drive` gives the resistance. Several `common` share the ways. */
  selector: { select: 'many', off: 'maybe', common: 'many', ways: 'many' },
  /** Each `select` has a contact of its own: `common` is joined with `rest` while it is 0 and with `way` while it is 1. CD4053. `drive` gives the resistance. */
  changeovers: { select: 'many', off: 'maybe', common: 'many', rest: 'many', way: 'many' },
  /**
   * Relays on a board, one for each `select`: `common` rests at `rest`, also without power, and goes to `way` while the
   * signal is 1. Each coil that pulls takes its share of `supplyMilliamps`. `drive` gives the resistance of the contacts.
   * `power`: the pin that feeds the coils, on a board where a jumper parts it from the supply of the inputs.
   */
  relays: { select: 'many', common: 'many', rest: 'many', way: 'many', power: 'maybe' },
  /** Something on the board that a transistor gives the supply to while `in` is 1, for example a buzzer with a signal pin. Only then it takes its current. */
  switched: { in: 'one' },
  /** Joins `one` with `other` while `on` is 1, for example CD4066. `drive` gives the resistance. */
  switches: { on: 'many', one: 'many', other: 'many' },
  /** Shows what it measures as a voltage, see `gives`. */
  sensor: {},
  /** Four resistors that bend under a weight, `ohms` from `plus` to `minus`. A weight lifts `up` a tiny bit and lowers `down`, see `gives`. */
  'load-cell': { plus: 'one', minus: 'one', up: 'one', down: 'one' },
  /**
   * A signal generator with the resistance `ohms` at each output. Its settings are `shape`, `hertz`, `volts` from the
   * lowest to the highest point, and `middle`. Those of a second output have a 2 at the end.
   */
  signal: { out: 'many', minus: 'many' },
  /** Shows the current from `plus` to `minus` as a voltage around half the supply, see `perAmp` and `ohms`: ACS712. */
  'current-sensor': { plus: 'many', minus: 'many', out: 'one' },
  /** A pulse at `trigger` sends a sound, and `echo` is 1 for as long as the sound is under way. */
  /** Tells the distance by the length of a pulse. One with a single signal pin names that pin twice. */
  ranger: { trigger: 'one', echo: 'one' },
  /** Goes to the place that the length of the pulses says, see `turns`. */
  servo: { signal: 'one' },
  /** Turns without end, as fast as the length of the pulses says, see `turns` and `draws`. */
  'servo-endless': { signal: 'one' },
  /** A fuse: its own current warms it until hardly anything gets through and it recovers, see `trips`, or until it melts, see `melts`. Cold it has the `ohms` of its props or of `works`. */
  fuse: { one: 'one', other: 'one' },
  /** A coil that moves a rod of iron, see `pulls`. Its wire has the limit `coilOhms`; shapes with `moves` go with the rod. */
  solenoid: { one: 'one', other: 'one' },
  /** An LED that blinks by itself, see `blinks`. Its legs are a supply and a ground, because the chip in it is fed by them. */
  flasher: {},
  /** The coils in the order of the steps. With `common` they share one leg, otherwise each coil has two ends one after the other. */
  stepper: { coils: 'many', common: 'maybe' },
  /** A motor that runs as long as there is a voltage, see `spins`. The current it takes comes from its limits. `in`: a transistor on the board gives it that voltage only while this is 1. */
  motor: { plus: 'one', minus: 'one', in: 'maybe', a: 'maybe', b: 'maybe', tacho: 'maybe' },
  /** Sends a beam of light straight ahead as long as it has its voltage. */
  laser: { plus: 'one', minus: 'one' },
  /** Lets a current through from its cathode to its anode that grows with the light, see `light`. */
  photodiode: { anode: 'one', cathode: 'one' },
  /** The same with a transistor: a current from `collector` to `emitter` that grows with the light, and none the other way. */
  phototransistor: { collector: 'one', emitter: 'one' },
  /** A contact that something around it moves, without any supply, see `closes`: a spring that shakes, a ball that rolls. */
  'felt-contact': { one: 'one', other: 'one' },
  /** A gas sensor without a board: a heater between the two pins of `heat`, and a resistor between `one` and `other` that gas makes smaller, see `cell`. */
  'gas-cell': { heat: 'many', one: 'many', other: 'many' },
  /** Makes a current out of light, see `light`. `volts`: what it reaches in its brightest light when nothing is connected. */
  solar: { plus: 'one', minus: 'one' },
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
  /** A chip that a person wrote, see own.ts. No item of the catalogue works like this. */
  own: {},
  // Displays and lights
  /** `command` and `select` are for SPI. An item without them listens to I2C. */
  ssd1306: { command: 'maybe', select: 'maybe', reset: 'maybe' },
  sh1106: { command: 'maybe', select: 'maybe', reset: 'maybe' },
  hd44780: { select: 'one', write: 'maybe', enable: 'one', data: 'many', contrast: 'maybe', light: 'maybe' },
  /** The same with a small chip behind it that turns I2C into those pins. */
  'hd44780-i2c': {},
  /** The loose chips of these two: `segments` are the legs of the lights, the one of bit 0 first, `digits` the common legs, and the resistor at `current` sets how much flows. */
  tm1637: { clock: 'one', data: 'one', segments: 'some', digits: 'some' },
  max7219: { data: 'one', clock: 'one', select: 'one', next: 'maybe', nextClock: 'maybe', nextSelect: 'maybe', segments: 'some', digits: 'some', current: 'maybe' },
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
  apds9960: { out: 'maybe' },
  max30102: {},
  ads1115: { in: 'many', alert: 'maybe' },
  ina219: { plus: 'one', minus: 'one' },
  /** `excite`: the voltage that it gives a load cell; `cell`: plus and minus of the first input, then of the second. Without them a load cell belongs to the item. */
  hx711: { data: 'one', clock: 'one', excite: 'maybe', cell: 'some' },
  // Clocks, storage, more pins and the rest
  ds3231: { out: 'maybe' },
  pca9685: { out: 'many', off: 'maybe' },
  mfrc522: { select: 'one', reset: 'maybe' },
  'ir-receiver': { out: 'one' },
  // Memories and chips with more pins
  '24lc256': { protect: 'maybe' },
  /** Any other memory chip of this family, see `stores`. */
  eeprom: { protect: 'maybe' },
  mcp23017: { out: 'many', reset: 'maybe' },
  pcf8574: { out: 'many' },
  /** The slots of some boards have only the lines of SD_MMC, with none to select the card. */
  'sd-card': { select: 'maybe' },
  // Parts with a serial line
  'hc-05': { out: 'maybe', key: 'maybe' },
  'hc-12': { set: 'maybe' },
  gps: {},
  /** `previous`, `next`, `first` and `fifth`: pins for a button to GND. */
  dfplayer: { out: 'maybe', speaker: 'many', previous: 'maybe', next: 'maybe', first: 'maybe', fifth: 'maybe' },
  // Digital sound (I2S). `gain`: how loud; `enable`: on, and which side; `side`: on which side a microphone speaks. Without `word` a microphone speaks PDM.
  'i2s-amp': { clock: 'one', word: 'one', data: 'one', gain: 'maybe', enable: 'maybe', speaker: 'many' },
  'i2s-mic': { clock: 'one', word: 'maybe', data: 'one', side: 'maybe' },
  // Radio
  nrf24l01: { enable: 'one', out: 'maybe' },
  sx1278: { reset: 'maybe', out: 'maybe' },
  // Air. `out` is a pin that tells the program about something new, here and below.
  sht3x: { reset: 'maybe', out: 'maybe' },
  sht4x: {},
  si7021: {},
  hdc1080: {},
  bme680: {},
  bmp388: { out: 'maybe' },
  dps310: {},
  lps22hb: { out: 'maybe' },
  scd4x: {},
  sgp30: {},
  sgp40: {},
  ccs811: { off: 'maybe', reset: 'maybe', out: 'maybe' },
  ens160: { out: 'maybe' },
  /** Dust in the air, over a serial line. */
  pms5003: { off: 'maybe', reset: 'maybe' },
  'mh-z19': { out: 'maybe' },
  // Warmth and light
  max6675: { select: 'one' },
  max31855: { select: 'one' },
  max31856: { select: 'one', out: 'many' },
  max31865: { select: 'one', out: 'maybe' },
  mcp9808: { out: 'maybe' },
  tmp102: { out: 'maybe' },
  tmp117: { out: 'maybe' },
  lm75: { out: 'maybe' },
  mlx90614: {},
  amg8833: { out: 'maybe' },
  veml7700: {},
  tsl2561: { out: 'maybe' },
  tsl2591: { out: 'maybe' },
  ltr390: { out: 'maybe' },
  as7341: { out: 'maybe' },
  // Movement, direction, distance and fingers
  adxl345: { out: 'some' },
  lis3dh: { out: 'some' },
  lsm6ds3: { out: 'some' },
  mpu9250: { out: 'maybe' },
  bmi160: { out: 'some' },
  bno055: { reset: 'maybe', out: 'maybe' },
  hmc5883l: { out: 'maybe' },
  qmc5883l: { out: 'maybe' },
  vl53l1x: { off: 'maybe', out: 'maybe' },
  vl6180x: { off: 'maybe', out: 'maybe' },
  'tf-luna': { mode: 'maybe', out: 'maybe' },
  paj7620: { out: 'maybe' },
  mpr121: { in: 'many', out: 'maybe' },
  /** Touch pads that answer over a clock and a data wire of their own. `out`: the pins that show the first eight pads directly. */
  ttp229: { clock: 'one', data: 'one', out: 'some' },
  cap1188: { in: 'many', out: 'some', alert: 'maybe', reset: 'maybe' },
  // More lights and displays
  ht16k33: {},
  /** Lights in rows and columns on a board. Its own chip lights one after the other through these `lines`, between two of them each time. */
  'board-matrix': { lines: 'some' },
  tm1638: { clock: 'one', data: 'one', select: 'one' },
  /** Lights in a row with a clock of their own. */
  apa102: { data: 'one', clock: 'one', next: 'maybe', nextClock: 'maybe' },
  pcd8544: { command: 'one', select: 'one', reset: 'maybe', light: 'maybe' },
  st7920: { select: 'one', data: 'one', clock: 'one', reset: 'maybe', mode: 'maybe' },
  sh1107: {},
  ssd1327: { command: 'maybe', select: 'maybe', reset: 'maybe' },
  ssd1351: { command: 'one', select: 'maybe', reset: 'maybe' },
  gc9a01: { command: 'one', select: 'maybe', reset: 'maybe', light: 'maybe' },
  ili9488: { command: 'one', select: 'maybe', reset: 'maybe', light: 'maybe', touchSelect: 'maybe', touchIrq: 'maybe' },
  ili9342: { command: 'one', select: 'maybe', reset: 'maybe', light: 'maybe' },
  gc9107: { command: 'one', select: 'maybe', reset: 'maybe', light: 'maybe' },
  /** An ST7789 that gets eight bits at once over `data`, lowest first, each time `write` goes up. */
  'st7789-eight': { command: 'one', write: 'one', read: 'maybe', data: 'many', select: 'maybe', reset: 'maybe', light: 'maybe' },
  /** Electronic paper of other sizes. */
  ssd1680: { command: 'one', select: 'maybe', reset: 'maybe', busy: 'maybe' },
  'ssd1680-red': { command: 'one', select: 'maybe', reset: 'maybe', busy: 'maybe' },
  // Clocks, volts and pins
  /** A loose chip names the legs of its `crystal` and of its `battery`; a module has both on board. */
  ds1307: { out: 'maybe', crystal: 'some', battery: 'maybe' },
  pcf8523: { out: 'maybe' },
  pcf8563: { out: 'maybe', crystal: 'some' },
  mcp4725: { out: 'one' },
  mcp4728: { out: 'many' },
  pcf8591: { in: 'many', out: 'one', reference: 'maybe' },
  ads1015: { in: 'many', alert: 'maybe' },
  mcp3208: { in: 'many', reference: 'one' },
  ina226: { plus: 'one', minus: 'one', bus: 'maybe', alert: 'maybe' },
  ina260: { plus: 'one', minus: 'one', alert: 'maybe' },
  ina3221: { plus: 'many', minus: 'many', alert: 'maybe' },
  mcp23008: { out: 'many', reset: 'maybe' },
  mcp23s17: { out: 'many', select: 'one', reset: 'maybe' },
  /** One wire pair goes on to up to eight others. `data` and `clock` are the pins of the others, side by side. */
  tca9548a: { data: 'many', clock: 'many', reset: 'maybe' },
  /** A resistor with a sliding contact that a program moves. */
  /** One sliding contact or two. `off` at 0 lets go of the end `high`, `reset` at 0 puts them into the middle. */
  mcp4131: { select: 'one', high: 'many', slide: 'many', low: 'many', off: 'maybe', reset: 'maybe' },
  x9c103: { select: 'one', step: 'one', direction: 'one', high: 'one', slide: 'one', low: 'one' },
  ad9833: { select: 'one', out: 'one' },
  /** Acceleration and turning. On a board its X points to the right and its Y to the upper edge of the display. */
  mpu6886: {},
  /** Only for `aboard`: a speaker or a buzzer that the pin `in` moves through an amplifier or a transistor of the board. */
  'pin-speaker': { in: 'one' },
  /** Only for `aboard`: a microphone that sends single bits. */
  'bit-microphone': { clock: 'one', data: 'one' },
  w25q: { select: 'one', protect: 'maybe', hold: 'maybe' },
  fram: { protect: 'maybe' },
  // On a board, see `aboard`
  /** The accelerometer and the compass of ST in one case. `out`: its pin for alarms. */
  lsm303agr: { out: 'maybe' },
  /** Lights in rows and columns without a chip: one shines while its row is 1 and its column 0. */
  'light-grid': { rows: 'many', columns: 'many' },
  /** A microphone that hears while `power` is 1. */
  'pin-microphone': { power: 'maybe', out: 'one' },
  /** Only for `aboard`: a resistor or a light cell that gives a pin of the board its voltage, see `gives`. */
  'pin-sensor': { out: 'one' },
  'fram-spi': { select: 'one', protect: 'maybe', hold: 'maybe' },
  /** Two inputs that are measured against the supply, with 10 bits and with 12. */
  mcp3002: { select: 'one', in: 'many' },
  mcp3202: { select: 'one', in: 'many' },
} as const satisfies Record<string, Record<string, Job>>;

export type DeviceName = keyof typeof DEVICES;
export type WorksName = keyof typeof WORKS | DeviceName;

/** Chips that measure the current through a small resistor between their pins `plus` and `minus`. */
const MEASURED = new Set<string>(['ina219', 'ina226', 'ina260', 'ina3221']);
/** Chips that move the sliding contact of a resistor. */
const SLIDERS = new Set<string>(['mcp4131', 'x9c103']);

/** The small resistors through which a part measures a current, with their ohms. */
export function shuntsOf(works: Works | undefined): [plus: string, minus: string, ohms: number][] {
  if (!works || !MEASURED.has(works.as)) return [];
  const others = jobOf(works, 'minus');
  return jobOf(works, 'plus').map((pin, i) => [pin, others[i]!, works.ohms ?? 0.1]);
}

/** The resistors whose sliding contacts a program moves, with the ohms between their ends. */
export function slidersOf(works: Works | undefined): { high: string; slide: string; low: string; ohms: number }[] {
  if (!works || !SLIDERS.has(works.as)) return [];
  const [highs, lows] = [jobOf(works, 'high'), jobOf(works, 'low')];
  return jobOf(works, 'slide').map((slide, i) => ({ high: highs[i]!, slide, low: lows[i]!, ohms: works.ohms! }));
}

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
  for (const key of Object.keys(works)) if (!['as', 'pins', 'gates', 'inverts', 'frees', 'waits', 'counts', 'places', 'tails', 'until', 'gain', 'both', 'reach', 'volts', 'perAmp', 'ohms', 'levels', 'open', 'drive', 'gives', 'lamp', 'turns', 'spins', 'draws', 'trips', 'melts', 'stores', 'pulls', 'blinks', 'steps', 'light', 'sizes', 'amps', 'glass', 'lights', 'warms', 'hears', 'closes', 'cell', 'perKelvin', 'hertz', 'steady', 'sees', 'taps', 'wipes', 'source', 'where'].includes(key)) bad(`unknown field "${key}"`);
  for (const job of Object.keys(works.pins ?? {})) if (!Object.hasOwn(jobs, job)) bad(`"${works.as}" has no pin for "${job}"`);
  for (const [job, count] of Object.entries(jobs)) {
    const list = jobOf(works, job);
    if (count === 'one' && list.length !== 1) bad(`needs one pin for "${job}"`);
    if (count === 'many' && !list.length) bad(`needs pins for "${job}"`);
    if (count === 'maybe' && list.length > 1) bad(`"${job}" is one pin`);
    for (const id of list) if (!pins.has(id) && !(id.startsWith('.') && works.gates?.[id])) bad(`pin "${id}" does not exist`);
  }
  const lists = (SIDE_BY_SIDE[works.as] ?? []).map((job) => [job, jobOf(works, job).length] as const).filter(([, count]) => count);
  if (lists.some(([, count]) => count !== lists[0]![1])) bad(`these need the same number of pins: ${lists.map(([job]) => job).join(', ')}`);
  const wide = jobOf(works, 'select').length;
  if (works.as === 'decoder' && jobOf(works, 'out').length > 2 ** wide) bad('there are more outputs than "select" can count');
  for (const [ways, ends] of [['ways', 'common'], ['in', 'out']] as const) {
    if (works.as !== (ways === 'ways' ? 'selector' : 'data-selector')) continue;
    const each = jobOf(works, ways).length / jobOf(works, ends).length;
    if (each % 1 || each > 2 ** wide) bad(`"${ways}" needs the same number of pins for each of "${ends}", and not more than "select" can count`);
  }
  checkCounter(works, bad);
  if (works.as === 'gates' && !works.gates) bad('"gates" is missing');
  if (works.gates && !SWITCHES.has(works.as)) bad(`"${works.as}" cannot have "gates"`);
  const inside = new Set<string>();
  for (const [out, [gate, ...inputs]] of Object.entries(works.gates ?? {})) {
    if (!(GATES as readonly string[]).includes(gate)) bad(`unknown gate "${gate}"`);
    if (gate === 'not' || gate === 'copy' ? inputs.length !== 1 : inputs.length < 2) bad(`the gate at "${out}" has the wrong number of inputs`);
    for (const id of inputs) if (id.startsWith('.') ? !inside.has(id) : !pins.has(id)) bad(id.startsWith('.') ? `the wire "${id}" is used before its own line` : `pin "${id}" does not exist`);
    if (out.startsWith('.')) inside.add(out);
    else if (!pins.has(out)) bad(`pin "${out}" does not exist`);
  }
  for (const id of [...(works.inverts ?? []), ...(works.waits ?? []), ...Object.entries(works.frees ?? {}).flat(2)]) if (!pins.has(id) && !inside.has(id)) bad(`pin "${id}" does not exist`);
  if ((works.until !== undefined) !== (works.as === 'one-shots') || (works.until !== undefined && !(works.until > 0.1 && works.until < 1))) bad('"until" belongs to "one-shots" and is a share between 0.1 and 1');
  if (works.both && works.as !== 'thyristor') bad('"both" belongs to "thyristor"');
  if (works.reach && (!['amplifiers', 'comparators'].includes(works.as) || works.reach.length !== 2 || works.reach.some((v) => !(Math.abs(v) < 40)))) bad('"reach" belongs to "amplifiers" and "comparators" and has two numbers');
  if (works.gain !== undefined && (works.as !== 'amplifiers' || !(works.gain > 0))) bad('"gain" belongs to "amplifiers" and is above 0');
  if (jobOf(works, 'reference').length && works.as === 'amplifiers' && !works.gain) bad('"reference" needs a "gain"');
  if ((works.as === 'current-sensor') !== !!works.perAmp) bad('"perAmp" belongs to the behaviour "current-sensor"');
  const resists = ['current-sensor', 'signal', 'load-cell'].includes(works.as) || SLIDERS.has(works.as) || MEASURED.has(works.as);
  if (resists ? !(works.ohms! > 0) && works.as !== 'ina219' : works.ohms !== undefined && !['pull-downs', 'gas-cell'].includes(works.as)) bad('"ohms" belongs to parts that measure a current, to signal generators, to resistors with a sliding contact, to "pull-downs" and to "gas-cell"');
  if (['shunt', 'signal', 'solar'].includes(works.as) !== !!works.volts) bad('"volts" belongs to the behaviours "shunt", "signal" and "solar"');
  if (works.tails && !['digit-driver', 'digit-counter'].includes(works.as)) bad('"tails" belongs to a digit');
  if (works.levels) {
    const { up, down, of } = works.levels;
    if (!(up > 0) || !(down > 0) || down > up || (of !== 'volts' && up >= 1)) bad('"levels" needs "up" and a smaller "down"');
  }
  for (const id of works.open ?? []) if (!pins.has(id)) bad(`pin "${id}" does not exist`);
  if (works.glass !== undefined && (works.glass !== 'ips' || works.as !== 'st7735')) bad('"glass" is "ips" and belongs to "st7735"');
  if (NEEDS_DRIVE.has(works.as) && !works.drive?.length) bad('"drive" is missing');
  if (['sensor', 'load-cell', 'pin-sensor'].includes(works.as) !== !!works.gives) bad('"gives" belongs to the behaviours "sensor", "load-cell" and "pin-sensor"');
  if (works.lamp && (works.as !== 'sensor' || works.lamp.length !== 2 || works.lamp.some((id) => !pins.has(id)))) bad('"lamp" belongs to a "sensor" and names two pins');
  if (works.as === 'load-cell' && (Object.keys(works.gives ?? {}).join() !== jobOf(works, 'up')[0] || !Object.values(works.gives ?? {}).every((g) => g.share))) bad('"gives" of a "load-cell" tells the share of the supply at the pin "up"');
  if (works.as === 'hx711' && (jobOf(works, 'cell').length % 2 || !!jobOf(works, 'cell').length !== !!jobOf(works, 'excite').length)) bad('"cell" has plus and minus of each input, and goes together with "excite"');
  for (const [out, g] of Object.entries(works.gives ?? {})) {
    if (!pins.has(out)) bad(`pin "${out}" does not exist`);
    if (!senses.has(g.of)) bad(`"${out}" shows "${g.of}", which is not in "senses"`);
    for (const key of Object.keys(g)) if (!['of', 'at', 'share', 'below', 'ohms', 'sinks', 'holds', 'rests', 'swings', 'lasts', 'snaps', 'both'].includes(key)) bad(`unknown field "${key}" at "${out}"`);
    if (!(g.ohms > 0)) bad(`"${out}" needs the resistance of the output`);
    for (const key of ['below', 'sinks', 'holds', 'rests', 'swings', 'lasts'] as const) if (g[key] !== undefined && !(g[key] > 0)) bad(`"${key}" at "${out}" has to be larger than 0`);
    if ((g.rests && !g.holds) || (g.swings && g.holds)) bad(`"${out}" cannot do both: "rests" goes with "holds", and "swings" stands alone`);
    if (g.lasts && !(g.lasts * g.swings! < 1)) bad(`"lasts" at "${out}" goes with "swings" and is shorter than one of them`);
    if (g.snaps && (g.at?.length !== 2 || g.holds || g.swings)) bad(`"snaps" at "${out}" needs two pairs and stands alone`);
    if (g.both && !g.snaps) bad(`"both" at "${out}" goes with "snaps"`);
    if (!(g.at?.length >= 2) || g.at.some(([x, v], i) => !(v >= 0) || (g.share && v > 1) || (i > 0 && x <= g.at[i - 1]![0]))) bad(`"${out}" needs two pairs or more with rising values`);
  }
  const endless = works.as === 'servo-endless';
  if (['servo', 'servo-endless', 'stepper'].includes(works.as) !== !!works.turns) bad('"turns" belongs to a servo or a stepper');
  if (works.turns) {
    const { pulse, still, degrees, speed } = works.turns;
    if (endless ? !works.draws || !(still! >= 0) || !pulse || still! >= pulse[1] - pulse[0] : still !== undefined) bad('"still" and "draws" belong to a servo without an end, and the dead band is smaller than the range of the pulse');
    if (!(degrees > 0) || !(speed > 0) || works.as.startsWith('servo') !== !!pulse || (pulse && !(pulse[0] < pulse[1]))) bad('"turns" needs "degrees", "speed" and for a servo a rising "pulse"');
  }
  if ((works.as === 'motor') !== !!works.spins) bad('"spins" belongs to the behaviour "motor"');
  if (works.spins && (works.spins.length < 2 || works.spins[0]![1] !== 0 || !rises(works.spins))) bad('"spins" needs two rising pairs or more, and the first one has 0 turns');
  const [back, tacho] = [jobOf(works, 'a').length + jobOf(works, 'b').length, jobOf(works, 'tacho').length];
  if (works.steps !== undefined ? works.as !== 'motor' || !(works.steps > 0) || (tacho ? back : back !== 2 || !works.draws) : works.as === 'motor' && back + tacho) bad('"steps" belongs to a "motor" with "draws" and with pins for "a" and "b", or with one for "tacho"');
  if (works.draws) {
    const { at, free, held, torque = 1 } = works.draws;
    if ((!works.spins && !endless) || jobOf(works, 'in').length || !senses.has('load')) bad('"draws" belongs to a "servo-endless" or a "motor" without a transistor in front of it, and needs "load" in "senses"');
    if (!(at > 0) || !(free > 0) || !(held > free) || !(torque > 0)) bad('"draws" needs a voltage "at", and "held" above "free"');
  }
  if (works.as === 'fuse' ? !works.trips === !works.melts : works.trips || works.melts) bad('a "fuse" needs either "trips" or "melts", and nothing else has them');
  if (works.melts && !(works.melts > 1 && works.melts < 4)) bad('"melts" is how many times the rated current, between 1 and 4');
  checkMore(works, senses, bad);
  if (works.trips) {
    const { holds, at, fast, watts } = works.trips;
    if (!(holds > 0) || !(at > holds) || !(fast?.[0] > at) || !(fast[1] > 0) || !(watts > 0)) bad('"trips" needs rising amperes "holds", "at" and "fast", and "watts"');
  }
  if ((works.as === 'solenoid') !== !!works.pulls) bad('"pulls" belongs to the behaviour "solenoid"');
  if (works.pulls && !(works.pulls.holds > 0 && works.pulls.at > works.pulls.holds)) bad('"pulls" needs the volts "at" which the rod moves, and fewer that "holds" it');
  if ((works.as === 'flasher') !== !!works.blinks) bad('"blinks" belongs to the behaviour "flasher"');
  if (works.blinks && ![works.blinks.hertz, works.blinks.milliamps].every((p) => p?.length > 1 && p.every(([volts, n], i) => volts > 0 && n > 0 && volts > (p[i - 1]?.[0] ?? 0)))) bad('"blinks" needs "hertz" and "milliamps" at two rising voltages or more');
  if (['photodiode', 'phototransistor', 'solar'].includes(works.as) !== !!(works.light ?? works.sees)) bad('"light" belongs to the behaviours "photodiode", "phototransistor" and "solar"');
  if (works.light && (works.light.length < 2 || !rises(works.light) || !senses.has('lux'))) bad('"light" needs two rising pairs or more, and "lux" in "senses"');
  for (const [pin, light] of Object.entries(works.lights ?? {})) if (!pins.has(pin) || !Array.isArray(light) || !pins.has(light[0]) || light[0] === pin || !(light[1] >= 0)) bad(`"lights" needs two pins and ohms at "${pin}"`);
  if (works.amps !== undefined && (works.as !== 'step-driver' || !(works.amps > 0))) bad('"amps" is the current of a "step-driver"');
  const outputs = new Set([...OUTPUTS.flatMap((job) => jobOf(works, job)), ...Object.keys(works.gates ?? {})]);
  if (works.drive?.length && works.drive.every((d) => d.pins)) bad('"drive" needs an entry without "pins" for the other outputs');
  for (const d of works.drive ?? []) {
    if (!(d.supply > 0)) bad('"drive" needs the supply voltage');
    if (d.pins && (!d.pins.length || !SWITCHES.has(works.as))) bad('"pins" in "drive" names outputs of a chip that switches');
    for (const id of d.pins ?? []) if (!pins.has(id) || !outputs.has(id)) bad(`"drive" is for "${id}", which is not an output`);
    if (!d.high && !d.low) bad('"drive" needs "high" or "low"');
    if (CONTACTS.has(works.as) && !(d.high ?? d.low)?.some(([, milliamps]) => milliamps > 0)) bad('"drive" of a contact needs a pair with a current');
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

function checkCounter(works: Works, bad: (what: string) => void): void {
  if (works.as !== 'counter') {
    for (const key of ['waits', 'counts', 'places'] as const) if (works[key]) bad(`"${key}" belongs to the behaviour "counter"`);
    return;
  }
  const count = jobOf(works, 'clock').length;
  for (const job of ['on', 'stop', 'clear', 'carry'] as const) if (jobOf(works, job).length % count) bad(`"${job}" needs the same number of pins for each clock`);
  if (count > 1 && ['back', 'load', 'in', 'down'].some((job) => jobOf(works, job).length)) bad('only a single counter can load or count backwards');
  if (Array.isArray(works.counts) && works.counts.length !== count) bad('"counts" needs one number for each clock');
  const out = jobOf(works, 'out').length;
  if (counterWidths(works).reduce((sum, w) => sum + w, 0) !== out) bad('the outputs do not fit the numbers in "counts"');
  if (works.places && works.places.length * count !== out) bad('"places" needs one bit for each output of a counter');
  if (jobOf(works, 'load').length ? jobOf(works, 'in').length !== out : jobOf(works, 'in').length) bad('"load" needs one pin in "in" for each output');
}

/** Number of outputs of each counter in the chip. */
export function counterWidths(works: Works): number[] {
  const clocks = jobOf(works, 'clock').length;
  return Array.from({ length: clocks }, (_, i) => (Array.isArray(works.counts) ? Math.ceil(Math.log2(works.counts[i]!)) : jobOf(works, 'out').length / clocks));
}

/** Behaviours of chips that switch between 0 and 1, which can have some gates more. */
const SWITCHES: ReadonlySet<string> = new Set(['gates', 'timer', 'ring-counter', 'shift-out', 'shift-in', 'decoder', 'digit-driver', 'digit-counter', 'flip-flops', 'jk-flip-flops', 'latches', 'counter', 'data-selector', 'one-shots', 'comparators', 'pull-downs', 'pull-ups', 'half-bridges', 'h-bridges', 'selector', 'changeovers', 'relays', 'switches']);

/** Behaviours that connect pins with each other. `drive` says how well. */
const CONTACTS: ReadonlySet<string> = new Set(['selector', 'changeovers', 'relays', 'switches']);

/** Jobs of pins that give 0 or 1. */
const OUTPUTS = ['out', 'inverse', 'carry', 'next', 'discharge', 'timing'];

/** Both numbers of each pair are larger than those of the pair before. */
const rises = (pairs: readonly (readonly [number, number])[]): boolean => pairs.every(([x, y], i) => x >= 0 && y >= 0 && (i === 0 || (x > pairs[i - 1]![0] && y > pairs[i - 1]![1])));

/** Behaviours that make no sense without the strength of their outputs. */
const NEEDS_DRIVE: ReadonlySet<string> = new Set([...SWITCHES, 'amplifiers', 'step-driver']);

/** Jobs whose lists belong together: the first pin of one goes with the first pin of the others. */
const SIDE_BY_SIDE: Partial<Record<WorksName, string[]>> = {
  timer: ['trigger', 'threshold', 'control', 'reset', 'discharge', 'out'],
  'flip-flops': ['data', 'clock', 'set', 'clear', 'out', 'inverse'],
  'jk-flip-flops': ['j', 'k', 'clock', 'set', 'clear', 'out', 'inverse'],
  latches: ['data', 'open', 'set', 'clear', 'out', 'inverse'],
  'data-selector': ['off', 'out', 'inverse'],
  'one-shots': ['start', 'clear', 'timing', 'out', 'inverse'],
  comparators: ['plus', 'minus', 'out'],
  amplifiers: ['plus', 'minus', 'out', 'reference'],
  ina3221: ['plus', 'minus'],
  mcp4131: ['high', 'slide', 'low'],
  tca9548a: ['data', 'clock'],
  changeovers: ['select', 'common', 'rest', 'way'],
  relays: ['select', 'common', 'rest', 'way'],
  switches: ['on', 'one', 'other'],
  'pull-downs': ['in', 'out'],
  'pull-ups': ['in', 'out'],
  'half-bridges': ['in', 'on', 'out'],
  'h-bridges': ['in', 'out'],
  'level-shifter': ['high', 'low'],
  signal: ['out', 'minus'],
};
