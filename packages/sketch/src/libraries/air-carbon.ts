import { after } from '../core.ts';
import { checkByte, packed, unpacked } from '../devices/air-words.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { Chip, steps } from './air-link.ts';
import { put } from './measure-link.ts';
import type { TwoWire } from './wire.ts';

const f = Math.fround;
const warmOf = (w: number): number => f((175 * w) / 65535 - 45);
const wetOf = (w: number): number => f((100 * w) / 65535);
const shiftOf = (w: number): number => f((175 * w) / 65535);
const ofShift = (celsius: number): number => Math.max(0, Math.min(65535, Math.round((celsius * 65535) / 175)));

/** Numbers of errors as the core library of Sensirion counts them: what failed in the upper byte, why in the lower one. */
const NOBODY = 0x010c;
const REFUSED = 0x010d;
const TOO_FEW = 0x020f;
const WRONG_CHECK = 0x020b;
const WHY: Record<number, string> = { 0: 'No error', [NOBODY]: 'Nobody answered at this address (NACK)', [REFUSED]: 'The chip refused the data (NACK)', [TOO_FEW]: 'Not enough data came back', [WRONG_CHECK]: 'The check byte is wrong' };

/** Writes a text into a list of characters of the program. */
export const spell = (to: unknown, text: string, room = text.length + 1): void => {
  if (!(to instanceof Ref)) return;
  const kept = text.slice(0, Math.max(0, room - 1));
  for (let i = 0; i <= kept.length; i++) to.at[to.i + i] = i < kept.length ? kept.charCodeAt(i) : 0;
};

/** What every library of Sensirion brings along. The words for the errors are our own. */
export const SENSIRION_CORE: Library = {
  functions: { 'void errorToString(uint16_t error, char* errorMessage, size_t errorMessageSize)': (_m: Machine, error: number, to: unknown, room: number) => spell(to, WHY[error] ?? 'Unknown error', room) },
  needs: ['Wire.h'],
};

/** The SCD40 or SCD41 as all three libraries reach it. */
class Scd extends Chip {
  constructor() {
    super('SCD4x', 0x62);
  }
  /** Sends a command with its numbers. The value is the number of the error. */
  tell(m: Machine, code: number, ...words: number[]): number {
    const sent = this.send(m, code >> 8, code & 255, ...packed(words));
    return sent === 0 ? 0 : sent === 3 ? REFUSED : NOBODY;
  }
  /** The same with the time that the chip needs for it. */
  wait(m: Machine, ms: number, code: number, ...words: number[]): number {
    const error = this.tell(m, code, ...words);
    return after(m, ms * 1000, () => error);
  }
  /** Asks for numbers. `then` makes the value of the function out of them; an error is its number. */
  get(m: Machine, ms: number, count: number, code: number, then: (words: number[]) => void, ...sent: number[]): number {
    const error = this.tell(m, code, ...sent);
    if (error) return error;
    return after(m, ms * 1000, () => this.fetch(m, count, then));
  }
  fetch(m: Machine, count: number, then: (words: number[]) => void): number {
    const bytes = this.ask(m, count * 3);
    if (bytes.length < count * 3) return TOO_FEW;
    const words = unpacked(bytes, count);
    if (!words) return WRONG_CHECK;
    then(words);
    return 0;
  }
}

type On = (m: Machine, d: Scd, ...values: never[]) => unknown;
const tell = (ms: number, code: number): On => (m, d) => d.wait(m, ms, code);
const set = (code: number): On => (m, d, value: number) => d.wait(m, 1, code, value & 0xffff);
const ask = (code: number, back?: (w: number) => number, ms = 1): On => (m, d, to: unknown) => d.get(m, ms, 1, code, ([w]) => put(to, back ? back(w!) : w!));
const three = (convert: boolean): On => (m, d, gas: unknown, warm: unknown, wet: unknown) =>
  d.get(m, 1, 3, 0xec05, ([a, b, c]) => {
    put(gas, a);
    put(warm, convert ? warmOf(b!) : b);
    put(wet, convert ? wetOf(c!) : c);
  });
const correct: On = (m, d, target: number, to: unknown) => d.get(m, 400, 1, 0x362f, ([w]) => put(to, w), target);

/** Functions that both libraries of Sensirion call the same. `T`: the type of their error. */
const shared = (T: string): Functions => ({
  [`${T} startPeriodicMeasurement()`]: tell(1, 0x21b1),
  [`${T} stopPeriodicMeasurement()`]: tell(500, 0x3f86),
  [`${T} readMeasurement(uint16_t& co2, float& temperature, float& humidity)`]: three(true),
  [`${T} setTemperatureOffset(float offset)`]: ((m, d, celsius: number) => d.wait(m, 1, 0x241d, ofShift(celsius))) as On,
  [`${T} getTemperatureOffset(float& offset)`]: ask(0x2318, shiftOf),
  [`${T} setSensorAltitude(uint16_t metres)`]: set(0x2427),
  [`${T} getSensorAltitude(uint16_t& metres)`]: ask(0x2322),
  [`${T} performForcedRecalibration(uint16_t target, uint16_t& correction)`]: correct,
  [`${T} setAutomaticSelfCalibrationInitialPeriod(uint16_t hours)`]: set(0x2445),
  [`${T} getAutomaticSelfCalibrationInitialPeriod(uint16_t& hours)`]: ask(0x2340),
  [`${T} setAutomaticSelfCalibrationStandardPeriod(uint16_t hours)`]: set(0x244e),
  [`${T} getAutomaticSelfCalibrationStandardPeriod(uint16_t& hours)`]: ask(0x234b),
  [`${T} startLowPowerPeriodicMeasurement()`]: tell(1, 0x21ac),
  [`${T} persistSettings()`]: tell(800, 0x3615),
  [`${T} performSelfTest(uint16_t& status)`]: ask(0x3639, undefined, 10_000),
  [`${T} performFactoryReset()`]: tell(1200, 0x3632),
  [`${T} reinit()`]: tell(30, 0x3646),
  [`${T} measureSingleShot()`]: tell(5000, 0x219d),
  [`${T} measureSingleShotRhtOnly()`]: tell(50, 0x2196),
  [`${T} powerDown()`]: tell(1, 0x36e0),
  // The chip wakes without an answer, so the refusal is no error.
  [`${T} wakeUp()`]: ((m, d) => (d.tell(m, 0x36f6), after(m, 30_000, () => 0))) as On,
});

const SCD4X: Library = {
  code: 'enum SCD4xSensorVariant { SCD4X_SENSOR_VARIANT_UNKNOWN = 0, SCD4X_SENSOR_VARIANT_MASK = 0xF000, SCD4X_SENSOR_VARIANT_SCD40 = 0x0000, SCD4X_SENSOR_VARIANT_SCD41 = 0x1000, SCD4X_SENSOR_VARIANT_SCD42 = 0x2000, SCD4X_SENSOR_VARIANT_SCD43 = 0x5000 };',
  classes: {
    SensirionI2cScd4x: {
      make: { '()': () => new Scd() },
      methods: {
        'void begin(TwoWire i2cBus, uint8_t i2cAddress)': (m: Machine, d: Scd, wire: TwoWire, address: number) => void d.open(m, address, wire),
        ...shared('int16_t'),
        'int16_t getDataReadyStatus(bool& ready)': ask(0xe4b8, (w) => Number((w & 0x7ff) !== 0)),
        'int16_t getDataReadyStatusRaw(uint16_t& status)': ask(0xe4b8),
        'int16_t readMeasurementRaw(uint16_t& co2, uint16_t& temperature, uint16_t& humidity)': three(false),
        'int16_t setTemperatureOffsetRaw(uint16_t offset)': set(0x241d),
        'int16_t getTemperatureOffsetRaw(uint16_t& offset)': ask(0x2318),
        'int16_t setAmbientPressure(uint32_t pascals)': (m: Machine, d: Scd, pascals: number) => d.wait(m, 1, 0xe000, Math.floor(pascals / 100) & 0xffff),
        'int16_t getAmbientPressure(uint32_t& pascals)': ask(0xe000, (w) => w * 100),
        'int16_t setAmbientPressureRaw(uint16_t pressure)': set(0xe000),
        'int16_t getAmbientPressureRaw(uint16_t& pressure)': ask(0xe000),
        'int16_t setAutomaticSelfCalibrationEnabled(uint16_t enabled)': set(0x2416),
        'int16_t getAutomaticSelfCalibrationEnabled(uint16_t& enabled)': ask(0x2313),
        'int16_t setAutomaticSelfCalibrationTarget(uint16_t ppm)': set(0x243a),
        'int16_t getAutomaticSelfCalibrationTarget(uint16_t& ppm)': ask(0x233f),
        'int16_t getSerialNumber(uint64_t& number)': (m: Machine, d: Scd, to: unknown) => d.get(m, 1, 3, 0x3682, ([a, b, c]) => put(to, (a! * 65536 + b!) * 65536 + c!)),
        'int16_t getSensorVariantRaw(uint16_t& variant)': ask(0x202f),
        'int16_t getSensorVariant(SCD4xSensorVariant& variant)': ask(0x202f, (w) => w & 0xf000),
        'int16_t measureAndReadSingleShot(uint16_t& co2, float& temperature, float& humidity)': (m: Machine, d: Scd, gas: unknown, warm: unknown, wet: unknown) => {
          const error = d.tell(m, 0x219d);
          if (error) return error;
          return steps(m, [5e6, () => void d.tell(m, 0xec05)], [1000, () => d.fetch(m, 3, ([a, b, c]) => (put(gas, a), put(warm, warmOf(b!)), put(wet, wetOf(c!))))]);
        },
      },
    },
  },
  constants: { SCD40_I2C_ADDR_62: 0x62, SCD41_I2C_ADDR_62: 0x62, SCD43_I2C_ADDR_62: 0x62 },
  needs: ['Wire.h', 'SensirionCore.h'],
};

const OLDER: Library = {
  classes: {
    SensirionI2CScd4x: {
      make: { '()': () => new Scd() },
      methods: {
        'void begin(TwoWire i2cBus)': (m: Machine, d: Scd, wire: TwoWire) => void d.open(m, 0x62, wire),
        ...shared('uint16_t'),
        'uint16_t getDataReadyFlag(bool& ready)': ask(0xe4b8, (w) => Number((w & 0x7ff) !== 0)),
        'uint16_t readMeasurementTicks(uint16_t& co2, uint16_t& temperature, uint16_t& humidity)': three(false),
        'uint16_t setTemperatureOffsetTicks(uint16_t offset)': set(0x241d),
        'uint16_t getTemperatureOffsetTicks(uint16_t& offset)': ask(0x2318),
        'uint16_t setAmbientPressure(uint16_t hectopascals)': set(0xe000),
        'uint16_t setAutomaticSelfCalibration(uint16_t enabled)': set(0x2416),
        'uint16_t getAutomaticSelfCalibration(uint16_t& enabled)': ask(0x2313),
        'uint16_t getSerialNumber(uint16_t& serial0, uint16_t& serial1, uint16_t& serial2)': (m: Machine, d: Scd, ...to: unknown[]) => d.get(m, 1, 3, 0x3682, (words) => words.forEach((w, i) => put(to[i], w))),
      },
    },
  },
  needs: ['Wire.h', 'SensirionCore.h'],
};

/** The chip in the library of SparkFun, which keeps the last values. */
class SparkScd extends Scd {
  kind: number;
  private values = [0, 0, 0];
  private told = [true, true, true];
  private running = false;
  constructor(kind = 0) {
    super();
    this.kind = kind;
  }
  start(m: Machine, wire: TwoWire | undefined, measure = 1, correct = 1, skip = 0, look = 1): number {
    this.open(m, 0x62, wire);
    let good = true;
    return steps(
      m,
      [0, () => void (skip || (good = this.tell(m, 0x3f86) === 0))],
      [skip ? 0 : 500_000, () => void (good &&= this.tell(m, 0x3682) === 0)],
      [1000, () => void (good &&= this.fetch(m, 3, () => {}) === 0)],
      [0, () => void (look && this.tell(m, 0x202f))],
      [1000, () => void (look && this.fetch(m, 1, ([w]) => (this.kind = (w! >> 12) & 1)))],
      [0, () => void (good &&= this.tell(m, 0x2416, correct ? 1 : 0) === 0)],
      [1000, () => (good && measure ? this.run(m, 0x21b1) : Number(good))],
    );
  }
  run(m: Machine, code: number): number {
    if (this.running) return 1;
    this.running = this.tell(m, code) === 0;
    return Number(this.running);
  }
  stop(m: Machine, ms: number, wire?: TwoWire): number {
    if (!this.begun) this.open(m, 0x62, wire);
    const good = this.tell(m, 0x3f86) === 0;
    if (good) this.running = false;
    return after(m, ms * 1000, () => Number(good));
  }
  /** Whether something new is there. */
  ready(m: Machine, then: (yes: boolean) => unknown): number {
    if (this.tell(m, 0xe4b8)) return then(false) as number;
    let yes = false;
    return after(m, 1000, () => (this.fetch(m, 1, ([w]) => (yes = (w! & 0x7ff) !== 0)), then(yes)));
  }
  look(m: Machine): number {
    if (this.tell(m, 0xe4b8)) return 0;
    let yes = false;
    return steps(
      m,
      [1000, () => (this.fetch(m, 1, ([w]) => (yes = (w! & 0x7ff) !== 0)), yes ? undefined : 0)],
      [0, () => (this.tell(m, 0xec05) ? 0 : undefined)],
      [1000, () => {
        const good = this.fetch(m, 3, ([a, b, c]) => {
          this.values = [a!, warmOf(b!), wetOf(c!)];
          this.told = [false, false, false];
        });
        return Number(good === 0);
      }],
    );
  }
  /** One of the values. A program that asks for the same one twice gets a new measurement if there is one. */
  value(m: Machine, i: number): number {
    if (this.told[i]) {
      this.look(m);
      const { wait } = m;
      const test = wait?.test;
      if (wait && test) {
        // The value goes to the program as soon as the look is over, whether something new came or not.
        wait.test = () => (test() === undefined ? undefined : ((this.told[i] = true), this.values[i]!));
        return 0;
      }
    }
    this.told[i] = true;
    return this.values[i]!;
  }
  good(m: Machine, ms: number, code: number, ...words: number[]): number {
    const error = this.tell(m, code, ...words);
    return after(m, ms * 1000, () => Number(!error));
  }
  one(m: Machine, code: number, then: (w: number | undefined) => unknown, ms = 1, ...sent: number[]): number {
    if (this.tell(m, code, ...sent)) return then(undefined) as number;
    let got: number | undefined;
    return after(m, ms * 1000, () => (this.fetch(m, 1, ([w]) => (got = w)), then(got)));
  }
}

const begin = (m: Machine, d: SparkScd, wire?: TwoWire, ...how: number[]): number => d.start(m, wire, ...how);
/** A setting that is given back as the value, or written to a pointer with "worked" as the value. */
const both = (name: string, type: string, code: number, back: (w: number) => number): Functions => ({
  [`${type} ${name}()`]: (m: Machine, d: SparkScd) => d.one(m, code, (w) => (w === undefined ? 0 : back(w))),
  [`bool ${name}(${type}* to)`]: (m: Machine, d: SparkScd, to: unknown) => d.one(m, code, (w) => (w === undefined ? 0 : (put(to, back(w)), 1))),
});

const SPARKFUN: Library = {
  code: 'typedef enum { SCD4x_SENSOR_SCD40 = 0, SCD4x_SENSOR_SCD41, SCD4x_SENSOR_INVALID } scd4x_sensor_type_e;',
  classes: {
    SCD4x: {
      make: { '(int sensorType = 0)': (_m: Machine, kind: number) => new SparkScd(kind) },
      methods: {
        'bool begin()': (m: Machine, d: SparkScd) => begin(m, d),
        'bool begin(bool measBegin, bool autoCalibrate = true, bool skipStopPeriodicMeasurements = false, bool pollAndSetDeviceType = true)': (m: Machine, d: SparkScd, ...how: number[]) => begin(m, d, undefined, ...how),
        'bool begin(TwoWire wirePort, bool measBegin = true, bool autoCalibrate = true, bool skipStopPeriodicMeasurements = false, bool pollAndSetDeviceType = true)': begin,
        'bool startPeriodicMeasurement()': (m: Machine, d: SparkScd) => d.run(m, 0x21b1),
        'bool startLowPowerPeriodicMeasurement()': (m: Machine, d: SparkScd) => d.run(m, 0x21ac),
        'bool stopPeriodicMeasurement(uint16_t delayMillis = 500)': (m: Machine, d: SparkScd, ms: number) => d.stop(m, ms),
        'bool stopPeriodicMeasurement(uint16_t delayMillis, TwoWire wirePort)': (m: Machine, d: SparkScd, ms: number, wire: TwoWire) => d.stop(m, ms, wire),
        'bool readMeasurement()': (m: Machine, d: SparkScd) => d.look(m),
        'bool getDataReadyStatus()': (m: Machine, d: SparkScd) => d.ready(m, Number),
        'uint16_t getCO2()': (m: Machine, d: SparkScd) => d.value(m, 0),
        'float getTemperature()': (m: Machine, d: SparkScd) => d.value(m, 1),
        'float getHumidity()': (m: Machine, d: SparkScd) => d.value(m, 2),
        'bool setTemperatureOffset(float offset, uint16_t delayMillis = 1)': (m: Machine, d: SparkScd, celsius: number, ms: number) => d.good(m, ms, 0x241d, ofShift(celsius)),
        ...both('getTemperatureOffset', 'float', 0x2318, shiftOf),
        'bool setSensorAltitude(uint16_t altitude, uint16_t delayMillis = 1)': (m: Machine, d: SparkScd, metres: number, ms: number) => d.good(m, ms, 0x2427, metres),
        ...both('getSensorAltitude', 'uint16_t', 0x2322, (w) => w),
        'bool setAmbientPressure(float pressure, uint16_t delayMillis = 1)': (m: Machine, d: SparkScd, pascals: number, ms: number) => d.good(m, ms, 0xe000, Math.floor(pascals / 100) & 0xffff),
        'float performForcedRecalibration(uint16_t concentration)': (m: Machine, d: SparkScd, target: number) => d.one(m, 0x362f, (w) => (w === undefined || w === 0xffff ? 0 : w - 0x8000), 400, target),
        'bool performForcedRecalibration(uint16_t concentration, float* correction)': (m: Machine, d: SparkScd, target: number, to: unknown) => d.one(m, 0x362f, (w) => (w === undefined || w === 0xffff ? 0 : (put(to, w - 0x8000), 1)), 400, target),
        'bool setAutomaticSelfCalibrationEnabled(bool enabled = true, uint16_t delayMillis = 1)': (m: Machine, d: SparkScd, on: number, ms: number) => d.good(m, ms, 0x2416, on ? 1 : 0),
        'bool getAutomaticSelfCalibrationEnabled()': (m: Machine, d: SparkScd) => d.one(m, 0x2313, (w) => Number(w === 1)),
        'bool persistSettings(uint16_t delayMillis = 800)': (m: Machine, d: SparkScd, ms: number) => d.good(m, ms, 0x3615),
        'bool getSerialNumber(char* serialNumber)': (m: Machine, d: SparkScd, to: unknown) => {
          if (d.tell(m, 0x3682)) return 0;
          return after(m, 1000, () => Number(d.fetch(m, 3, (words) => spell(to, words.map((w) => w.toString(16).toUpperCase().padStart(4, '0')).join(''))) === 0));
        },
        'bool performSelfTest()': (m: Machine, d: SparkScd) => d.one(m, 0x3639, (w) => Number(w === 0), 10_000),
        'bool performFactoryReset(uint16_t delayMillis = 1200)': (m: Machine, d: SparkScd, ms: number) => d.good(m, ms, 0x3632),
        'bool reInit(uint16_t delayMillis = 20)': (m: Machine, d: SparkScd, ms: number) => d.good(m, ms, 0x3646),
        'bool measureSingleShot()': (m: Machine, d: SparkScd) => Number(!d.tell(m, 0x219d)),
        'bool measureSingleShotRHTOnly()': (m: Machine, d: SparkScd) => Number(!d.tell(m, 0x2196)),
        'int getSensorType()': (_m: Machine, d: SparkScd) => d.kind,
        'void setSensorType(int sensorType)': (_m: Machine, d: SparkScd, kind: number) => void (d.kind = kind),
        'uint8_t computeCRC8(uint8_t* data, uint8_t len)': (_m: Machine, _d: SparkScd, from: unknown, count: number) => (from instanceof Ref ? checkByte(from.at.slice(from.i, from.i + count) as number[]) : 0),
      },
    },
  },
  constants: { SCD4x_ADDRESS: 0x62 },
  needs: ['Wire.h'],
};

export const CARBON_LIBRARIES: Record<string, Library> = {
  'SensirionCore.h': SENSIRION_CORE,
  'SensirionI2cScd4x.h': SCD4X,
  'SensirionI2CScd4x.h': OLDER,
  'SparkFun_SCD4x_Arduino_Library.h': SPARKFUN,
};
