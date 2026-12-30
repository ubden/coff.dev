import { SerialLine, takes } from '../core.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { TwoWire } from './wire.ts';

/** What a sensor of the Adafruit libraries measures, by the numbers of `sensors_type_t`. */
export const KIND = { acceleration: 1, magnetic: 2, orientation: 3, gyro: 4, light: 5, pressure: 6, proximity: 8, humidity: 12, temperature: 13, voltage: 15, current: 16, color: 17 } as const;
type KindName = keyof typeof KIND;

/** Name of each kind with its unit, as the libraries print it. */
const TITLES: Partial<Record<KindName, string>> = { acceleration: 'Acceleration (m/s2)', magnetic: 'Magnetic (uT)', orientation: 'Orientation (degrees)', gyro: 'Gyroscopic (rad/s)', light: 'Light (lux)', pressure: 'Pressure (hPa)', proximity: 'Distance (cm)', humidity: 'Relative Humidity (%)', temperature: 'Ambient Temp (C)', voltage: 'Voltage (V)', current: 'Current (mA)', color: 'Color (RGBA)' };

/**
 * The fields of a `sensors_event_t` for one value or for x, y and z. On the real board all of them lie on
 * the same place in memory, so every name shows the same numbers.
 */
export function sensorEvent(m: Machine, kind: KindName, values: readonly number[], id = 0): unknown[] {
  const [x, y, z] = [0, 1, 2].map((i) => Math.fround(values[i] ?? 0)) as [number, number, number];
  const vector = () => [x, y, z, x, y, z, 0];
  return [36, id, KIND[kind], 0, Math.floor(m.time / 1000), vector(), vector(), vector(), vector(), x, x, x, x, x, x, x, [x, y, z, 0]];
}

/** Writes such an event to where the program wants it. */
export const giveEvent = (m: Machine, to: unknown, kind: KindName, values: readonly number[], id = 0): void => {
  if (to instanceof Ref) to.at[to.i] = sensorEvent(m, kind, values, id);
};

/** One value of a chip as an object of its own: what `bme.getTemperatureSensor()` points at. */
export class OneSensor {
  readonly name: string;
  readonly kind: KindName;
  readonly id: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  /** Microseconds between two values. */
  readonly pause: number;
  readonly read: (m: Machine) => number;
  constructor(name: string, kind: KindName, id: number, [min, max, step, pause = 0]: readonly [min: number, max: number, step: number, pause?: number], read: (m: Machine) => number) {
    this.name = name;
    this.kind = kind;
    this.id = id;
    this.min = min;
    this.max = max;
    this.step = step;
    this.pause = pause;
    this.read = read;
  }
  /** The fields of a `sensor_t`. */
  get about(): unknown[] {
    const name = Array.from({ length: 12 }, (_, i) => (i < 11 ? this.name.charCodeAt(i) || 0 : 0));
    return [name, 1, this.id, KIND[this.kind], this.max, this.min, this.step, this.pause];
  }
  /** As a pointer of the program. */
  get address(): Ref {
    return new Ref([this], 0);
  }
}

/** An object that the program uses by its name, such as Serial. Undefined when it never does. */
const byName = <T>(m: Machine, kind: abstract new (...values: never[]) => T, fits: (one: T) => boolean = () => true): T | undefined => m.code.consts.find((c): c is T => c instanceof kind && fits(c as T));

const wires = new WeakMap<Machine, TwoWire>();
/** The I2C wires that a library takes when the program names none: those of the object Wire. */
export function theWire(m: Machine): TwoWire {
  let wire = wires.get(m);
  if (!wire) wires.set(m, (wire = byName(m, TwoWire, (w) => (w as unknown as { number: number }).number === 0) ?? new TwoWire(0)));
  return wire;
}

/** Lets the circuit go on for a while. The program goes on with what `then` gives. */
export function after(m: Machine, us: number, then: () => unknown): number {
  const until = m.time + us;
  m.wait = { until, test: () => (m.time >= until ? then() : undefined) };
  return 0;
}

const details = (m: Machine, s: OneSensor): void => {
  const line = '------------------------------------';
  const rows = [['Sensor', s.name], ['Type', TITLES[s.kind] ?? ''], ['Driver Ver', '1'], ['Unique ID', String(s.id)], ['Min Value', s.min.toFixed(2)], ['Max Value', s.max.toFixed(2)], ['Resolution', s.step.toFixed(2)]];
  byName(m, SerialLine)?.write(m, [line, ...rows.map(([name, value]) => `${`${name}:`.padEnd(14)}${value}`), line, '', ''].join('\r\n'));
};

/** What all sensor libraries of Adafruit share. */
export const ADAFRUIT_SENSOR: Library = {
  code: `
struct sensors_vec_t { float x; float y; float z; float roll; float pitch; float heading; int8_t status; };
struct sensors_color_t { float r; float g; float b; uint32_t rgba; };
struct sensors_event_t {
  int32_t version; int32_t sensor_id; int32_t type; int32_t reserved0; int32_t timestamp;
  sensors_vec_t acceleration; sensors_vec_t magnetic; sensors_vec_t orientation; sensors_vec_t gyro;
  float temperature; float distance; float light; float pressure; float relative_humidity; float current; float voltage;
  sensors_color_t color;
};
struct sensor_t { char name[12]; int32_t version; int32_t sensor_id; int32_t type; float max_value; float min_value; float resolution; int32_t min_delay; };`,
  classes: {
    Adafruit_Sensor: {
      make: { '()': () => new OneSensor('', 'temperature', 0, [0, 0, 0], () => NaN) },
      methods: {
        'bool getEvent(sensors_event_t* event)': (m: Machine, s: OneSensor, to: Ref) => {
          const value = s.read(m);
          giveEvent(m, to, s.kind, [value], s.id);
          return Number(!Number.isNaN(value));
        },
        'void getSensor(sensor_t* sensor)': (m: Machine, s: OneSensor, to: Ref) => {
          takes(m, 10);
          to.at[to.i] = s.about;
        },
        'void printSensorDetails()': details,
      },
    },
  },
  constants: {
    SENSORS_GRAVITY_EARTH: ['float', 9.80665],
    SENSORS_GRAVITY_MOON: ['float', 1.6],
    SENSORS_GRAVITY_SUN: ['float', 275],
    SENSORS_GRAVITY_STANDARD: ['float', 9.80665],
    SENSORS_MAGFIELD_EARTH_MAX: ['float', 60],
    SENSORS_MAGFIELD_EARTH_MIN: ['float', 30],
    SENSORS_PRESSURE_SEALEVELHPA: ['float', 1013.25],
    SENSORS_DPS_TO_RADS: ['float', 0.017453293],
    SENSORS_RADS_TO_DPS: ['float', 57.29577793],
    SENSORS_GAUSS_TO_MICROTESLA: ['int', 100],
    SENSOR_TYPE_ACCELEROMETER: 1,
    SENSOR_TYPE_MAGNETIC_FIELD: 2,
    SENSOR_TYPE_ORIENTATION: 3,
    SENSOR_TYPE_GYROSCOPE: 4,
    SENSOR_TYPE_LIGHT: 5,
    SENSOR_TYPE_PRESSURE: 6,
    SENSOR_TYPE_PROXIMITY: 8,
    SENSOR_TYPE_RELATIVE_HUMIDITY: 12,
    SENSOR_TYPE_AMBIENT_TEMPERATURE: 13,
    SENSOR_TYPE_VOLTAGE: 15,
    SENSOR_TYPE_CURRENT: 16,
    SENSOR_TYPE_COLOR: 17,
  },
};
