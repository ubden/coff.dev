import { takes } from '../core.ts';
import { cyclesOf, gasFineOf, gasPascalsOf, gasPercentOf, gasTimes, gasTrimOf, heatCodeOf, ohmsOf, type GasTrim } from '../devices/air-bosch-gas.ts';
import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { Cable, heightOf, type Four } from './air-link.ts';
import { SPI_OBJECT, type Spi } from './spi.ts';
import type { TwoWire } from './wire.ts';

const f = Math.fround;

/** The BME680 or BME688 of Adafruit_BME680.h. */
class Bme680 extends Cable {
  private trim: GasTrim | undefined;
  private newer = false;
  private page = -1;
  // Settings that go to the chip with each order.
  private often = { warm: 0, press: 0, wet: 0 };
  private filter = 0;
  private heat = { celsius: 0, ms: 0 };
  /** Milliseconds of the board at which the order was given, and how long it takes. */
  private from: number | undefined;
  private lasts = 0;
  private fine = 25 * 5120;
  temperature = 0;
  pressure = 0;
  humidity = 0;
  gas = 0;

  private readonly wires: Four | undefined;
  constructor(wire?: TwoWire, four?: Four) {
    super('BME680', 0x77);
    this.wire = wire;
    this.wires = four;
  }

  // The memory has two halves for SPI. The library turns the page when it needs the other one.
  protected override named(m: Machine, at: number): number {
    const page = at === 0x73 ? this.page : at < 0x80 ? 0x10 : 0;
    if (page !== this.page) {
      this.page = page;
      this.write(m, 0x73, page);
    }
    return at & 0x7f;
  }

  start(m: Machine, address: number, usual: number): number {
    this.page = -1;
    this.trim = undefined;
    if (this.wires) this.attach(m, this.wires);
    else this.open(m, address);
    if (!this.write(m, 0xe0, 0xb6)) return 0;
    this.page = -1;
    m.time += 10_000;
    if (this.read(m, 0xd0, 1)[0] !== 0x61) return 0;
    this.newer = this.read(m, 0xf0, 1)[0] === 1;
    const parts = [[0x00, 5], [0x8a, 23], [0xe1, 14]].map(([at, count]) => ({ at: at!, bytes: this.read(m, at!, count!) }));
    this.trim = gasTrimOf((place) => parts.map(({ at, bytes }) => bytes[place - at]).find((b) => b !== undefined) ?? 0);
    if (usual) {
      this.often = { warm: 4, press: 3, wet: 2 };
      this.filter = 2;
      this.heat = { celsius: 320, ms: 150 };
    }
    return 1;
  }

  often1(name: 'warm' | 'press' | 'wet', n: number): number {
    if (n > 5) return 0;
    this.often[name] = n;
    return 1;
  }
  smooth(n: number): number {
    if (n > 7) return 0;
    this.filter = n;
    return 1;
  }
  heater(celsius: number, ms: number): number {
    this.heat = { celsius, ms };
    return 1;
  }

  /** Gives the order. The value is the time at which the values will be there, 0 for a failure. */
  launch(m: Machine): number {
    if (!this.opened(m) || !this.trim) return 0;
    if (this.from !== undefined) return this.from + this.lasts;
    const { warm, press, wet } = this.often;
    const { celsius, ms } = this.heat;
    const on = celsius > 0 && ms > 0;
    // Six bits for the time, counted once, 4, 16 or 64 times.
    let [part, times] = [on ? Math.min(ms, 4032) : 0, 0];
    for (; part > 63; times++) part = Math.floor(part / 4);
    const rows = [[0x5a, on ? heatCodeOf(this.trim, celsius, this.temperature || 25) : 0], [0x64, part | (times << 6)], [0x70, on ? 0 : 8], [0x71, on ? (this.newer ? 0x20 : 0x10) : 0], [0x72, wet], [0x75, this.filter << 2], [0x74, (warm << 5) | (press << 2) | 1]] as const;
    for (const [at, value] of rows) if (!this.write(m, at, value)) return 0;
    const [look, gas] = gasTimes(cyclesOf(warm, press, wet));
    this.lasts = Math.ceil(look * 1000 + (on ? part * 4 ** times + gas * 1000 : 0));
    this.from = Math.floor(m.time / 1000);
    return this.from + this.lasts;
  }
  /** Milliseconds until the values are there. -1: no order was given. */
  left(m: Machine): number {
    return this.from === undefined ? -1 : Math.max(0, this.from + this.lasts - Math.floor(m.time / 1000));
  }

  /** Waits for the values of the last order, or gives one first. */
  finish(m: Machine, then: (good: boolean) => unknown): number {
    if (!this.launch(m)) return then(false) as number;
    const until = m.time + this.left(m) * 1000;
    m.wait = {
      until: Infinity,
      each: 1000,
      test: () => {
        if (m.time < until) return undefined;
        const [state] = this.read(m, 0x1d, 1);
        // Still at work: it looks again a little later.
        if (state !== undefined && !(state & 0x80) && m.time < until + 100_000) return undefined;
        this.from = undefined;
        return then(state !== undefined && !!(state & 0x80) && this.take(m));
      },
    };
    return 0;
  }

  private take(m: Machine): boolean {
    const bytes = this.read(m, 0x1f, 15);
    if (bytes.length < 15) return false;
    takes(m, 900);
    const [trim, { warm, press, wet }] = [this.trim!, this.often];
    const raw = (i: number) => bytes[i]! * 4096 + bytes[i + 1]! * 16 + (bytes[i + 2]! >> 4);
    this.fine = gasFineOf(trim, raw(3));
    this.temperature = warm ? f(this.fine / 5120) : NaN;
    this.pressure = press ? Math.floor(gasPascalsOf(trim, raw(0), this.fine)) : 0;
    this.humidity = wet ? f(gasPercentOf(trim, bytes[6]! * 256 + bytes[7]!, this.fine)) : NaN;
    const [high, low] = [bytes[this.newer ? 13 : 11]!, bytes[this.newer ? 14 : 12]!];
    // Only a hot layer and a real measurement count.
    this.gas = (low & 0x30) === 0x30 ? Math.floor(ohmsOf(this.newer, (high << 2) | (low >> 6), low & 15, trim.slip)) : 0;
    return true;
  }
}

const spis = {
  '(int8_t cs)': (_m: Machine, select: number) => new Bme680(undefined, { select, spi: SPI_OBJECT }),
  '(int8_t cs, SPIClass theSPI)': (_m: Machine, select: number, spi: Spi) => new Bme680(undefined, { select, spi }),
  '(int8_t cspin, int8_t mosipin, int8_t misopin, int8_t sckpin)': (_m: Machine, select: number, out: number, back: number, clock: number) => new Bme680(undefined, { select, pins: { clock, out, in: back } }),
};

const count = (names: readonly string[], prefix: string) => Object.fromEntries(names.map((name, i) => [`${prefix}${name}`, i]));

export const BME680: Library = {
  classes: {
    Adafruit_BME680: {
      make: { '()': () => new Bme680(), '(TwoWire theWire)': (_m: Machine, wire: TwoWire) => new Bme680(wire), ...spis },
      methods: {
        'bool begin(uint8_t addr = 119, bool initSettings = true)': (m: Machine, d: Bme680, address: number, usual: number) => d.start(m, address, usual),
        'bool performReading()': (m: Machine, d: Bme680) => d.finish(m, Number),
        'uint32_t beginReading()': (m: Machine, d: Bme680) => d.launch(m),
        'bool endReading()': (m: Machine, d: Bme680) => d.finish(m, Number),
        'int remainingReadingMillis()': (m: Machine, d: Bme680) => d.left(m),
        'float readTemperature()': (m: Machine, d: Bme680) => d.finish(m, () => d.temperature),
        'float readPressure()': (m: Machine, d: Bme680) => d.finish(m, () => d.pressure),
        'float readHumidity()': (m: Machine, d: Bme680) => d.finish(m, () => d.humidity),
        'uint32_t readGas()': (m: Machine, d: Bme680) => d.finish(m, () => d.gas),
        'float readAltitude(float seaLevel)': (m: Machine, d: Bme680, sea: number) => d.finish(m, () => heightOf(d.pressure / 100, sea)),
        'bool setTemperatureOversampling(uint8_t os)': (_m: Machine, d: Bme680, n: number) => d.often1('warm', n),
        'bool setPressureOversampling(uint8_t os)': (_m: Machine, d: Bme680, n: number) => d.often1('press', n),
        'bool setHumidityOversampling(uint8_t os)': (_m: Machine, d: Bme680, n: number) => d.often1('wet', n),
        'bool setIIRFilterSize(uint8_t fs)': (_m: Machine, d: Bme680, n: number) => d.smooth(n),
        'bool setGasHeater(uint16_t heaterTemp, uint16_t heaterTime)': (_m: Machine, d: Bme680, celsius: number, ms: number) => d.heater(celsius, ms),
        // The pause only counts for a mode that this library never uses.
        'bool setODR(uint8_t odr)': (_m: Machine, _d: Bme680, n: number) => Number(n <= 8),
      },
      fields: { 'float temperature': (d: Bme680) => d.temperature, 'uint32_t pressure': (d: Bme680) => d.pressure, 'float humidity': (d: Bme680) => d.humidity, 'uint32_t gas_resistance': (d: Bme680) => d.gas },
    },
  },
  constants: {
    BME68X_DEFAULT_ADDRESS: 0x77,
    BME680_DEFAULT_ADDRESS: 0x77,
    ...count(['NONE', '1X', '2X', '4X', '8X', '16X'], 'BME680_OS_'),
    ...count(['0', '1', '3', '7', '15', '31', '63', '127'], 'BME680_FILTER_SIZE_'),
    'Adafruit_BME680::reading_not_started': -1,
    'Adafruit_BME680::reading_complete': 0,
  },
  needs: ['Wire.h', 'SPI.h'],
};

/** The library that Bosch gives away only as a finished file for each chip. What it does inside is not public, so it is not here. */
export const BSEC: Library = { instead: { avr: 'Adafruit_BME680.h', esp32: 'Adafruit_BME680.h', esp8266: 'Adafruit_BME680.h', rp2040: 'Adafruit_BME680.h', other: 'Adafruit_BME680.h' } };
