import { takes } from '../core.ts';
import { smallCelsiusOf, smallPascalsOf, smallTime, smallTrimOf, type SmallTrim } from '../devices/air-bmp3.ts';
import type { Functions, Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { Cable, heightOf, type Four } from './air-link.ts';
import { SPI_OBJECT, type Spi } from './spi.ts';
import type { TwoWire } from './wire.ts';

/** The BMP388 or BMP390 of Adafruit_BMP3XX.h. */
class Bmp3xx extends Cable {
  override blanks = 1;
  private trim: SmallTrim | undefined;
  id = 0;
  private warm = 0;
  private press = 0;
  private filter = 0;
  private rate = 0;
  temperature = 0;
  pressure = 0;
  constructor() {
    super('BMP3xx', 0x77);
  }

  begin(m: Machine, address: number, wire?: TwoWire, four?: Four): number {
    this.trim = undefined;
    if (four) this.attach(m, four);
    else this.open(m, address, wire);
    if (!this.write(m, 0x7e, 0xb6)) return 0;
    m.time += 10_000;
    this.id = this.read(m, 0x00, 1)[0] ?? 0;
    if (this.id !== 0x50 && this.id !== 0x60) return 0;
    this.trim = smallTrimOf(this.read(m, 0x31, 21));
    Object.assign(this, { warm: 0, press: 0, filter: 0, rate: 3 });
    return 1;
  }
  set(name: 'warm' | 'press' | 'filter' | 'rate', n: number, top: number): number {
    if (n > top) return 0;
    this[name] = n;
    return 1;
  }

  /** One measurement by order. `then` gets whether it worked. */
  measure(m: Machine, then: (good: boolean) => unknown): number {
    const { trim, warm, press } = this;
    if (!this.opened(m, 'begin_I2C') || !trim) return then(false) as number;
    const sent = ([[0x1c, (warm << 3) | press], [0x1f, this.filter << 1], [0x1d, this.rate], [0x1b, 0x13]] as const).every(([at, value]) => this.write(m, at, value));
    if (!sent) return then(false) as number;
    const until = m.time + smallTime(press, warm) * 1e6 + 200;
    m.wait = {
      until,
      test: () => {
        if (m.time < until) return undefined;
        const bytes = this.read(m, 0x04, 6);
        if (bytes.length < 6) return then(false);
        takes(m, 500);
        const raw = (i: number) => bytes[i]! + bytes[i + 1]! * 256 + bytes[i + 2]! * 65536;
        this.temperature = smallCelsiusOf(trim, raw(3));
        this.pressure = smallPascalsOf(trim, raw(0), this.temperature);
        return then(true);
      },
    };
    return 0;
  }
}

const methods: Functions = {
  'bool begin_I2C(uint8_t addr = 119)': (m: Machine, d: Bmp3xx, address: number) => d.begin(m, address),
  'bool begin_I2C(uint8_t addr, TwoWire theWire)': (m: Machine, d: Bmp3xx, address: number, wire: TwoWire) => d.begin(m, address, wire),
  'bool begin_SPI(uint8_t cs_pin)': (m: Machine, d: Bmp3xx, select: number) => d.begin(m, 0, undefined, { select, spi: SPI_OBJECT }),
  'bool begin_SPI(uint8_t cs_pin, SPIClass theSPI, uint32_t frequency = 1000000)': (m: Machine, d: Bmp3xx, select: number, spi: Spi) => d.begin(m, 0, undefined, { select, spi }),
  'bool begin_SPI(int8_t cs_pin, int8_t sck_pin, int8_t miso_pin, int8_t mosi_pin, uint32_t frequency = 1000000)': (m: Machine, d: Bmp3xx, select: number, clock: number, back: number, out: number) => d.begin(m, 0, undefined, { select, pins: { clock, out, in: back } }),
  'uint8_t chipID()': (_m: Machine, d: Bmp3xx) => d.id,
  'float readTemperature()': (m: Machine, d: Bmp3xx) => d.measure(m, () => Math.fround(d.temperature)),
  'float readPressure()': (m: Machine, d: Bmp3xx) => d.measure(m, () => Math.fround(d.pressure)),
  'float readAltitude(float seaLevel)': (m: Machine, d: Bmp3xx, sea: number) => d.measure(m, () => heightOf(d.pressure / 100, sea)),
  'bool performReading()': (m: Machine, d: Bmp3xx) => d.measure(m, Number),
  'bool setTemperatureOversampling(uint8_t os)': (_m: Machine, d: Bmp3xx, n: number) => d.set('warm', n, 5),
  'bool setPressureOversampling(uint8_t os)': (_m: Machine, d: Bmp3xx, n: number) => d.set('press', n, 5),
  'bool setIIRFilterCoeff(uint8_t fs)': (_m: Machine, d: Bmp3xx, n: number) => d.set('filter', n, 7),
  'bool setOutputDataRate(uint8_t odr)': (_m: Machine, d: Bmp3xx, n: number) => d.set('rate', n, 17),
};

const count = (names: readonly string[], prefix: string, end = '') => Object.fromEntries(names.map((name, i) => [`${prefix}${name}${end}`, i]));

export const BMP3XX: Library = {
  classes: { Adafruit_BMP3XX: { make: { '()': () => new Bmp3xx() }, methods, fields: { 'double temperature': (d: Bmp3xx) => d.temperature, 'double pressure': (d: Bmp3xx) => d.pressure } } },
  constants: {
    BMP3XX_DEFAULT_ADDRESS: 0x77,
    BMP3_ADDR_I2C_PRIM: 0x76,
    BMP3_ADDR_I2C_SEC: 0x77,
    BMP3_CHIP_ID: 0x50,
    BMP390_CHIP_ID: 0x60,
    BMP3_NO_OVERSAMPLING: 0,
    ...Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`BMP3_OVERSAMPLING_${2 ** n}X`, n])),
    BMP3_IIR_FILTER_DISABLE: 0,
    ...Object.fromEntries([1, 3, 7, 15, 31, 63, 127].map((n, i) => [`BMP3_IIR_FILTER_COEFF_${n}`, i + 1])),
    ...count(['200', '100', '50', '25', '12_5', '6_25', '3_1', '1_5', '0_78', '0_39', '0_2', '0_1', '0_05', '0_02', '0_01', '0_006', '0_003', '0_001'], 'BMP3_ODR_', '_HZ'),
  },
  needs: ['Wire.h', 'SPI.h'],
};
