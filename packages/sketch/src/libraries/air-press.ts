import { takes } from '../core.ts';
import { pressCelsiusOf, pressPascalsOf, pressTrimOf, UNITS, type PressTrim } from '../devices/air-press.ts';
import type { Functions, Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { Cable, heightOf, pointed, steps, wireOf, type Four } from './air-link.ts';
import { giveEvent, OneSensor } from './climate-sensor.ts';
import { enumOf, until } from './measure-link.ts';
import { SPI_OBJECT, type Spi } from './spi.ts';
import type { TwoWire } from './wire.ts';

/** A chip that a program starts with begin_I2C or begin_SPI. */
interface Starts {
  begin(m: Machine, address: number, wire?: TwoWire, four?: Four): number;
}
const starting = (address: number, id: string): Functions => ({
  [`bool begin_I2C(uint8_t i2c_addr = ${address}, TwoWire* wire = 0${id})`]: (m: Machine, d: Starts, at: number, wire: unknown) => d.begin(m, at, wireOf(wire)),
  [`bool begin_SPI(uint8_t cs_pin, SPIClass* theSPI = 0${id})`]: (m: Machine, d: Starts, select: number, spi: unknown) => d.begin(m, 0, undefined, { select, spi: pointed<Spi>(spi) ?? SPI_OBJECT }),
  [`bool begin_SPI(int8_t cs_pin, int8_t sck_pin, int8_t miso_pin, int8_t mosi_pin${id})`]: (m: Machine, d: Starts, select: number, clock: number, back: number, out: number) => d.begin(m, 0, undefined, { select, pins: { clock, out, in: back } }),
});
const MODE = { idle: 0, warm: 2, both: 7 } as const;

class Dps extends Cable implements Starts {
  private trim: PressTrim | undefined;
  private warmUnit: number = UNITS[0];
  private pressUnit: number = UNITS[0];
  celsius = NaN;
  hectopascal = NaN;
  constructor() {
    super('DPS310', 0x77);
  }

  begin(m: Machine, address: number, wire?: TwoWire, four?: Four): number {
    this.trim = undefined;
    if (four) this.attach(m, four);
    else {
      this.four = undefined;
      this.open(m, address, wire);
    }
    if (this.read(m, 0x0d, 1)[0] !== 0x10) return 0;
    this.write(m, 0x0c, 0x89);
    const ready = (bits: number) => ((this.read(m, 0x08, 1)[0] ?? 0) & bits) === bits;
    const end = m.time + 1e6;
    let set = false;
    m.time += 10_000;
    return until(
      m,
      Infinity,
      1000,
      () => {
        if (m.time > end) return 0;
        if (!set) {
          if (!ready(0xc0)) return undefined;
          this.trim = pressTrimOf(this.read(m, 0x10, 18));
          this.configure(m, 0x06, 6, 6);
          this.configure(m, 0x07, 6, 6);
          this.write(m, 0x08, MODE.both);
          set = true;
        }
        return ready(0x30) ? 1 : undefined;
      },
      0,
    ) as number;
  }

  reset(m: Machine): number {
    this.write(m, 0x0c, 0x89);
    return steps(m, [10_000, () => 0]);
  }

  configure(m: Machine, at: 0x06 | 0x07, rate: number, many: number): void {
    const warm = at === 0x07;
    // The degrees are measured where the numbers of the maker come from.
    const source = warm ? (this.read(m, 0x28, 1)[0] ?? 0) & 0x80 : 0;
    this.write(m, at, source | (rate << 4) | many);
    this[warm ? 'warmUnit' : 'pressUnit'] = UNITS[many]!;
    const bit = warm ? 8 : 4;
    const config = this.read(m, 0x09, 1)[0] ?? 0;
    this.write(m, 0x09, many > 3 ? config | bit : config & ~bit);
  }
  has(m: Machine, bit: number): number {
    return (this.read(m, 0x08, 1)[0] ?? 0) & bit ? 1 : 0;
  }

  look(m: Machine): boolean {
    const { trim } = this;
    if (!this.opened(m, 'begin_I2C') || !trim) return false;
    const [p, t] = [this.read(m, 0x00, 3), this.read(m, 0x03, 3)];
    if (p.length < 3 || t.length < 3) return false;
    takes(m, 300);
    const count = ([a, b, c]: number[]) => ((a! << 24) | (b! << 16) | (c! << 8)) >> 8;
    const warm = count(t) / this.warmUnit;
    this.celsius = Math.fround(pressCelsiusOf(trim, warm));
    this.hectopascal = Math.fround(pressPascalsOf(trim, count(p) / this.pressUnit, warm) / 100);
    return true;
  }
  give(m: Machine, warm: unknown, press: unknown): number {
    if (!this.look(m)) return 0;
    giveEvent(m, warm, 'temperature', [this.celsius], 310);
    giveEvent(m, press, 'pressure', [this.hectopascal], 311);
    return 1;
  }
}

const DPS310: Library = {
  code: `${enumOf('dps310_rate_t', 'DPS310_1HZ DPS310_2HZ DPS310_4HZ DPS310_8HZ DPS310_16HZ DPS310_32HZ DPS310_64HZ DPS310_128HZ')}
${enumOf('dps310_oversample_t', 'DPS310_1SAMPLE DPS310_2SAMPLES DPS310_4SAMPLES DPS310_8SAMPLES DPS310_16SAMPLES DPS310_32SAMPLES DPS310_64SAMPLES DPS310_128SAMPLES')}
typedef enum { DPS310_IDLE = 0, DPS310_ONE_PRESSURE = 1, DPS310_ONE_TEMPERATURE = 2, DPS310_CONT_PRESSURE = 5, DPS310_CONT_TEMP = 6, DPS310_CONT_PRESTEMP = 7 } dps310_mode_t;`,
  classes: {
    Adafruit_DPS310: {
      make: { '()': () => new Dps() },
      methods: {
        ...starting(0x77, ''),
        'void reset()': (m: Machine, d: Dps) => d.reset(m),
        'void setMode(dps310_mode_t mode)': (m: Machine, d: Dps, mode: number) => void d.write(m, 0x08, mode),
        'void configurePressure(dps310_rate_t rate, dps310_oversample_t os)': (m: Machine, d: Dps, rate: number, many: number) => d.configure(m, 0x06, rate, many),
        'void configureTemperature(dps310_rate_t rate, dps310_oversample_t os)': (m: Machine, d: Dps, rate: number, many: number) => d.configure(m, 0x07, rate, many),
        'bool pressureAvailable()': (m: Machine, d: Dps) => d.has(m, 0x10),
        'bool temperatureAvailable()': (m: Machine, d: Dps) => d.has(m, 0x20),
        'float readAltitude(float seaLevelhPa = 1013.25)': (m: Machine, d: Dps, sea: number) => (d.look(m) ? heightOf(d.hectopascal, sea) : 0),
        'bool getEvents(sensors_event_t* temp_event, sensors_event_t* pressure_event)': (m: Machine, d: Dps, warm: unknown, press: unknown) => d.give(m, warm, press),
        'Adafruit_Sensor* getTemperatureSensor()': (_m: Machine, d: Dps) => new OneSensor('DPS310', 'temperature', 310, [-40, 85, 0.5], (m) => (d.look(m), d.celsius)).address,
        'Adafruit_Sensor* getPressureSensor()': (_m: Machine, d: Dps) => new OneSensor('DPS310', 'pressure', 311, [300, 1200, 0.002], (m) => (d.look(m), d.hectopascal)).address,
      },
    },
  },
  constants: { DPS310_I2CADDR_DEFAULT: 0x77 },
  needs: ['Wire.h', 'SPI.h', 'Adafruit_Sensor.h'],
};

class Lps extends Cable implements Starts {
  celsius = 0;
  hectopascal = 0;
  rate = 3;
  constructor() {
    super('LPS22', 0x5d);
  }

  begin(m: Machine, address: number, wire?: TwoWire, four?: Four): number {
    if (four) this.attach(m, four);
    else {
      this.four = undefined;
      this.open(m, address, wire);
    }
    if (this.read(m, 0x0f, 1)[0] !== 0xb1) return 0;
    this.write(m, 0x11, 0x14);
    return steps(m, [2000, () => (this.speed(m, 3), undefined)], [50_000, () => 1]);
  }
  speed(m: Machine, rate: number): void {
    this.rate = rate;
    this.write(m, 0x10, rate << 4);
  }

  /** With the rate ONE_SHOT each question starts a measurement of its own. */
  look(m: Machine, then: () => unknown): unknown {
    if (!this.opened(m, 'begin_I2C')) return then();
    const take = () => {
      const [p, t] = [this.read(m, 0x28, 3), this.read(m, 0x2b, 2)];
      takes(m, 120);
      if (p.length === 3) this.hectopascal = Math.fround((((p[2]! << 24) | (p[1]! << 16) | (p[0]! << 8)) >> 8) / 4096);
      if (t.length === 2) this.celsius = Math.fround((((t[1]! << 24) | (t[0]! << 16)) >> 16) / 100);
      return then();
    };
    if (this.rate) return take();
    this.write(m, 0x11, 0x11);
    return until(m, 1e6, 1000, () => ((this.read(m, 0x11, 1)[0] ?? 0) & 1 ? undefined : take()), 0);
  }
}

/** The class Adafruit_LPS25 of the same library is left out: it is for another chip, the LPS25HB. */
const LPS2X: Library = {
  code: enumOf('lps22_rate_t', 'LPS22_RATE_ONE_SHOT LPS22_RATE_1_HZ LPS22_RATE_10_HZ LPS22_RATE_25_HZ LPS22_RATE_50_HZ LPS22_RATE_75_HZ'),
  classes: {
    Adafruit_LPS22: {
      make: { '()': () => new Lps() },
      methods: {
        ...starting(0x5d, ', int32_t sensor_id = 0'),
        'void reset()': (m: Machine, d: Lps) => (d.write(m, 0x11, 0x14), steps(m, [2000, () => 0])),
        'lps22_rate_t getDataRate()': (m: Machine, d: Lps) => ((d.read(m, 0x10, 1)[0] ?? 0) >> 4) & 7,
        'void setDataRate(lps22_rate_t data_rate)': (m: Machine, d: Lps, rate: number) => d.speed(m, rate),
        'void setPresThreshold(uint16_t hPa_delta)': (m: Machine, d: Lps, by: number) => {
          d.write(m, 0x0c, (by * 16) & 255);
          d.write(m, 0x0d, ((by * 16) >> 8) & 255);
        },
        'void configureInterrupt(bool activelow, bool opendrain, bool data_ready, bool pres_high = false, bool pres_low = false, bool fifo_full = false, bool fifo_watermark = false, bool fifo_overflow = false)': (m: Machine, d: Lps, low: number, open: number, ready: number, over: number, under: number) => {
          if (over || under) d.write(m, 0x0b, 8 | (under ? 2 : 0) | (over ? 1 : 0));
          d.write(m, 0x12, (low ? 0x80 : 0) | (open ? 0x40 : 0) | (ready ? 4 : 0) | (under ? 2 : 0) | (over ? 1 : 0));
        },
        'bool getEvent(sensors_event_t* pressure, sensors_event_t* temp)': (m: Machine, d: Lps, press: unknown, warm: unknown) =>
          d.look(m, () => {
            giveEvent(m, press, 'pressure', [d.hectopascal], 0x26);
            giveEvent(m, warm, 'temperature', [d.celsius], 0x25);
            return 1;
          }),
        'Adafruit_Sensor* getTemperatureSensor()': (_m: Machine, d: Lps) => new OneSensor('LPS2X_T', 'temperature', 0x25, [-30, 105, 0.00125], (m) => (d.look(m, () => 0), d.celsius)).address,
        'Adafruit_Sensor* getPressureSensor()': (_m: Machine, d: Lps) => new OneSensor('LPS2X_P', 'pressure', 0x26, [260, 1260, 0.000244], (m) => (d.look(m, () => 0), d.hectopascal)).address,
      },
    },
  },
  constants: { LPS2X_I2CADDR_DEFAULT: 0x5d },
  needs: ['Wire.h', 'SPI.h', 'Adafruit_Sensor.h'],
};

export const PRESS_LIBRARIES: Record<string, Library> = { 'Adafruit_DPS310.h': DPS310, 'Adafruit_LPS2X.h': LPS2X };
