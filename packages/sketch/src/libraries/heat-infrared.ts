import { after, mode, write } from '../core.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { pec } from '../devices/heat-infrared.ts';
import { fahrenheit, join, wireOf } from './heat-wire.ts';
import { enumOf, Link } from './measure-link.ts';
import { repeat } from './tools-help.ts';
import type { TwoWire } from './wire.ts';

/** The way to an MLX90614: words with the low byte first and a check byte behind them. */
class Infrared extends Link {
  unit = 1;
  room = 0;
  thing = 0;
  /** The four words that together are the number of this very chip. */
  id = [0, 0, 0, 0];
  constructor() {
    super(0x5a, 'begin', 255);
  }
  word(m: Machine, at: number): number {
    const [low, high] = this.read(m, at, 3);
    return low! | (high! << 8);
  }
  /** Kelvin times 50. 0 means that there is no value yet. */
  celsius(m: Machine, at: number): number {
    const word = this.word(m, at);
    return word === 0 ? NaN : word * 0.02 - 273.15;
  }
  put(m: Machine, at: number, value: number): boolean {
    const bytes = [value & 255, value >> 8];
    return this.write(m, at, ...bytes, pec([this.address << 1, at, ...bytes])) === 0;
  }
  /** A cell of the fixed memory has to be emptied before it takes a new value. 1 when the chip took it. */
  cell(m: Machine, at: number, value: number): number {
    const steps = [0, value];
    const act = (): number | undefined => {
      const next = steps.shift();
      if (next === undefined) return undefined;
      this.put(m, at, next);
      return m.time + 10_000;
    };
    return repeat(m, act, 1);
  }
  /** It sleeps until SDA has been low for 33 ms. The first value comes a quarter of a second later. */
  wake(m: Machine): void {
    const wires = this.wires(m);
    const { sda } = wires.of(m);
    if (sda === undefined) return;
    const steps = [
      () => (mode(m, sda, 'out'), write(m, sda, 0), 40_000),
      () => (write(m, sda, 1), wires.begin(m), 250_000),
    ];
    repeat(m, () => {
      const wait = steps.shift()?.();
      return wait === undefined ? undefined : m.time + wait;
    });
  }
  /** In the unit that the program has chosen for the SparkFun library. */
  shown(celsius: number): number {
    return [(celsius + 273.15) * 50, celsius + 273.15, celsius, fahrenheit(celsius)][this.unit]!;
  }
}
const share = (word: number): number => word / 65535;
const shareWord = (value: number): number => Math.max(0, Math.min(65535, Math.trunc(value * 65535)));

export const MLX90614: Library = {
  constants: { MLX90614_I2CADDR: 0x5a, MLX90614_RAWIR1: 4, MLX90614_RAWIR2: 5, MLX90614_TA: 6, MLX90614_TOBJ1: 7, MLX90614_TOBJ2: 8, MLX90614_TOMAX: 0x20, MLX90614_TOMIN: 0x21, MLX90614_PWMCTRL: 0x22, MLX90614_TARANGE: 0x23, MLX90614_EMISS: 0x24, MLX90614_CONFIG: 0x25, MLX90614_ADDR: 0x2e, MLX90614_ID1: 0x3c, MLX90614_ID2: 0x3d, MLX90614_ID3: 0x3e, MLX90614_ID4: 0x3f },
  classes: {
    Adafruit_MLX90614: {
      make: { '()': () => new Infrared() },
      methods: {
        'bool begin(uint8_t address = 0x5A)': (m: Machine, d: Infrared, address: number) => Number(d.begin(m, address)),
        'bool begin(uint8_t address, TwoWire* wire)': (m: Machine, d: Infrared, address: number, wire: unknown) => Number(d.begin(m, address, wireOf(wire))),
        'double readObjectTempC()': (m: Machine, d: Infrared) => d.celsius(m, 7),
        'double readAmbientTempC()': (m: Machine, d: Infrared) => d.celsius(m, 6),
        'double readObjectTempF()': (m: Machine, d: Infrared) => fahrenheit(d.celsius(m, 7)),
        'double readAmbientTempF()': (m: Machine, d: Infrared) => fahrenheit(d.celsius(m, 6)),
        'uint16_t readEmissivityReg()': (m: Machine, d: Infrared) => d.word(m, 0x24),
        'void writeEmissivityReg(uint16_t value)': (m: Machine, d: Infrared, value: number) => void d.cell(m, 0x24, value),
        'double readEmissivity()': (m: Machine, d: Infrared) => share(d.word(m, 0x24)),
        'void writeEmissivity(double value)': (m: Machine, d: Infrared, value: number) => void d.cell(m, 0x24, shareWord(value)),
      },
    },
  },
  needs: ['Wire.h'],
};

/** The library of SparkFun for the same chip. `read` fetches both values, the others hand them out. */
export const SPARKFUN_MLX90614: Library = {
  constants: { MLX90614_DEFAULT_ADDRESS: 0x5a },
  code: enumOf('temperature_units', 'TEMP_RAW TEMP_K TEMP_C TEMP_F'),
  classes: {
    IRTherm: {
      make: { '()': () => Object.assign(new Infrared(), { unit: 3 }) },
      methods: {
        'bool begin(uint8_t address = 0x5A)': (m: Machine, d: Infrared, address: number) => Number(join(d, m, address)),
        'bool begin(uint8_t address, TwoWire wire)': (m: Machine, d: Infrared, address: number, wire: TwoWire) => Number(join(d, m, address, wire)),
        'bool isConnected()': (m: Machine, d: Infrared) => Number(d.here(m)),
        'void setUnit(temperature_units unit)': (_m: Machine, d: Infrared, unit: number) => void (d.unit = unit),
        'uint8_t read()': (m: Machine, d: Infrared) => {
          d.thing = d.celsius(m, 7);
          d.room = d.celsius(m, 6);
          return Number(!d.lost);
        },
        'float object()': (_m: Machine, d: Infrared) => d.shown(d.thing),
        'float ambient()': (_m: Machine, d: Infrared) => d.shown(d.room),
        'float readEmissivity()': (m: Machine, d: Infrared) => share(d.word(m, 0x24)),
        'uint8_t setEmissivity(float value)': (m: Machine, d: Infrared, value: number) => d.cell(m, 0x24, shareWord(value)),
        'uint8_t readAddress()': (m: Machine, d: Infrared) => d.word(m, 0x2e) & 0x7f,
        'bool setAddress(uint8_t address)': (m: Machine, d: Infrared, address: number) => {
          if (!address || address > 0x7f) return 0;
          m.world.note('mlx address', 'Gerçek MLX90614 yeni adresini gücü kesilip yeniden gelince kullanır. Buradaki sensör ise hep eski adresinde kalır.', 'A real MLX90614 uses its new address after its power went off and on again. The sensor here always stays at its old address.');
          return d.cell(m, 0x2e, address);
        },
        'uint8_t readID()': (m: Machine, d: Infrared) => {
          d.id = [0x3c, 0x3d, 0x3e, 0x3f].map((at) => d.word(m, at));
          return Number(!d.lost);
        },
        'uint32_t getIDH()': (_m: Machine, d: Infrared) => d.id[3]! * 65536 + d.id[2]!,
        'uint32_t getIDL()': (_m: Machine, d: Infrared) => d.id[1]! * 65536 + d.id[0]!,
        'void sleep()': (m: Machine, d: Infrared) => void d.write(m, 0xff, pec([d.address << 1, 0xff])),
        'void wake()': (m: Machine, d: Infrared) => d.wake(m),
      },
    },
  },
  needs: ['Wire.h'],
};

/** The way to an AMG8833. */
class Camera extends Link {
  constructor() {
    super(0x69);
  }
  start(m: Machine, address: number, wire?: TwoWire): number {
    if (!this.begin(m, address, wire)) return 0;
    this.write(m, 0, 0);
    this.write(m, 1, 0x3f);
    this.write(m, 3, 0);
    this.write(m, 2, 0);
    return after(m, 100_000, () => 1) as number;
  }
  /** Bytes from a place on. The library fetches at most 32 at once. */
  many(m: Machine, at: number, count: number): number[] {
    const bytes: number[] = [];
    while (bytes.length < count) bytes.push(...this.read(m, at + bytes.length, Math.min(32, count - bytes.length)));
    return bytes;
  }
  level(m: Machine, at: number, celsius: number): void {
    const value = Math.max(-2048, Math.min(2047, Math.trunc(celsius / 0.25)));
    this.write(m, at, value & 255);
    this.write(m, at + 1, (value >> 8) & 15);
  }
  levels(m: Machine, high: number, low: number, back: number): void {
    this.level(m, 8, high);
    this.level(m, 10, low);
    this.level(m, 12, back);
  }
}

export const AMG88: Library = {
  // Programs use it as the length of a list, so the compiler has to know it.
  code: 'enum { AMG88xx_PIXEL_ARRAY_SIZE = 64 };',
  constants: {
    AMG88xx_ADDRESS: 0x69, AMG88xx_PIXEL_TEMP_CONVERSION: ['float', 0.25], AMG88xx_THERMISTOR_CONVERSION: ['float', 0.0625],
    AMG88xx_PCTL: 0, AMG88xx_RST: 1, AMG88xx_FPSC: 2, AMG88xx_INTC: 3, AMG88xx_STAT: 4, AMG88xx_SCLR: 5, AMG88xx_AVE: 7, AMG88xx_TTHL: 14, AMG88xx_TTHH: 15, AMG88xx_INT_OFFSET: 16, AMG88xx_PIXEL_OFFSET: 128,
    AMG88xx_DIFFERENCE: 0, AMG88xx_ABSOLUTE_VALUE: 1, AMG88xx_FPS_10: 0, AMG88xx_FPS_1: 1,
  },
  classes: {
    Adafruit_AMG88xx: {
      make: { '()': () => new Camera() },
      methods: {
        'bool begin(uint8_t address = 0x69)': (m: Machine, d: Camera, address: number) => d.start(m, address),
        'bool begin(uint8_t address, TwoWire* wire)': (m: Machine, d: Camera, address: number, wire: unknown) => d.start(m, address, wireOf(wire)),
        'void readPixels(float* to, uint8_t count = 64)': (m: Machine, d: Camera, to: Ref, count: number) => {
          const bytes = d.many(m, 0x80, Math.min(64, count) * 2);
          for (let i = 0; i < bytes.length; i += 2) to.at[to.i + i / 2] = (((bytes[i]! | (bytes[i + 1]! << 8)) << 20) >> 20) / 4;
        },
        'void readPixelsRaw(uint8_t* to, uint8_t count = 64)': (m: Machine, d: Camera, to: Ref, count: number) => d.many(m, 0x80, Math.min(64, count) * 2).forEach((b, i) => (to.at[to.i + i] = b)),
        'float readThermistor()': (m: Machine, d: Camera) => {
          const [low, high] = d.read(m, 14, 2);
          const size = (low! | ((high! & 7) << 8)) / 16;
          return high! & 8 ? -size : size;
        },
        'void setMovingAverageMode(bool on)': (m: Machine, d: Camera, on: number) => void d.write(m, 7, on ? 0x20 : 0),
        'void enableInterrupt()': (m: Machine, d: Camera) => void d.change(m, 3, 1, 1),
        'void disableInterrupt()': (m: Machine, d: Camera) => void d.change(m, 3, 1, 0),
        'void setInterruptMode(uint8_t mode)': (m: Machine, d: Camera, mode: number) => void d.change(m, 3, 2, mode ? 2 : 0),
        'void getInterrupt(uint8_t* to, uint8_t size = 8)': (m: Machine, d: Camera, to: Ref, size: number) => d.many(m, 16, Math.min(8, size)).forEach((b, i) => (to.at[to.i + i] = b)),
        'void clearInterrupt()': (m: Machine, d: Camera) => void d.write(m, 1, 0x30),
        // Without a third number the library takes 95 percent of the upper limit.
        'void setInterruptLevels(float high, float low)': (m: Machine, d: Camera, high: number, low: number) => d.levels(m, high, low, high * 0.95),
        'void setInterruptLevels(float high, float low, float hysteresis)': (m: Machine, d: Camera, high: number, low: number, back: number) => d.levels(m, high, low, back),
      },
    },
  },
  needs: ['Wire.h'],
};
