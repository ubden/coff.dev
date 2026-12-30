import { checkByte } from '../devices/air-words.ts';
import { after, takes } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { Chip, fetch, steps } from './air-link.ts';
import { giveBoth } from './climate-dht.ts';
import { OneSensor } from './climate-sensor.ts';
import { enumOf, put } from './measure-link.ts';
import type { TwoWire } from './wire.ts';

const f = Math.fround;
const ADAFRUIT = ['Wire.h', 'Adafruit_Sensor.h'];

/** The SHT30, SHT31 or SHT35 of Adafruit_SHT31.h. */
class Sht31 extends Chip {
  constructor(wire?: TwoWire) {
    super('SHT31', 0x44);
    this.wire = wire;
  }
  start(m: Machine, address: number): number {
    this.open(m, address);
    if (this.send(m, 0x30, 0xa2)) return 0;
    return after(m, 10_000, () => Number(this.state(m) !== 0xffff));
  }
  state(m: Machine): number {
    return (this.order(m, 0xf32d) && this.words(m, 1)?.[0]) || 0xffff;
  }
  /** Both values, or NaN. The library cuts them down to hundredths. */
  both(m: Machine, then: (warm: number, wet: number) => unknown): number {
    return fetch(m, this, this.order(m, 0x2400), 20_000, 2, (words) => {
      takes(m, 80);
      return words ? then(f((Math.floor((words[0]! * 4375) / 2 ** 14) - 4500) / 100), f(Math.floor((words[1]! * 625) / 4096) / 100)) : then(NaN, NaN);
    });
  }
}

const SHT31: Library = {
  classes: {
    Adafruit_SHT31: {
      make: { '()': () => new Sht31(), '(TwoWire wire)': (_m: Machine, wire: TwoWire) => new Sht31(wire) },
      methods: {
        'bool begin(uint8_t address = 68)': (m: Machine, d: Sht31, address: number) => d.start(m, address),
        'float readTemperature()': (m: Machine, d: Sht31) => d.both(m, (warm) => warm),
        'float readHumidity()': (m: Machine, d: Sht31) => d.both(m, (_warm, wet) => wet),
        'bool readBoth(float* temperature, float* humidity)': (m: Machine, d: Sht31, t: unknown, h: unknown) =>
          d.both(m, (warm, wet) => {
            put(t, warm);
            put(h, wet);
            return Number(!Number.isNaN(warm));
          }),
        'uint16_t readStatus()': (m: Machine, d: Sht31) => d.state(m),
        'void reset()': (m: Machine, d: Sht31) => (d.order(m, 0x30a2), after(m, 10_000, () => 0)),
        'void heater(bool on)': (m: Machine, d: Sht31, on: number) => (d.order(m, on ? 0x306d : 0x3066), after(m, 1000, () => 0)),
        'bool isHeaterEnabled()': (m: Machine, d: Sht31) => (d.state(m) >> 13) & 1,
      },
    },
  },
  constants: { SHT31_DEFAULT_ADDR: 0x44, SHT31_MEAS_HIGHREP_STRETCH: 0x2c06, SHT31_MEAS_MEDREP_STRETCH: 0x2c0d, SHT31_MEAS_LOWREP_STRETCH: 0x2c10, SHT31_MEAS_HIGHREP: 0x2400, SHT31_MEAS_MEDREP: 0x240b, SHT31_MEAS_LOWREP: 0x2416, SHT31_READSTATUS: 0xf32d, SHT31_CLEARSTATUS: 0x3041, SHT31_SOFTRESET: 0x30a2, SHT31_HEATEREN: 0x306d, SHT31_HEATERDIS: 0x3066, SHT31_REG_HEATER_BIT: 0x0d },
  needs: ['Wire.h'],
};

/** Commands of the SHT4x without heater by precision, and with it, each with the wait of the library in milliseconds. */
const PLAIN = [[0xfd, 10], [0xf6, 5], [0xe0, 2]] as const;
const HEATED = [undefined, [0x39, 1100], [0x32, 110], [0x2f, 1100], [0x24, 110], [0x1e, 1100], [0x15, 110]] as const;

class Sht4 extends Chip {
  precision = 0;
  heat = 0;
  warm = NaN;
  wet = NaN;
  constructor() {
    super('SHT4x', 0x44);
  }
  restart(m: Machine): number {
    if (this.send(m, 0x94)) return 0;
    return after(m, 1000, () => 1);
  }
  measure(m: Machine, then: (wet: number, warm: number) => unknown): number {
    const [command, ms] = HEATED[this.heat] ?? PLAIN[this.precision] ?? PLAIN[0];
    return fetch(m, this, this.send(m, command) === 0, ms * 1000, 2, (words) => {
      takes(m, 90);
      if (!words) return 0;
      this.warm = f(-45 + (175 * words[0]!) / 65535);
      this.wet = f(Math.min(100, Math.max(0, -6 + (125 * words[1]!) / 65535)));
      then(this.wet, this.warm);
      return 1;
    });
  }
  part(kind: 'temperature' | 'humidity'): OneSensor {
    return kind === 'temperature' ? new OneSensor('SHT4x_T', kind, 0x0400, [-40, 125, 0.04], () => this.warm) : new OneSensor('SHT4x_H', kind, 0x0401, [0, 100, 2], () => this.wet);
  }
}

const SHT4X: Library = {
  code: `${enumOf('sht4x_precision_t', 'SHT4X_HIGH_PRECISION SHT4X_MED_PRECISION SHT4X_LOW_PRECISION')}
${enumOf('sht4x_heater_t', 'SHT4X_NO_HEATER SHT4X_HIGH_HEATER_1S SHT4X_HIGH_HEATER_100MS SHT4X_MED_HEATER_1S SHT4X_MED_HEATER_100MS SHT4X_LOW_HEATER_1S SHT4X_LOW_HEATER_100MS')}`,
  classes: {
    Adafruit_SHT4x: {
      make: { '()': () => new Sht4() },
      methods: {
        'bool begin()': (m: Machine, d: Sht4) => d.open(m).restart(m),
        'bool begin(TwoWire wire)': (m: Machine, d: Sht4, wire: TwoWire) => d.open(m, 0x44, wire).restart(m),
        'uint32_t readSerial()': (m: Machine, d: Sht4) => fetch(m, d, d.send(m, 0x89) === 0, 10_000, 2, (words) => (words ? words[0]! * 65536 + words[1]! : 0)),
        'bool reset()': (m: Machine, d: Sht4) => d.restart(m),
        'void setPrecision(sht4x_precision_t precision)': (_m: Machine, d: Sht4, precision: number) => void (d.precision = precision),
        'sht4x_precision_t getPrecision()': (_m: Machine, d: Sht4) => d.precision,
        'void setHeater(sht4x_heater_t heater)': (_m: Machine, d: Sht4, heat: number) => void (d.heat = heat),
        'sht4x_heater_t getHeater()': (_m: Machine, d: Sht4) => d.heat,
        'bool getEvent(sensors_event_t* humidity, sensors_event_t* temperature)': (m: Machine, d: Sht4, humidity: unknown, temperature: unknown) => d.measure(m, (wet, warm) => giveBoth(m, humidity, temperature, wet, warm)),
        'Adafruit_Sensor* getTemperatureSensor()': (_m: Machine, d: Sht4) => d.part('temperature').address,
        'Adafruit_Sensor* getHumiditySensor()': (_m: Machine, d: Sht4) => d.part('humidity').address,
      },
    },
  },
  constants: { SHT4x_DEFAULT_ADDR: 0x44, SHT4x_NOHEAT_HIGHPRECISION: 0xfd, SHT4x_NOHEAT_MEDPRECISION: 0xf6, SHT4x_NOHEAT_LOWPRECISION: 0xe0, SHT4x_HIGHHEAT_1S: 0x39, SHT4x_HIGHHEAT_100MS: 0x32, SHT4x_MEDHEAT_1S: 0x2f, SHT4x_MEDHEAT_100MS: 0x24, SHT4x_LOWHEAT_1S: 0x1e, SHT4x_LOWHEAT_100MS: 0x15, SHT4x_READSERIAL: 0x89, SHT4x_SOFTRESET: 0x94 },
  needs: ADAFRUIT,
};

const warmOf = (count: number): number => f((175.72 * count) / 65536 - 46.85);
const wetOf = (count: number): number => f((125 * count) / 65536 - 6);

/** Si7021, HTU21D, SHT20 and SHT21: a command, then a value of two bytes with a check byte. */
class Wet extends Chip {
  serial = [0, 0];
  revision = 0;
  model = 4;
  constructor(name: string, wire?: TwoWire) {
    super(name, 0x40);
    this.wire = wire;
  }

  /** Asks again and again until the value is there, at most for `ms`. `then` gets undefined when none comes. */
  value(m: Machine, command: number, each: number, ms: number, then: (count: number | undefined) => unknown): number {
    if (this.send(m, command)) return then(undefined) as number;
    const [start, end] = [m.time + each * 1000, m.time + ms * 1000];
    m.wait = {
      until: end,
      each: each * 1000,
      test: () => {
        if (m.time < start) return undefined;
        const [high, low, check] = this.ask(m, 3);
        if (check === undefined) return m.time >= end ? then(undefined) : undefined;
        takes(m, 60);
        return then(checkByte([high!, low!], 0) === check ? high! * 256 + low! : undefined);
      },
    };
    return 0;
  }
  setting(m: Machine): number {
    return this.read(m, 0xe7, 1)[0] ?? 0xff;
  }
}

/** Kind of the chip by the first byte of the second half of its name. */
const MODELS: Record<number, number> = { 0x00: 0, 0xff: 0, 0x0d: 1, 0x14: 2, 0x15: 3 };

const SI7021: Library = {
  code: enumOf('si_sensorType', 'SI_Engineering_Samples SI_7013 SI_7020 SI_7021 SI_UNKNOWN'),
  classes: {
    Adafruit_Si7021: {
      fields: { 'uint32_t sernum_a': (d: Wet) => d.serial[0]!, 'uint32_t sernum_b': (d: Wet) => d.serial[1]! },
      make: { '()': () => new Wet('Si7021'), '(TwoWire wire)': (_m: Machine, wire: TwoWire) => new Wet('Si7021', wire) },
      methods: {
        'bool begin()': (m: Machine, d: Wet) => {
          d.open(m);
          if (d.send(m, 0xfe)) return 0;
          return after(m, 50_000, () => {
            if (d.setting(m) !== 0x3a) return 0;
            serial(m, d);
            d.revision = d.send(m, 0x84, 0xb8) === 0 && d.ask(m, 1)[0] === 0x20 ? 2 : 1;
            return 1;
          });
        },
        'float readTemperature()': (m: Machine, d: Wet) => d.value(m, 0xf3, 6, 100, (count) => (count === undefined ? NaN : warmOf(count))),
        'float readHumidity()': (m: Machine, d: Wet) => d.value(m, 0xf5, 6, 100, (count) => (count === undefined ? NaN : Math.min(100, Math.max(0, wetOf(count))))),
        'void reset()': (m: Machine, d: Wet) => (d.send(m, 0xfe), after(m, 50_000, () => 0)),
        'void readSerialNumber()': (m: Machine, d: Wet) => serial(m, d),
        'uint8_t getRevision()': (_m: Machine, d: Wet) => d.revision,
        'si_sensorType getModel()': (_m: Machine, d: Wet) => d.model,
        'void heater(bool on)': (m: Machine, d: Wet, on: number) => void d.send(m, 0xe6, (d.setting(m) & ~4) | (on ? 4 : 0)),
        'bool isHeaterEnabled()': (m: Machine, d: Wet) => (d.setting(m) >> 2) & 1,
        'void setHeatLevel(uint8_t level)': (m: Machine, d: Wet, level: number) => void d.send(m, 0x51, level & 15),
      },
    },
  },
  constants: { SI7021_DEFAULT_ADDRESS: 0x40, SI7021_MEASRH_HOLD_CMD: 0xe5, SI7021_MEASRH_NOHOLD_CMD: 0xf5, SI7021_MEASTEMP_HOLD_CMD: 0xe3, SI7021_MEASTEMP_NOHOLD_CMD: 0xf3, SI7021_READPREVTEMP_CMD: 0xe0, SI7021_RESET_CMD: 0xfe, SI7021_WRITERHT_REG_CMD: 0xe6, SI7021_READRHT_REG_CMD: 0xe7, SI7021_WRITEHEATER_REG_CMD: 0x51, SI7021_READHEATER_REG_CMD: 0x11, SI_HEATLEVEL_LOWEST: 0, SI_HEATLEVEL_LOW: 1, SI_HEATLEVEL_MEDIUM: 2, SI_HEATLEVEL_HIGH: 4, SI_HEATLEVEL_HIGHER: 8, SI_HEATLEVEL_HIGHEST: 15 },
  needs: ['Wire.h'],
};
function serial(m: Machine, d: Wet): void {
  d.send(m, 0xfa, 0x0f);
  const a = d.ask(m, 8);
  d.send(m, 0xfc, 0xc9);
  const b = d.ask(m, 6);
  const word = (bytes: (number | undefined)[]) => bytes.reduce<number>((sum, byte) => sum * 256 + (byte ?? 0), 0);
  d.serial = [word([a[0], a[2], a[4], a[6]]), word([b[0], b[1], b[3], b[4]])];
  d.model = MODELS[b[0] ?? 1] ?? 4;
}

const HTU21DF: Library = {
  classes: {
    Adafruit_HTU21DF: {
      make: { '()': () => new Wet('HTU21D') },
      methods: {
        'bool begin()': (m: Machine, d: Wet) => htuBegin(m, d),
        'bool begin(TwoWire wire)': (m: Machine, d: Wet, wire: TwoWire) => htuBegin(m, d, wire),
        // The library asks with the command that holds the wire and waits 50 ms before it fetches the value.
        'float readTemperature()': (m: Machine, d: Wet) => d.value(m, 0xe3, 50, 50, (count) => (count === undefined ? NaN : warmOf(count))),
        'float readHumidity()': (m: Machine, d: Wet) => d.value(m, 0xe5, 50, 50, (count) => (count === undefined ? NaN : wetOf(count))),
        'void reset()': (m: Machine, d: Wet) => (d.send(m, 0xfe), after(m, 15_000, () => 0)),
      },
    },
  },
  constants: { HTU21DF_I2CADDR: 0x40, HTU21DF_READTEMP: 0xe3, HTU21DF_READHUM: 0xe5, HTU21DF_WRITEREG: 0xe6, HTU21DF_READREG: 0xe7, HTU21DF_RESET: 0xfe },
  needs: ['Wire.h'],
};
function htuBegin(m: Machine, d: Wet, wire?: TwoWire): number {
  d.open(m, 0x40, wire);
  if (d.send(m, 0xfe)) return 0;
  return after(m, 15_000, () => Number(d.setting(m) === 0x02));
}

/** What the SparkFun library gives instead of a value when nobody answers. */
const LATE = 998;
const HTU21D: Library = {
  classes: {
    HTU21D: {
      make: { '()': () => new Wet('HTU21D') },
      methods: {
        'void begin()': (m: Machine, d: Wet) => void d.open(m),
        'void begin(TwoWire wire)': (m: Machine, d: Wet, wire: TwoWire) => void d.open(m, 0x40, wire),
        'float readTemperature()': (m: Machine, d: Wet) => d.value(m, 0xf3, 10, 100, (count) => (count === undefined ? LATE : warmOf(count & 0xfffc))),
        'float readHumidity()': (m: Machine, d: Wet) => d.value(m, 0xf5, 10, 100, (count) => (count === undefined ? LATE : wetOf(count & 0xfffc))),
        'void setResolution(uint8_t resolution)': (m: Machine, d: Wet, bits: number) => void d.send(m, 0xe6, (d.setting(m) & 0x7e) | (bits & 0x81)),
        'uint8_t readUserRegister()': (m: Machine, d: Wet) => d.setting(m),
        'void writeUserRegister(uint8_t value)': (m: Machine, d: Wet, value: number) => void d.send(m, 0xe6, value),
      },
    },
  },
  constants: { HTU21D_ADDRESS: 0x40, ERROR_I2C_TIMEOUT: LATE, ERROR_BAD_CRC: 999, TRIGGER_TEMP_MEASURE_HOLD: 0xe3, TRIGGER_HUMD_MEASURE_HOLD: 0xe5, TRIGGER_TEMP_MEASURE_NOHOLD: 0xf3, TRIGGER_HUMD_MEASURE_NOHOLD: 0xf5, WRITE_USER_REG: 0xe6, READ_USER_REG: 0xe7, SOFT_RESET: 0xfe, USER_REGISTER_RESOLUTION_MASK: 0x81, USER_REGISTER_RESOLUTION_RH12_TEMP14: 0x00, USER_REGISTER_RESOLUTION_RH8_TEMP12: 0x01, USER_REGISTER_RESOLUTION_RH10_TEMP13: 0x80, USER_REGISTER_RESOLUTION_RH11_TEMP11: 0x81, USER_REGISTER_END_OF_BATTERY: 0x40, USER_REGISTER_HEATER_ENABLED: 0x04, USER_REGISTER_DISABLE_OTP_RELOAD: 0x02 },
  needs: ['Wire.h'],
};

/** What the register of the HDC1080 holds, in the order of the fields of `HDC1080_Registers`. */
type Setting = [raw: number, wet: number, warm: number, battery: number, both: number, heater: number, spare: number, reset: number];
const settingOf = (raw: number): Setting => [raw, raw & 3, (raw >> 2) & 1, (raw >> 3) & 1, (raw >> 4) & 1, (raw >> 5) & 1, (raw >> 6) & 1, (raw >> 7) & 1];
const rawOf = ([, wet, warm, battery, both, heater, spare, reset]: Setting): number => (wet & 3) | ((warm & 1) << 2) | ((battery & 1) << 3) | ((both & 1) << 4) | ((heater & 1) << 5) | ((spare & 1) << 6) | ((reset & 1) << 7);

class Hdc extends Chip {
  constructor() {
    super('HDC1080', 0x40);
  }
  /** Names a place, waits and reads two bytes. The library does so for every place. */
  data(m: Machine, at: number, then: (word: number) => unknown): number {
    this.send(m, at);
    return after(m, 9000, () => then(this.word(m)));
  }
  word(m: Machine): number {
    const [high, low] = this.ask(m, 2);
    // Without an answer Wire.read() gives -1 for both bytes.
    return low === undefined ? 0xffff : high! * 256 + low;
  }
}

/**
 * Writes the resolutions, counted from 8 bits up. The register counts down: 0 is 14 bits, 1 is 11 bits, 2 is 8 bits.
 * The rest becomes 0, so that each value is measured alone and is ready within the 9 ms the library waits.
 */
function hdcFine(m: Machine, d: Hdc, wet: number, warm: number): number {
  d.send(m, 2, ((2 - wet) & 3) | (warm === 1 ? 4 : 0), 0);
  return after(m, 10_000, () => 0);
}

const HDC1080: Library = {
  code: `${'typedef enum { HDC1080_TEMPERATURE = 0x00, HDC1080_HUMIDITY = 0x01, HDC1080_CONFIGURATION = 0x02, HDC1080_MANUFACTURER_ID = 0xFE, HDC1080_DEVICE_ID = 0xFF, HDC1080_SERIAL_ID_FIRST = 0xFB, HDC1080_SERIAL_ID_MID = 0xFC, HDC1080_SERIAL_ID_LAST = 0xFD } HDC1080_Pointers;'}
${enumOf('HDC1080_MeasurementResolution', 'HDC1080_RESOLUTION_8BIT HDC1080_RESOLUTION_11BIT HDC1080_RESOLUTION_14BIT')}
struct HDC1080_SerialNumber { uint16_t serialFirst; uint16_t serialMid; uint16_t serialLast; };
struct HDC1080_Registers { uint8_t rawData; uint8_t HumidityMeasurementResolution; uint8_t TemperatureMeasurementResolution; uint8_t BatteryStatus; uint8_t ModeOfAcquisition; uint8_t Heater; uint8_t ReservedAgain; uint8_t SoftwareReset; };`,
  classes: {
    ClosedCube_HDC1080: {
      make: { '()': () => new Hdc() },
      methods: {
        'void begin(uint8_t address)': (m: Machine, d: Hdc, address: number) => hdcFine(m, d.open(m, address), 2, 2),
        'uint16_t readManufacturerId()': (m: Machine, d: Hdc) => d.data(m, 0xfe, (w) => w),
        'uint16_t readDeviceId()': (m: Machine, d: Hdc) => d.data(m, 0xff, (w) => w),
        'double readTemperature()': readWarm,
        'double readT()': readWarm,
        'double readHumidity()': readWet,
        'double readH()': readWet,
        'HDC1080_Registers readRegister()': (m: Machine, d: Hdc): number => d.data(m, 2, (w): Setting => settingOf(w >> 8)),
        // On the real board rawData and the single bits are the same place. Here the bits count.
        'void writeRegister(HDC1080_Registers setting)': (m: Machine, d: Hdc, setting: Setting) => (d.send(m, 2, rawOf(setting), 0), after(m, 10_000, () => 0)),
        'HDC1080_SerialNumber readSerialNumber()': (m: Machine, d: Hdc): number => {
          const words: number[] = [];
          const each = [0xfb, 0xfc, 0xfd].flatMap((at): (readonly [number, () => unknown])[] => [[0, () => void d.send(m, at)], [9000, () => void words.push(d.word(m))]]);
          return steps(m, ...each, [0, () => words]);
        },
        'void setResolution(HDC1080_MeasurementResolution humidity, HDC1080_MeasurementResolution temperature)': hdcFine,
        // The library counts 66 readings of a good 20 ms for each second it is asked for.
        'void heatUp(uint8_t seconds)': (m: Machine, d: Hdc, seconds: number) => {
          let before = 0;
          d.send(m, 2);
          steps(m, [9000, () => void d.send(m, 2, (before = d.word(m) >> 8) | 0x30, 0)], [seconds * 1.35e6, () => void d.send(m, 2, before & ~0x30, 0)], [10_000, () => 0]);
        },
      },
    },
  },
  needs: ['Wire.h'],
};
function readWarm(m: Machine, d: Hdc): number {
  return d.data(m, 0, (w) => f((w / 65536) * 165 - 40));
}
function readWet(m: Machine, d: Hdc): number {
  return d.data(m, 1, (w) => f((w / 65536) * 100));
}

export const HUMIDITY_LIBRARIES: Record<string, Library> = { 'Adafruit_SHT31.h': SHT31, 'Adafruit_SHT4x.h': SHT4X, 'Adafruit_Si7021.h': SI7021, 'Adafruit_HTU21DF.h': HTU21DF, 'SparkFunHTU21D.h': HTU21D, 'ClosedCube_HDC1080.h': HDC1080 };
