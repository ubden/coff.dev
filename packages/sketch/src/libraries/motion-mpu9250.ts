import { byName, SerialLine, takes } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { Link, signedOf, until } from './measure-link.ts';
import { lowOf } from './motion-adxl345.ts';
import { Way } from './motion-link.ts';
import type { TwoWire } from './wire.ts';

const COMPASS = 0x0c;
/** The library waits so many microseconds, on every board alike. */
const rests = (m: Machine, us: number): void => takes(m, us, us);
const DEGREE = Math.PI / 180;

/** Both chips of the module: the one that everybody knows and the compass behind it. */
class Nine extends Way {
  readonly compass = new Link(COMPASS, 'beginMag');
  constructor(address = 0x68, first = 'setup') {
    super(address, { first });
  }
  /** Wakes it up and opens the door to the compass. */
  open(m: Machine): boolean {
    this.write(m, 0x6b, this.byte(m, 0x6b) & 0x8f);
    this.change(m, 0x37, 2, 2);
    rests(m, 20_000);
    return this.compass.begin(m, COMPASS, this.wires(m));
  }
  /** Sets the kind of measuring. The compass has to be switched off in between. */
  mode(m: Machine, mode: number): void {
    this.compass.write(m, 0x0a, mode);
    rests(m, 10_000);
  }
  /** The factors for the three axes that the maker has stored. */
  factors(m: Machine): number[] {
    this.mode(m, 0);
    this.mode(m, 15);
    const own = this.compass.read(m, 0x10, 3);
    this.mode(m, 0);
    return own.map((v) => (v - 128) / 256 + 1);
  }
}

class Asuki extends Nine {
  accel = [0, 0, 0];
  gyro = [0, 0, 0];
  mag = [0, 0, 0];
  own = [1, 1, 1];
  most = [0, 0];
  /** The library starts the wires itself if the program has not given it any. */
  ready(m: Machine): void {
    if (!this.begun) this.begin(m, this.address);
  }
  /** Its values run against the axes that are printed on the module. */
  three(m: Machine, at: number, which: 0 | 1): number[] {
    const bytes = this.read(m, at, 6);
    return [0, 2, 4].map((i) => Math.fround((-signedOf(bytes, i) * this.most[which]!) / 32768));
  }
}

/** Fills in one of the ranges. */
const range = (name: string, at: number, which: 0 | 1, sizes: readonly number[]) => (m: Machine, d: Asuki, mode: number) => {
  d.ready(m);
  const i = [0, 8, 16, 24].indexOf(mode);
  if (i < 0) return m.world.note(`mpu9250 ${name}`, `${name}() bu değeri tanımıyor, bu yüzden hiçbir şey yapmadı.`, `${name}() does not know this value, so it did nothing.`);
  d.most[which] = sizes[i]!;
  d.write(m, at, mode);
  rests(m, 10_000);
};

/** The class with fields that a program can set: the corrections of the compass. Everything else is done by its helper. */
export const ASUKIAAA: Library = {
  classes: {
    _MotionAsuki: {
      make: { '()': () => new Asuki(0x68, 'beginAccel') },
      methods: {
        'void at(uint8_t address)': (_m: Machine, d: Asuki, address: number) => void (d.address = address),
        'void wire(TwoWire* wire)': (_m: Machine, d: Asuki, wire: Ref) => {
          d.use(wire.at[wire.i] as TwoWire);
          d.begun = true;
        },
        'uint8_t id()': (m: Machine, d: Asuki) => {
          d.ready(m);
          return d.byte(m, 0x75);
        },
        'bool lost()': (_m: Machine, d: Asuki) => Number(d.lost),
        'void beginAccel(uint8_t mode)': range('beginAccel', 0x1c, 0, [2, 4, 8, 16]),
        'void beginGyro(uint8_t mode)': range('beginGyro', 0x1b, 1, [250, 500, 1000, 2000]),
        'uint8_t accel()': (m: Machine, d: Asuki) => {
          d.accel = d.three(m, 0x3b, 0);
          return d.lost ? 2 : 0;
        },
        'uint8_t gyro()': (m: Machine, d: Asuki) => {
          d.gyro = d.three(m, 0x43, 1);
          return d.lost ? 2 : 0;
        },
        'float accel(int i)': (_m: Machine, d: Asuki, i: number) => d.accel[i],
        'float gyro(int i)': (_m: Machine, d: Asuki, i: number) => d.gyro[i],
        'void beginMag(uint8_t mode)': (m: Machine, d: Asuki, mode: number) => {
          d.ready(m);
          if (!d.open(m)) return;
          d.own = d.factors(m);
          d.mode(m, mode);
          rests(m, 10_000);
        },
        'void mode(uint8_t mode)': (m: Machine, d: Asuki, mode: number) => d.mode(m, mode),
        'uint8_t mag()': (m: Machine, d: Asuki) => {
          const bytes = d.compass.read(m, 3, 7);
          if (!d.compass.lost) d.mag = [0, 2, 4].map((i) => lowOf(bytes, i));
          return d.compass.lost ? 2 : 0;
        },
        'float mag(int i)': (_m: Machine, d: Asuki, i: number) => Math.fround(d.mag[i]! * d.own[i]!),
      },
    },
  },
  code: `
class MPU9250_asukiaaa {
public:
  const uint8_t address;
  int16_t magXOffset = 0, magYOffset = 0, magZOffset = 0;
  MPU9250_asukiaaa(uint8_t address = 0x68) : address(address) { _chip.at(address); }
  void setWire(TwoWire *wire) { _chip.wire(wire); }
  uint8_t readId(uint8_t *id) { *id = _chip.id(); return _chip.lost(); }
  void beginAccel(uint8_t mode = 0x18) { _chip.beginAccel(mode); }
  uint8_t accelUpdate() { return _chip.accel(); }
  float accelX() { return _chip.accel(0); }
  float accelY() { return _chip.accel(1); }
  float accelZ() { return _chip.accel(2); }
  float accelSqrt() { return sqrt(accelX() * accelX() + accelY() * accelY() + accelZ() * accelZ()); }
  void beginGyro(uint8_t mode = 0x18) { _chip.beginGyro(mode); }
  uint8_t gyroUpdate() { return _chip.gyro(); }
  float gyroX() { return _chip.gyro(0); }
  float gyroY() { return _chip.gyro(1); }
  float gyroZ() { return _chip.gyro(2); }
  void beginMag(uint8_t mode = 0x02) { _chip.beginMag(mode); }
  void magSetMode(uint8_t mode) { _chip.mode(mode); }
  uint8_t magUpdate() { return _chip.mag(); }
  float magX() { return _chip.mag(0) + magXOffset; }
  float magY() { return _chip.mag(1) + magYOffset; }
  float magZ() { return _chip.mag(2) + magZOffset; }
  float magHorizDirection() { return atan2(magX(), magY()) * 180 / 3.14159; }
private:
  _MotionAsuki _chip;
};`,
  constants: {
    MPU9250_ADDRESS_AD0_LOW: 0x68, MPU9250_ADDRESS_AD0_HIGH: 0x69,
    ACC_FULL_SCALE_2_G: 0, ACC_FULL_SCALE_4_G: 8, ACC_FULL_SCALE_8_G: 16, ACC_FULL_SCALE_16_G: 24,
    GYRO_FULL_SCALE_250_DPS: 0, GYRO_FULL_SCALE_500_DPS: 8, GYRO_FULL_SCALE_1000_DPS: 16, GYRO_FULL_SCALE_2000_DPS: 24,
    MAG_MODE_POWERDOWN: 0, MAG_MODE_SINGLE: 1, MAG_MODE_CONTINUOUS_8HZ: 2, MAG_MODE_EXTERNAL: 4, MAG_MODE_CONTINUOUS_100HZ: 6, MAG_MODE_SELFTEST: 8, MAG_MODE_FUSEROM: 15,
  },
  needs: ['Wire.h'],
};

/** Steps for one g and for one degree in a second, in which the library keeps its corrections. */
const ONE_G = 16384;
const ONE_DEGREE = 131;
const RANGES = { accel: [2, 4, 8, 16], gyro: [250, 500, 1000, 2000] };
/** Degrees between the north of a compass and the north of the map that the library adds unless it is told another number. */
const JAPAN = -7.51;

/** The library of Hideaki Tai. It also works out how the module lies. */
class Tai extends Nine {
  /** In the order of MPU9250Setting. */
  setting: number[] = [3, 3, 1, 4, 3, 3, 1, 3];
  connected = false;
  talks = false;
  angles = true;
  declination = JAPAN;
  temperature = 0;
  acc = [0, 0, 0];
  gyro = [0, 0, 0];
  mag = [0, 0, 0];
  own = [1, 1, 1];
  bias = { acc: [0, 0, 0], gyro: [0, 0, 0], mag: [0, 0, 0], scale: [1, 1, 1] };
  /** Roll, pitch and yaw in degrees, the last one without the declination. */
  rpy = [0, 0, 0];

  say(m: Machine, text: string): void {
    if (this.talks) byName(m, SerialLine)?.write(m, `${text}\r\n`);
  }

  setup(m: Machine, address: number, setting?: number[], wire?: TwoWire): number {
    if (setting) this.setting = [...setting];
    this.connected = false;
    if (wire) this.use(wire);
    this.address = address;
    this.begun = true;
    // The library leaves Wire.begin() to the program.
    const name = this.byte(m, 0x75);
    this.say(m, `MPU9250 WHO AM I = ${name.toString(16).toUpperCase()}`);
    if (![0x70, 0x71, 0x73].includes(name)) {
      if (!this.lost) this.stranger(m, 'MPU-9250');
      this.say(m, 'Could not connect to MPU9250');
      return 0;
    }
    const [accel = 3, gyro = 3, , rate = 4, , low = 3] = this.setting;
    this.write(m, 0x6b, 0x80);
    rests(m, 100_000);
    this.write(m, 0x6b, 1);
    rests(m, 300_000);
    this.write(m, 0x1a, low);
    this.write(m, 0x19, rate);
    this.write(m, 0x1b, gyro << 3);
    this.write(m, 0x1c, accel << 3);
    this.write(m, 0x1d, this.setting[7]! & 7);
    this.write(m, 0x37, 0x22);
    this.write(m, 0x38, 1);
    rests(m, 100_000);
    this.compass.use(this.wires(m));
    this.compass.begun = true;
    const second = this.compass.byte(m, 0);
    this.say(m, `AK8963 WHO AM I = ${second.toString(16).toUpperCase()}`);
    if (second !== 0x48) {
      this.say(m, 'Could not connect to AK8963');
      return 0;
    }
    this.own = this.factors(m);
    this.mode(m, (this.setting[2]! << 4) | 6);
    return Number((this.connected = true));
  }

  available(m: Machine): number {
    return this.connected ? this.byte(m, 0x3a) & 1 : 0;
  }

  /** Milligauss for one step of the compass. */
  private get step(): number {
    return this.setting[2] ? (10 * 4912) / 32760 : (10 * 4912) / 8190;
  }
  counts(m: Machine): number[] | undefined {
    if (!(this.compass.byte(m, 2) & 1)) return undefined;
    const bytes = this.compass.read(m, 3, 7);
    return [0, 2, 4].map((i) => lowOf(bytes, i));
  }

  update(m: Machine): number {
    if (!this.available(m)) return 0;
    const { setting, bias } = this;
    const bytes = this.read(m, 0x3b, 14);
    this.acc = [0, 1, 2].map((i) => Math.fround((signedOf(bytes, 2 * i) * RANGES.accel[setting[0]!]!) / 32768 - bias.acc[i]! / ONE_G));
    this.gyro = [0, 1, 2].map((i) => Math.fround((signedOf(bytes, 8 + 2 * i) * RANGES.gyro[setting[1]!]!) / 32768 - bias.gyro[i]! / ONE_DEGREE));
    const counts = this.counts(m);
    if (counts) this.mag = counts.map((v, i) => Math.fround((v * this.step * this.own[i]! - bias.mag[i]!) * bias.scale[i]!));
    if (this.angles) this.turn();
    else this.temperature = Math.fround(signedOf(bytes, 6) / 333.87 + 21);
    takes(m, 200);
    return 1;
  }

  /**
   * The library brings its angles closer to the truth with each value, which takes some seconds after the
   * start. Here they are right at once: down is where the acceleration points, north where the compass does.
   */
  private turn(): void {
    const [ax = 0, ay = 0, az = 0] = this.acc;
    const [mx = 0, my = 0, mz = 0] = this.mag;
    const size = Math.hypot(ax, ay, az) || 1;
    const down = [-ax / size, ay / size, az / size] as const;
    const pull = [my, -mx, mz] as const;
    const across = (a: readonly number[], b: readonly number[]) => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
    const east = across(down, pull);
    const north = across(east, down);
    this.rpy = [Math.atan2(down[1], down[2]), -Math.asin(down[0]), Math.atan2(east[0]!, north[0]!)].map((v) => v / DEGREE);
  }
  get yaw(): number {
    const v = this.rpy[2]! + this.declination;
    return v >= 180 ? v - 360 : v < -180 ? v + 360 : v;
  }
  /** w, x, y and z. */
  get quat(): number[] {
    const [r, p, y] = this.rpy.map((v) => (v * DEGREE) / 2) as [number, number, number];
    const [sr, cr, sp, cp, sy, cy] = [Math.sin(r), Math.cos(r), Math.sin(p), Math.cos(p), Math.sin(y), Math.cos(y)];
    return [cr * cp * cy + sr * sp * sy, sr * cp * cy - cr * sp * sy, cr * sp * cy + sr * cp * sy, cr * cp * sy - sr * sp * cy];
  }
  /** What is left of the acceleration without the pull of the earth. */
  get linear(): number[] {
    const size = Math.hypot(...this.acc) || 1;
    return this.acc.map((v) => v - v / size);
  }

  /** Takes what the module feels now for an error: it has to lie flat and still. */
  level(m: Machine): void {
    if (!this.connected) return;
    takes(m, 1_500_000);
    const bytes = this.read(m, 0x3b, 14);
    const real = [0, 1, 2].map((i) => (signedOf(bytes, 2 * i) * RANGES.accel[this.setting[0]!]!) / 32768);
    real[2]! -= Math.sign(real[2]!);
    if (Math.hypot(...real) > 0.1) m.world.note('mpu9250 level', 'calibrateAccelGyro() çalışırken modül düz durmuyordu. Kütüphane bu eğimi hata sandı, o yüzden artık yanlış açı verir. Modülü önce düz koy.', 'The module did not lie flat while calibrateAccelGyro() was running. The library took this slope for an error, so its angles are wrong from now on. Lay the module flat first.');
    this.bias.acc = real.map((v) => v * ONE_G);
    this.bias.gyro = [0, 1, 2].map((i) => ((signedOf(bytes, 8 + 2 * i) * RANGES.gyro[this.setting[1]!]!) / 32768) * ONE_DEGREE);
  }

  /** Collects the smallest and the largest values for 15 seconds after a rest of 4. The person has to turn the module in all directions. */
  calibrate(m: Machine): unknown {
    if (!this.connected) return 0;
    this.say(m, 'Mag Calibration: Wave device in a figure eight until done!');
    const least = [Infinity, Infinity, Infinity];
    const most = [-Infinity, -Infinity, -Infinity];
    let left = 1500;
    rests(m, 4_000_000);
    const look = () => {
      this.counts(m)?.forEach((v, i) => {
        least[i] = Math.min(least[i]!, v);
        most[i] = Math.max(most[i]!, v);
      });
      if (left-- > 0) return undefined;
      const wide = most.map((v, i) => (v - least[i]!) / 2);
      if (wide.some((v) => !(v > 20))) {
        // The real library then takes the field of the earth for an error and gives nonsense.
        m.world.note('mpu9250 calibrate', 'calibrateMag() çalışırken modül her yöne çevrilmedi. O yüzden pusula artık yanlış değer verir. 15 saniye boyunca yönünü ve eğimini değiştir.', 'The module was not turned in all directions while calibrateMag() ran, so the compass gives wrong values now. Change its direction and tilt for 15 seconds.');
      }
      const mean = (wide[0]! + wide[1]! + wide[2]!) / 3;
      this.bias.mag = most.map((v, i) => ((v + least[i]!) / 2) * ((10 * 4912) / 32760) * this.own[i]!);
      this.bias.scale = wide.map((v) => (v > 0 ? mean / v : 1));
      this.say(m, 'Mag Calibration done!');
      return 0;
    };
    return until(m, 40_000_000, 12_000, look, 0);
  }
}

const each = (names: string, read: (d: Tai, i: number) => number | undefined) =>
  Object.fromEntries(names.split(' ').map((name, i) => [`float ${name}()`, (_m: Machine, d: Tai) => read(d, i)]));
const pick = (name: string, read: (d: Tai) => number[]) => ({ [`float ${name}(uint8_t i)`]: (_m: Machine, d: Tai, i: number) => read(d)[i] ?? 0 });

export const HIDEAKITAI: Library = {
  code: `
enum class ACCEL_FS_SEL { A2G, A4G, A8G, A16G };
enum class GYRO_FS_SEL { G250DPS, G500DPS, G1000DPS, G2000DPS };
enum class MAG_OUTPUT_BITS { M14BITS, M16BITS };
enum class FIFO_SAMPLE_RATE { SMPL_1000HZ, SMPL_500HZ, SMPL_333HZ, SMPL_250HZ, SMPL_200HZ, SMPL_167HZ, SMPL_143HZ, SMPL_125HZ };
enum class GYRO_DLPF_CFG { DLPF_250HZ, DLPF_184HZ, DLPF_92HZ, DLPF_41HZ, DLPF_20HZ, DLPF_10HZ, DLPF_5HZ, DLPF_3600HZ };
enum class ACCEL_DLPF_CFG { DLPF_218HZ_0, DLPF_218HZ_1, DLPF_99HZ, DLPF_45HZ, DLPF_21HZ, DLPF_10HZ, DLPF_5HZ, DLPF_420HZ };
enum class QuatFilterSel { NONE, MADGWICK, MAHONY };
struct MPU9250Setting {
  ACCEL_FS_SEL accel_fs_sel = ACCEL_FS_SEL::A16G;
  GYRO_FS_SEL gyro_fs_sel = GYRO_FS_SEL::G2000DPS;
  MAG_OUTPUT_BITS mag_output_bits = MAG_OUTPUT_BITS::M16BITS;
  FIFO_SAMPLE_RATE fifo_sample_rate = FIFO_SAMPLE_RATE::SMPL_200HZ;
  uint8_t gyro_fchoice = 0x03;
  GYRO_DLPF_CFG gyro_dlpf_cfg = GYRO_DLPF_CFG::DLPF_41HZ;
  uint8_t accel_fchoice = 0x01;
  ACCEL_DLPF_CFG accel_dlpf_cfg = ACCEL_DLPF_CFG::DLPF_45HZ;
};`,
  classes: {
    MPU9250: {
      make: { '()': () => new Tai() },
      methods: {
        'bool setup(uint8_t address)': (m: Machine, d: Tai, address: number) => d.setup(m, address),
        'bool setup(uint8_t address, MPU9250Setting setting)': (m: Machine, d: Tai, address: number, setting: number[]) => d.setup(m, address, setting),
        'bool setup(uint8_t address, MPU9250Setting setting, TwoWire& wire)': (m: Machine, d: Tai, address: number, setting: number[], wire: Ref) => d.setup(m, address, setting, wire.at[wire.i] as TwoWire),
        'void verbose(bool on)': (_m: Machine, d: Tai, on: number) => void (d.talks = !!on),
        'void ahrs(bool on)': (_m: Machine, d: Tai, on: number) => void (d.angles = !!on),
        'void sleep(bool on)': (m: Machine, d: Tai, on: number) => void d.change(m, 0x6b, 0x40, on ? 0x40 : 0),
        'bool isSleeping()': (m: Machine, d: Tai) => (d.byte(m, 0x6b) >> 6) & 1,
        'void calibrateAccelGyro()': (m: Machine, d: Tai) => d.level(m),
        'bool selftest()': (m: Machine, d: Tai) => (takes(m, 100_000), Number(d.connected)),
        'void calibrateMag()': (m: Machine, d: Tai) => d.calibrate(m),
        'bool isConnected()': (m: Machine, d: Tai) => Number((d.connected = [0x70, 0x71, 0x73].includes(d.byte(m, 0x75)) && d.compass.byte(m, 0) === 0x48)),
        'bool isConnectedMPU9250()': (m: Machine, d: Tai) => Number([0x70, 0x71, 0x73].includes(d.byte(m, 0x75))),
        'bool isConnectedAK8963()': (m: Machine, d: Tai) => Number(d.compass.byte(m, 0) === 0x48),
        'bool available()': (m: Machine, d: Tai) => d.available(m),
        'bool update()': (m: Machine, d: Tai) => d.update(m),
        ...each('getRoll getPitch', (d, i) => d.rpy[i]),
        'float getYaw()': (_m: Machine, d: Tai) => d.yaw,
        'float getEulerX()': (_m: Machine, d: Tai) => d.rpy[0],
        'float getEulerY()': (_m: Machine, d: Tai) => -d.rpy[1]!,
        'float getEulerZ()': (_m: Machine, d: Tai) => -d.yaw,
        ...each('getQuaternionW getQuaternionX getQuaternionY getQuaternionZ', (d, i) => d.quat[i]),
        ...each('getAccX getAccY getAccZ', (d, i) => d.acc[i]),
        ...each('getGyroX getGyroY getGyroZ', (d, i) => d.gyro[i]),
        ...each('getMagX getMagY getMagZ', (d, i) => d.mag[i]),
        ...each('getLinearAccX getLinearAccY getLinearAccZ', (d, i) => d.linear[i]),
        ...each('getAccBiasX getAccBiasY getAccBiasZ', (d, i) => d.bias.acc[i]),
        ...each('getGyroBiasX getGyroBiasY getGyroBiasZ', (d, i) => d.bias.gyro[i]),
        ...each('getMagBiasX getMagBiasY getMagBiasZ', (d, i) => d.bias.mag[i]),
        ...each('getMagScaleX getMagScaleY getMagScaleZ', (d, i) => d.bias.scale[i]),
        ...pick('getAcc', (d) => d.acc),
        ...pick('getGyro', (d) => d.gyro),
        ...pick('getMag', (d) => d.mag),
        ...pick('getLinearAcc', (d) => d.linear),
        ...pick('getAccBias', (d) => d.bias.acc),
        ...pick('getGyroBias', (d) => d.bias.gyro),
        ...pick('getMagBias', (d) => d.bias.mag),
        ...pick('getMagScale', (d) => d.bias.scale),
        'float getTemperature()': (m: Machine, d: Tai) => {
          if (d.angles) m.world.note('mpu9250 temperature', 'Bu kütüphane sıcaklığı yalnız açıları hesaplamazken okur. getTemperature() için setup içine mpu.ahrs(false); yaz.', 'This library reads the temperature only while it does not work out angles. For getTemperature() write mpu.ahrs(false); in setup.');
          return d.temperature;
        },
        'void setAccBias(float x, float y, float z)': (_m: Machine, d: Tai, ...to: number[]) => void (d.bias.acc = to),
        'void setGyroBias(float x, float y, float z)': (_m: Machine, d: Tai, ...to: number[]) => void (d.bias.gyro = to),
        'void setMagBias(float x, float y, float z)': (_m: Machine, d: Tai, ...to: number[]) => void (d.bias.mag = to),
        'void setMagScale(float x, float y, float z)': (_m: Machine, d: Tai, ...to: number[]) => void (d.bias.scale = to),
        'void setMagneticDeclination(float degrees)': (_m: Machine, d: Tai, degrees: number) => void (d.declination = degrees),
        // All its ways to work out the angles end at the same ones.
        'void selectFilter(QuatFilterSel which)': () => undefined,
        'void setFilterIterations(int n)': () => undefined,
      },
    },
  },
  constants: {
    'MPU9250::CALIB_ACCEL_SENSITIVITY': ONE_G,
    'MPU9250::CALIB_GYRO_SENSITIVITY': ONE_DEGREE,
    MPU9250_WHOAMI_DEFAULT_VALUE: 0x71,
    MPU9255_WHOAMI_DEFAULT_VALUE: 0x73,
    MPU6500_WHOAMI_DEFAULT_VALUE: 0x70,
    WHO_AM_I_MPU9250: 0x75,
    AK8963_WHO_AM_I: 0,
  },
  needs: ['Wire.h'],
};
