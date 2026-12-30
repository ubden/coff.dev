import { after } from '../core.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { giveEvent, OneSensor } from './climate-sensor.ts';
import { join, wireOf } from './heat-wire.ts';
import { enumOf, Link, pairOf, put, until } from './measure-link.ts';
import { chars } from './net-base.ts';
import type { TwoWire } from './wire.ts';

/** The way to a light sensor whose places have 16 bits with the low byte first. */
class LowWords extends Link {
  word(m: Machine, at: number): number {
    return pairOf(this.read(m, at, 2).reverse());
  }
  put(m: Machine, at: number, value: number): boolean {
    return this.write(m, at, value & 255, (value >> 8) & 255) === 0;
  }
  /** Changes `width` bits from the bit `low` on. */
  bits(m: Machine, at: number, low: number, width: number, value: number): boolean {
    const mask = ((1 << width) - 1) << low;
    return this.put(m, at, (this.word(m, at) & ~mask) | ((value << low) & mask));
  }
  field(m: Machine, at: number, low: number, width: number): number {
    return (this.word(m, at) >> low) & ((1 << width) - 1);
  }
}

// ---------- VEML7700 ----------

/** Milliseconds by the number of the setting. */
const VEML_TIMES: Record<number, number> = { 12: 25, 8: 50, 0: 100, 1: 200, 2: 400, 3: 800 };
const VEML_GAINS = [1, 2, 1 / 8, 1 / 4];
/** Lux for one count with gain 2 and 800 ms. The libraries still use this value of the older data sheet. */
const OLD_FINEST = 0.0036;
/** From dull to sharp eyes, and from a short look to a long one: the order in which the library tries them. */
const [GAIN_STEPS, TIME_STEPS] = [[2, 3, 0, 1], [12, 8, 0, 1, 2, 3]];

/** The formula of the maker for strong light. */
const corrected = (x: number): number => (((6.0135e-13 * x - 9.3924e-9) * x + 8.1488e-5) * x + 1.0023) * x;

class Veml extends LowWords {
  /** When a setting changed or a value was read for the last time, in microseconds. */
  private last = 0;
  constructor() {
    super(0x10);
  }
  time(m: Machine): number {
    return VEML_TIMES[this.field(m, 0, 6, 4)] ?? -1;
  }
  gain(m: Machine): number {
    return VEML_GAINS[this.field(m, 0, 11, 2)]!;
  }
  lux(m: Machine, counts: number): number {
    return counts * OLD_FINEST * (800 / this.time(m)) * (2 / this.gain(m));
  }

  start(m: Machine, wire: TwoWire | undefined): number {
    if (!this.begin(m, 0x10, wire)) return 0;
    this.put(m, 0, 1);
    this.bits(m, 0, 11, 2, 2);
    const flush = this.time(m) * 1000;
    this.bits(m, 3, 0, 1, 0);
    this.bits(m, 0, 0, 1, 0);
    return after(m, flush + 5000, () => {
      this.last = m.time;
      return 1;
    });
  }
  enable(m: Machine, on: number): number {
    this.bits(m, 0, 0, 1, on ? 0 : 1);
    return on ? after(m, 5000, () => 0) : 0;
  }
  setGain(m: Machine, gain: number): number {
    this.bits(m, 0, 11, 2, gain);
    this.last = m.time;
    return 0;
  }
  setTime(m: Machine, time: number, wait: number): number {
    const flush = wait ? this.time(m) * 1000 : 0;
    this.bits(m, 0, 6, 4, time);
    const done = () => {
      this.last = m.time;
      return 0;
    };
    return flush > 0 ? after(m, flush, done) : done();
  }

  /** The counts of a place. `wait`: only after two measurements, so that the settings surely hold. */
  counts(m: Machine, at: number, wait: number, give: (counts: number) => number = (n) => n): number {
    const read = () => {
      this.last = m.time;
      return give(this.word(m, at));
    };
    const rest = wait && this.begun ? this.last + 2000 * this.time(m) - m.time : 0;
    return rest > 0 ? after(m, rest, read) : read();
  }

  /** Tries gain and time until the counts are neither too few nor too many, as the maker describes it. */
  auto(m: Machine): number {
    if (!this.begun) return this.lux(m, this.word(m, 4));
    let [gain, time, bright] = [0, 2, false];
    let next = 0;
    const set = () => {
      this.bits(m, 0, 11, 2, GAIN_STEPS[gain]!);
      this.bits(m, 0, 6, 4, TIME_STEPS[time]!);
      next = m.time + 2000 * VEML_TIMES[TIME_STEPS[time]!]!;
    };
    set();
    const look = () => {
      if (m.time < next) return undefined;
      this.last = m.time;
      const counts = this.word(m, 4);
      const lux = this.lux(m, counts);
      if (!bright && counts <= 100 && (gain < 3 || time < 5)) {
        if (gain < 3) gain++;
        else time++;
      } else if (counts > 100 && gain === 0 && time <= 2) {
        bright = true;
        if (counts <= 10000 || !time) return corrected(lux);
        time--;
      } else return lux;
      set();
      return undefined;
    };
    return until(m, Infinity, 5000, look, 0) as number;
  }
  measure(m: Machine, method: number): number {
    if (method === 2) return this.auto(m);
    const straight = method === 0 || method === 3;
    return this.counts(m, 4, Number(method < 2), (n) => (straight ? this.lux(m, n) : corrected(this.lux(m, n))));
  }
}

export const VEML7700: Library = {
  code: enumOf('luxMethod', 'VEML_LUX_NORMAL VEML_LUX_CORRECTED VEML_LUX_AUTO VEML_LUX_NORMAL_NOWAIT VEML_LUX_CORRECTED_NOWAIT'),
  constants: {
    VEML7700_I2CADDR_DEFAULT: 0x10, VEML7700_INTERRUPT_HIGH: 0x4000, VEML7700_INTERRUPT_LOW: 0x8000,
    VEML7700_GAIN_1: 0, VEML7700_GAIN_2: 1, VEML7700_GAIN_1_8: 2, VEML7700_GAIN_1_4: 3,
    VEML7700_IT_100MS: 0, VEML7700_IT_200MS: 1, VEML7700_IT_400MS: 2, VEML7700_IT_800MS: 3, VEML7700_IT_50MS: 8, VEML7700_IT_25MS: 12,
    VEML7700_PERS_1: 0, VEML7700_PERS_2: 1, VEML7700_PERS_4: 2, VEML7700_PERS_8: 3,
    VEML7700_POWERSAVE_MODE1: 0, VEML7700_POWERSAVE_MODE2: 1, VEML7700_POWERSAVE_MODE3: 2, VEML7700_POWERSAVE_MODE4: 3,
  },
  classes: {
    Adafruit_VEML7700: {
      make: { '()': () => new Veml() },
      methods: {
        'bool begin(TwoWire* theWire = 0)': (m: Machine, d: Veml, wire: unknown) => d.start(m, wireOf(wire)),
        'void enable(bool enable)': (m: Machine, d: Veml, on: number) => d.enable(m, on),
        'bool enabled()': (m: Machine, d: Veml) => 1 - d.field(m, 0, 0, 1),
        'void interruptEnable(bool enable)': (m: Machine, d: Veml, on: number) => void d.bits(m, 0, 1, 1, on),
        'bool interruptEnabled()': (m: Machine, d: Veml) => d.field(m, 0, 1, 1),
        'void setPersistence(uint8_t pers)': (m: Machine, d: Veml, pers: number) => void d.bits(m, 0, 4, 2, pers),
        'uint8_t getPersistence()': (m: Machine, d: Veml) => d.field(m, 0, 4, 2),
        'void setIntegrationTime(uint8_t it, bool wait = true)': (m: Machine, d: Veml, time: number, wait: number) => d.setTime(m, time, wait),
        'uint8_t getIntegrationTime()': (m: Machine, d: Veml) => d.field(m, 0, 6, 4),
        'int getIntegrationTimeValue()': (m: Machine, d: Veml) => d.time(m),
        'void setGain(uint8_t gain)': (m: Machine, d: Veml, gain: number) => d.setGain(m, gain),
        'uint8_t getGain()': (m: Machine, d: Veml) => d.field(m, 0, 11, 2),
        'float getGainValue()': (m: Machine, d: Veml) => d.gain(m),
        'void powerSaveEnable(bool enable)': (m: Machine, d: Veml, on: number) => void d.bits(m, 3, 0, 1, on),
        'bool powerSaveEnabled()': (m: Machine, d: Veml) => d.field(m, 3, 0, 1),
        'void setPowerSaveMode(uint8_t mode)': (m: Machine, d: Veml, mode: number) => void d.bits(m, 3, 1, 2, mode),
        'uint8_t getPowerSaveMode()': (m: Machine, d: Veml) => d.field(m, 3, 1, 2),
        'void setHighThreshold(uint16_t value)': (m: Machine, d: Veml, value: number) => void d.put(m, 1, value),
        'uint16_t getHighThreshold()': (m: Machine, d: Veml) => d.word(m, 1),
        'void setLowThreshold(uint16_t value)': (m: Machine, d: Veml, value: number) => void d.put(m, 2, value),
        'uint16_t getLowThreshold()': (m: Machine, d: Veml) => d.word(m, 2),
        'uint16_t interruptStatus()': (m: Machine, d: Veml) => d.word(m, 6),
        'uint16_t readALS(bool wait = false)': (m: Machine, d: Veml, wait: number) => d.counts(m, 4, wait),
        'uint16_t readWhite(bool wait = false)': (m: Machine, d: Veml, wait: number) => d.counts(m, 5, wait),
        'float readLux(luxMethod method = 0)': (m: Machine, d: Veml, method: number) => d.measure(m, method),
      },
    },
  },
  needs: ['Wire.h'],
};

const [SPARK_GAINS, SPARK_TIMES, SPARK_TIMES_BITS] = [['x1', 'x2', 'x1/8', 'x1/4', 'INVALID'], ['25ms', '50ms', '100ms', '200ms', '400ms', '800ms', 'INVALID'], [12, 8, 0, 1, 2, 3]];
const [GAIN_T, TIME_T, PERS_T] = ['VEML7700_sensitivity_mode_t', 'VEML7700_integration_time_t', 'VEML7700_persistence_protect_t'];
const sparkTime = (m: Machine, d: Veml): number => (SPARK_TIMES_BITS.indexOf(d.field(m, 0, 6, 4)) + 7) % 7;
/** The answers of this library that tell whether it worked: 0 is good. */
const good = (done: boolean): number => (done ? 0 : -1);
/** Gives a value to where the program wants it, and 0 when that worked. */
const into = (d: Veml, to: unknown, value: number): number => {
  put(to, value);
  return good(!d.lost);
};

const sparkVeml: Library['classes'] = {
  SparkFunVEML7700: {
    make: { '()': () => new Veml() },
    methods: {
      'bool begin(uint8_t address = 0x10)': (m: Machine, d: Veml, address: number) => Number(join(d, m, address) && d.put(m, 0, 0)),
      'bool begin(uint8_t address, TwoWire wirePort)': (m: Machine, d: Veml, address: number, wire: TwoWire) => Number(join(d, m, address, wire) && d.put(m, 0, 0)),
      'bool isConnected()': (m: Machine, d: Veml) => Number(d.here(m)),
      'int setShutdown(bool shutdown)': (m: Machine, d: Veml, off: number) => good(d.bits(m, 0, 0, 1, off)),
      'int powerOn()': (m: Machine, d: Veml) => good(d.bits(m, 0, 0, 1, 0)),
      'int shutdown()': (m: Machine, d: Veml) => good(d.bits(m, 0, 0, 1, 1)),
      'bool isShutdown()': (m: Machine, d: Veml) => d.field(m, 0, 0, 1),
      'int enableInterrupt(bool enable)': (m: Machine, d: Veml, on: number) => good(d.bits(m, 0, 1, 1, on)),
      'bool isInterruptEnabled()': (m: Machine, d: Veml) => d.field(m, 0, 1, 1),
      [`int setPersistenceProtect(${PERS_T} pp)`]: (m: Machine, d: Veml, pers: number) => good(d.bits(m, 0, 4, 2, pers)),
      ...Object.fromEntries(['persistenceProtect', 'getPersistenceProtect'].map((name) => [`${PERS_T} ${name}()`, (m: Machine, d: Veml) => d.field(m, 0, 4, 2)])),
      ...Object.fromEntries(['persistenceProtectString', 'getPersistenceProtectStr'].map((name) => [`const char* ${name}()`, (m: Machine, d: Veml) => chars(String(1 << d.field(m, 0, 4, 2)))])),
      [`int setIntegrationTime(${TIME_T} it)`]: (m: Machine, d: Veml, time: number) => good(time < 6 && d.bits(m, 0, 6, 4, SPARK_TIMES_BITS[time]!)),
      ...Object.fromEntries(['integrationTime', 'getIntegrationTime'].map((name) => [`${TIME_T} ${name}()`, sparkTime])),
      ...Object.fromEntries(['integrationTimeString', 'getIntegrationTimeStr'].map((name) => [`const char* ${name}()`, (m: Machine, d: Veml) => chars(SPARK_TIMES[sparkTime(m, d)]!)])),
      [`int setSensitivityMode(${GAIN_T} sm)`]: (m: Machine, d: Veml, gain: number) => good(gain < 4 && d.bits(m, 0, 11, 2, gain)),
      ...Object.fromEntries(['sensitivityMode', 'getSensitivityMode'].map((name) => [`${GAIN_T} ${name}()`, (m: Machine, d: Veml) => d.field(m, 0, 11, 2)])),
      ...Object.fromEntries(['sensitivityModeString', 'getSensitivityModeStr'].map((name) => [`const char* ${name}()`, (m: Machine, d: Veml) => chars(SPARK_GAINS[d.field(m, 0, 11, 2)]!)])),
      'int setHighThreshold(uint16_t threshold)': (m: Machine, d: Veml, value: number) => good(d.put(m, 1, value)),
      'int setLowThreshold(uint16_t threshold)': (m: Machine, d: Veml, value: number) => good(d.put(m, 2, value)),
      ...Object.fromEntries(['highThreshold', 'getHighThreshold'].map((name) => [`uint16_t ${name}()`, (m: Machine, d: Veml) => d.word(m, 1)])),
      ...Object.fromEntries(['lowThreshold', 'getLowThreshold'].map((name) => [`uint16_t ${name}()`, (m: Machine, d: Veml) => d.word(m, 2)])),
      'uint16_t getAmbientLight()': (m: Machine, d: Veml) => d.word(m, 4),
      'int getAmbientLight(uint16_t& ambient)': (m: Machine, d: Veml, to: unknown) => into(d, to, d.word(m, 4)),
      'uint16_t getWhiteLevel()': (m: Machine, d: Veml) => d.word(m, 5),
      'int getWhiteLevel(uint16_t& whiteLevel)': (m: Machine, d: Veml, to: unknown) => into(d, to, d.word(m, 5)),
      'float getLux()': (m: Machine, d: Veml) => d.lux(m, d.word(m, 4)),
      'int getLux(float& lux)': (m: Machine, d: Veml, to: unknown) => into(d, to, d.lux(m, d.word(m, 4))),
      ...Object.fromEntries(['interruptStatus', 'getInterruptStatus'].map((name) => [`VEML7700_interrupt_status_t ${name}()`, (m: Machine, d: Veml) => d.word(m, 6) >> 14])),
    },
  },
};

export const SPARKFUN_VEML7700: Library = {
  code: [
    enumOf(GAIN_T, 'VEML7700_SENSITIVITY_x1 VEML7700_SENSITIVITY_x2 VEML7700_SENSITIVITY_x1_8 VEML7700_SENSITIVITY_x1_4 VEML7700_SENSITIVITY_INVALID'),
    enumOf(TIME_T, 'VEML7700_INTEGRATION_25ms VEML7700_INTEGRATION_50ms VEML7700_INTEGRATION_100ms VEML7700_INTEGRATION_200ms VEML7700_INTEGRATION_400ms VEML7700_INTEGRATION_800ms VEML7700_INTEGRATION_INVALID'),
    enumOf(PERS_T, 'VEML7700_PERSISTENCE_1 VEML7700_PERSISTENCE_2 VEML7700_PERSISTENCE_4 VEML7700_PERSISTENCE_8 VEML7700_PERSISTENCE_INVALID'),
    enumOf('VEML7700_interrupt_status_t', 'VEML7700_INT_STATUS_NONE VEML7700_INT_STATUS_HIGH VEML7700_INT_STATUS_LOW VEML7700_INT_STATUS_BOTH VEML7700_INT_STATUS_INVALID'),
    enumOf('VEML7700_shutdown_t', 'VEML7700_POWER_ON VEML7700_SHUT_DOWN VEML7700_SHUTDOWN_INVALID'),
    'typedef SparkFunVEML7700 VEML7700;',
  ].join('\n'),
  constants: { SF_VEML7700_DEFAULT_ADDRESS: 0x10 },
  classes: sparkVeml,
  needs: ['Wire.h'],
};

// ---------- Adafruit_TSL2561_U.h ----------

/** For each measuring time: how long the library waits, below and above which count it changes the gain, and from where on the chip is blind. */
const TSL_TIMES = [
  { wait: 15, low: 100, high: 4850, blind: 4900 },
  { wait: 120, low: 200, high: 36000, blind: 37000 },
  { wait: 450, low: 500, high: 63000, blind: 65000 },
] as const;
/** The table of the maker: up to this share of infrared the light is `b` times eye one minus `m` times eye two. */
const TSL_TABLE = [[0x40, 0x1f2, 0x1be], [0x80, 0x214, 0x2d1], [0xc0, 0x23f, 0x37b], [0x100, 0x270, 0x3fe], [0x138, 0x16f, 0x1fc], [0x19a, 0xd2, 0xfb], [0x29a, 0x18, 0x12], [Infinity, 0, 0]] as const;
const ORDER = 0x80;

class Tsl extends LowWords {
  readonly id: number;
  auto = false;
  private ready = false;
  private time = 0;
  private gain = 0;
  constructor(address: number, id: number) {
    super(address);
    this.id = id;
  }

  /** The other functions call it too, so a program may leave out begin(). */
  start(m: Machine, wire?: TwoWire): number {
    if (!this.begin(m, this.address, wire)) return 0;
    this.ready = true;
    this.settings(m);
    return 1;
  }
  private power(m: Machine, on: boolean): void {
    this.write(m, ORDER, on ? 3 : 0);
  }
  private settings(m: Machine): void {
    this.power(m, true);
    this.write(m, ORDER | 1, this.time | this.gain);
    this.power(m, false);
  }
  set(m: Machine, time = this.time, gain = this.gain): void {
    if (!this.ready) this.start(m);
    [this.time, this.gain] = [time & 3, gain & 16];
    this.settings(m);
  }

  private get kind(): (typeof TSL_TIMES)[number] {
    return TSL_TIMES[this.time] ?? TSL_TIMES[2];
  }
  /** Switches the chip on, waits for one value and switches it off again. With auto range it may measure again. */
  see(m: Machine, give: (all: number, infrared: number) => number): number {
    if (!this.ready) this.start(m);
    let next = 0;
    let checked = !this.auto;
    const on = (times: number) => {
      this.power(m, true);
      next = m.time + this.kind.wait * 1000 * times;
    };
    on(1);
    const look = () => {
      if (m.time < next) return undefined;
      const [all, infrared] = [this.word(m, ORDER | 0x2c), this.word(m, ORDER | 0x2e)];
      this.power(m, false);
      const gain = all < this.kind.low ? 16 : all > this.kind.high ? 0 : this.gain;
      if (checked || gain === this.gain) return give(all, infrared);
      checked = true;
      this.set(m, this.time, gain);
      // The first value after a change is thrown away.
      on(2);
      return undefined;
    };
    return until(m, Infinity, 1000, look, 0) as number;
  }

  /** Whole lux, worked out without fractions as the maker does it for small chips. 65536: too bright. */
  lux(all: number, infrared: number): number {
    if (all > this.kind.blind || infrared > this.kind.blind) return 65536;
    const scale = ([0x7517, 0x0fe7][this.time] ?? 1024) * (this.gain ? 1 : 16);
    const [a, i] = [all, infrared].map((n) => Math.floor((n * scale) / 1024)) as [number, number];
    const ratio = a ? (Math.floor((i * 1024) / a) + 1) >> 1 : 0;
    const [, b, less] = TSL_TABLE.find(([limit]) => ratio <= limit)!;
    return Math.floor((Math.max(0, a * b - i * less) + 8192) / 16384);
  }
}

export const TSL2561_U: Library = {
  code: `typedef enum { TSL2561_INTEGRATIONTIME_13MS = 0x00, TSL2561_INTEGRATIONTIME_101MS = 0x01, TSL2561_INTEGRATIONTIME_402MS = 0x02 } tsl2561IntegrationTime_t;
typedef enum { TSL2561_GAIN_1X = 0x00, TSL2561_GAIN_16X = 0x10 } tsl2561Gain_t;`,
  constants: { TSL2561_VISIBLE: 2, TSL2561_INFRARED: 1, TSL2561_FULLSPECTRUM: 0, TSL2561_ADDR_LOW: 0x29, TSL2561_ADDR_FLOAT: 0x39, TSL2561_ADDR_HIGH: 0x49 },
  classes: {
    Adafruit_TSL2561_Unified: {
      make: { '(uint8_t addr, int32_t sensorID = -1)': (_m: Machine, address: number, id: number) => new Tsl(address, id) },
      methods: {
        'bool begin()': (m: Machine, d: Tsl) => d.start(m),
        'bool begin(TwoWire* theWire)': (m: Machine, d: Tsl, wire: unknown) => d.start(m, wireOf(wire)),
        'bool init()': (m: Machine, d: Tsl) => d.start(m),
        'void enableAutoRange(bool enable)': (_m: Machine, d: Tsl, on: number) => void (d.auto = !!on),
        'void setIntegrationTime(tsl2561IntegrationTime_t time)': (m: Machine, d: Tsl, time: number) => d.set(m, time),
        'void setGain(tsl2561Gain_t gain)': (m: Machine, d: Tsl, gain: number) => d.set(m, undefined, gain),
        'void getLuminosity(uint16_t* broadband, uint16_t* ir)': (m: Machine, d: Tsl, all: unknown, infrared: unknown) =>
          d.see(m, (a, i) => {
            put(all, a);
            put(infrared, i);
            return 0;
          }),
        'uint32_t calculateLux(uint16_t broadband, uint16_t ir)': (_m: Machine, d: Tsl, all: number, infrared: number) => d.lux(all, infrared),
        'bool getEvent(sensors_event_t* event)': (m: Machine, d: Tsl, to: unknown) =>
          d.see(m, (all, infrared) => {
            const lux = d.lux(all, infrared);
            giveEvent(m, to, 'light', [lux], d.id);
            return Number(lux < 65536);
          }),
        'void getSensor(sensor_t* sensor)': (_m: Machine, d: Tsl, to: unknown) => put(to, new OneSensor('TSL2561', 'light', d.id, [1, 17000, 1], () => NaN).about),
      },
    },
  },
  needs: ['Wire.h', 'Adafruit_Sensor.h'],
};

// ---------- SparkFunTSL2561.h ----------

/** The formula of the maker with fractions: up to this share of infrared, eye one times `b` minus eye two times `m`. */
const SPARK_TABLE = [[0.61, 0.0224, 0.031], [0.8, 0.0128, 0.0153], [1.3, 0.00146, 0.00112]] as const;

class SparkTsl extends LowWords {
  /** What Wire.endTransmission said the last time. */
  error = 0;
  constructor() {
    super(0x39);
  }
  start(m: Machine, address: number): number {
    // It always says yes. Only the next step shows whether a chip is there.
    this.begin(m, address);
    return 1;
  }
  send(m: Machine, at: number, ...bytes: number[]): number {
    this.error = this.write(m, ORDER | at, ...bytes);
    return Number(!this.error);
  }
  ask(m: Machine, at: number, long: boolean, to: unknown): number {
    const value = long ? this.word(m, ORDER | at) : this.byte(m, ORDER | at);
    this.error = this.lost ? 2 : 0;
    if (!this.lost) put(to, value);
    return Number(!this.lost);
  }
  timing(m: Machine, gain: number, time: number): number {
    return this.send(m, 1, (this.byte(m, ORDER | 1) & ~0x13) | (gain ? 16 : 0) | (time & 3));
  }
  manual(m: Machine, on: boolean): number {
    const before = this.byte(m, ORDER | 1);
    return this.send(m, 1, on ? before | 8 : before & ~8);
  }
}
const sparkLux = (gain: number, ms: number, all: number, infrared: number, to: unknown): number => {
  if (all === 65535 || infrared === 65535) {
    put(to, 0);
    return 0;
  }
  const scale = (402 / ms) * (gain ? 1 : 16);
  const [a, i, ratio] = [all * scale, infrared * scale, infrared / all];
  const row = SPARK_TABLE.find(([limit]) => ratio < limit);
  put(to, ratio < 0.5 ? 0.0304 * a - 0.062 * a * ratio ** 1.4 : row ? row[1] * a - row[2] * i : 0);
  return 1;
};

export const SPARKFUN_TSL2561: Library = {
  constants: {
    TSL2561_ADDR_0: 0x29, TSL2561_ADDR: 0x39, TSL2561_ADDR_1: 0x49, TSL2561_CMD: 0x80, TSL2561_CMD_CLEAR: 0xc0, TSL2561_REG_CONTROL: 0, TSL2561_REG_TIMING: 1,
    TSL2561_REG_THRESH_L: 2, TSL2561_REG_THRESH_H: 4, TSL2561_REG_INTCTL: 6, TSL2561_REG_ID: 10, TSL2561_REG_DATA_0: 12, TSL2561_REG_DATA_1: 14,
  },
  classes: {
    SFE_TSL2561: {
      make: { '()': () => new SparkTsl() },
      methods: {
        'bool begin()': (m: Machine, d: SparkTsl) => d.start(m, 0x39),
        'bool begin(char i2c_address)': (m: Machine, d: SparkTsl, address: number) => d.start(m, address),
        'bool setPowerUp()': (m: Machine, d: SparkTsl) => d.send(m, 0, 3),
        'bool setPowerDown()': (m: Machine, d: SparkTsl) => d.send(m, 0, 0),
        'bool setTiming(bool gain, unsigned char time)': (m: Machine, d: SparkTsl, gain: number, time: number) => d.timing(m, gain, time),
        'bool setTiming(bool gain, unsigned char time, unsigned int& ms)': (m: Machine, d: SparkTsl, gain: number, time: number, ms: unknown) => {
          put(ms, [14, 101, 402][time] ?? 0);
          return d.timing(m, gain, time);
        },
        'bool manualStart()': (m: Machine, d: SparkTsl) => d.manual(m, true),
        'bool manualStop()': (m: Machine, d: SparkTsl) => d.manual(m, false),
        'bool getData(unsigned int& CH0, unsigned int& CH1)': (m: Machine, d: SparkTsl, all: unknown, infrared: unknown) => d.ask(m, 12, true, all) && d.ask(m, 14, true, infrared),
        'bool getLux(unsigned char gain, unsigned int ms, unsigned int CH0, unsigned int CH1, double& lux)': (_m: Machine, _d: SparkTsl, gain: number, ms: number, all: number, infrared: number, to: unknown) => sparkLux(gain, ms, all, infrared, to),
        'bool setInterruptControl(unsigned char control, unsigned char persist)': (m: Machine, d: SparkTsl, control: number, persist: number) => d.send(m, 6, ((control & 3) << 4) | (persist & 15)),
        'bool setInterruptThreshold(unsigned int low, unsigned int high)': (m: Machine, d: SparkTsl, low: number, high: number) => d.send(m, 2, low & 255, low >> 8) && d.send(m, 4, high & 255, high >> 8),
        'bool clearInterrupt()': (m: Machine, d: SparkTsl) => d.send(m, 0x40),
        'bool getID(unsigned char& ID)': (m: Machine, d: SparkTsl, to: unknown) => d.ask(m, 10, false, to),
        'byte getError()': (_m: Machine, d: SparkTsl) => d.error,
      },
    },
  },
  needs: ['Wire.h'],
};

// ---------- Adafruit_TSL2591.h ----------

/** Every message to the TSL2591 starts with this order, a place is added to it. */
const TO_2591 = 0xa0;
const GAIN_2591: Record<number, number> = { 0x00: 1, 0x10: 25, 0x20: 428, 0x30: 9876 };

class Big extends LowWords {
  readonly id: number;
  time = 0;
  gain = 0x10;
  private ready = false;
  constructor(id: number) {
    super(0x29);
    this.id = id;
  }
  start(m: Machine, address = 0x29, wire?: TwoWire): number {
    if (!this.begin(m, address, wire) || this.byte(m, TO_2591 | 0x12) !== 0x50) return 0;
    this.ready = true;
    this.set(m);
    return 1;
  }
  /** The chip sleeps between two readings. */
  power(m: Machine, on: boolean): void {
    if (!this.ready) this.start(m);
    this.write(m, TO_2591, on ? 0x93 : 0);
  }
  set(m: Machine, time = this.time, gain = this.gain): void {
    this.power(m, true);
    [this.time, this.gain] = [time & 7, gain & 0x30];
    this.write(m, TO_2591 | 1, this.time | this.gain);
    this.power(m, false);
  }
  /** Reads both eyes. `rounds` is 2 for getEvent(), which throws the first value away. */
  see(m: Machine, rounds: number, give: (all: number, infrared: number) => number): number {
    this.power(m, true);
    return after(m, 120000 * (this.time + 1) * rounds, () => {
      const [all, infrared] = [this.word(m, TO_2591 | 0x14), this.word(m, TO_2591 | 0x16)];
      this.power(m, false);
      return give(all, infrared);
    });
  }
  /** -1: too bright for this gain. */
  lux(all: number, infrared: number): number {
    if (all === 65535 || infrared === 65535) return -1;
    return ((all - infrared) * (1 - infrared / all) * 408) / ((this.time + 1) * 100 * (GAIN_2591[this.gain] ?? 1));
  }
  alarm(m: Machine, low: number, high: number, persist: number): void {
    this.power(m, true);
    this.write(m, TO_2591 | 0x0c, persist);
    this.put(m, TO_2591 | 4, low);
    this.put(m, TO_2591 | 6, high);
    this.power(m, false);
  }
  clear(m: Machine): void {
    this.power(m, true);
    this.write(m, 0xe7);
    this.power(m, false);
  }
  status(m: Machine): number {
    this.power(m, true);
    const status = this.byte(m, TO_2591 | 0x13);
    this.power(m, false);
    return status;
  }
}

export const TSL2591: Library = {
  code: `typedef enum { TSL2591_INTEGRATIONTIME_100MS = 0x00, TSL2591_INTEGRATIONTIME_200MS = 0x01, TSL2591_INTEGRATIONTIME_300MS = 0x02, TSL2591_INTEGRATIONTIME_400MS = 0x03, TSL2591_INTEGRATIONTIME_500MS = 0x04, TSL2591_INTEGRATIONTIME_600MS = 0x05 } tsl2591IntegrationTime_t;
typedef enum { TSL2591_GAIN_LOW = 0x00, TSL2591_GAIN_MED = 0x10, TSL2591_GAIN_HIGH = 0x20, TSL2591_GAIN_MAX = 0x30 } tsl2591Gain_t;
${enumOf('tsl2591Persist_t', 'TSL2591_PERSIST_EVERY TSL2591_PERSIST_ANY TSL2591_PERSIST_2 TSL2591_PERSIST_3 TSL2591_PERSIST_5 TSL2591_PERSIST_10 TSL2591_PERSIST_15 TSL2591_PERSIST_20 TSL2591_PERSIST_25 TSL2591_PERSIST_30 TSL2591_PERSIST_35 TSL2591_PERSIST_40 TSL2591_PERSIST_45 TSL2591_PERSIST_50 TSL2591_PERSIST_55 TSL2591_PERSIST_60')}`,
  constants: { TSL2591_VISIBLE: 2, TSL2591_INFRARED: 1, TSL2591_FULLSPECTRUM: 0, TSL2591_ADDR: 0x29 },
  classes: {
    Adafruit_TSL2591: {
      make: { '(int32_t sensorID = -1)': (_m: Machine, id: number) => new Big(id) },
      methods: {
        'bool begin(uint8_t addr = 0x29)': (m: Machine, d: Big, address: number) => d.start(m, address),
        'bool begin(TwoWire* theWire, uint8_t addr = 0x29)': (m: Machine, d: Big, wire: unknown, address: number) => d.start(m, address, wireOf(wire)),
        'void enable()': (m: Machine, d: Big) => d.power(m, true),
        'void disable()': (m: Machine, d: Big) => d.power(m, false),
        'float calculateLux(uint16_t ch0, uint16_t ch1)': (_m: Machine, d: Big, all: number, infrared: number) => d.lux(all, infrared),
        'void setGain(tsl2591Gain_t gain)': (m: Machine, d: Big, gain: number) => d.set(m, undefined, gain),
        'void setTiming(tsl2591IntegrationTime_t integration)': (m: Machine, d: Big, time: number) => d.set(m, time),
        'tsl2591Gain_t getGain()': (_m: Machine, d: Big) => d.gain,
        'tsl2591IntegrationTime_t getTiming()': (_m: Machine, d: Big) => d.time,
        'uint16_t getLuminosity(uint8_t channel)': (m: Machine, d: Big, channel: number) => d.see(m, 1, (all, infrared) => [all, infrared, all - infrared][channel] ?? 0),
        'uint32_t getFullLuminosity()': (m: Machine, d: Big) => d.see(m, 1, (all, infrared) => infrared * 65536 + all),
        'void clearInterrupt()': (m: Machine, d: Big) => d.clear(m),
        'void registerInterrupt(uint16_t lowerThreshold, uint16_t upperThreshold, tsl2591Persist_t persist)': (m: Machine, d: Big, low: number, high: number, persist: number) => d.alarm(m, low, high, persist),
        'void registerInterrupt(uint16_t lowerThreshold, uint16_t upperThreshold)': (m: Machine, d: Big, low: number, high: number) => d.alarm(m, low, high, 1),
        'uint8_t getStatus()': (m: Machine, d: Big) => d.status(m),
        'bool getEvent(sensors_event_t* event)': (m: Machine, d: Big, to: unknown) =>
          d.see(m, 2, (all, infrared) => {
            giveEvent(m, to, 'light', [d.lux(all, infrared)], d.id);
            return 1;
          }),
        'void getSensor(sensor_t* sensor)': (_m: Machine, d: Big, to: unknown) => put(to, new OneSensor('TSL2591', 'light', d.id, [0, 88000, 0.001], () => NaN).about),
      },
    },
  },
  needs: ['Wire.h', 'Adafruit_Sensor.h'],
};

// ---------- Adafruit_LTR390.h ----------

class Uv extends Link {
  constructor() {
    super(0x53);
  }
  start(m: Machine, wire?: TwoWire): number {
    if (!this.begin(m, 0x53, wire) || this.byte(m, 6) >> 4 !== 0xb) return 0;
    return this.fresh(m, () => {
      this.change(m, 0, 2, 2);
      return this.bits(m, 0, 1, 1);
    });
  }
  /** Sets the chip back to how it was after the power came on. */
  fresh(m: Machine, then: () => number): number {
    this.change(m, 0, 0x10, 0x10);
    return after(m, 10000, () => (this.bits(m, 0, 4, 1) ? 0 : then()));
  }
  bits(m: Machine, at: number, low: number, width: number): number {
    return (this.byte(m, at) >> low) & ((1 << width) - 1);
  }
  /** Three bytes, the low one first. */
  long(m: Machine, at: number): number {
    const [a, b, c] = this.read(m, at, 3) as [number, number, number];
    return a + 256 * b + 65536 * c;
  }
  putLong(m: Machine, at: number, value: number): void {
    this.write(m, at, value & 255, (value >> 8) & 255, (value >> 16) & 255);
  }
  alarm(m: Machine, on: number, source: number, persist: number): void {
    this.change(m, 0x19, 4, on ? 4 : 0);
    this.change(m, 0x19, 0x30, source ? 0x30 : 0x10);
    this.change(m, 0x1a, 0xf0, persist << 4);
  }
}

export const LTR390: Library = {
  code: `${enumOf('ltr390_mode_t', 'LTR390_MODE_ALS LTR390_MODE_UVS')}
${enumOf('ltr390_gain_t', 'LTR390_GAIN_1 LTR390_GAIN_3 LTR390_GAIN_6 LTR390_GAIN_9 LTR390_GAIN_18')}
${enumOf('ltr390_resolution_t', 'LTR390_RESOLUTION_20BIT LTR390_RESOLUTION_19BIT LTR390_RESOLUTION_18BIT LTR390_RESOLUTION_17BIT LTR390_RESOLUTION_16BIT LTR390_RESOLUTION_13BIT')}`,
  constants: { LTR390_I2CADDR_DEFAULT: 0x53, LTR390_MAIN_CTRL: 0, LTR390_MEAS_RATE: 4, LTR390_GAIN: 5, LTR390_PART_ID: 6, LTR390_MAIN_STATUS: 7, LTR390_ALSDATA: 0x0d, LTR390_UVSDATA: 0x10, LTR390_INT_CFG: 0x19, LTR390_INT_PST: 0x1a, LTR390_THRESH_UP: 0x21, LTR390_THRESH_LOW: 0x24 },
  classes: {
    Adafruit_LTR390: {
      make: { '()': () => new Uv() },
      methods: {
        'bool begin()': (m: Machine, d: Uv) => d.start(m),
        'bool begin(TwoWire* theWire)': (m: Machine, d: Uv, wire: unknown) => d.start(m, wireOf(wire)),
        'bool reset()': (m: Machine, d: Uv) => d.fresh(m, () => 1),
        'void enable(bool en)': (m: Machine, d: Uv, on: number) => void d.change(m, 0, 2, on ? 2 : 0),
        'bool enabled()': (m: Machine, d: Uv) => d.bits(m, 0, 1, 1),
        'void setMode(ltr390_mode_t mode)': (m: Machine, d: Uv, mode: number) => void d.change(m, 0, 8, mode ? 8 : 0),
        'ltr390_mode_t getMode()': (m: Machine, d: Uv) => d.bits(m, 0, 3, 1),
        'void setGain(ltr390_gain_t gain)': (m: Machine, d: Uv, gain: number) => void d.change(m, 5, 7, gain),
        'ltr390_gain_t getGain()': (m: Machine, d: Uv) => d.bits(m, 5, 0, 3),
        'void setResolution(ltr390_resolution_t res)': (m: Machine, d: Uv, fine: number) => void d.change(m, 4, 0x70, fine << 4),
        'ltr390_resolution_t getResolution()': (m: Machine, d: Uv) => d.bits(m, 4, 4, 3),
        'void setThresholds(uint32_t lower, uint32_t higher)': (m: Machine, d: Uv, low: number, high: number) => {
          d.putLong(m, 0x24, low);
          d.putLong(m, 0x21, high);
        },
        'void configInterrupt(bool enable, ltr390_mode_t source, uint8_t persistance = 0)': (m: Machine, d: Uv, on: number, source: number, persist: number) => d.alarm(m, on, source, persist),
        // Asking clears the mark, so a program has to read the value then.
        'bool newDataAvailable()': (m: Machine, d: Uv) => d.bits(m, 7, 3, 1),
        'uint32_t readUVS()': (m: Machine, d: Uv) => d.long(m, 0x10),
        'uint32_t readALS()': (m: Machine, d: Uv) => d.long(m, 0x0d),
      },
    },
  },
  needs: ['Wire.h'],
};

// ---------- Adafruit_AS7341.h and DFRobot_AS7341.h ----------

/** Which eye goes to which counter: first the colors F1 to F4, then F5 to F8, each with the clear and the infrared one. */
const PATHS = [
  [0x30, 1, 0, 0, 0, 0x42, 0, 0, 0x50, 0, 0, 0, 0x20, 4, 0, 0x30, 1, 0x50, 0, 6],
  [0, 0, 0, 0x40, 2, 0, 0x10, 3, 0x50, 0x10, 3, 0, 0, 0, 0x24, 0, 0, 0x50, 0, 6],
];
/** Nothing but the eye for flickering light. */
const FLICKER = [...new Array<number>(19).fill(0), 0x60];

class Colors extends LowWords {
  /** The last twelve values: F1 to F4, clear, infrared, F5 to F8, clear, infrared. */
  values: number[] = new Array<number>(12).fill(0);
  /** What the alarm was about when the program asked the last time. */
  source = 0;
  private step: 'low' | 'high' | 'done' = 'done';
  constructor() {
    super(0x39);
  }
  start(m: Machine, address: number, wire?: TwoWire): number {
    if (!this.begin(m, address, wire) || (this.byte(m, 0x92) & 0xfc) !== 0x24) return 0;
    this.change(m, 0x80, 1, 1);
    return 1;
  }
  path(m: Machine, list: readonly number[]): void {
    list.forEach((byte, i) => this.write(m, i, byte));
  }
  measure(m: Machine, on: number): number {
    return Number(this.change(m, 0x80, 2, on ? 2 : 0) === 0);
  }
  /** Joins the eyes to the counters and starts a measurement. */
  look(m: Machine, half: number): void {
    this.measure(m, 0);
    this.change(m, 0xaf, 0x18, 0x10);
    this.path(m, PATHS[half]!);
    this.change(m, 0x80, 0x10, 0x10);
    this.measure(m, 1);
  }
  ready(m: Machine): boolean {
    return !!(this.byte(m, 0xa3) & 0x40);
  }
  channel(m: Machine, n: number): number {
    return this.word(m, 0x95 + 2 * n);
  }
  /** One look at how far a reading of all colors is. True when it has just become complete. */
  further(m: Machine): boolean {
    if (this.step === 'done' || !this.ready(m)) return false;
    const first = this.step === 'low' ? 0 : 6;
    const bytes = this.read(m, 0x95, 12);
    for (let i = 0; i < 6; i++) this.values[first + i] = bytes[2 * i]! | (bytes[2 * i + 1]! << 8);
    if (first) {
      this.step = 'done';
      return true;
    }
    this.look(m, 1);
    this.step = 'high';
    return false;
  }
  begins(m: Machine): number {
    this.look(m, 0);
    this.step = 'low';
    return 1;
  }
  give(to: unknown): number {
    if (to instanceof Ref) this.values.forEach((value, i) => (to.at[to.i + i] = value));
    return 1;
  }
  all(m: Machine, to?: unknown): number {
    this.begins(m);
    // Without a chip the program would wait here for ever. It gets told by the first try.
    if (this.lost) return 0;
    return until(m, Infinity, 1000, () => (this.further(m) ? (to ? this.give(to) : 1) : undefined), 0) as number;
  }
  /** Some places can only be reached after a bit for them is set. */
  low(m: Machine, act: () => void): number {
    this.change(m, 0xa9, 0x10, 0x10);
    act();
    this.change(m, 0xa9, 0x10, 0);
    return Number(!this.lost);
  }
  steps(m: Machine): number {
    return (this.byte(m, 0x81) + 1) * (this.word(m, 0xca) + 1);
  }
  light(m: Machine, on: number): number {
    return this.low(m, () => {
      this.change(m, 0x70, 8, on ? 8 : 0);
      this.change(m, 0x74, 0x80, on ? 0x80 : 0);
    });
  }
  flicker(m: Machine, wait: number, names: readonly [number, number]): number {
    this.write(m, 0x80, 1);
    this.change(m, 0xaf, 0x18, 0x10);
    this.path(m, FLICKER);
    this.write(m, 0x80, 0x11);
    this.write(m, 0x80, 0x41);
    return after(m, wait, () => {
      const found = this.byte(m, 0xdb);
      this.change(m, 0x80, 0x40, 0);
      return ({ 44: 1, 45: names[0], 46: names[1] } as Record<number, number>)[found] ?? 0;
    });
  }
}
/** The answers of the wires turned into the yes or no of this library: 0 means that it arrived. */
const arrived = (answer: number): number => Number(answer === 0);

export const AS7341: Library = {
  code: [
    enumOf('as7341_gain_t', ['0_5', 1, 2, 4, 8, 16, 32, 64, 128, 256, 512].map((n) => `AS7341_GAIN_${n}X`).join(' ')),
    enumOf('as7341_adc_channel_t', [0, 1, 2, 3, 4, 5].map((n) => `AS7341_ADC_CHANNEL_${n}`).join(' ')),
    enumOf('as7341_color_channel_t', ['415nm_F1', '445nm_F2', '480nm_F3', '515nm_F4', 'CLEAR_0', 'NIR_0', '555nm_F5', '590nm_F6', '630nm_F7', '680nm_F8', 'CLEAR', 'NIR'].map((n) => `AS7341_CHANNEL_${n}`).join(' ')),
    enumOf('as7341_int_cycle_count_t', ['ALL', 1, 2, 3, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60].map((n) => `AS7341_INT_COUNT_${n}`).join(' ')),
    enumOf('as7341_gpio_dir_t', 'AS7341_GPIO_OUTPUT AS7341_GPIO_INPUT'),
  ].join('\n'),
  constants: { AS7341_I2CADDR_DEFAULT: 0x39, AS7341_CHIP_ID: 9, AS7341_SPECTRAL_INT_HIGH_MSK: 0x20, AS7341_SPECTRAL_INT_LOW_MSK: 0x10 },
  classes: {
    Adafruit_AS7341: {
      make: { '()': () => new Colors() },
      methods: {
        'bool begin(uint8_t i2c_addr = 0x39)': (m: Machine, d: Colors, address: number) => d.start(m, address),
        'bool begin(uint8_t i2c_addr, TwoWire* wire, int32_t sensor_id = 0)': (m: Machine, d: Colors, address: number, wire: unknown) => d.start(m, address, wireOf(wire)),
        'bool setASTEP(uint16_t astep_value)': (m: Machine, d: Colors, n: number) => Number(d.put(m, 0xca, n)),
        'bool setATIME(uint8_t atime_value)': (m: Machine, d: Colors, n: number) => arrived(d.write(m, 0x81, n)),
        'bool setGain(as7341_gain_t gain_value)': (m: Machine, d: Colors, n: number) => arrived(d.write(m, 0xaa, n)),
        'uint16_t getASTEP()': (m: Machine, d: Colors) => d.word(m, 0xca),
        'uint8_t getATIME()': (m: Machine, d: Colors) => d.byte(m, 0x81),
        'as7341_gain_t getGain()': (m: Machine, d: Colors) => d.byte(m, 0xaa),
        'long getTINT()': (m: Machine, d: Colors) => Math.floor((d.steps(m) * 2.78) / 1000),
        'float toBasicCounts(uint16_t raw)': (m: Machine, d: Colors, raw: number) => raw / (2 ** (d.byte(m, 0xaa) - 1) * d.steps(m) * 0.00278),
        'bool readAllChannels()': (m: Machine, d: Colors) => d.all(m),
        'bool readAllChannels(uint16_t* readings_buffer)': (m: Machine, d: Colors, to: unknown) => d.all(m, to),
        'void delayForData(int waitTime = 0)': (m: Machine, d: Colors, ms: number) => (ms < 0 ? 0 : until(m, ms ? ms * 1000 : Infinity, 1000, () => (d.ready(m) ? 1 : undefined), 0)),
        'uint16_t readChannel(as7341_adc_channel_t channel)': (m: Machine, d: Colors, n: number) => d.channel(m, n),
        'uint16_t getChannel(as7341_color_channel_t channel)': (_m: Machine, d: Colors, n: number) => d.values[n] ?? 0,
        'bool startReading()': (m: Machine, d: Colors) => d.begins(m),
        'bool checkReadingProgress()': (m: Machine, d: Colors) => Number(d.further(m)),
        'bool getAllChannels(uint16_t* readings_buffer)': (_m: Machine, d: Colors, to: unknown) => d.give(to),
        'uint16_t detectFlickerHz()': (m: Machine, d: Colors) => d.flicker(m, 500_000, [100, 120]),
        'void setup_F1F4_Clear_NIR()': (m: Machine, d: Colors) => d.path(m, PATHS[0]!),
        'void setup_F5F8_Clear_NIR()': (m: Machine, d: Colors) => d.path(m, PATHS[1]!),
        'void powerEnable(bool enable_power)': (m: Machine, d: Colors, on: number) => void d.change(m, 0x80, 1, on ? 1 : 0),
        'void disableAll()': (m: Machine, d: Colors) => void d.write(m, 0x80, 0),
        'bool enableSpectralMeasurement(bool enable_measurement)': (m: Machine, d: Colors, on: number) => d.measure(m, on),
        'bool setHighThreshold(uint16_t high_threshold)': (m: Machine, d: Colors, n: number) => Number(d.put(m, 0x86, n)),
        'bool setLowThreshold(uint16_t low_threshold)': (m: Machine, d: Colors, n: number) => Number(d.put(m, 0x84, n)),
        'uint16_t getHighThreshold()': (m: Machine, d: Colors) => d.word(m, 0x86),
        'uint16_t getLowThreshold()': (m: Machine, d: Colors) => d.word(m, 0x84),
        'bool enableSpectralInterrupt(bool enable_int)': (m: Machine, d: Colors, on: number) => arrived(d.change(m, 0xf9, 8, on ? 8 : 0)),
        'bool enableSystemInterrupt(bool enable_int)': (m: Machine, d: Colors, on: number) => arrived(d.change(m, 0xf9, 1, on ? 1 : 0)),
        'bool setAPERS(as7341_int_cycle_count_t cycle_count)': (m: Machine, d: Colors, n: number) => arrived(d.change(m, 0xbd, 15, n)),
        'bool setSpectralThresholdChannel(as7341_adc_channel_t channel)': (m: Machine, d: Colors, n: number) => (n > 4 ? 0 : arrived(d.change(m, 0xb5, 7, n))),
        'uint8_t getInterruptStatus()': (m: Machine, d: Colors) => d.byte(m, 0x93),
        'bool clearInterruptStatus()': (m: Machine, d: Colors) => arrived(d.write(m, 0x93, 0xff)),
        'bool spectralInterruptTriggered()': (m: Machine, d: Colors) => Number(!!(d.byte(m, 0x93) & 8)),
        'uint8_t spectralInterruptSource()': (m: Machine, d: Colors) => (d.source = d.byte(m, 0xa4)),
        'bool spectralLowTriggered()': (_m: Machine, d: Colors) => Number(!!(d.source & 0x10)),
        'bool spectralHighTriggered()': (_m: Machine, d: Colors) => Number(!!(d.source & 0x20)),
        'bool enableLED(bool enable_led)': (m: Machine, d: Colors, on: number) => d.light(m, on),
        'bool setLEDCurrent(uint16_t led_current_ma)': (m: Machine, d: Colors, ma: number) => (ma > 258 ? 0 : d.low(m, () => void d.change(m, 0x74, 0x7f, (Math.max(4, ma) - 4) >> 1))),
        'uint16_t getLEDCurrent()': (m: Machine, d: Colors) => {
          let ma = 0;
          d.low(m, () => (ma = (d.byte(m, 0x74) & 0x7f) * 2 + 4));
          return ma;
        },
        'bool getIsDataReady()': (m: Machine, d: Colors) => Number(d.ready(m)),
        'bool setBank(bool low)': (m: Machine, d: Colors, low: number) => arrived(d.change(m, 0xa9, 0x10, low ? 0x10 : 0)),
      },
    },
  },
  needs: ['Wire.h'],
};

/** Six values with a pause of 50 ms after each of them, as this library reads them. */
const six = (m: Machine, d: Colors): unknown => after(m, 300_000, () => [0, 1, 2, 3, 4, 5].map((n) => d.channel(m, n)) as never);
const DF_CHOICES = { eSpm: 0, eSyns: 1, eSynd: 3, eF1F4ClearNIR: 0, eF5F8ClearNIR: 1 };

export const DFROBOT_AS7341: Library = {
  code: ['One 1 2 3 4', 'Two 5 6 7 8'].map((line) => {
    const [name, ...colors] = line.split(' ');
    return `typedef struct { ${colors.map((n) => `uint16_t ADF${n};`).join(' ')} uint16_t ADCLEAR; uint16_t ADNIR; } sMode${name}Data_t;`;
  }).join('\n'),
  constants: { ERR_OK: 0, ERR_DATA_BUS: -1, ERR_IC_VERSION: -2, ...Object.fromEntries(Object.entries(DF_CHOICES).map(([name, value]) => [`DFRobot_AS7341::${name}`, value])) },
  classes: {
    DFRobot_AS7341: {
      make: { '()': () => new Colors(), '(TwoWire* pWire)': (_m: Machine, wire: unknown) => {
        const colors = new Colors();
        const wires = wireOf(wire);
        if (wires) colors.use(wires);
        return colors;
      } },
      // A program may also write them behind its object: `as7341.eF1F4ClearNIR`.
      fields: Object.fromEntries(Object.entries(DF_CHOICES).map(([name, value]) => [`int ${name}`, () => value])),
      methods: {
        // The other two modes wait for a signal at a pin that the board does not bring out.
        'int begin(int mode = 0)': (m: Machine, d: Colors) => (d.start(m, 0x39) ? 0 : -1),
        'uint8_t readID()': (m: Machine, d: Colors) => d.byte(m, 0x92),
        'void setAtime(uint8_t value)': (m: Machine, d: Colors, n: number) => void d.write(m, 0x81, n),
        'void setAstep(uint16_t value)': (m: Machine, d: Colors, n: number) => void d.put(m, 0xca, n),
        'void setAGAIN(uint8_t value)': (m: Machine, d: Colors, n: number) => void d.write(m, 0xaa, Math.min(10, n)),
        'void setWtime(uint8_t value)': (m: Machine, d: Colors, n: number) => void d.write(m, 0x83, n),
        'void startMeasure(int mode)': (m: Machine, d: Colors, half: number) => {
          d.look(m, half ? 1 : 0);
          return d.lost ? 0 : until(m, Infinity, 1000, () => (d.ready(m) ? 1 : undefined), 0);
        },
        'sModeOneData_t readSpectralDataOne()': (m: Machine, d: Colors) => six(m, d),
        'sModeTwoData_t readSpectralDataTwo()': (m: Machine, d: Colors) => six(m, d),
        'uint8_t readFlickerData()': (m: Machine, d: Colors) => d.flicker(m, 600_000, [50, 60]),
        'bool measureComplete()': (m: Machine, d: Colors) => Number(d.ready(m)),
        'void enableSpectralMeasure(bool on)': (m: Machine, d: Colors, on: number) => void d.measure(m, on),
        'void enableLed(bool on)': (m: Machine, d: Colors, on: number) => void d.light(m, on),
        'void controlLed(uint8_t current)': (m: Machine, d: Colors, n: number) => void d.low(m, () => void d.write(m, 0x74, 0x80 | (Math.min(20, Math.max(1, n)) - 1))),
      },
    },
  },
  needs: ['Wire.h'],
};
