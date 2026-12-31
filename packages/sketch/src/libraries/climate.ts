import { after, takes } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { BME280, BMP280 } from './climate-bosch.ts';
import { DHT, DHT_ESP, DHT_U, giveBoth } from './climate-dht.ts';
import { DALLAS, ONE_WIRE } from './climate-onewire.ts';
import { ADAFRUIT_SENSOR, OneSensor } from './climate-sensor.ts';
import type { TwoWire } from './wire.ts';
import { theWire } from './wire.ts';

/** The AHT20 as a program declares it. */
class Aht {
  private readonly runs = new WeakMap<Machine, { wire: TwoWire; address: number; id: number; good: boolean; wet: number; warm: number }>();

  begin(m: Machine, wire: TwoWire, id: number, address: number): number {
    const run = { wire, address, id, good: false, wet: NaN, warm: NaN };
    this.runs.set(m, run);
    return after(m, 20_000, () => {
      if (!wire.of(m).begun) wire.begin(m);
      // Start again, then load the values of the maker. Both take a moment.
      if (wire.send(m, address, [0xba])) return 0;
      m.time += 20_000;
      wire.send(m, address, [0xbe, 0x08, 0]);
      m.time += 10_000;
      run.good = ((wire.ask(m, address, 1)[0] ?? 0) & 8) > 0;
      return Number(run.good);
    });
  }

  private run(m: Machine) {
    const run = this.runs.get(m);
    if (!run) m.world.note('aht begin', 'AHT20 okunmuyor, çünkü setup içinde aht.begin(); yok.', 'The AHT20 is not read because aht.begin(); is missing in setup.');
    return run?.good ? run : undefined;
  }
  status(m: Machine): number {
    const run = this.run(m);
    return run ? (run.wire.ask(m, run.address, 1)[0] ?? 0xff) : 0xff;
  }

  /** Orders a measurement and waits for it. `then` gets both values. */
  measure(m: Machine, then: (wet: number, warm: number, id: number) => void): number {
    const run = this.run(m);
    if (!run || run.wire.send(m, run.address, [0xac, 0x33, 0])) return 0;
    m.wait = {
      until: m.time + 1e6,
      each: 10_000,
      test: () => {
        const [state] = run.wire.ask(m, run.address, 1);
        if (state === undefined) return 0;
        if (state & 0x80) return undefined;
        const [, a, b, c, d, e] = run.wire.ask(m, run.address, 6);
        if (e === undefined) return 0;
        takes(m, 60);
        run.wet = Math.fround((((a! << 12) | (b! << 4) | (c! >> 4)) * 100) / 2 ** 20);
        run.warm = Math.fround(((((c! & 15) << 16) | (d! << 8) | e) * 200) / 2 ** 20 - 50);
        then(run.wet, run.warm, run.id);
        return 1;
      },
    };
    return 0;
  }

  /** One of the two values as a sensor of its own. It gives what was measured last. */
  part(m: Machine, kind: 'temperature' | 'humidity'): OneSensor {
    const range = kind === 'temperature' ? ([-40, 85, 0.01] as const) : ([0, 100, 0.024] as const);
    const value = () => this.runs.get(m)?.[kind === 'temperature' ? 'warm' : 'wet'] ?? NaN;
    return new OneSensor('AHTx0', kind, this.runs.get(m)?.id ?? 0, range, value);
  }
}

const AHTX0: Library = {
  classes: {
    Adafruit_AHTX0: {
      make: { '()': () => new Aht() },
      methods: {
        'bool begin()': (m: Machine, d: Aht) => d.begin(m, theWire(m), 0, 0x38),
        'bool begin(TwoWire wire, int32_t id = 0, uint8_t address = 56)': (m: Machine, d: Aht, wire: TwoWire, id: number, address: number) => d.begin(m, wire, id, address),
        'bool getEvent(sensors_event_t* humidity, sensors_event_t* temperature)': (m: Machine, d: Aht, humidity: unknown, temperature: unknown) => d.measure(m, (wet, warm) => giveBoth(m, humidity, temperature, wet, warm)),
        'uint8_t getStatus()': (m: Machine, d: Aht) => d.status(m),
        'Adafruit_Sensor* getTemperatureSensor()': (m: Machine, d: Aht) => d.part(m, 'temperature').address,
        'Adafruit_Sensor* getHumiditySensor()': (m: Machine, d: Aht) => d.part(m, 'humidity').address,
      },
    },
  },
  constants: { AHTX0_I2CADDR_DEFAULT: 0x38, AHTX0_CMD_CALIBRATE: 0xe1, AHTX0_CMD_TRIGGER: 0xac, AHTX0_CMD_SOFTRESET: 0xba, AHTX0_STATUS_BUSY: 0x80, AHTX0_STATUS_CALIBRATED: 0x08 },
  needs: ['Wire.h', 'Adafruit_Sensor.h'],
};

/** Factory setting for the time of a measurement. */
const USUAL = 69;
const MODES = [0x10, 0x11, 0x13, 0x20, 0x21, 0x23];

/** The light sensor BH1750 as a program declares it. */
class Light {
  private readonly first: number;
  private readonly runs = new WeakMap<Machine, { address: number; wire: TwoWire | undefined; mode: number; time: number; at: number }>();
  constructor(address: number) {
    this.first = address;
  }
  private of(m: Machine) {
    let s = this.runs.get(m);
    if (!s) this.runs.set(m, (s = { address: this.first, wire: undefined, mode: 0, time: USUAL, at: 0 }));
    return s;
  }
  private send(m: Machine, ...orders: number[]): boolean {
    const s = this.of(m);
    // Each order is a message of its own.
    return orders.every((o) => (s.wire ?? theWire(m)).send(m, s.address, [o]) === 0);
  }

  begin(m: Machine, mode: number, address: number, wire?: TwoWire): number {
    const s = this.of(m);
    if (wire) s.wire = wire;
    if (address) s.address = address;
    return Number(this.configure(m, mode) && this.time(m, USUAL));
  }
  configure(m: Machine, mode: number): boolean {
    const s = this.of(m);
    if (!MODES.includes(mode) || !this.send(m, mode)) return false;
    m.time += 10_000;
    s.mode = mode;
    s.at = m.time;
    return true;
  }
  /** The time for one measurement, 31 to 254. A new one needs the order for the measurement again. */
  time(m: Machine, value: number): boolean {
    const s = this.of(m);
    if (value < 31 || value > 254 || !this.send(m, 0x40 | (value >> 5), 0x60 | (value & 31), s.mode)) return false;
    m.time += 10_000;
    s.time = value;
    return true;
  }
  ready(m: Machine, longest: boolean): number {
    const s = this.of(m);
    const rough = (s.mode & 3) === 3;
    takes(m, 5);
    const done = s.at + (((rough ? [16, 24] : [120, 180])[Number(longest)]! * s.time) / USUAL) * 1000;
    m.same(m.time < done ? done : Infinity);
    return Number(m.time >= done);
  }
  lux(m: Machine): number {
    const s = this.of(m);
    if (!s.mode) {
      m.world.note('bh1750 begin', 'BH1750 ölçmüyor, çünkü setup içinde begin(); yok ya da başarısız oldu. readLightLevel() bu yüzden -2 veriyor.', 'The BH1750 does not measure because begin(); is missing in setup or failed. That is why readLightLevel() gives -2.');
      return -2;
    }
    const [high, low] = (s.wire ?? theWire(m)).ask(m, s.address, 2);
    s.at = m.time;
    takes(m, 60);
    if (low === undefined) return -1;
    return Math.fround((((high! * 256 + low) / 1.2) * (USUAL / s.time)) / ((s.mode & 3) === 1 ? 2 : 1));
  }
}

const BH1750: Library = {
  classes: {
    BH1750: {
      make: { '(uint8_t address = 35)': (_m: Machine, address: number) => new Light(address) },
      methods: {
        'bool begin(int mode = 16, uint8_t address = 35)': (m: Machine, d: Light, mode: number, address: number) => d.begin(m, mode, address),
        'bool begin(int mode, uint8_t address, TwoWire wire)': (m: Machine, d: Light, mode: number, address: number, wire: TwoWire) => d.begin(m, mode, address, wire),
        'bool configure(int mode)': (m: Machine, d: Light, mode: number) => Number(d.configure(m, mode)),
        'bool setMTreg(uint8_t time)': (m: Machine, d: Light, time: number) => Number(d.time(m, time)),
        'bool measurementReady(bool longest = false)': (m: Machine, d: Light, longest: number) => d.ready(m, !!longest),
        'float readLightLevel()': (m: Machine, d: Light) => d.lux(m),
      },
    },
  },
  constants: {
    BH1750_DEFAULT_MTREG: USUAL,
    BH1750_MTREG_MIN: 31,
    BH1750_MTREG_MAX: 254,
    BH1750_POWER_DOWN: 0,
    BH1750_POWER_ON: 1,
    BH1750_RESET: 7,
    'BH1750::UNCONFIGURED': 0,
    'BH1750::CONTINUOUS_HIGH_RES_MODE': 0x10,
    'BH1750::CONTINUOUS_HIGH_RES_MODE_2': 0x11,
    'BH1750::CONTINUOUS_LOW_RES_MODE': 0x13,
    'BH1750::ONE_TIME_HIGH_RES_MODE': 0x20,
    'BH1750::ONE_TIME_HIGH_RES_MODE_2': 0x21,
    'BH1750::ONE_TIME_LOW_RES_MODE': 0x23,
  },
  needs: ['Wire.h'],
};

/** Sensors for temperature, humidity, pressure and light. */
export const CLIMATE: Record<string, Library> = {
  'Adafruit_Sensor.h': ADAFRUIT_SENSOR,
  'DHT.h': DHT,
  'DHT_U.h': DHT_U,
  'DHTesp.h': DHT_ESP,
  'OneWire.h': ONE_WIRE,
  'DallasTemperature.h': DALLAS,
  'Adafruit_BME280.h': BME280,
  'Adafruit_BMP280.h': BMP280,
  'Adafruit_AHTX0.h': AHTX0,
  'BH1750.h': BH1750,
};
