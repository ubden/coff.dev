import { after } from '../core.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { Chip, fetch, steps, wireOf } from './air-link.ts';
import { put } from './measure-link.ts';
import { chars } from './net-base.ts';
import type { TwoWire } from './wire.ts';

/** What the SGP30 and the SGP40 have in common: words with check bytes and the number of the chip. */
class Sgp extends Chip {
  readonly serial = new Ref([0, 0, 0], 0);
  /** Looks whether the right chip is there. */
  start(m: Machine, wire: TwoWire | undefined, more: readonly (readonly [number, () => unknown])[]): number {
    this.open(m, this.address, wire);
    return steps(
      m,
      [0, () => (this.order(m, 0x3682) ? undefined : 0)],
      [10_000, () => {
        const words = this.words(m, 3);
        words?.forEach((w, i) => (this.serial.at[i] = w));
        return words ? undefined : 0;
      }],
      ...more,
      [0, () => 1],
    );
  }
  /** Asks for numbers and says whether they came. */
  get(m: Machine, ms: number, count: number, then: (words: number[]) => unknown, code: number, ...sent: number[]): number {
    return fetch(m, this, this.order(m, code, ...sent), ms * 1000, count, (words) => (words ? (then(words) ?? 1) : 0));
  }
  tell(m: Machine, ms: number, code: number, ...sent: number[]): number {
    const good = this.order(m, code, ...sent);
    return after(m, ms * 1000, () => Number(good));
  }
  /** Has the chip start again. The library sends this command to the address of the chip. */
  reset(m: Machine): number {
    return this.tell(m, 10, 0x0006);
  }
}

class Thirty extends Sgp {
  TVOC = 0;
  eCO2 = 0;
  rawH2 = 0;
  rawEthanol = 0;
  constructor() {
    super('SGP30', 0x58);
  }
}

const SGP30: Library = {
  classes: {
    Adafruit_SGP30: {
      make: { '()': () => new Thirty() },
      methods: {
        'bool begin(TwoWire* wire = 0, bool initSensor = true)': (m: Machine, d: Thirty, wire: unknown, init: number) =>
          d.start(m, wireOf(wire), [
            [0, () => (d.order(m, 0x202f) ? undefined : 0)],
            // The kind of chip stands in this word: 0x002 and its version.
            [10_000, () => (((d.words(m, 1)?.[0] ?? 0) & 0xf0) === 0x20 ? undefined : 0)],
            [0, () => void (init && d.order(m, 0x2003))],
            [init ? 10_000 : 0, () => undefined],
          ]),
        'bool softReset()': (m: Machine, d: Thirty) => d.reset(m),
        'bool IAQinit()': (m: Machine, d: Thirty) => d.tell(m, 10, 0x2003),
        'bool IAQmeasure()': (m: Machine, d: Thirty) => d.get(m, 12, 2, ([gas, vapour]) => void Object.assign(d, { eCO2: gas, TVOC: vapour }), 0x2008),
        'bool IAQmeasureRaw()': (m: Machine, d: Thirty) => d.get(m, 25, 2, ([h2, ethanol]) => void Object.assign(d, { rawH2: h2, rawEthanol: ethanol }), 0x2050),
        'bool getIAQBaseline(uint16_t* eco2_base, uint16_t* tvoc_base)': (m: Machine, d: Thirty, gas: unknown, vapour: unknown) =>
          d.get(m, 10, 2, ([a, b]) => {
            put(gas, a);
            put(vapour, b);
          }, 0x2015),
        'bool setIAQBaseline(uint16_t eco2_base, uint16_t tvoc_base)': (m: Machine, d: Thirty, gas: number, vapour: number) => d.tell(m, 10, 0x201e, vapour, gas),
        'bool setHumidity(uint32_t absolute_humidity)': (m: Machine, d: Thirty, milligrams: number) => {
          if (milligrams > 256_000) return 0;
          return d.tell(m, 10, 0x2061, Math.floor((milligrams * 256) / 1000) & 0xffff);
        },
      },
      fields: { 'uint16_t TVOC': (d: Thirty) => d.TVOC, 'uint16_t eCO2': (d: Thirty) => d.eCO2, 'uint16_t rawH2': (d: Thirty) => d.rawH2, 'uint16_t rawEthanol': (d: Thirty) => d.rawEthanol, 'uint16_t* serialnumber': (d: Thirty) => d.serial },
    },
  },
  constants: { SGP30_I2CADDR_DEFAULT: 0x58, SGP30_FEATURESET: 0x0020, SGP30_CRC8_POLYNOMIAL: 0x31, SGP30_CRC8_INIT: 0xff, SGP30_WORD_LEN: 2 },
  needs: ['Wire.h'],
};

/**
 * Makes an index of 1 to 500 out of the bare signal, 100 for the usual air of the room. The maker has an
 * algorithm of its own for that. This one is ours and simpler: it learns the mean of the room and looks how
 * far the signal lies beside it. Like the real one it says 0 for the first 45 values, one each second.
 */
export class RoomIndex {
  private count = 0;
  private mean = 0;
  take(raw: number): number {
    this.count++;
    if (this.count <= 45) {
      this.mean = raw;
      return 0;
    }
    const value = Math.max(1, Math.min(500, Math.round(500 / (1 + 4 * Math.exp((raw - this.mean) / 486)))));
    // It learns quickly at first, then over about twelve hours.
    this.mean += (raw - this.mean) / Math.min(43_200, 1200 + this.count);
    return value;
  }
}

class Forty extends Sgp {
  readonly index = new RoomIndex();
  constructor() {
    super('SGP40', 0x59);
  }
  raw(m: Machine, warm: number, wet: number, then: (raw: number) => number): number {
    const words = [Math.round((wet * 65535) / 100), Math.round(((warm + 45) * 65535) / 175)].map((w) => Math.max(0, Math.min(65535, w)));
    return fetch(m, this, this.order(m, 0x260f, ...words), 30_000, 1, (got) => (got ? then(got[0]!) : 0));
  }
}

const SGP40: Library = {
  classes: {
    Adafruit_SGP40: {
      make: { '()': () => new Forty() },
      methods: {
        'bool begin(TwoWire* wire = 0)': (m: Machine, d: Forty, wire: unknown) =>
          d.start(m, wireOf(wire), [
            [0, () => (d.order(m, 0x280e) ? undefined : 0)],
            [320_000, () => (d.words(m, 1)?.[0] === 0xd400 ? undefined : 0)],
          ]),
        'bool selfTest()': (m: Machine, d: Forty) => d.get(m, 320, 1, ([w]) => Number(w === 0xd400), 0x280e),
        'bool softReset()': (m: Machine, d: Forty) => d.reset(m),
        'bool heaterOff()': (m: Machine, d: Forty) => d.tell(m, 1, 0x3615),
        'uint16_t measureRaw(float temperature = 25, float humidity = 50)': (m: Machine, d: Forty, warm: number, wet: number) => d.raw(m, warm, wet, (raw) => raw),
        'int32_t measureVocIndex(float temperature = 25, float humidity = 50)': (m: Machine, d: Forty, warm: number, wet: number) => d.raw(m, warm, wet, (raw) => d.index.take(raw)),
      },
      fields: { 'uint16_t* serialnumber': (d: Forty) => d.serial },
    },
  },
  constants: { SGP40_I2CADDR_DEFAULT: 0x59 },
  needs: ['Wire.h'],
};

/** The CCS811 as both libraries reach it. */
class Ccs extends Chip {
  gas = 0;
  vapour = 0;
  current = 0;
  adc = 0;
  offset = 0;
  /** What the register MEAS_MODE holds. */
  how = 0;
  constructor(address = 0x5a) {
    super('CCS811', address);
  }
  one(m: Machine, at: number): number | undefined {
    return this.read(m, at, 1)[0];
  }
  put(m: Machine, at: number, ...bytes: number[]): boolean {
    return this.send(m, at, ...bytes) === 0;
  }
  /** Starts the program of the chip and measures each second. `then` gets the name of what went wrong. */
  start(m: Machine, wire: TwoWire | undefined, address: number, mode: number, then: (wrong: 'id' | 'wire' | 'inside' | undefined) => number): number {
    this.open(m, address, wire);
    return steps(
      m,
      [0, () => {
        const kind = this.one(m, 0x20);
        return kind === 0x81 ? undefined : then(kind === undefined ? 'wire' : 'id');
      }],
      [0, () => void this.put(m, 0xff, 0x11, 0xe5, 0x72, 0x8a)],
      [100_000, () => (this.put(m, 0xf4) ? undefined : then('wire'))],
      [100_000, () => {
        const status = this.one(m, 0x00) ?? 0;
        return status & 1 || !(status & 0x80) ? then('inside') : undefined;
      }],
      [0, () => then(this.drive(m, mode) ? undefined : 'wire')],
    );
  }
  drive(m: Machine, mode: number): boolean {
    this.how = (this.how & ~0x70) | ((mode & 7) << 4);
    return this.put(m, 0x01, this.how);
  }
  alarm(m: Machine, on: boolean): boolean {
    this.how = on ? this.how | 8 : this.how & ~8;
    return this.put(m, 0x01, this.how);
  }
  fresh(m: Machine): boolean {
    return ((this.one(m, 0x00) ?? 0) & 8) !== 0;
  }
  /** Takes the values. False when the chip does not answer. */
  take(m: Machine): boolean {
    const bytes = this.read(m, 0x02, 8);
    if (bytes.length < 8) return false;
    this.gas = bytes[0]! * 256 + bytes[1]!;
    this.vapour = bytes[2]! * 256 + bytes[3]!;
    this.current = bytes[6]! >> 2;
    this.adc = (bytes[6]! & 3) * 256 + bytes[7]!;
    return true;
  }
  /** Humidity in %, then degrees, both as 512 steps for each one. */
  air(m: Machine, wet: number, warm: number): boolean {
    const [a, b] = [Math.round(wet * 512), Math.round((warm + 25) * 512)].map((w) => Math.max(0, Math.min(65535, w))) as [number, number];
    return this.put(m, 0x05, a >> 8, a & 255, b >> 8, b & 255);
  }
  zero(m: Machine): number {
    const [high, low] = this.read(m, 0x11, 2);
    return low === undefined ? 0 : high! * 256 + low;
  }
}

const CCS_ADAFRUIT: Library = {
  code: 'enum { CCS811_DRIVE_MODE_IDLE = 0, CCS811_DRIVE_MODE_1SEC = 1, CCS811_DRIVE_MODE_10SEC = 2, CCS811_DRIVE_MODE_60SEC = 3, CCS811_DRIVE_MODE_250MS = 4 };',
  classes: {
    Adafruit_CCS811: {
      make: { '()': () => new Ccs() },
      methods: {
        'bool begin(uint8_t addr = 0x5A, TwoWire* wire = 0)': (m: Machine, d: Ccs, address: number, wire: unknown) => d.start(m, wireOf(wire), address, 1, (wrong) => Number(!wrong)),
        'void setEnvironmentalData(float humidity, float temperature)': (m: Machine, d: Ccs, wet: number, warm: number) => void d.air(m, wet, warm),
        'uint16_t getBaseline()': (m: Machine, d: Ccs) => d.zero(m),
        'void setBaseline(uint16_t baseline)': (m: Machine, d: Ccs, zero: number) => void d.put(m, 0x11, zero >> 8, zero & 255),
        // From the two voltages next to a thermistor of 10 kilo-ohms and a resistor of 100.
        'double calculateTemperature()': (m: Machine, d: Ccs) => {
          const [a = 0, b = 0, c = 0, e = 0] = d.read(m, 0x06, 4);
          return 1 / (Math.log(((c * 256 + e) * 1e5) / (a * 256 + b) / 1e4) / 3380 + 1 / 298.15) - 273.15 - d.offset;
        },
        'void setThresholds(uint16_t low_med, uint16_t med_high, uint8_t hysteresis = 50)': (m: Machine, d: Ccs, low: number, high: number, slack: number) => void d.put(m, 0x10, low >> 8, low & 255, high >> 8, high & 255, slack),
        'void SWReset()': (m: Machine, d: Ccs) => void d.put(m, 0xff, 0x11, 0xe5, 0x72, 0x8a),
        'void setDriveMode(uint8_t mode)': (m: Machine, d: Ccs, mode: number) => void d.drive(m, mode),
        'void enableInterrupt()': (m: Machine, d: Ccs) => void d.alarm(m, true),
        'void disableInterrupt()': (m: Machine, d: Ccs) => void d.alarm(m, false),
        'uint16_t getTVOC()': (_m: Machine, d: Ccs) => d.vapour,
        'uint16_t geteCO2()': (_m: Machine, d: Ccs) => d.gas,
        'uint16_t getCurrentSelected()': (_m: Machine, d: Ccs) => d.current,
        'uint16_t getRawADCreading()': (_m: Machine, d: Ccs) => d.adc,
        'void setTempOffset(float offset)': (_m: Machine, d: Ccs, offset: number) => void (d.offset = offset),
        'bool available()': (m: Machine, d: Ccs) => Number(d.fresh(m)),
        // 0 is good news here: the value is the number of the error.
        'uint8_t readData()': (m: Machine, d: Ccs) => (!d.fresh(m) ? 0 : d.take(m) ? ((d.one(m, 0x00) ?? 0) & 1 ? (d.one(m, 0xe0) ?? 0) : 0) : 255),
        'bool checkError()': (m: Machine, d: Ccs) => (d.one(m, 0x00) ?? 0) & 1,
      },
    },
  },
  constants: { CCS811_ADDRESS: 0x5a, CCS811_HW_ID_CODE: 0x81 },
  needs: ['Wire.h'],
};

const WRONG = { id: 1, wire: 2, inside: 3 } as const;
const SAID = ['All is well.', 'ID Error', 'I2C Error', 'Internal Error', 'Clear', 'Generic Error'];
const numbered = (good: boolean): number => (good ? 0 : 2);

const CCS_SPARKFUN: Library = {
  code: 'typedef enum { CCS811_Stat_SUCCESS, CCS811_Stat_ID_ERROR, CCS811_Stat_I2C_ERROR, CCS811_Stat_INTERNAL_ERROR, CCS811_Stat_NUM, CCS811_Stat_GENERIC_ERROR } CCS811_Status_e;',
  classes: {
    CCS811: {
      make: { '(uint8_t address = 0x5B)': (_m: Machine, address: number) => new Ccs(address) },
      methods: {
        'void setI2CAddress(uint8_t address)': (_m: Machine, d: Ccs, address: number) => void (d.address = address),
        'bool begin()': (m: Machine, d: Ccs) => d.start(m, undefined, d.address, 1, (wrong) => Number(!wrong)),
        'bool begin(TwoWire wirePort)': (m: Machine, d: Ccs, wire: TwoWire) => d.start(m, wire, d.address, 1, (wrong) => Number(!wrong)),
        'int beginWithStatus()': (m: Machine, d: Ccs) => d.start(m, undefined, d.address, 1, (wrong) => (wrong ? WRONG[wrong] : 0)),
        'int beginWithStatus(TwoWire wirePort)': (m: Machine, d: Ccs, wire: TwoWire) => d.start(m, wire, d.address, 1, (wrong) => (wrong ? WRONG[wrong] : 0)),
        'const char* statusString(int stat = 4)': (_m: Machine, _d: Ccs, n: number) => chars(SAID[n] ?? 'Unknown Status'),
        'int readAlgorithmResults()': (m: Machine, d: Ccs) => numbered(d.take(m)),
        'bool checkForStatusError()': (m: Machine, d: Ccs) => (d.one(m, 0x00) ?? 0) & 1,
        'bool dataAvailable()': (m: Machine, d: Ccs) => Number(d.fresh(m)),
        'bool appValid()': (m: Machine, d: Ccs) => Number(((d.one(m, 0x00) ?? 0) & 0x10) !== 0),
        'uint8_t getErrorRegister()': (m: Machine, d: Ccs) => d.one(m, 0xe0) ?? 255,
        'uint16_t getBaseline()': (m: Machine, d: Ccs) => d.zero(m),
        'int setBaseline(uint16_t baseline)': (m: Machine, d: Ccs, zero: number) => numbered(d.put(m, 0x11, zero >> 8, zero & 255)),
        'int enableInterrupts()': (m: Machine, d: Ccs) => numbered(d.alarm(m, true)),
        'int disableInterrupts()': (m: Machine, d: Ccs) => numbered(d.alarm(m, false)),
        'int setDriveMode(uint8_t mode)': (m: Machine, d: Ccs, mode: number) => numbered(d.drive(m, Math.min(4, mode))),
        'int setEnvironmentalData(float relativeHumidity, float temperature)': (m: Machine, d: Ccs, wet: number, warm: number) => (wet < 0 || wet > 100 || warm < -25 || warm > 50 ? 5 : numbered(d.air(m, wet, warm))),
        'uint16_t getTVOC()': (_m: Machine, d: Ccs) => d.vapour,
        'uint16_t getCO2()': (_m: Machine, d: Ccs) => d.gas,
      },
    },
  },
  needs: ['Wire.h'],
};

export const GAS_LIBRARIES: Record<string, Library> = {
  'Adafruit_SGP30.h': SGP30,
  'Adafruit_SGP40.h': SGP40,
  'Adafruit_CCS811.h': CCS_ADAFRUIT,
  'SparkFunCCS811.h': CCS_SPARKFUN,
};
