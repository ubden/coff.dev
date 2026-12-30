import { celsiusOf, fineOf, pascalsOf, percentOf, trimOf, type Trim } from '../../devices/climate-bosch.ts';
import { field, float, int, kind, register, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { Class, Dict, hinted, Instance, NumberList, VALUE_ERROR, type Value } from '../value.ts';
import { given, nameOf } from './board.ts';
import { i2cOf, type I2c } from './i2c.ts';
import { pinOf } from './pins.ts';

/** Sensors on I2C that tutorials copy a module for: bme280, bmp280, mpu6050 and imu. */

const EXAMPLE = 'I2C(0, sda=Pin(4), scl=Pin(5))';

// ---- weather

/** Degrees in hundredths, pressure in 1/256 pascal, moisture in 1/1024 percent: the whole numbers of the data sheet. */
interface Weather {
  celsius: number;
  pascals: number;
  percent: number;
}

class Barometer extends Instance {
  readonly i2c: I2c;
  readonly address: number;
  readonly humid: boolean;
  /** How often each value is measured for one result, by the setting of the chip. */
  readonly times: number;
  readonly trim: Trim;
  sea = 101325;
  constructor(cls: Class, m: Runner, i2c: I2c, address: number, humid: boolean, times: number) {
    super(cls);
    this.i2c = i2c;
    this.address = address;
    this.humid = humid;
    this.times = times;
    const id = this.read(m, 0xd0, 1)[0];
    if (humid && id !== undefined && id >= 0x56 && id <= 0x58) m.world.note('barometer kind', 'Bu adresteki çip BMP280, program ise bme280 modülünü kullanıyor. BMP280 nemi ölçmez, bu yüzden nem yanlış gelir.', 'The chip at this address is a BMP280, but the program uses the module bme280. A BMP280 does not measure moisture, so that value is wrong.');
    this.trim = trimOf(this.read(m, 0x88, 24), humid ? [...this.read(m, 0xa1, 1), ...this.read(m, 0xe1, 7)] : []);
  }
  private read(m: Runner, at: number, count: number): number[] {
    return this.i2c.from(m, this.address, at, count);
  }
  private write(m: Runner, at: number, value: number): void {
    this.i2c.into(m, this.address, at, [value]);
  }
  /** One measurement by order. */
  measure(m: Runner): Weather {
    const { times, trim, humid } = this;
    if (humid) this.write(m, 0xf2, times);
    this.write(m, 0xf4, (times << 5) | (times << 2) | 1);
    // The longest times of the data sheet, in microseconds.
    const count = 1 << (times - 1);
    m.pause(1250 + 2300 * count + (humid ? 2 : 1) * (2300 * count + 575));
    const b = this.read(m, 0xf7, humid ? 8 : 6);
    const twenty = (i: number) => (b[i]! << 12) | (b[i + 1]! << 4) | (b[i + 2]! >> 4);
    const fine = fineOf(trim, twenty(3));
    m.took(900);
    return { celsius: celsiusOf(fine), pascals: pascalsOf(trim, twenty(0), fine), percent: humid ? percentOf(trim, (b[6]! << 8) | b[7]!, fine) : 0 };
  }
}
/** `23.45C` of 23.456, cut off like whole numbers. */
const cut = (v: number, unit: string): string => {
  const hundredths = Math.floor(v * 100 + 1e-6);
  return `${Math.floor(hundredths / 100)}.${String(hundredths - Math.floor(hundredths / 100) * 100).padStart(2, '0')}${unit}`;
};
const numbers = (type: string, data: Int32Array | Float32Array) => new NumberList(type as never, data as never);

const weather = (floats: boolean): Table => ({
  values: field((m, b: Barometer) => {
    const { celsius, pascals, percent } = b.measure(m);
    return m.tuple(floats ? [`${celsius.toFixed(2)}C`, `${(pascals / 100).toFixed(2)}hPa`, `${percent.toFixed(2)}%`] : [cut(celsius, 'C'), cut(pascals / 100, 'hPa'), cut(percent, '%')]);
  }),
  temperature: field((m, b: Barometer) => cut(b.measure(m).celsius, 'C')),
  pressure: field((m, b: Barometer) => cut(b.measure(m).pascals / 100, 'hPa')),
  humidity: field((m, b: Barometer) => cut(b.measure(m).percent, '%')),
  sealevel: field((m, b: Barometer) => m.float(b.sea), (_, b: Barometer, v) => (b.sea = float(v))),
  altitude: field((m, b: Barometer) => m.float(44330 * (1 - (b.measure(m).pascals / b.sea) ** 0.1903))),
  dew_point: field((m, b: Barometer) => {
    const { celsius, percent } = b.measure(m);
    const x = Math.log(Math.max(percent, 0.01) / 100) + (17.27 * celsius) / (237.3 + celsius);
    return m.float((237.3 * x) / (17.27 - x));
  }),
  'read_compensated_data(result=None)': (m: Runner, b: Barometer) => {
    const { celsius, pascals, percent } = b.measure(m);
    if (floats) return numbers('f', Float32Array.of(celsius, pascals, percent));
    return numbers('i', Int32Array.of(Math.round(celsius * 100), Math.round(pascals * 256), Math.round(percent * 1024)));
  },
  'read_temperature()': (m: Runner, b: Barometer) => Math.round(b.measure(m).celsius * 100),
  'read_pressure()': (m: Runner, b: Barometer) => Math.round(b.measure(m).pascals * 256),
  'read_humidity()': (m: Runner, b: Barometer) => Math.round(b.measure(m).percent * 1024),
});
const OSAMPLE = { BME280_OSAMPLE_1: 1, BME280_OSAMPLE_2: 2, BME280_OSAMPLE_4: 3, BME280_OSAMPLE_8: 4, BME280_OSAMPLE_16: 5 };
const bme = (floats: boolean): Table => ({
  ...OSAMPLE,
  BME280_I2CADDR: 0x76,
  BME280: kind(
    'BME280(mode=4, address=0x76, i2c=None, **named)',
    (m: Runner, cls: Class, mode: Value, address: Value, i2c: Value) => {
      // `BME280(i2c)` is a common mistake: the first place is for something else.
      const bus = given(i2c) ? i2c : mode;
      const times = typeof mode === 'number' && given(i2c) ? int(mode) : 4;
      if (times < 1 || times > 5) hinted(VALUE_ERROR, 'mode 1 ile 5 arasında bir sayıdır.', 'mode is a number from 1 to 5.', `Unexpected mode value ${times}.`);
      return new Barometer(cls, m, i2cOf(bus, `BME280(i2c=${EXAMPLE})`), int(address), true, times);
    },
    weather(floats),
  ),
});
register('bme280 BME280', bme(false));
register('bme280_float', bme(true));
register('bmp280', {
  BMP280: kind(
    'BMP280(i2c, addr=0x76, *args, **named)',
    (m: Runner, cls: Class, i2c: Value, address: Value) => new Barometer(cls, m, i2cOf(i2c, EXAMPLE), int(address), false, 4),
    {
      temperature: field((m, b: Barometer) => m.float(b.measure(m).celsius)),
      pressure: field((m, b: Barometer) => m.float(b.measure(m).pascals)),
    },
  ),
});

// ---- movement

/** What the chip feels, in its own numbers: three for the pull, one for the warmth, three for the turns. */
class Motion extends Instance {
  readonly i2c: I2c;
  readonly address: number;
  /** Counts for one g and for one degree per second. */
  g = 16384;
  turn = 131;
  constructor(cls: Class, i2c: I2c, address: number) {
    super(cls);
    this.i2c = i2c;
    this.address = address;
  }
  wake(m: Runner): void {
    this.i2c.into(m, this.address, 0x6b, [0]);
  }
  ranges(m: Runner, g: number | undefined, turn: number | undefined): void {
    if (turn !== undefined) {
      this.i2c.into(m, this.address, 0x1b, [(turn & 3) << 3]);
      this.turn = [131, 65.5, 32.8, 16.4][turn & 3]!;
    }
    if (g !== undefined) {
      this.i2c.into(m, this.address, 0x1c, [(g & 3) << 3]);
      this.g = 16384 >> (g & 3);
    }
  }
  raw(m: Runner): number[] {
    const b = this.i2c.from(m, this.address, 0x3b, 14);
    const list = Array.from({ length: 7 }, (_, i) => (((b[2 * i]! << 8) | b[2 * i + 1]!) << 16) >> 16);
    if (list.every((v) => !v) && this.i2c.from(m, this.address, 0x6b, 1)[0]! & 0x40) m.world.note('mpu6050 sleep', 'Bütün değerler 0, çünkü MPU6050 uyuyor. Okumadan önce wake() yaz.', 'All values are 0, because the MPU6050 is asleep. Call wake() before reading.');
    return list;
  }
  pull = (m: Runner): number[] => this.raw(m).slice(0, 3).map((v) => v / this.g);
  spin = (m: Runner): number[] => this.raw(m).slice(4).map((v) => v / this.turn);
  warmth = (m: Runner): Value => m.float(this.raw(m)[3]! / 340 + 36.53);
}
const dict = (keys: readonly string[], values: readonly Value[]): Dict => {
  const d = new Dict();
  keys.forEach((k, i) => d.set(k, values[i]));
  return d;
};
const floats = (m: Runner, list: number[]): Value[] => list.map((v) => m.float(v));
const XYZ = ['x', 'y', 'z'] as const;
const EARTH = 9.80665;

register('mpu6050', {
  accel: kind(
    'accel(i2c, addr=0x68)',
    (m: Runner, cls: Class, i2c: Value, address: Value) => {
      const c = new Motion(cls, i2cOf(i2c, EXAMPLE), int(address));
      c.wake(m);
      return c;
    },
    {
      'get_values()': (m: Runner, c: Motion) => {
        const [ax, ay, az, t, gx, gy, gz] = c.raw(m) as [number, number, number, number, number, number, number];
        return dict(['AcX', 'AcY', 'AcZ', 'Tmp', 'GyX', 'GyY', 'GyZ'], [ax, ay, az, m.float(t / 340 + 36.53), gx, gy, gz]);
      },
    },
  ),
  MPU6050: kind(
    'MPU6050(bus=None, freq=None, sda=None, scl=None, addr=0x68)',
    (m: Runner, cls: Class, bus: Value, _freq: Value, sda: Value, scl: Value, address: Value) => {
      if (!given(bus)) hinted(VALUE_ERROR, given(sda) && given(scl) ? `Önce I2C nesnesini yap ve onu ver: MPU6050(I2C(0, sda=Pin(${pinOf(m, sda).n}), scl=Pin(${pinOf(m, scl).n})))` : `Önce I2C nesnesini yap ve onu ver: MPU6050(${EXAMPLE})`, given(sda) && given(scl) ? `Make an I2C object first and pass it: MPU6050(I2C(0, sda=Pin(${pinOf(m, sda).n}), scl=Pin(${pinOf(m, scl).n})))` : `Make an I2C object first and pass it: MPU6050(${EXAMPLE})`, 'bus');
      const c = new Motion(cls, i2cOf(bus, EXAMPLE), int(address));
      c.wake(m);
      return c;
    },
    {
      'read_accel_data(g=False)': (m: Runner, c: Motion, g: Value) => dict(XYZ, c.pull(m).map((v) => m.float(m.truth(g) ? v : v * EARTH))),
      'read_accel_abs(g=False)': (m: Runner, c: Motion, g: Value) => m.float(Math.hypot(...c.pull(m)) * (m.truth(g) ? 1 : EARTH)),
      'read_gyro_data()': (m: Runner, c: Motion) => dict(XYZ, floats(m, c.spin(m))),
      'read_temperature()': (m: Runner, c: Motion) => c.warmth(m),
      'read_angle()': (m: Runner, c: Motion) => {
        const [x, y, z] = c.pull(m) as [number, number, number];
        return dict(['x', 'y'], floats(m, [Math.atan2(y, z), Math.atan2(-x, z)]));
      },
    },
  ),
});
register('MPU6050', {
  MPU6050: kind('MPU6050(i2c, address=0x68)', (_: Runner, cls: Class, i2c: Value, address: Value) => new Motion(cls, i2cOf(i2c, EXAMPLE), int(address)), {
    'wake()': (m: Runner, c: Motion) => c.wake(m),
    'sleep()': (m: Runner, c: Motion) => c.i2c.into(m, c.address, 0x6b, [0x40]),
    'who_am_i()': (m: Runner, c: Motion) => c.i2c.from(m, c.address, 0x75, 1)[0]!,
    'read_accel_data()': (m: Runner, c: Motion) => m.tuple(floats(m, c.pull(m))),
    'read_gyro_data()': (m: Runner, c: Motion) => m.tuple(floats(m, c.spin(m))),
    'read_temperature()': (m: Runner, c: Motion) => c.warmth(m),
    'write_accel_range(range)': (m: Runner, c: Motion, v: Value) => c.ranges(m, int(v), undefined),
    'write_gyro_range(range)': (m: Runner, c: Motion, v: Value) => c.ranges(m, undefined, int(v)),
    'read_accel_range()': (m: Runner, c: Motion) => (c.i2c.from(m, c.address, 0x1c, 1)[0]! >> 3) & 3,
    'read_gyro_range()': (m: Runner, c: Motion) => (c.i2c.from(m, c.address, 0x1b, 1)[0]! >> 3) & 3,
    'write_lpf_range(range)': (m: Runner, c: Motion, v: Value) => c.i2c.into(m, c.address, 0x1a, [int(v) & 7]),
    'read_lpf_range()': (m: Runner, c: Motion) => c.i2c.from(m, c.address, 0x1a, 1)[0]! & 7,
  }),
});

/** Three numbers of the module imu, each one measured when it is asked for. */
class Vector extends Instance {
  readonly read: (m: Runner) => number[];
  constructor(read: (m: Runner) => number[]) {
    super(VECTOR);
    this.read = read;
  }
}
const VECTOR = kind('Vector3d', undefined, {
  ...Object.fromEntries(XYZ.map((name, i) => [name, field((m: Runner, v: Vector) => m.float(v.read(m)[i]!))])),
  xyz: field((m, v: Vector) => m.tuple(floats(m, v.read(m)))),
  magnitude: field((m, v: Vector) => m.float(Math.hypot(...v.read(m)))),
});
register('imu', {
  MPU6050: kind(
    'MPU6050(side_str, device_addr=None, *args, **named)',
    (m: Runner, cls: Class, bus: Value, device: Value) => {
      const i2c = i2cOf(bus, EXAMPLE);
      const all = i2c.scan(m);
      const address = given(device) ? 0x68 + int(device) : (all.find((a) => a === 0x68 || a === 0x69) ?? -1);
      if (address < 0) hinted(VALUE_ERROR, `MPU6050 bulunamadı. SDA ${nameOf(m, i2c.sda.n)}, SCL ${nameOf(m, i2c.scl.n)} pinine bağlı mı, VCC ve GND takılı mı?`, `There is no MPU6050. Is SDA connected to ${nameOf(m, i2c.sda.n)} and SCL to ${nameOf(m, i2c.scl.n)}, and are VCC and GND there?`, 'No MPU devices are detected.');
      const c = new Motion(cls, i2c, address);
      c.wake(m);
      c.ranges(m, 0, 0);
      return c;
    },
    {
      accel: field((_, c: Motion) => new Vector(c.pull)),
      gyro: field((_, c: Motion) => new Vector(c.spin)),
      temperature: field((m, c: Motion) => c.warmth(m)),
      accel_range: field((m, c: Motion) => (c.i2c.from(m, c.address, 0x1c, 1)[0]! >> 3) & 3, (m, c: Motion, v) => c.ranges(m, int(v), undefined)),
      gyro_range: field((m, c: Motion) => (c.i2c.from(m, c.address, 0x1b, 1)[0]! >> 3) & 3, (m, c: Motion, v) => c.ranges(m, undefined, int(v))),
    },
  ),
});
