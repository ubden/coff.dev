import { takes } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { KIND, sensorEvent } from './climate-sensor.ts';
import { put, signedOf, until } from './measure-link.ts';
import { lowOf } from './motion-adxl345.ts';
import { Way } from './motion-link.ts';
import type { TwoWire } from './wire.ts';

const rests = (m: Machine, us: number): void => takes(m, us, us);

/** Three numbers of the small library for vectors that comes with it. */
class Three {
  readonly v: number[];
  constructor(v: number[] = [0, 0, 0]) {
    this.v = v;
  }
  get size(): number {
    return Math.hypot(...this.v);
  }
}
/** An angle in space without the corners of Euler angles: w, x, y and z. */
class Four {
  readonly q: number[];
  constructor(q: number[] = [1, 0, 0, 0]) {
    this.q = q;
  }
}
const times = ([w = 0, x = 0, y = 0, z = 0]: readonly number[], [a = 0, b = 0, c = 0, d = 0]: readonly number[]): number[] => [
  w * a - x * b - y * c - z * d,
  w * b + x * a + y * d - z * c,
  w * c - x * d + y * a + z * b,
  w * d + x * c - y * b + z * a,
];
const DEGREE = Math.PI / 180;

/** Yaw, pitch and roll in radians. */
const corners = (q: readonly number[]): number[] => {
  const size = Math.hypot(...q) || 1;
  const [w = 1, x = 0, y = 0, z = 0] = q.map((v) => v / size);
  return [Math.atan2(2 * (x * y + z * w), 1 - 2 * (y * y + z * z)), Math.asin(Math.max(-1, Math.min(1, 2 * (y * w - x * z)))), Math.atan2(2 * (y * z + x * w), 1 - 2 * (x * x + y * y))];
};

const letters = <T>(names: string, of: (self: T, i: number) => number): Functions =>
  Object.fromEntries([...names].map((name, i) => [`double ${name}()`, (_m: Machine, self: T) => of(self, i)]));

/** The number behind `<3>` is not looked at: this library only makes vectors of three. */
const VECTOR = {
  make: {
    '()': () => new Three(),
    '(double x, double y, double z)': (_m: Machine, ...v: number[]) => new Three(v),
  },
  methods: {
    ...letters<Three>('xyz', (self, i) => self.v[i]!),
    'double operator[](int i)': (_m: Machine, a: Three, i: number) => a.v[i] ?? 0,
    'uint8_t n()': () => 3,
    'double magnitude()': (_m: Machine, a: Three) => a.size,
    'void normalize()': (_m: Machine, a: Three) => {
      const { size } = a;
      if (size) a.v.forEach((v, i) => (a.v[i] = v / size));
    },
    'double dot(Vector b)': (_m: Machine, a: Three, b: Three) => a.v.reduce((sum, v, i) => sum + v * b.v[i]!, 0),
    'Vector cross(Vector b)': (_m: Machine, { v: a }: Three, { v: b }: Three) => new Three([a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!]),
    'Vector scale(double by)': (_m: Machine, a: Three, by: number) => new Three(a.v.map((v) => v * by)),
    'Vector invert()': (_m: Machine, a: Three) => new Three(a.v.map((v) => -v)),
    'Vector operator+(Vector b)': (_m: Machine, a: Three, b: Three) => new Three(a.v.map((v, i) => v + b.v[i]!)),
    'Vector operator-(Vector b)': (_m: Machine, a: Three, b: Three) => new Three(a.v.map((v, i) => v - b.v[i]!)),
    'Vector operator*(double by)': (_m: Machine, a: Three, by: number) => new Three(a.v.map((v) => v * by)),
    'Vector operator/(double by)': (_m: Machine, a: Three, by: number) => new Three(a.v.map((v) => v / by)),
    'void toDegrees()': (_m: Machine, a: Three) => a.v.forEach((v, i) => (a.v[i] = v / DEGREE)),
    'void toRadians()': (_m: Machine, a: Three) => a.v.forEach((v, i) => (a.v[i] = v * DEGREE)),
  } satisfies Functions,
};
const QUATERNION = {
  make: {
    '()': () => new Four(),
    '(double w, double x, double y, double z)': (_m: Machine, ...q: number[]) => new Four(q),
  },
  methods: {
    ...letters<Four>('wxyz', (self, i) => self.q[i]!),
    'double magnitude()': (_m: Machine, a: Four) => Math.hypot(...a.q),
    'void normalize()': (_m: Machine, a: Four) => {
      const size = Math.hypot(...a.q);
      if (size) a.q.forEach((v, i) => (a.q[i] = v / size));
    },
    'Quaternion conjugate()': (_m: Machine, { q: [w = 0, x = 0, y = 0, z = 0] }: Four) => new Four([w, -x, -y, -z]),
    'Quaternion scale(double by)': (_m: Machine, a: Four, by: number) => new Four(a.q.map((v) => v * by)),
    'Quaternion operator*(Quaternion b)': (_m: Machine, a: Four, b: Four) => new Four(times(a.q, b.q)),
    'Vector toEuler()': (_m: Machine, a: Four) => new Three(corners(a.q)),
    'Vector rotateVector(Vector v)': (_m: Machine, { q }: Four, { v }: Three) => new Three(times(times(q, [0, ...v]), [q[0]!, -q[1]!, -q[2]!, -q[3]!]).slice(1)),
  } satisfies Functions,
};

const [ACCEL, MAG, GYRO, EULER, LINEAR, PULL] = [0x08, 0x0e, 0x14, 0x1a, 0x28, 0x2e];
const NDOF = 12;
/** The numbers of sensors_type_t for what it measures. */
const TYPES: Record<number, readonly [kind: keyof typeof KIND, type: number]> = { [ACCEL]: ['acceleration', 1], [MAG]: ['magnetic', 2], [GYRO]: ['gyro', 4], [EULER]: ['orientation', 3], [LINEAR]: ['acceleration', 10], [PULL]: ['acceleration', 9] };
const TYPE_FIELD = 2;

class Bno extends Way {
  id = -1;
  mode = NDOF;

  /** Waits for the chip, restarts it and sets how it works. That takes about three quarters of a second. */
  open(m: Machine, mode: number): unknown {
    this.begun = true;
    const wires = this.wires(m);
    if (!wires.of(m).begun) wires.begin(m);
    let restarted = false;
    const late = m.time + 850_000;
    const look = () => {
      if (wires.send(m, this.address, []) !== 0) {
        if (restarted || m.time < late) return undefined;
        this.here(m);
        return 0;
      }
      if (this.byte(m, 0) !== 0xa0) {
        this.stranger(m, 'BNO055');
        return 0;
      }
      if (!restarted) {
        this.set(m, 0);
        this.write(m, 0x3f, 0x20);
        rests(m, 30_000);
        restarted = true;
        return undefined;
      }
      rests(m, 50_000);
      this.write(m, 0x3e, 0);
      rests(m, 10_000);
      this.write(m, 0x07, 0);
      this.write(m, 0x3f, 0);
      rests(m, 10_000);
      this.set(m, mode);
      rests(m, 20_000);
      return 1;
    };
    return until(m, 5_000_000, 10_000, look, 0);
  }

  set(m: Machine, mode: number): void {
    this.mode = mode;
    this.write(m, 0x3d, mode);
    rests(m, 30_000);
  }
  /** Settings are only taken in the setup mode. */
  aside(m: Machine, change: () => void, after = 20_000): void {
    const { mode } = this;
    this.set(m, 0);
    rests(m, 25_000);
    change();
    rests(m, 10_000);
    this.set(m, mode);
    rests(m, after);
  }

  three(m: Machine, at: number): number[] {
    const bytes = this.read(m, at, 6);
    const step = at === MAG || at === GYRO || at === EULER ? 16 : 100;
    return [0, 2, 4].map((i) => lowOf(bytes, i) / step);
  }
  event(m: Machine, to: Ref, at: number): number {
    const [kind, type] = TYPES[at] ?? TYPES[EULER]!;
    const v = this.three(m, at);
    const event = sensorEvent(m, kind, kind === 'gyro' ? v.map((n) => n * 0.017453293) : v, this.id);
    event[TYPE_FIELD] = type;
    put(to, event);
    return Number(!this.lost);
  }
  /** The four numbers for the system, turning, acceleration and the compass. */
  known(m: Machine): number[] {
    const all = this.byte(m, 0x35);
    return [6, 4, 2, 0].map((shift) => (all >> shift) & 3);
  }
  /** What the chip has found out about its sensors. The library only gives it when all of it is known. */
  offsets(m: Machine): number[] | undefined {
    const [system = 0, gyro = 0, pull = 0, mag = 0] = this.known(m);
    const all = [NDOF, 11].includes(this.mode) ? system === 3 && gyro === 3 && pull === 3 && mag === 3 : this.mode === 8 ? gyro === 3 && pull === 3 : this.mode === 9 || this.mode === 10 ? pull === 3 && mag === 3 : false;
    if (!all) return undefined;
    let bytes: number[] = [];
    this.aside(m, () => void (bytes = this.read(m, 0x55, 22)));
    return bytes;
  }
}

const words = (bytes: readonly number[]): number[] => Array.from({ length: 11 }, (_, i) => lowOf(bytes, 2 * i));

export const ADAFRUIT_BNO055: Library = {
  code: `
struct adafruit_bno055_offsets_t {
  int16_t accel_offset_x; int16_t accel_offset_y; int16_t accel_offset_z;
  int16_t mag_offset_x; int16_t mag_offset_y; int16_t mag_offset_z;
  int16_t gyro_offset_x; int16_t gyro_offset_y; int16_t gyro_offset_z;
  int16_t accel_radius; int16_t mag_radius;
};
struct adafruit_bno055_rev_info_t { uint8_t accel_rev; uint8_t mag_rev; uint8_t gyro_rev; uint16_t sw_rev; uint8_t bl_rev; };
typedef int adafruit_bno055_opmode_t;
typedef int adafruit_vector_type_t;
typedef int adafruit_bno055_axis_remap_config_t;
typedef int adafruit_bno055_axis_remap_sign_t;`,
  classes: {
    Vector: VECTOR,
    Quaternion: QUATERNION,
    Adafruit_BNO055: {
      make: {
        '(int32_t id = -1, uint8_t address = 40)': (_m: Machine, id: number, address: number) => Object.assign(new Bno(address), { id }),
        '(int32_t id, uint8_t address, TwoWire* wire)': (_m: Machine, id: number, address: number, wire: Ref) => Object.assign(new Bno(address, { wire: wire.at[wire.i] as TwoWire }), { id }),
      },
      methods: {
        'bool begin(int mode = 12)': (m: Machine, d: Bno, mode: number) => d.open(m, mode),
        'void setMode(int mode)': (m: Machine, d: Bno, mode: number) => d.set(m, mode),
        'int getMode()': (m: Machine, d: Bno) => d.byte(m, 0x3d) & 15,
        'void setExtCrystalUse(bool on)': (m: Machine, d: Bno, on: number) =>
          d.aside(m, () => {
            d.write(m, 0x07, 0);
            d.write(m, 0x3f, on ? 0x80 : 0);
          }),
        'void setAxisRemap(int code)': (m: Machine, d: Bno, code: number) => d.aside(m, () => void d.write(m, 0x41, code)),
        'void setAxisSign(int sign)': (m: Machine, d: Bno, sign: number) => d.aside(m, () => void d.write(m, 0x42, sign)),
        'Vector getVector(int type)': (m: Machine, d: Bno, type: number) => new Three(d.three(m, type)),
        'Quaternion getQuat()': (m: Machine, d: Bno) => {
          const bytes = d.read(m, 0x20, 8);
          return new Four([0, 2, 4, 6].map((i) => lowOf(bytes, i) / 16384));
        },
        'int8_t getTemp()': (m: Machine, d: Bno) => (d.byte(m, 0x34) << 24) >> 24,
        'bool getEvent(sensors_event_t* event, int type = 26)': (m: Machine, d: Bno, to: Ref, type: number) => d.event(m, to, type),
        'void getSensor(sensor_t* sensor)': (_m: Machine, d: Bno, to: Ref) => put(to, [Array.from({ length: 12 }, (_, i) => 'BNO055'.charCodeAt(i) || 0), 1, d.id, KIND.orientation, 0, 0, Math.fround(0.01), 0]),
        'void getCalibration(uint8_t* system, uint8_t* gyro, uint8_t* accel, uint8_t* mag)': (m: Machine, d: Bno, ...to: Ref[]) => d.known(m).forEach((v, i) => put(to[i], v)),
        'bool isFullyCalibrated()': (m: Machine, d: Bno) => Number(d.known(m).every((v) => v === 3)),
        'void getSystemStatus(uint8_t* status, uint8_t* test, uint8_t* error)': (m: Machine, d: Bno, ...to: Ref[]) => {
          [0x39, 0x36, 0x3a].forEach((at, i) => put(to[i], d.byte(m, at)));
          rests(m, 200_000);
        },
        'void getRevInfo(adafruit_bno055_rev_info_t* info)': (m: Machine, d: Bno, to: Ref) => {
          const [accel = 0, mag = 0, gyro = 0, low = 0, high = 0, loader = 0] = d.read(m, 1, 6);
          put(to, [accel, mag, gyro, signedOf([high, low]), loader]);
        },
        'bool getSensorOffsets(adafruit_bno055_offsets_t& offsets)': (m: Machine, d: Bno, to: Ref) => {
          const bytes = d.offsets(m);
          if (bytes) put(to, words(bytes));
          return Number(!!bytes);
        },
        'bool getSensorOffsets(uint8_t* data)': (m: Machine, d: Bno, to: Ref) => {
          const bytes = d.offsets(m);
          bytes?.forEach((v, i) => (to.at[to.i + i] = v));
          return Number(!!bytes);
        },
        'void setSensorOffsets(const adafruit_bno055_offsets_t& offsets)': (m: Machine, d: Bno, from: Ref) => {
          const values = from.at[from.i] as number[];
          d.aside(m, () => values.forEach((v, i) => void d.write(m, 0x55 + 2 * i, v & 255, (v >> 8) & 255)));
        },
        'void setSensorOffsets(const uint8_t* data)': (m: Machine, d: Bno, from: Ref) => d.aside(m, () => void d.write(m, 0x55, ...Array.from({ length: 22 }, (_, i) => Number(from.at[from.i + i])))),
        'void enterSuspendMode()': (m: Machine, d: Bno) => d.aside(m, () => void d.write(m, 0x3e, 2)),
        'void enterNormalMode()': (m: Machine, d: Bno) => d.aside(m, () => void d.write(m, 0x3e, 0)),
      },
    },
  },
  constants: {
    BNO055_ADDRESS_A: 0x28, BNO055_ADDRESS_B: 0x29, BNO055_ID: 0xa0, NUM_BNO055_OFFSET_REGISTERS: 22,
    ...Object.fromEntries(
      Object.entries({
        VECTOR_ACCELEROMETER: ACCEL, VECTOR_MAGNETOMETER: MAG, VECTOR_GYROSCOPE: GYRO, VECTOR_EULER: EULER, VECTOR_LINEARACCEL: LINEAR, VECTOR_GRAVITY: PULL,
        REMAP_CONFIG_P0: 0x21, REMAP_CONFIG_P1: 0x24, REMAP_CONFIG_P2: 0x24, REMAP_CONFIG_P3: 0x21, REMAP_CONFIG_P4: 0x24, REMAP_CONFIG_P5: 0x21, REMAP_CONFIG_P6: 0x21, REMAP_CONFIG_P7: 0x24,
        REMAP_SIGN_P0: 4, REMAP_SIGN_P1: 0, REMAP_SIGN_P2: 6, REMAP_SIGN_P3: 2, REMAP_SIGN_P4: 3, REMAP_SIGN_P5: 1, REMAP_SIGN_P6: 7, REMAP_SIGN_P7: 5,
        POWER_MODE_NORMAL: 0, POWER_MODE_LOWPOWER: 1, POWER_MODE_SUSPEND: 2,
      }).map(([name, value]) => [`Adafruit_BNO055::${name}`, value]),
    ),
    ...Object.fromEntries('CONFIG ACCONLY MAGONLY GYRONLY ACCMAG ACCGYRO MAGGYRO AMG IMUPLUS COMPASS M4G NDOF_FMC_OFF NDOF'.split(' ').map((name, i) => [`OPERATION_MODE_${name}`, i])),
    SENSOR_TYPE_GRAVITY: 9, SENSOR_TYPE_LINEAR_ACCELERATION: 10, SENSOR_TYPE_ROTATION_VECTOR: 11,
  },
  needs: ['Adafruit_Sensor.h', 'Wire.h', 'utility/imumaths.h'],
};

/** Programs include it by name, everything in it comes with the library. */
export const IMUMATHS: Library = {};
