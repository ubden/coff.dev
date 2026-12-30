import { after } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { Cable, pointed, steps, wireOf, type Four } from './air-link.ts';
import { outputs, SPI_OBJECT, type Spi } from './spi.ts';
import type { TwoWire } from './wire.ts';

const f = Math.fround;

/** The ENS160 as all three libraries reach it. Its numbers have the low byte first. */
class Ens extends Cable {
  good = false;
  index = 0;
  vapour = 0;
  gas = 0;
  sum = 0;
  heats = [0, 0, 0, 0];
  version = [0, 0, 0];
  constructor(address: number) {
    super('ENS160', address);
  }
  /** Over four wires the place moves up by one bit, and the lowest bit says that the board reads. */
  protected override named(_m: Machine, at: number): number {
    return (at << 1) & 255;
  }
  override read(m: Machine, at: number, count: number): number[] {
    if (!this.four) return super.read(m, at, count);
    // The base class marks reading in the highest bit, which is not free here.
    const { spi, select } = this.four;
    return spi!.swap(m, [(at << 1) | 1, ...new Array<number>(count).fill(0)], select).slice(1);
  }
  open160(m: Machine, address: number, wire?: TwoWire, four?: Four): this {
    return four ? this.attach(m, four) : this.open(m, address, wire);
  }
  one(m: Machine, at: number): number {
    return this.read(m, at, 1)[0] ?? 0;
  }
  two(m: Machine, at: number): number {
    const [low = 0, high = 0] = this.read(m, at, 2);
    return low + high * 256;
  }
  double(m: Machine, at: number, value: number): boolean {
    const whole = Math.max(0, Math.min(65535, Math.round(value)));
    return this.write(m, at, whole & 255) && this.write(m, at + 1, whole >> 8);
  }
  right(m: Machine): boolean {
    return this.two(m, 0x00) === 0x0160;
  }
  /** Values of the air, taken when there are new ones. */
  take(m: Machine): void {
    const [index = 0, a = 0, b = 0, c = 0, d = 0] = this.read(m, 0x21, 5);
    Object.assign(this, { index, vapour: a + b * 256, gas: c + d * 256 });
    this.sum = this.one(m, 0x38);
  }
  takeHeat(m: Machine): void {
    const bytes = this.read(m, 0x48, 8);
    this.heats = [0, 1, 2, 3].map((i) => Math.floor(2 ** (((bytes[2 * i] ?? 0) + (bytes[2 * i + 1] ?? 0) * 256) / 2048)));
  }
  /** Looks at the status until `bit` is there. The value is whether new numbers came. */
  when(m: Machine, bit: number, wait: boolean, then: () => void): number {
    const look = (): number | undefined => {
      const bytes = this.read(m, 0x20, 1);
      if (!bytes.length) return 0;
      if (!(bytes[0]! & bit)) return undefined;
      then();
      return 1;
    };
    const first = look();
    if (first !== undefined || !wait) return first ?? 0;
    m.wait = { until: Infinity, each: 1000, test: look };
    return 0;
  }
  mode(m: Machine, mode: number, ms: number): number {
    const good = this.write(m, 0x10, mode);
    return after(m, ms * 1000, () => Number(good));
  }
}

const heat = (n: number) => (_m: Machine, d: Ens) => d.heats[n]!;
const NONE = 0xff;

const SCIOSENSE: Library = {
  classes: {
    ScioSense_ENS160: {
      make: {
        '(uint8_t slaveaddr = 0x52)': (_m: Machine, address: number) => new Ens(address),
        '(uint8_t ADDR, uint8_t nCS, uint8_t nINT)': (_m: Machine, ...pins: number[]) => Object.assign(new Ens(0x52), { pins }),
        '(uint8_t slaveaddr, uint8_t ADDR, uint8_t nCS, uint8_t nINT)': (_m: Machine, address: number, ...pins: number[]) => Object.assign(new Ens(address), { pins }),
      },
      methods: {
        'bool begin(bool debug = false)': (m: Machine, d: Ens & { pins?: number[] }) => {
          // Pins that the program names: one keeps the chip on two wires, the other one chooses the address.
          const [place = NONE, select = NONE] = d.pins ?? [];
          if (select !== NONE) outputs(m, select);
          if (place !== NONE) outputs(m, d.address === 0x53 ? place : undefined, place);
          d.open160(m, d.address);
          d.good = false;
          return steps(
            m,
            [10_000, () => (d.write(m, 0x10, 0xf0) ? undefined : 0)],
            [10_000, () => (d.right(m) ? undefined : 0)],
            [0, () => void d.write(m, 0x10, 1)],
            [10_000, () => void (d.write(m, 0x12, 0), d.write(m, 0x12, 0xcc))],
            [10_000, () => void d.write(m, 0x12, 0x0e)],
            [10_000, () => {
              d.version = [...d.read(m, 0x4c, 3), 0, 0, 0].slice(0, 3);
              d.good = true;
              return 1;
            }],
          );
        },
        'bool available()': (_m: Machine, d: Ens) => Number(d.good),
        'uint8_t revENS16x()': () => 0,
        'bool setMode(uint8_t mode)': (m: Machine, d: Ens, mode: number) => d.mode(m, mode, 10),
        'bool measure(bool waitForNew = true)': (m: Machine, d: Ens, wait: number) => d.when(m, 2, wait !== 0, () => d.take(m)),
        'bool measureRaw(bool waitForNew = true)': (m: Machine, d: Ens, wait: number) => d.when(m, 1, wait !== 0, () => d.takeHeat(m)),
        // 0 is good news here.
        'bool set_envdata(float t, float h)': (m: Machine, d: Ens, warm: number, wet: number) => Number(!(d.double(m, 0x13, (warm + 273.15) * 64) && d.double(m, 0x15, wet * 512))),
        'bool set_envdata210(uint16_t t, uint16_t h)': (m: Machine, d: Ens, warm: number, wet: number) => Number(!(d.double(m, 0x13, warm) && d.double(m, 0x15, wet))),
        'uint8_t getMajorRev()': (_m: Machine, d: Ens) => d.version[0]!,
        'uint8_t getMinorRev()': (_m: Machine, d: Ens) => d.version[1]!,
        'uint8_t getBuild()': (_m: Machine, d: Ens) => d.version[2]!,
        'uint8_t getAQI()': (_m: Machine, d: Ens) => d.index,
        'uint16_t getTVOC()': (_m: Machine, d: Ens) => d.vapour,
        'uint16_t geteCO2()': (_m: Machine, d: Ens) => d.gas,
        'uint32_t getHP0()': heat(0),
        'uint32_t getHP1()': heat(1),
        'uint32_t getHP2()': heat(2),
        'uint32_t getHP3()': heat(3),
        'uint8_t getMISR()': (_m: Machine, d: Ens) => d.sum,
      },
    },
  },
  constants: {
    ENS160_PARTID: 0x0160,
    ENS160_I2CADDR_0: 0x52,
    ENS160_I2CADDR_1: 0x53,
    ENS160_OPMODE_RESET: 0xf0,
    ENS160_OPMODE_DEP_SLEEP: 0,
    ENS160_OPMODE_IDLE: 1,
    ENS160_OPMODE_STD: 2,
    ENS160_OPMODE_LP: 3,
    ENS160_OPMODE_CUSTOM: 0xc0,
    ENS160_DATA_STATUS_NEWDAT: 2,
    ENS160_DATA_STATUS_NEWGPR: 1,
  },
  needs: ['Wire.h'],
};

/** A register whose bits several functions change. */
const bits = (m: Machine, d: Ens, mask: number, on: boolean): number => Number(d.write(m, 0x11, on ? d.one(m, 0x11) | mask : d.one(m, 0x11) & ~mask));

const DF_BEGIN = (m: Machine, d: Ens & { how?: { wire?: TwoWire; four?: Four } }): number => {
  d.open160(m, d.address, d.how?.wire, d.how?.four);
  const bytes = d.read(m, 0x00, 2);
  if (bytes.length < 2) return -1;
  if (bytes[0] !== 0x60 || bytes[1] !== 1) return -2;
  d.write(m, 0x10, 2);
  d.write(m, 0x11, 0);
  return 0;
};
const DF_METHODS: Functions = {
  'int begin()': DF_BEGIN,
  'void setPWRMode(uint8_t mode)': (m: Machine, d: Ens, mode: number) => (d.mode(m, mode, 20), undefined),
  'void setINTMode(uint8_t mode)': (m: Machine, d: Ens, mode: number) => (d.write(m, 0x11, mode), after(m, 20_000, () => undefined), undefined),
  'void setTempAndHum(float ambientTemp, float relativeHumidity)': (m: Machine, d: Ens, warm: number, wet: number) => void (d.double(m, 0x13, (warm + 273.15) * 64), d.double(m, 0x15, wet * 512)),
  'uint8_t getENS160Status()': (m: Machine, d: Ens) => (d.one(m, 0x20) >> 2) & 3,
  'uint8_t getAQI()': (m: Machine, d: Ens) => d.one(m, 0x21) & 7,
  'uint16_t getTVOC()': (m: Machine, d: Ens) => d.two(m, 0x22),
  'uint16_t getECO2()': (m: Machine, d: Ens) => d.two(m, 0x24),
};
const DF_NAMES = { eINTPinActiveLow: 0, eINTPinActiveHigh: 0x40, eINTPinOD: 0, eINTPinPP: 0x20, eIntGprDrdyDIS: 0, eIntGprDrdyEN: 8, eINTDataDrdyDIS: 0, eINTDataDrdyEN: 2, eINTModeDIS: 0, eINTModeEN: 1, eNormalOperation: 0, eWarmUpPhase: 1, eInitialStartUpPhase: 2, eInvalidOutput: 3 };
const DFROBOT: Library = {
  classes: {
    DFRobot_ENS160_I2C: {
      make: {
        '()': () => new Ens(0x52),
        '(TwoWire* pWire, uint8_t i2cAddr = 0x52)': (_m: Machine, wire: unknown, address: number) => Object.assign(new Ens(address), { how: { wire: wireOf(wire) } }),
      },
      methods: DF_METHODS,
    },
    DFRobot_ENS160_SPI: {
      make: { '(SPIClass* pSpi, uint8_t csPin)': (_m: Machine, spi: unknown, select: number) => Object.assign(new Ens(0x52), { how: { four: { spi: pointed<Spi>(spi) ?? SPI_OBJECT, select } } }) },
      methods: DF_METHODS,
    },
  },
  constants: {
    NO_ERR: 0,
    ERR_DATA_BUS: -1,
    ERR_IC_VERSION: -2,
    ENS160_PART_ID: 0x160,
    ENS160_SLEEP_MODE: 0,
    ENS160_IDLE_MODE: 1,
    ENS160_STANDARD_MODE: 2,
    ...Object.fromEntries(['', '_I2C', '_SPI'].flatMap((kind) => Object.entries(DF_NAMES).map(([name, value]) => [`DFRobot_ENS160${kind}::${name}`, value]))),
  },
  needs: ['Wire.h', 'SPI.h'],
};

const SPARK_METHODS: Functions = {
  'bool isConnected()': (m: Machine, d: Ens) => Number(d.right(m)),
  'bool setOperatingMode(uint8_t mode)': (m: Machine, d: Ens, mode: number) => Number(d.write(m, 0x10, mode)),
  'int8_t getOperatingMode()': (m: Machine, d: Ens) => d.one(m, 0x10),
  'uint32_t getAppVer()': (m: Machine, d: Ens) => {
    if (d.one(m, 0x10) !== 1) return 0;
    d.write(m, 0x12, 0x0e);
    const [a = 0, b = 0, c = 0] = d.read(m, 0x4c, 3);
    return a * 65536 + b * 256 + c;
  },
  'uint16_t getUniqueID()': (m: Machine, d: Ens) => d.two(m, 0x00),
  'bool configureInterrupt(uint8_t setting)': (m: Machine, d: Ens, how: number) => Number(d.write(m, 0x11, how)),
  'bool enableInterrupt(bool enable = true)': (m: Machine, d: Ens, on: number) => bits(m, d, 1, on !== 0),
  'bool setInterruptPolarity(bool activeHigh = true)': (m: Machine, d: Ens, on: number) => bits(m, d, 0x40, on !== 0),
  'int8_t getInterruptPolarity()': (m: Machine, d: Ens) => (d.one(m, 0x11) >> 6) & 1,
  'bool setInterruptDrive(bool pushPull = true)': (m: Machine, d: Ens, on: number) => bits(m, d, 0x20, on !== 0),
  'bool setDataInterrupt(bool enable = true)': (m: Machine, d: Ens, on: number) => bits(m, d, 2, on !== 0),
  'bool setGPRInterrupt(bool enable)': (m: Machine, d: Ens, on: number) => bits(m, d, 8, on !== 0),
  'bool setTempCompensation(float kelvin)': (m: Machine, d: Ens, kelvin: number) => Number(d.double(m, 0x13, kelvin * 64)),
  'bool setTempCompensationCelsius(float celsius)': (m: Machine, d: Ens, celsius: number) => Number(d.double(m, 0x13, (celsius + 273.15) * 64)),
  'bool setRHCompensation(uint16_t humidity)': (m: Machine, d: Ens, wet: number) => Number(d.double(m, 0x15, wet * 512)),
  'bool setRHCompensationFloat(float humidity)': (m: Machine, d: Ens, wet: number) => Number(d.double(m, 0x15, wet * 512)),
  'bool checkDataStatus()': (m: Machine, d: Ens) => (d.one(m, 0x20) >> 1) & 1,
  'bool checkGPRStatus()': (m: Machine, d: Ens) => d.one(m, 0x20) & 1,
  'uint8_t getFlags()': (m: Machine, d: Ens) => (d.one(m, 0x20) >> 2) & 3,
  'bool checkOperationStatus()': (m: Machine, d: Ens) => d.one(m, 0x20) >> 7,
  'bool getOperationError()': (m: Machine, d: Ens) => (d.one(m, 0x20) >> 6) & 1,
  'uint8_t getAQI()': (m: Machine, d: Ens) => d.one(m, 0x21) & 7,
  'uint16_t getTVOC()': (m: Machine, d: Ens) => d.two(m, 0x22),
  'uint16_t getETOH()': (m: Machine, d: Ens) => d.two(m, 0x22),
  'uint16_t getECO2()': (m: Machine, d: Ens) => d.two(m, 0x24),
  'float getTempKelvin()': (m: Machine, d: Ens) => f(d.two(m, 0x30) / 64),
  'float getTempCelsius()': (m: Machine, d: Ens) => f(d.two(m, 0x30) / 64 - 273.15),
  'float getRH()': (m: Machine, d: Ens) => f(d.two(m, 0x32) / 512),
  'uint16_t getRawResistance()': (m: Machine, d: Ens) => d.two(m, 0x48),
};

const SPARKFUN: Library = {
  classes: {
    SparkFun_ENS160: {
      make: { '()': () => new Ens(0x53) },
      methods: {
        'bool begin(uint8_t deviceAddress = 0x53)': (m: Machine, d: Ens, address: number) => Number(d.open160(m, address).right(m)),
        'bool begin(TwoWire wirePort, uint8_t deviceAddress = 0x53)': (m: Machine, d: Ens, wire: TwoWire, address: number) => Number(d.open160(m, address, wire).right(m)),
        ...SPARK_METHODS,
      },
    },
  },
  constants: { ENS160_ADDRESS_LOW: 0x52, ENS160_ADDRESS_HIGH: 0x53, SFE_ENS160_DEEP_SLEEP: 0, SFE_ENS160_IDLE: 1, SFE_ENS160_STANDARD: 2, SFE_ENS160_RESET: 0xf0 },
  needs: ['Wire.h'],
};

/** The names of the makers for the same chip. The library of ScioSense from 2024 on, which works in another way, is left out. */
export const ENS160_LIBRARIES: Record<string, Library> = {
  'ScioSense_ENS160.h': SCIOSENSE,
  'DFRobot_ENS160.h': DFROBOT,
  'SparkFun_ENS160.h': SPARKFUN,
};
