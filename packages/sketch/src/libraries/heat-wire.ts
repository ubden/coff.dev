import { after } from '../core.ts';
import type { LibClass, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { giveEvent, OneSensor } from './climate-sensor.ts';
import { enumOf, Link, pairOf, put, signedOf, until } from './measure-link.ts';
import type { TwoWire } from './wire.ts';

export const fahrenheit = (celsius: number): number => celsius * 1.8 + 32;
const fromFahrenheit = (value: number): number => (value - 32) / 1.8;
/** The object behind a pointer such as `&Wire1`. Undefined for a pointer to nothing. */
export const wireOf = (pointer: unknown): TwoWire | undefined => ((pointer instanceof Ref ? pointer.at[pointer.i] : pointer) as TwoWire) || undefined;

/** `begin` of the SparkFun libraries. They leave the wires alone: a program without Wire.begin(); does not find its chip. */
export function join(chip: Link, m: Machine, address: number, wire?: TwoWire): boolean {
  if (wire) chip.use(wire);
  chip.address = address;
  chip.begun = true;
  return chip.here(m);
}

/** The way to a thermometer whose places have 16 bits. */
export class Words extends Link {
  word(m: Machine, at: number): number {
    return pairOf(this.read(m, at, 2));
  }
  signed(m: Machine, at: number): number {
    return signedOf(this.read(m, at, 2));
  }
  put(m: Machine, at: number, value: number): boolean {
    return this.write(m, at, (value >> 8) & 255, value & 255) === 0;
  }
  bits(m: Machine, at: number, mask: number, bits: number): boolean {
    return this.put(m, at, (this.word(m, at) & ~mask) | (bits & mask));
  }
}

// ---------- Temperature_LM75_Derived.h ----------

/** One of the chips of this library. It has no begin(): the program starts the wires itself. */
class Derived extends Words {
  /** Only these bits of a temperature count. */
  private readonly mask: number;
  /** How many of the 16 bits stand behind the point. */
  private behind = 8;
  constructor(bits: number, address: number, wire?: TwoWire) {
    super(address, 'begin', 255, wire);
    this.begun = true;
    this.mask = (0xffff << (16 - bits)) & 0xffff;
  }
  celsius(m: Machine, at: number): number {
    return (((this.word(m, at) & this.mask) << 16) >> 16) / 2 ** this.behind;
  }
  limit(m: Machine, at: number, celsius: number): void {
    this.put(m, at, Math.trunc(celsius * 2 ** this.behind) & this.mask);
  }
  set(m: Machine, bit: number, on: boolean): void {
    this.change(m, 1, 1 << bit, on ? 255 : 0);
  }
  /** With 13 bits the point moves by one place. */
  extended(m: Machine, on: boolean): void {
    this.bits(m, 1, 16, on ? 16 : 0);
    this.behind = on ? 7 : 8;
  }
}

const derived = (bits: number, more: LibClass['methods'] = {}): LibClass => ({
  make: {
    '()': () => new Derived(bits, 0x48),
    '(uint8_t address)': (_m: Machine, address: number) => new Derived(bits, address),
    '(TwoWire* bus)': (_m: Machine, wire: unknown) => new Derived(bits, 0x48, wireOf(wire)),
    '(TwoWire* bus, uint8_t address)': (_m: Machine, wire: unknown, address: number) => new Derived(bits, address, wireOf(wire)),
  },
  methods: {
    'float readTemperatureC()': (m: Machine, d: Derived) => d.celsius(m, 0),
    'float readTemperatureF()': (m: Machine, d: Derived) => fahrenheit(d.celsius(m, 0)),
    'float readTemperatureLowC()': (m: Machine, d: Derived) => d.celsius(m, 2),
    'float readTemperatureLowF()': (m: Machine, d: Derived) => fahrenheit(d.celsius(m, 2)),
    'float readTemperatureHighC()': (m: Machine, d: Derived) => d.celsius(m, 3),
    'float readTemperatureHighF()': (m: Machine, d: Derived) => fahrenheit(d.celsius(m, 3)),
    'void setTemperatureLowC(float value)': (m: Machine, d: Derived, value: number) => d.limit(m, 2, value),
    'void setTemperatureLowF(float value)': (m: Machine, d: Derived, value: number) => d.limit(m, 2, fromFahrenheit(value)),
    'void setTemperatureHighC(float value)': (m: Machine, d: Derived, value: number) => d.limit(m, 3, value),
    'void setTemperatureHighF(float value)': (m: Machine, d: Derived, value: number) => d.limit(m, 3, fromFahrenheit(value)),
    'void setFaultQueueLength(uint8_t faults)': (m: Machine, d: Derived, faults: number) => void d.change(m, 1, 24, faults << 3),
    'void setAlertActiveLow()': (m: Machine, d: Derived) => d.set(m, 2, false),
    'void setAlertActiveHigh()': (m: Machine, d: Derived) => d.set(m, 2, true),
    'void setThermostatComparatorMode()': (m: Machine, d: Derived) => d.set(m, 1, false),
    'void setThermostatInterruptMode()': (m: Machine, d: Derived) => d.set(m, 1, true),
    'void enableShutdownMode()': (m: Machine, d: Derived) => d.set(m, 0, true),
    'void disableShutdownMode()': (m: Machine, d: Derived) => d.set(m, 0, false),
    ...more,
  },
});
const FINE: LibClass['methods'] = { 'void setResolution(uint8_t resolution)': (m: Machine, d: Derived, resolution: number) => void d.change(m, 1, 0x60, resolution << 5) };
const SHOT: LibClass['methods'] = {
  ...FINE,
  'void startOneShotConversion()': (m: Machine, d: Derived) => d.set(m, 7, true),
  'bool checkConversionReady()': (m: Machine, d: Derived) => d.byte(m, 1) >> 7,
};
const KINDS = {
  Generic_LM75: derived(9),
  Generic_LM75_10Bit: derived(10),
  Generic_LM75_11Bit: derived(11),
  Generic_LM75_12Bit: derived(12),
  Generic_LM75_9_to_12Bit: derived(12, FINE),
  Generic_LM75_9_to_12Bit_OneShot: derived(12, SHOT),
  TI_TMP102_Compatible: derived(13, {
    ...SHOT,
    'void setConversionRate(uint8_t rate)': (m: Machine, d: Derived, rate: number) => void d.bits(m, 1, 0xc0, rate << 6),
    'bool checkAlert()': (m: Machine, d: Derived) => (d.word(m, 1) >> 5) & 1,
    'void enableExtendedMode()': (m: Machine, d: Derived) => d.extended(m, true),
    'void disableExtendedMode()': (m: Machine, d: Derived) => d.extended(m, false),
  }),
};
/** The names of real chips for these classes. */
const CHIPS: Record<string, keyof typeof KINDS> = {
  NXP_LM75A: 'Generic_LM75_11Bit', NXP_LM75B: 'Generic_LM75_11Bit', NXP_PCT2075: 'Generic_LM75_11Bit',
  TI_LM75: 'Generic_LM75', TI_LM75A: 'Generic_LM75', TI_LM75B: 'Generic_LM75', TI_LM75C: 'Generic_LM75',
  TI_TMP102: 'TI_TMP102_Compatible', TI_TMP112: 'TI_TMP102_Compatible',
};
const NAMES = { FaultQueueLength_1_fault: 0, FaultQueueLength_2_faults: 1, FaultQueueLength_4_faults: 2, FaultQueueLength_6_faults: 3, Resolution_9_bits: 0, Resolution_10_bits: 1, Resolution_11_bits: 2, Resolution_12_bits: 3, ConversionRate_0_25Hz: 0, ConversionRate_1_Hz: 1, ConversionRate_4_Hz: 2, ConversionRate_8_Hz: 3 };

export const LM75_DERIVED: Library = {
  classes: KINDS,
  constants: Object.fromEntries([...Object.keys(KINDS), ...Object.keys(CHIPS)].flatMap((cls) => Object.entries(NAMES).map(([name, value]) => [`${cls}::${name}`, value]))),
  code: Object.entries(CHIPS).map(([chip, cls]) => `typedef ${cls} ${chip};`).join('\n'),
  needs: ['Wire.h'],
};

// ---------- SparkFunTMP102.h ----------

class Tmp102 extends Words {
  constructor() {
    super(0x48, 'begin', 255);
  }
  /** Bit 4 says how a temperature is written: in 12 bits or in 13. */
  private room(m: Machine): 3 | 4 {
    return this.word(m, 1) & 16 ? 3 : 4;
  }
  celsius(m: Machine): number {
    const value = this.signed(m, 0);
    return (value >> (value & 1 ? 3 : 4)) * 0.0625;
  }
  limit(m: Machine, at: number): number {
    return (this.signed(m, at) >> this.room(m)) * 0.0625;
  }
  setLimit(m: Machine, at: number, celsius: number): void {
    this.put(m, at, Math.trunc(Math.max(-55, Math.min(150, celsius)) / 0.0625) << this.room(m));
  }
}
const step = (value: number): number => Math.max(0, Math.min(3, value));

export const SPARKFUN_TMP102: Library = {
  classes: {
    TMP102: {
      make: { '()': () => new Tmp102() },
      methods: {
        'bool begin(uint8_t deviceAddress = 0x48)': (m: Machine, d: Tmp102, address: number) => Number(join(d, m, address)),
        'bool begin(uint8_t deviceAddress, TwoWire wirePort)': (m: Machine, d: Tmp102, address: number, wire: TwoWire) => Number(join(d, m, address, wire)),
        'float readTempC()': (m: Machine, d: Tmp102) => d.celsius(m),
        'float readTempF()': (m: Machine, d: Tmp102) => fahrenheit(d.celsius(m)),
        'void sleep()': (m: Machine, d: Tmp102) => void d.change(m, 1, 1, 1),
        'void wakeup()': (m: Machine, d: Tmp102) => void d.change(m, 1, 1, 0),
        'bool alert()': (m: Machine, d: Tmp102) => (d.word(m, 1) >> 5) & 1,
        'bool oneShot(bool setOneShot = false)': (m: Machine, d: Tmp102, start: number) => {
          if (start) return Number(d.change(m, 1, 0x80, 0x80) === 0);
          return d.byte(m, 1) >> 7;
        },
        'void setLowTempC(float temperature)': (m: Machine, d: Tmp102, value: number) => d.setLimit(m, 2, value),
        'void setHighTempC(float temperature)': (m: Machine, d: Tmp102, value: number) => d.setLimit(m, 3, value),
        'void setLowTempF(float temperature)': (m: Machine, d: Tmp102, value: number) => d.setLimit(m, 2, fromFahrenheit(value)),
        'void setHighTempF(float temperature)': (m: Machine, d: Tmp102, value: number) => d.setLimit(m, 3, fromFahrenheit(value)),
        'float readLowTempC()': (m: Machine, d: Tmp102) => d.limit(m, 2),
        'float readHighTempC()': (m: Machine, d: Tmp102) => d.limit(m, 3),
        'float readLowTempF()': (m: Machine, d: Tmp102) => fahrenheit(d.limit(m, 2)),
        'float readHighTempF()': (m: Machine, d: Tmp102) => fahrenheit(d.limit(m, 3)),
        'void setConversionRate(uint8_t rate)': (m: Machine, d: Tmp102, rate: number) => void d.bits(m, 1, 0xc0, step(rate) << 6),
        'void setExtendedMode(bool mode)': (m: Machine, d: Tmp102, mode: number) => void d.bits(m, 1, 16, mode ? 16 : 0),
        'void setAlertPolarity(bool polarity)': (m: Machine, d: Tmp102, high: number) => void d.change(m, 1, 4, high ? 4 : 0),
        'void setFault(uint8_t faultSetting)': (m: Machine, d: Tmp102, value: number) => void d.change(m, 1, 24, step(value) << 3),
        'void setAlertMode(bool mode)': (m: Machine, d: Tmp102, mode: number) => void d.change(m, 1, 2, mode ? 2 : 0),
      },
    },
  },
  needs: ['Wire.h'],
};

// ---------- TMP117 ----------

const DEGREE = 0.0078125;
const inSteps = (celsius: number): number => Math.trunc(celsius / DEGREE);

export const SPARKFUN_TMP117: Library = {
  constants: { DEVICE_ID_VALUE: 0x0117, TMP117_RESOLUTION: ['float', DEGREE], CONTINUOUS_CONVERSION_MODE: 0, ONE_SHOT_MODE: 3, SHUTDOWN_MODE: 1, TMP117_TEMP_RESULT: 0, TMP117_CONFIGURATION: 1, TMP117_T_HIGH_LIMIT: 2, TMP117_T_LOW_LIMIT: 3, TMP117_EEPROM_UL: 4, TMP117_EEPROM1: 5, TMP117_EEPROM2: 6, TMP117_TEMP_OFFSET: 7, TMP117_EEPROM3: 8, TMP117_DEVICE_ID: 15 },
  classes: {
    TMP117: {
      make: { '()': () => new Words(0x48, 'begin', 255) },
      methods: {
        'bool begin(uint8_t sensorAddress = 0x48)': (m: Machine, d: Words, address: number) => Number(join(d, m, address) && (d.word(m, 15) & 0xfff) === 0x117),
        'bool begin(uint8_t sensorAddress, TwoWire wirePort)': (m: Machine, d: Words, address: number, wire: TwoWire) => Number(join(d, m, address, wire) && (d.word(m, 15) & 0xfff) === 0x117),
        'uint8_t getAddress()': (_m: Machine, d: Words) => d.address,
        'double readTempC()': (m: Machine, d: Words) => d.signed(m, 0) * DEGREE,
        'double readTempF()': (m: Machine, d: Words) => fahrenheit(d.signed(m, 0) * DEGREE),
        'void softReset()': (m: Machine, d: Words) => void d.bits(m, 1, 2, 2),
        'float getTemperatureOffset()': (m: Machine, d: Words) => d.signed(m, 7) * DEGREE,
        'void setTemperatureOffset(float offset)': (m: Machine, d: Words, value: number) => void d.put(m, 7, inSteps(value)),
        'float getLowLimit()': (m: Machine, d: Words) => d.signed(m, 3) * DEGREE,
        'void setLowLimit(float lowLimit)': (m: Machine, d: Words, value: number) => void d.put(m, 3, inSteps(value)),
        'float getHighLimit()': (m: Machine, d: Words) => d.signed(m, 2) * DEGREE,
        'void setHighLimit(float highLimit)': (m: Machine, d: Words, value: number) => void d.put(m, 2, inSteps(value)),
        'uint16_t getConfigurationRegister()': (m: Machine, d: Words) => d.word(m, 1),
        'uint8_t getHighLowAlert()': (m: Machine, d: Words) => d.word(m, 1) >> 14,
        'bool getHighAlert()': (m: Machine, d: Words) => d.word(m, 1) >> 15,
        'bool getLowAlert()': (m: Machine, d: Words) => (d.word(m, 1) >> 14) & 1,
        'void setAlertFunctionMode(uint8_t setAlertMode)': (m: Machine, d: Words, mode: number) => void d.bits(m, 1, 16, mode ? 16 : 0),
        'uint8_t getAlertFunctionMode()': (m: Machine, d: Words) => (d.word(m, 1) >> 4) & 1,
        'uint8_t getConversionMode()': (m: Machine, d: Words) => (d.word(m, 1) >> 10) & 3,
        'void setContinuousConversionMode()': (m: Machine, d: Words) => void d.bits(m, 1, 0xc00, 0),
        'void setOneShotMode()': (m: Machine, d: Words) => void d.bits(m, 1, 0xc00, 0xc00),
        'void setShutdownMode()': (m: Machine, d: Words) => void d.bits(m, 1, 0xc00, 0x400),
        'void setConversionAverageMode(uint8_t convMode)': (m: Machine, d: Words, mode: number) => void d.bits(m, 1, 0x60, mode << 5),
        'uint8_t getConversionAverageMode()': (m: Machine, d: Words) => (d.word(m, 1) >> 5) & 3,
        'void setConversionCycleBit(uint8_t convTime)': (m: Machine, d: Words, time: number) => void d.bits(m, 1, 0x380, time << 7),
        'uint8_t getConversionCycleBit()': (m: Machine, d: Words) => (d.word(m, 1) >> 7) & 7,
        'bool dataReady()': (m: Machine, d: Words) => (d.word(m, 1) >> 13) & 1,
        'uint16_t readRegister(uint8_t reg)': (m: Machine, d: Words, at: number) => d.word(m, at),
        'void writeRegister(uint8_t reg, uint16_t data)': (m: Machine, d: Words, at: number, value: number) => void d.put(m, at, value),
      },
    },
  },
  needs: ['Wire.h'],
};

/** The Adafruit library remembers the flags of the last look, because the chip forgets them when they are read. */
class Tmp117 extends Words {
  id = 117;
  flags = 0;
  constructor() {
    super(0x48);
  }
  look(m: Machine): number {
    return (this.flags = this.word(m, 1) >> 13);
  }
  start(m: Machine, address: number, wire: TwoWire | undefined, id: number): unknown {
    this.id = id;
    if (!this.begin(m, address, wire) || this.word(m, 15) !== 0x117) return 0;
    return this.reset(m);
  }
  reset(m: Machine): unknown {
    this.bits(m, 1, 2, 2);
    return after(m, 2_000, () => {
      this.look(m);
      return 1;
    });
  }
  /** Waits for a new value, on the real board for ever. */
  event(m: Machine, to: Ref): unknown {
    if (((this.word(m, 1) >> 10) & 3) === 1 && !(this.flags & 1)) m.world.note('tmp117 sleeps', 'getEvent() yeni bir değer bekler, ama sensör uyuyor. Önce setMeasurementMode(TMP117_MODE_CONTINUOUS) ya da TMP117_MODE_ONE_SHOT yaz.', 'getEvent() waits for a new value, but the sensor is asleep. Write setMeasurementMode(TMP117_MODE_CONTINUOUS) or TMP117_MODE_ONE_SHOT first.');
    const look = () => {
      if (!(this.look(m) & 1) && !this.lost) return undefined;
      giveEvent(m, to, 'temperature', [this.lost ? NaN : this.signed(m, 0) * DEGREE], this.id);
      return 1;
    };
    return until(m, 60e6, 1000, look, 0);
  }
  limit(m: Machine, at: number, celsius: number): number {
    return Number(celsius <= 255.996 && celsius >= -256 && this.put(m, at, inSteps(celsius)));
  }
}

export const ADAFRUIT_TMP117: Library = {
  constants: { TMP117_I2CADDR_DEFAULT: 0x48, TMP117_CHIP_ID: 0x0117, TMP117_WHOAMI: 15, TMP117_TEMP_DATA: 0, TMP117_CONFIGURATION: 1, TMP117_T_HIGH_LIMIT: 2, TMP117_T_LOW_LIMIT: 3, TMP117_TEMP_OFFSET: 7, TMP117_DEVICE_ID: 15, TMP117_RESOLUTION: ['float', DEGREE] },
  code: `
typedef struct { bool high; bool low; bool data_ready; } tmp117_alerts_t;
${enumOf('tmp117_average_count_t', 'TMP117_AVERAGE_1X TMP117_AVERAGE_8X TMP117_AVERAGE_32X TMP117_AVERAGE_64X')}
${enumOf('tmp117_delay_t', 'TMP117_DELAY_0_MS TMP117_DELAY_125_MS TMP117_DELAY_250_MS TMP117_DELAY_500_MS TMP117_DELAY_1000_MS TMP117_DELAY_4000_MS TMP117_DELAY_8000_MS TMP117_DELAY_16000_MS')}
typedef enum { TMP117_MODE_CONTINUOUS, TMP117_MODE_SHUTDOWN, TMP117_MODE_ONE_SHOT = 3 } tmp117_mode_t;`,
  classes: {
    Adafruit_TMP117: {
      make: { '()': () => new Tmp117() },
      methods: {
        'bool begin(uint8_t i2c_addr = 0x48)': (m: Machine, d: Tmp117, address: number) => d.start(m, address, undefined, 117),
        'bool begin(uint8_t i2c_addr, TwoWire* wire, int32_t sensor_id = 117)': (m: Machine, d: Tmp117, address: number, wire: unknown, id: number) => d.start(m, address, wireOf(wire), id),
        'void reset()': (m: Machine, d: Tmp117) => d.reset(m),
        'void interruptsActiveLow(bool active_low)': (m: Machine, d: Tmp117, low: number) => void d.bits(m, 1, 8, low ? 0 : 8),
        'bool interruptsActiveLow()': (m: Machine, d: Tmp117) => Number(!(d.word(m, 1) & 8)),
        'bool getEvent(sensors_event_t* temp)': (m: Machine, d: Tmp117, to: Ref) => d.event(m, to),
        'bool getAlerts(tmp117_alerts_t* alerts)': (m: Machine, d: Tmp117, to: Ref) => {
          const flags = d.look(m);
          put(to, [(flags >> 2) & 1, (flags >> 1) & 1, flags & 1]);
          return 1;
        },
        'bool thermAlertModeEnabled(bool therm_enabled)': (m: Machine, d: Tmp117, on: number) => Number(d.bits(m, 1, 16, on ? 16 : 0)),
        'bool thermAlertModeEnabled()': (m: Machine, d: Tmp117) => (d.word(m, 1) >> 4) & 1,
        'tmp117_average_count_t getAveragedSampleCount()': (m: Machine, d: Tmp117) => (d.word(m, 1) >> 5) & 3,
        'bool setAveragedSampleCount(tmp117_average_count_t count)': (m: Machine, d: Tmp117, count: number) => Number(d.bits(m, 1, 0x60, count << 5)),
        'float getOffset()': (m: Machine, d: Tmp117) => d.signed(m, 7) * DEGREE,
        'bool setOffset(float offset)': (m: Machine, d: Tmp117, value: number) => d.limit(m, 7, value),
        'float getLowThreshold()': (m: Machine, d: Tmp117) => d.signed(m, 3) * DEGREE,
        'bool setLowThreshold(float low_threshold)': (m: Machine, d: Tmp117, value: number) => d.limit(m, 3, value),
        'float getHighThreshold()': (m: Machine, d: Tmp117) => d.signed(m, 2) * DEGREE,
        'bool setHighThreshold(float high_threshold)': (m: Machine, d: Tmp117, value: number) => d.limit(m, 2, value),
        'tmp117_delay_t getReadDelay()': (m: Machine, d: Tmp117) => (d.word(m, 1) >> 7) & 7,
        'bool setReadDelay(tmp117_delay_t delay)': (m: Machine, d: Tmp117, value: number) => Number(d.bits(m, 1, 0x380, value << 7)),
        'tmp117_mode_t getMeasurementMode()': (m: Machine, d: Tmp117) => (d.word(m, 1) >> 10) & 3,
        'bool setMeasurementMode(tmp117_mode_t mode)': (m: Machine, d: Tmp117, mode: number) => Number(d.bits(m, 1, 0xc00, mode << 10)),
        'bool dataReady()': (m: Machine, d: Tmp117) => d.look(m) & 1,
      },
    },
  },
  needs: ['Wire.h', 'Adafruit_Sensor.h'],
};

// ---------- Adafruit_MCP9808.h ----------

class Mcp9808 extends Words {
  readonly sensor: OneSensor;
  constructor() {
    super(0x18, 'begin', 255);
    this.sensor = new OneSensor('MCP9808', 'temperature', 9808, [-20, 100, 0.0625], (m) => this.celsius(m));
  }
  start(m: Machine, address: number, wire?: TwoWire): number {
    return Number(this.begin(m, address, wire) && this.known(m));
  }
  /** Asks the chip who made it and which one it is. */
  known(m: Machine): boolean {
    return this.word(m, 6) === 0x0054 && this.word(m, 7) === 0x0400;
  }
  celsius(m: Machine): number {
    const word = this.word(m, 5);
    return word === 0xffff ? NaN : ((word & 0x1fff) << 19) / 2 ** 23;
  }
  /** The library waits a quarter of a second after waking the chip, until there is a new value. */
  wake(m: Machine): unknown {
    this.sleep(m, false);
    return after(m, 260_000, () => 0);
  }
  sleep(m: Machine, on = true): void {
    this.bits(m, 1, 0x100, on ? 0x100 : 0);
  }
}

export const MCP9808: Library = {
  constants: { MCP9808_I2CADDR_DEFAULT: 0x18, MCP9808_REG_CONFIG: 1, MCP9808_REG_CONFIG_SHUTDOWN: 0x100, MCP9808_REG_CONFIG_CRITLOCKED: 0x80, MCP9808_REG_CONFIG_WINLOCKED: 0x40, MCP9808_REG_CONFIG_INTCLR: 0x20, MCP9808_REG_CONFIG_ALERTSTAT: 0x10, MCP9808_REG_CONFIG_ALERTCTRL: 8, MCP9808_REG_CONFIG_ALERTSEL: 4, MCP9808_REG_CONFIG_ALERTPOL: 2, MCP9808_REG_CONFIG_ALERTMODE: 1, MCP9808_REG_UPPER_TEMP: 2, MCP9808_REG_LOWER_TEMP: 3, MCP9808_REG_CRIT_TEMP: 4, MCP9808_REG_AMBIENT_TEMP: 5, MCP9808_REG_MANUF_ID: 6, MCP9808_REG_DEVICE_ID: 7, MCP9808_REG_RESOLUTION: 8 },
  classes: {
    Adafruit_MCP9808: {
      make: { '()': () => new Mcp9808() },
      methods: {
        'bool begin()': (m: Machine, d: Mcp9808) => d.start(m, 0x18),
        'bool begin(uint8_t addr)': (m: Machine, d: Mcp9808, address: number) => d.start(m, address),
        'bool begin(TwoWire* theWire)': (m: Machine, d: Mcp9808, wire: unknown) => d.start(m, 0x18, wireOf(wire)),
        'bool begin(uint8_t addr, TwoWire* theWire)': (m: Machine, d: Mcp9808, address: number, wire: unknown) => d.start(m, address, wireOf(wire)),
        'bool init()': (m: Machine, d: Mcp9808) => Number(d.known(m)),
        'float readTempC()': (m: Machine, d: Mcp9808) => d.celsius(m),
        'float readTempF()': (m: Machine, d: Mcp9808) => fahrenheit(d.celsius(m)),
        'uint8_t getResolution()': (m: Machine, d: Mcp9808) => d.byte(m, 8),
        'void setResolution(uint8_t value)': (m: Machine, d: Mcp9808, value: number) => void d.write(m, 8, value & 3),
        'void shutdown_wake(bool sw)': (m: Machine, d: Mcp9808, sleep: number) => d.sleep(m, !!sleep),
        'void shutdown()': (m: Machine, d: Mcp9808) => d.sleep(m),
        'void wake()': (m: Machine, d: Mcp9808) => d.wake(m),
        'void write16(uint8_t reg, uint16_t val)': (m: Machine, d: Mcp9808, at: number, value: number) => void d.put(m, at, value),
        'uint16_t read16(uint8_t reg)': (m: Machine, d: Mcp9808, at: number) => d.word(m, at),
        'void write8(uint8_t reg, uint8_t val)': (m: Machine, d: Mcp9808, at: number, value: number) => void d.write(m, at, value),
        'uint8_t read8(uint8_t reg)': (m: Machine, d: Mcp9808, at: number) => d.byte(m, at),
        'bool getEvent(sensors_event_t* event)': (m: Machine, d: Mcp9808, to: Ref) => {
          giveEvent(m, to, 'temperature', [d.celsius(m)]);
          return 1;
        },
        'void getSensor(sensor_t* sensor)': (_m: Machine, d: Mcp9808, to: Ref) => put(to, d.sensor.about),
      },
    },
  },
  needs: ['Wire.h', 'Adafruit_Sensor.h'],
};
