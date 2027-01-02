import { mode, takes, write } from '../core.ts';
import { Dht } from '../devices/climate-dht.ts';
import { unheard } from '../devices/own.ts';
import type { Functions, Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { giveEvent, OneSensor } from './climate-sensor.ts';

/** Microseconds in which the library gives the old answer again. */
const PAUSE = 2e6;

export const toFahrenheit = (celsius: number): number => celsius * 1.8 + 32;
const toCelsius = (fahrenheit: number): number => (fahrenheit - 32) / 1.8;

/** How warm moist air feels, by the formula of the weather service of the USA. It works in Fahrenheit. */
export function heatIndex(warm: number, wet: number, fahrenheit: boolean): number {
  const t = fahrenheit ? warm : toFahrenheit(warm);
  let felt = 0.5 * (t + 61 + (t - 68) * 1.2 + wet * 0.094);
  if (felt > 79) {
    felt = -42.379 + 2.04901523 * t + 10.14333127 * wet - 0.22475541 * t * wet - 0.00683783 * t * t - 0.05481717 * wet * wet + 0.00122874 * t * t * wet + 0.00085282 * t * wet * wet - 0.00000199 * t * t * wet * wet;
    if (wet < 13 && t >= 80 && t <= 112) felt -= ((13 - wet) / 4) * Math.sqrt((17 - Math.abs(t - 95)) / 17);
    else if (wet > 85 && t >= 80 && t <= 87) felt += ((wet - 85) / 10) * ((87 - t) / 5);
  }
  return Math.fround(fahrenheit ? felt : toCelsius(felt));
}

/** Celsius at which the water in the air turns into drops (Magnus formula). */
function dewPoint(celsius: number, wet: number): number {
  const x = Math.log(wet / 100) + (17.625 * celsius) / (243.04 + celsius);
  return (243.04 * x) / (17.625 - x);
}

/** The number of a type means the DHT11 or one that speaks like it. */
const small = (type: number): boolean => type === 11 || type === 12;

/** Asks a sensor on this pin the way the libraries do. Undefined when no good answer comes. */
function exchange(m: Machine, pin: number, type: number): number[] | undefined {
  const { world } = m;
  mode(m, pin, 'up');
  m.time += 1000;
  // First the start signal: low for a while, then let go.
  mode(m, pin, 'out');
  write(m, pin, 0);
  m.time += small(type) ? 20_000 : 1100;
  mode(m, pin, 'up');
  m.time += 55;
  const sensors = (n: number) => world.bus.at(n).flatMap((c) => (c.device instanceof Dht && c.device.data === c.pin ? [c.device] : []));
  const [sensor] = sensors(pin);
  const bytes = sensor?.request() ?? [];
  world.bus.humid?.(pin, bytes, 55);
  if (sensor && small(type) !== (sensor.model === 'dht11')) {
    const name = sensor.model.toUpperCase();
    world.note('dht type', `Bağlı olan sensör ${name}, program ise ${small(type) ? 'DHT11' : 'DHT22'} yazıyor. Türü ${name} yap.`, `The sensor is a ${name}, but the program says ${small(type) ? 'DHT11' : 'DHT22'}. Change the type to ${name}.`);
  }
  if (!sensor) {
    const other = [...world.chip.pins].find(([n]) => n !== pin && sensors(n).length);
    const name = world.chip.pins.get(pin)?.id ?? pin;
    const own = unheard(world.bus.at(pin), 'DHT');
    if (own) world.note('dht pin', own.tr, own.en);
    else if (other) world.note('dht pin', `DHT sensörü ${other[1].id} pinine bağlı, program ise ${name} pinini kullanıyor. Bu yüzden sonuç "nan" oluyor.`, `The DHT sensor is connected to pin ${other[1].id}, but the program uses pin ${name}. That is why the result is "nan".`);
    else world.note('dht pin', `${name} pininde cevap veren DHT sensörü yok, bu yüzden sonuç "nan" oluyor. DATA ucunu bu pine, VDD ucunu + hattına, GND ucunu GND pinine bağla.`, `No DHT sensor answers on pin ${name}, that is why the result is "nan". Connect DATA to this pin, VDD to plus and GND to GND.`);
  }
  if (bytes.length !== 5) {
    m.time += 1000;
    return undefined;
  }
  // 80 us low, 80 us high, then for each bit 50 us low and 27 or 70 us high.
  const ones = bytes.reduce((sum, b) => sum + b.toString(2).replaceAll('0', '').length, 0);
  m.time += 160 + 40 * 50 + ones * 70 + (40 - ones) * 27;
  return ((bytes[0]! + bytes[1]! + bytes[2]! + bytes[3]!) & 255) === bytes[4] ? bytes : undefined;
}

/** Percent and degrees Celsius in the four bytes. */
function values(type: number, [a, b, c, d]: readonly [number, number, number, number]): [wet: number, warm: number] {
  if (small(type)) return [a + b * 0.1, (d & 0x80 ? -1 - c : c) + (d & 15) * 0.1];
  return [(a * 256 + b) * 0.1, ((c & 0x7f) * 256 + d) * 0.1 * (c & 0x80 ? -1 : 1)];
}

/** A sensor as a program declares it. */
class Reader {
  readonly pin: number;
  readonly type: number;
  private readonly runs = new WeakMap<Machine, { at: number; bytes: number[] | undefined }>();
  constructor(pin: number, type: number) {
    this.pin = pin;
    this.type = type;
  }

  begin(m: Machine): void {
    mode(m, this.pin, 'up');
    this.runs.set(m, { at: m.time - PAUSE, bytes: undefined });
  }

  read(m: Machine, force = false): number[] | undefined {
    takes(m, 5);
    const run = this.runs.get(m);
    if (!run) {
      m.world.note('dht begin', 'DHT sensörü okunmuyor, çünkü setup içinde dht.begin(); yok.', 'The DHT sensor is not read because dht.begin(); is missing in setup.');
      return undefined;
    }
    if (!force && m.time - run.at < PAUSE) return run.bytes;
    run.at = m.time;
    return (run.bytes = exchange(m, this.pin, this.type));
  }

  private value(m: Machine, which: 0 | 1, force?: boolean): number {
    const bytes = this.read(m, force);
    takes(m, 40);
    return bytes ? Math.fround(values(this.type, bytes as [number, number, number, number])[which]) : NaN;
  }
  wet = (m: Machine, force = false): number => this.value(m, 0, force);
  warm = (m: Machine, fahrenheit = false, force = false): number => {
    const v = this.value(m, 1, force);
    return fahrenheit ? Math.fround(toFahrenheit(v)) : v;
  };
}

const DHT_TYPES = { DHT11: 11, DHT12: 12, DHT21: 21, AM2301: 21, DHT22: 22, AM2302: 22 };

export const DHT: Library = {
  classes: {
    DHT: {
      make: { '(uint8_t pin, uint8_t type, uint8_t count = 6)': (_m: Machine, pin: number, type: number) => new Reader(pin, type) },
      methods: {
        'void begin(uint8_t us = 55)': (m: Machine, d: Reader) => d.begin(m),
        'float readTemperature(bool fahrenheit = false, bool force = false)': (m: Machine, d: Reader, f: number, force: number) => d.warm(m, !!f, !!force),
        'float readHumidity(bool force = false)': (m: Machine, d: Reader, force: number) => d.wet(m, !!force),
        'bool read(bool force = false)': (m: Machine, d: Reader, force: number) => Number(!!d.read(m, !!force)),
        'float convertCtoF(float celsius)': (_m: Machine, _d: Reader, v: number) => Math.fround(toFahrenheit(v)),
        'float convertFtoC(float fahrenheit)': (_m: Machine, _d: Reader, v: number) => Math.fround(toCelsius(v)),
        'float computeHeatIndex(bool fahrenheit = true)': (m: Machine, d: Reader, f: number) => heatIndex(d.warm(m, !!f), d.wet(m), !!f),
        'float computeHeatIndex(float temperature, float humidity, bool fahrenheit = true)': (m: Machine, _d: Reader, warm: number, wet: number, f: number) => (takes(m, 300), heatIndex(warm, wet, !!f)),
      },
    },
  },
  constants: DHT_TYPES,
};

/** The same sensor with the events of the Adafruit libraries. */
class Unified extends Reader {
  private readonly ids: readonly [number, number];
  constructor(pin: number, type: number, ids: readonly [number, number]) {
    super(pin, type);
    this.ids = ids;
  }
  private get name(): string {
    return { 11: 'DHT11', 12: 'DHT12', 21: 'DHT21', 22: 'DHT22' }[this.type] ?? 'DHT?';
  }
  get temperature(): OneSensor {
    return new OneSensor(this.name, 'temperature', this.ids[0], small(this.type) ? [0, 50, 2, 1e6] : [-40, 125, 0.1, 2e6], (m) => this.warm(m));
  }
  get humidity(): OneSensor {
    return new OneSensor(this.name, 'humidity', this.ids[1], small(this.type) ? [20, 80, 5, 1e6] : [0, 100, 0.1, 2e6], (m) => this.wet(m));
  }
}

export const DHT_U: Library = {
  classes: {
    DHT_Unified: {
      make: { '(uint8_t pin, uint8_t type, uint8_t count = 6, int32_t temperatureId = -1, int32_t humidityId = -1)': (_m: Machine, pin: number, type: number, _count: number, a: number, b: number) => new Unified(pin, type, [a, b]) },
      methods: {
        'void begin()': (m: Machine, d: Unified) => d.begin(m),
        'Adafruit_Sensor temperature()': (_m: Machine, d: Unified) => d.temperature,
        'Adafruit_Sensor humidity()': (_m: Machine, d: Unified) => d.humidity,
      },
    },
  },
  needs: ['Adafruit_Sensor.h', 'DHT.h'],
};

/** The library for boards with an ESP chip. It has its own names for the types. */
class Esp {
  private readonly runs = new WeakMap<Machine, { reader: Reader; status: number }>();
  setup(m: Machine, pin: number, model: number): void {
    const found = m.world.bus.at(pin).find((c) => c.device instanceof Dht)?.device as Dht | undefined;
    // 0: the library finds out itself what is there.
    const reader = new Reader(pin, model === 1 || (!model && found?.model === 'dht11') ? 11 : 22);
    reader.begin(m);
    this.runs.set(m, { reader, status: 0 });
  }
  reader(m: Machine): Reader | undefined {
    const run = this.runs.get(m);
    if (!run) m.world.note('dht begin', 'DHT sensörü okunmuyor, çünkü setup içinde dht.setup(pin, DHTesp::DHT22); yok.', 'The DHT sensor is not read because dht.setup(pin, DHTesp::DHT22); is missing in setup.');
    return run?.reader;
  }
  both(m: Machine): [warm: number, wet: number] {
    const r = this.reader(m);
    const all: [number, number] = r ? [r.warm(m), r.wet(m)] : [NaN, NaN];
    if (r) this.runs.get(m)!.status = Number.isNaN(all[0]) ? 1 : 0;
    return all;
  }
  status = (m: Machine): number => this.runs.get(m)?.status ?? 0;
}
const inF = (f: number, v: number, turn: (v: number) => number) => Math.fround(f ? turn(v) : v);
const esp: Functions = {
  'void setup(uint8_t pin, int model = 0)': (m: Machine, d: Esp, pin: number, model: number) => d.setup(m, pin, model),
  'TempAndHumidity getTempAndHumidity()': (m: Machine, d: Esp) => d.both(m),
  'float getTemperature()': (m: Machine, d: Esp) => d.both(m)[0],
  'float getHumidity()': (m: Machine, d: Esp) => d.both(m)[1],
  'int getStatus()': (m: Machine, d: Esp) => d.status(m),
  'text getStatusString()': (m: Machine, d: Esp) => (d.status(m) ? 'TIMEOUT' : 'OK'),
  'int getMinimumSamplingPeriod()': (m: Machine, d: Esp) => (d.reader(m)?.type === 11 ? 1000 : 2000),
  'float computeHeatIndex(float temperature, float humidity, bool fahrenheit = false)': (_m: Machine, _d: Esp, warm: number, wet: number, f: number) => heatIndex(warm, wet, !!f),
  'float computeDewPoint(float temperature, float humidity, bool fahrenheit = false)': (_m: Machine, _d: Esp, warm: number, wet: number, f: number) => inF(f, dewPoint(inF(f, warm, toCelsius), wet), toFahrenheit),
};

export const DHT_ESP: Library = {
  code: 'struct TempAndHumidity { float temperature; float humidity; };',
  classes: { DHTesp: { make: { '()': () => new Esp() }, methods: esp } },
  constants: { 'DHTesp::AUTO_DETECT': 0, 'DHTesp::DHT11': 1, 'DHTesp::DHT22': 2, 'DHTesp::AM2302': 3, 'DHTesp::RHT03': 4 },
  instead: { avr: 'DHT.h', rp2040: 'DHT.h', other: 'DHT.h' },
};

/** `getEvent` for two values at once, as the AHT library has it. */
export const giveBoth = (m: Machine, humidity: unknown, temperature: unknown, wet: number, warm: number): void => {
  giveEvent(m, humidity, 'humidity', [wet]);
  giveEvent(m, temperature, 'temperature', [warm]);
};
