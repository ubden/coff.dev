import { after, takes } from '../core.ts';
import { celsiusOf, fineOf, pascalsOf, percentOf, trimOf, type Trim } from '../devices/climate-bosch.ts';
import type { Functions, Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { OneSensor } from './climate-sensor.ts';
import { outputs, shift, SPI_OBJECT, type Spi } from './spi.ts';
import type { TwoWire } from './wire.ts';
import { theWire } from './wire.ts';

/** How a program reaches the chip: two wires, or four with the pins it names. */
interface Way {
  wire?: TwoWire;
  spi?: Spi;
  select?: number;
  pins?: { clock: number; out: number; in: number };
}

interface Run {
  wire: TwoWire | undefined;
  address: number;
  id: number;
  trim: Trim | undefined;
  /** Word about the measurement, sent again for each single measurement. */
  how: number;
  shift: number;
}

const NAMES = { 0x60: 'BME280', 0x58: 'BMP280', 0x57: 'BMP280', 0x56: 'BMP280', 0x55: 'BMP180', 0x61: 'BME680' } as Record<number, string>;

/** Height above the sea in metres by the pressure there and here. */
const heightOf = (here: number, sea: number): number => Math.fround(44330 * (1 - (here / sea) ** 0.1903));
const seaOf = (height: number, here: number): number => Math.fround(here / (1 - height / 44330) ** 5.255);
/** Celsius at which water boils under this pressure (Magnus formula). */
const boilingAt = (pressure: number): number => {
  const x = Math.log(pressure / 6.1078);
  return Math.fround((234.175 * x) / (17.08085 - x));
};

/** A BME280 or BMP280 as a program declares it. */
class Barometer {
  readonly humid: boolean;
  private readonly way: Way;
  private readonly runs = new WeakMap<Machine, Run>();
  constructor(humid: boolean, way: Way = {}) {
    this.humid = humid;
    this.way = way;
  }

  private get title(): string {
    return this.humid ? 'BME280' : 'BMP280';
  }

  private read(m: Machine, run: Run, at: number, count: number): number[] {
    if (run.wire) return run.wire.read(m, run.address, at, count);
    return this.swap(m, [at | 0x80, ...new Array<number>(count).fill(0)]).slice(1);
  }
  private write(m: Machine, run: Run, at: number, value: number): void {
    if (run.wire) run.wire.send(m, run.address, [at, value]);
    else this.swap(m, [at & 0x7f, value]);
  }
  private swap(m: Machine, bytes: number[]): number[] {
    const { spi, select, pins } = this.way;
    return pins ? shift(m, { clock: pins.clock, out: pins.out, in: pins.in, select }, bytes, 250_000) : spi!.swap(m, bytes, select);
  }

  /** Whether a chip of the right kind is there. It gets the usual settings then. */
  begin(m: Machine, address: number, id = this.humid ? 0x60 : 0x58, wire = this.way.wire): number {
    const { spi, select, pins } = this.way;
    const run: Run = { wire: select === undefined ? (wire ?? theWire(m)) : undefined, address, id: 0, trim: undefined, how: 0, shift: 0 };
    this.runs.set(m, run);
    if (run.wire && !run.wire.of(m).begun) run.wire.begin(m);
    if (spi && !spi.of(m).begun) spi.begin(m);
    if (!run.wire) outputs(m, select, pins?.clock, pins?.out);
    run.id = this.read(m, run, 0xd0, 1)[0] ?? 0;
    if (run.id !== id) {
      const real = NAMES[run.id];
      const [asked, one] = [this.title, 'Adafruit_'];
      if (real) m.world.note('barometer kind', `Bu adresteki çip ${real}, program ise ${asked} kütüphanesini kullanıyor. ${real === 'BMP280' || real === 'BME280' ? `#include <${one}${real}.h> yaz ve nesneyi ${one}${real} yap.` : ''}`.trim(), `The chip at this address is a ${real}, but the program uses the library for the ${asked}. ${real === 'BMP280' || real === 'BME280' ? `Write #include <${one}${real}.h> and make the object an ${one}${real}.` : ''}`.trim());
      return 0;
    }
    if (this.humid) {
      this.write(m, run, 0xe0, 0xb6);
      m.time += 10_000;
    }
    run.trim = trimOf(this.read(m, run, 0x88, 24), this.humid ? [...this.read(m, run, 0xa1, 1), ...this.read(m, run, 0xe1, 7)] : []);
    this.sampling(m);
    return after(m, 100_000, () => 1);
  }

  /** The chip as `begin` found it. Undefined when that is missing or failed. */
  private run(m: Machine): Run | undefined {
    const run = this.runs.get(m);
    if (!run) m.world.note('barometer begin', `${this.title} okunmuyor, çünkü setup içinde begin(…) yok.`, `The ${this.title} is not read because begin(…) is missing in setup.`);
    return run?.trim ? run : undefined;
  }

  sampling(m: Machine, mode = 3, warm = 5, press = 5, wet = 5, filter = 0, rest = 0): void {
    const run = this.run(m);
    if (!run) return;
    run.how = (warm << 5) | (press << 2) | mode;
    if (this.humid) {
      // Asleep the chip takes every setting.
      this.write(m, run, 0xf4, 0);
      this.write(m, run, 0xf2, wet);
    }
    this.write(m, run, 0xf5, (rest << 5) | (filter << 2));
    this.write(m, run, 0xf4, run.how);
  }

  /** One measurement by order. The program waits until it is over. */
  force(m: Machine): number {
    const run = this.run(m);
    if (!run || (run.how & 3) !== 1) return 0;
    this.write(m, run, 0xf4, run.how);
    m.wait = { until: m.time + 2e6, each: 1000, test: () => ((this.read(m, run, 0xf3, 1)[0] ?? 0) & 8 ? undefined : 1) };
    return 0;
  }

  /** 20 bits from three bytes. Undefined when the chip did not measure this. */
  private count(m: Machine, run: Run, at: number): number | undefined {
    const [a, b, c] = this.read(m, run, at, 3);
    const raw = c === undefined ? 0x80000 : (a! << 12) | (b! << 4) | (c >> 4);
    return raw === 0x80000 ? undefined : raw;
  }
  private fine(m: Machine, run: Run): number | undefined {
    const raw = this.count(m, run, 0xfa);
    takes(m, 120);
    return raw === undefined ? undefined : fineOf(run.trim!, raw) + Math.trunc(((run.shift * 100) * 256) / 5);
  }
  celsius(m: Machine): number {
    const run = this.run(m);
    const fine = run && this.fine(m, run);
    return fine === undefined ? NaN : Math.fround(celsiusOf(fine));
  }
  pascals(m: Machine): number {
    const run = this.run(m);
    const fine = run && this.fine(m, run);
    const raw = fine === undefined ? undefined : this.count(m, run!, 0xf7);
    takes(m, 400);
    return raw === undefined ? NaN : Math.fround(pascalsOf(run!.trim!, raw, fine!));
  }
  percent(m: Machine): number {
    const run = this.run(m);
    const fine = run && this.fine(m, run);
    const [a, b] = fine === undefined ? [] : this.read(m, run!, 0xfd, 2);
    takes(m, 150);
    return b === undefined || (a === 0x80 && b === 0) ? NaN : Math.fround(percentOf(run!.trim!, (a! << 8) | b, fine!));
  }

  id = (m: Machine): number => this.runs.get(m)?.id ?? 0;
  status = (m: Machine): number => {
    const run = this.run(m);
    return run ? (this.read(m, run, 0xf3, 1)[0] ?? 0) : 0;
  };
  restart = (m: Machine): void => {
    const run = this.run(m);
    if (run) this.write(m, run, 0xe0, 0xb6);
  };
  /** Degrees that a program adds to every value. */
  shift(m: Machine, by?: number): number {
    const run = this.run(m);
    if (run && by !== undefined) run.shift = by;
    return run?.shift ?? 0;
  }

  part(kind: 'temperature' | 'pressure' | 'humidity'): OneSensor {
    if (kind === 'temperature') return new OneSensor(this.title, kind, 280, [-40, 85, 0.01], (m) => this.celsius(m));
    if (kind === 'pressure') return new OneSensor(this.title, kind, 280, [300, 1100, 0.012], (m) => Math.fround(this.pascals(m) / 100));
    return new OneSensor(this.title, kind, 280, [0, 100, 3], (m) => this.percent(m));
  }
}

const methods: Functions = {
  'float readTemperature()': (m: Machine, d: Barometer) => d.celsius(m),
  'float readPressure()': (m: Machine, d: Barometer) => d.pascals(m),
  'float readAltitude(float seaLevel = 1013.25)': (m: Machine, d: Barometer, sea: number) => heightOf(d.pascals(m) / 100, sea),
  'float seaLevelForAltitude(float altitude, float pressure)': (_m: Machine, _d: Barometer, height: number, here: number) => seaOf(height, here),
  'bool takeForcedMeasurement()': (m: Machine, d: Barometer) => d.force(m),
  'uint32_t sensorID()': (m: Machine, d: Barometer) => d.id(m),
  'Adafruit_Sensor* getTemperatureSensor()': (_m: Machine, d: Barometer) => d.part('temperature').address,
  'Adafruit_Sensor* getPressureSensor()': (_m: Machine, d: Barometer) => d.part('pressure').address,
};

const ways = (humid: boolean): Functions => ({
  '(int8_t select)': (_m: Machine, select: number) => new Barometer(humid, { spi: SPI_OBJECT, select }),
  '(int8_t select, SPIClass spi)': (_m: Machine, select: number, spi: Spi) => new Barometer(humid, { spi, select }),
  '(int8_t select, int8_t mosi, int8_t miso, int8_t sck)': (_m: Machine, select: number, out: number, back: number, clock: number) => new Barometer(humid, { select, pins: { clock, out, in: back } }),
});

/** Settings with the name of the class in front. */
const named = (cls: string, rest: readonly string[]): Record<string, number> =>
  Object.fromEntries(
    [
      ...Object.entries({ MODE_SLEEP: 0, MODE_FORCED: 1, MODE_NORMAL: 3 }),
      ...['NONE', 'X1', 'X2', 'X4', 'X8', 'X16'].map((name, i) => [`SAMPLING_${name}`, i] as const),
      ...['OFF', 'X2', 'X4', 'X8', 'X16'].map((name, i) => [`FILTER_${name}`, i] as const),
      ...rest.map((name, i) => [`STANDBY_MS_${name}`, i] as const),
    ].map(([name, v]) => [`${cls}::${name}`, v]),
  );

const needs = ['Wire.h', 'SPI.h', 'Adafruit_Sensor.h'];

export const BME280: Library = {
  classes: {
    Adafruit_BME280: {
      make: { '()': () => new Barometer(true), ...ways(true) },
      methods: {
        ...methods,
        'bool begin(uint8_t address = 119)': (m: Machine, d: Barometer, address: number) => d.begin(m, address),
        'bool begin(uint8_t address, TwoWire wire)': (m: Machine, d: Barometer, address: number, wire: TwoWire) => d.begin(m, address, undefined, wire),
        'float readHumidity()': (m: Machine, d: Barometer) => d.percent(m),
        'void setSampling(int mode = 3, int temperature = 5, int pressure = 5, int humidity = 5, int filter = 0, int standby = 0)': (m: Machine, d: Barometer, ...how: number[]) => d.sampling(m, ...how),
        'float getTemperatureCompensation()': (m: Machine, d: Barometer) => d.shift(m),
        'void setTemperatureCompensation(float degrees)': (m: Machine, d: Barometer, by: number) => void d.shift(m, by),
        'Adafruit_Sensor* getHumiditySensor()': (_m: Machine, d: Barometer) => d.part('humidity').address,
      },
    },
  },
  constants: { BME280_ADDRESS: 0x77, BME280_ADDRESS_ALTERNATE: 0x76, ...named('Adafruit_BME280', ['0_5', '62_5', '125', '250', '500', '1000', '10', '20']) },
  needs,
};

export const BMP280: Library = {
  classes: {
    Adafruit_BMP280: {
      make: { '()': () => new Barometer(false), '(TwoWire wire)': (_m: Machine, wire: TwoWire) => new Barometer(false, { wire }), ...ways(false) },
      methods: {
        ...methods,
        'bool begin(uint8_t address = 119, uint8_t id = 88)': (m: Machine, d: Barometer, address: number, id: number) => d.begin(m, address, id),
        'void setSampling(int mode = 3, int temperature = 5, int pressure = 5, int filter = 0, int standby = 0)': (m: Machine, d: Barometer, mode: number, warm: number, press: number, filter: number, rest: number) => d.sampling(m, mode, warm, press, 0, filter, rest),
        'uint8_t getStatus()': (m: Machine, d: Barometer) => d.status(m),
        'void reset()': (m: Machine, d: Barometer) => d.restart(m),
        'float waterBoilingPoint(float pressure)': (_m: Machine, _d: Barometer, pressure: number) => boilingAt(pressure),
      },
    },
  },
  constants: { BMP280_ADDRESS: 0x77, BMP280_ADDRESS_ALT: 0x76, BMP280_CHIPID: 0x58, ...named('Adafruit_BMP280', ['1', '63', '125', '250', '500', '1000', '2000', '4000']) },
  needs,
};
