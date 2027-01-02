import { takes } from '../core.ts';
import type { Functions, LibClass } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { TwoWire } from './wire.ts';

/** The chips inside of a board, or those at the red socket, by the two wires that lead to them: M5.In_I2C and M5.Ex_I2C. */
export class Wires extends TwoWire {
  private readonly called: string;
  pins: readonly [sda: number, scl: number] | undefined;
  /** Bytes between `start` and `stop`. */
  private out: number[] | undefined;
  private reads = false;
  private to = 0;

  constructor(called: string) {
    super(1);
    this.called = called;
  }
  override get name(): string {
    return this.called;
  }

  /** `pins`: from the program. Otherwise the ones of the board. */
  open(m: Machine, pins = this.pins): number {
    if (!pins) return 0;
    this.pins = pins;
    this.begin(m, ...pins);
    this.of(m).hertz = 400_000;
    return 1;
  }
  private at(m: Machine, hertz: number): boolean {
    if (!this.pins) {
      m.world.note(this.called, `${this.called} bu kartta hiçbir pine bağlı değil. Önce ${this.called}.begin(I2C_NUM_0, SDA pini, SCL pini); yaz.`, `${this.called} is connected to no pins on this board. Write ${this.called}.begin(I2C_NUM_0, SDA pin, SCL pin); first.`);
      return false;
    }
    if (!this.of(m).begun) this.open(m);
    if (hertz) this.of(m).hertz = hertz;
    return true;
  }

  tell(m: Machine, address: number, bytes: readonly number[], hertz = 400_000): boolean {
    return this.at(m, hertz) && this.send(m, address, bytes) === 0;
  }
  fetch(m: Machine, address: number, register: number, count: number, hertz = 400_000): number[] | undefined {
    if (!this.at(m, hertz)) return undefined;
    const bytes = this.read(m, address, register, count);
    return bytes.length === count ? bytes : undefined;
  }

  start(m: Machine, address: number, reads: boolean, hertz: number): number {
    const good = this.out?.length ? this.stop(m) : 1;
    [this.to, this.reads, this.out] = [address, reads, []];
    return Number(good && this.at(m, hertz));
  }
  add(bytes: readonly number[]): number {
    this.out?.push(...bytes);
    return Number(!!this.out && !this.reads);
  }
  take(m: Machine, count: number): number[] {
    return this.reads ? this.ask(m, this.to, count) : [];
  }
  stop(m: Machine): number {
    const { out } = this;
    this.out = undefined;
    return Number(!!out && (this.reads || this.tell(m, this.to, out, 0)));
  }
}

const list = (r: Ref, count: number): number[] => Array.from({ length: count }, (_, i) => Number(r.at[r.i + i] ?? 0));
const fill = (r: Ref, bytes: readonly number[]): void => bytes.forEach((b, i) => (r.at[r.i + i] = b));
const HZ = 'uint32_t hertz = 400000';
const change = (m: Machine, w: Wires, address: number, register: number, hertz: number, turn: (byte: number) => number): number => {
  const old = w.fetch(m, address, register, 1, hertz);
  return Number(!!old && w.tell(m, address, [register, turn(old[0]!)], hertz));
};
const scan = (m: Machine, w: Wires, address: number, hertz: number): number => Number(w.tell(m, address, [], hertz));

const methods: Functions = {
  'bool begin()': (m: Machine, w: Wires) => w.open(m),
  'bool begin(int port, int sda, int scl)': (m: Machine, w: Wires, _port: number, sda: number, scl: number) => w.open(m, [sda, scl]),
  'bool release()': (m: Machine, w: Wires) => (w.end(m), 1),
  'void setPort(int port, int sda, int scl)': (m: Machine, w: Wires, _port: number, sda: number, scl: number) => void w.open(m, [sda, scl]),
  'bool isEnabled()': (_m: Machine, w: Wires) => Number(!!w.pins),
  'int getPort()': () => 1,
  'int8_t getSDA()': (_m: Machine, w: Wires) => w.pins?.[0] ?? -1,
  'int8_t getSCL()': (_m: Machine, w: Wires) => w.pins?.[1] ?? -1,
  [`bool start(uint8_t address, bool read, ${HZ})`]: (m: Machine, w: Wires, address: number, read: number, hertz: number) => w.start(m, address, !!read, hertz),
  [`bool restart(uint8_t address, bool read, ${HZ})`]: (m: Machine, w: Wires, address: number, read: number, hertz: number) => w.start(m, address, !!read, hertz),
  'bool stop()': (m: Machine, w: Wires) => w.stop(m),
  'bool write(uint8_t value)': (_m: Machine, w: Wires, v: number) => w.add([v]),
  'bool write(const uint8_t* data, size_t count)': (_m: Machine, w: Wires, r: Ref, n: number) => w.add(list(r, n)),
  'bool read(uint8_t* data, size_t count, bool last = false)': (m: Machine, w: Wires, r: Ref, n: number) => {
    const bytes = w.take(m, n);
    fill(r, bytes);
    return Number(bytes.length === n);
  },
  [`bool writeRegister(uint8_t address, uint8_t register, const uint8_t* data, size_t count, ${HZ})`]: (m: Machine, w: Wires, a: number, reg: number, r: Ref, n: number, hz: number) => Number(w.tell(m, a, [reg, ...list(r, n)], hz)),
  [`bool readRegister(uint8_t address, uint8_t register, uint8_t* data, size_t count, ${HZ})`]: (m: Machine, w: Wires, a: number, reg: number, r: Ref, n: number, hz: number) => {
    const bytes = w.fetch(m, a, reg, n, hz);
    if (bytes) fill(r, bytes);
    return Number(!!bytes);
  },
  [`bool writeRegister8(uint8_t address, uint8_t register, uint8_t value, ${HZ})`]: (m: Machine, w: Wires, a: number, reg: number, v: number, hz: number) => Number(w.tell(m, a, [reg, v], hz)),
  [`uint8_t readRegister8(uint8_t address, uint8_t register, ${HZ})`]: (m: Machine, w: Wires, a: number, reg: number, hz: number) => w.fetch(m, a, reg, 1, hz)?.[0] ?? 0,
  [`bool bitOn(uint8_t address, uint8_t register, uint8_t bits, ${HZ})`]: (m: Machine, w: Wires, a: number, reg: number, v: number, hz: number) => change(m, w, a, reg, hz, (b) => b | v),
  [`bool bitOff(uint8_t address, uint8_t register, uint8_t bits, ${HZ})`]: (m: Machine, w: Wires, a: number, reg: number, v: number, hz: number) => change(m, w, a, reg, hz, (b) => b & ~v),
  'bool scanID(uint8_t address, uint32_t hertz = 100000)': scan,
  'void scanID(bool* found, uint32_t hertz = 100000)': (m: Machine, w: Wires, r: Ref, hz: number) => {
    for (let a = 8; a < 120; a++) r.at[r.i + a] = scan(m, w, a, hz);
  },
};
export const WIRES: LibClass = { make: { '()': () => new Wires('M5.Ex_I2C') }, methods };

/** Kinds of motion chips: `imu_t`. */
export const IMU_KINDS = { imu_none: 0, imu_unknown: 1, imu_sh200q: 2, imu_mpu6050: 3, imu_mpu6886: 4, imu_mpu9250: 5, imu_bmi270: 6, imu_lsm6ds3trc: 7 };
/** What the register 0x75 gives, and the kind it stands for. */
const WHO: Record<number, number> = { 0x19: IMU_KINDS.imu_mpu6886, 0x68: IMU_KINDS.imu_mpu6050, 0x71: IMU_KINDS.imu_mpu9250 };
const WAKE = [[0x6b, 0x80], [0x6b, 0x01], [0x1c, 0x10], [0x1b, 0x18], [0x1a, 0x01], [0x19, 0x03]];

/** M5.Imu. It measures up to 8 g and 2000 degrees per second. */
export class Imu {
  wires: Wires | undefined;
  kind = 0;
  private address = 0x68;
  private raw: number[] = [0, 0, 0, 0, 0, 0, 0];
  at = 0;
  /** Where each of the three numbers comes from, and its sign, when the program turns the axes. */
  order: readonly (readonly [from: number, sign: number])[] = [[0, 1], [1, 1], [2, 1]];

  begin(m: Machine, wires = this.wires): number {
    this.kind = 0;
    if (!wires?.pins) return 0;
    for (const address of [0x68, 0x69]) {
      if (!wires.tell(m, address, [])) continue;
      const kind = WHO[wires.fetch(m, address, 0x75, 1)?.[0] ?? 0];
      if (!kind) continue;
      [this.wires, this.address, this.kind] = [wires, address, kind];
      for (const pair of WAKE) wires.tell(m, address, pair);
      m.time += 20_000;
      return 1;
    }
    return 0;
  }
  sleep(m: Machine): number {
    return Number(!!this.kind && this.wires!.tell(m, this.address, [0x6b, 0x40]));
  }

  /** Nobody is there: says so once. */
  private missing(m: Machine): void {
    m.world.note('m5 imu', 'Bu kartın içinde hareket sensörü yok, bu yüzden M5.Imu hep 0 verir. Böyle bir sensör örneğin AtomS3 ve StickC Plus2 içinde vardır.', 'There is no motion sensor inside of this board, so M5.Imu always gives 0. The AtomS3 and the StickC Plus2, for example, have one.');
  }

  /** Bits for what is new: 1 acceleration, 2 turning. */
  update(m: Machine): number {
    takes(m, 5);
    const { kind, wires, address } = this;
    if (!kind || !wires) return this.missing(m), 0;
    const bytes = wires.fetch(m, address, 0x3a, 1);
    if (!bytes || !(bytes[0]! & 1)) return 0;
    const all = wires.fetch(m, address, 0x3b, 14);
    if (!all) return 0;
    this.raw = Array.from({ length: 7 }, (_, i) => ((all[2 * i]! << 24) >> 16) | all[2 * i + 1]!);
    this.at = Math.floor(m.time);
    return 3;
  }

  /** Three numbers, in g or in degrees per second. */
  three(what: 'pull' | 'turn'): number[] {
    const [from, size] = what === 'pull' ? [0, 8 / 32768] : [4, 2000 / 32768];
    return this.order.map(([i, sign]) => sign * size * this.raw[from + i]!);
  }
  get celsius(): number {
    return this.kind === IMU_KINDS.imu_mpu6886 ? this.raw[3]! / 326.8 + 25 : this.raw[3]! / 340 + 36.53;
  }
  get data(): unknown[] {
    const all = [this.three('pull'), this.three('turn'), [0, 0, 0]];
    const each = (): unknown[] => all.map((three) => [...three, [...three]]);
    return [this.at, ...each(), all.flat(), each()];
  }
  /** As the chip gave it: three numbers of the acceleration, three of the turning, three of a compass that is not there. */
  number(i: number): number {
    return i > 5 ? 0 : (this.raw[i < 3 ? i : i + 1] ?? 0);
  }
}

/** The functions with three places for the answer. They measure again when the last time is a while ago. */
const give = (what: 'pull' | 'turn' | undefined) => (m: Machine, s: Imu, x: Ref, y: Ref, z: Ref): number => {
  const fresh = m.time - s.at > 256 ? s.update(m) : 1;
  const three = what ? s.three(what) : [0, 0, 0];
  [x, y, z].forEach((r, i) => (r.at[r.i] = three[i]));
  return Number(!!fresh && !!what);
};
/** The axes of the program as numbers of `axis_t`: x, -x, y, -y, z, -z. The third follows from the first two. */
const axes = (right: 1 | -1 | 0) => (_m: Machine, s: Imu, ...given: number[]): number => {
  const [a, b] = given as [number, number];
  const [i, j] = [a >> 1, b >> 1];
  if (i === j || i > 2 || j > 2) return 0;
  const sign = (n: number): number => (n & 1 ? -1 : 1);
  const k = 3 - i - j;
  const even = (j - i + 3) % 3 === 1 ? 1 : -1;
  const third: readonly [number, number] = right ? [k, sign(a) * sign(b) * even * right] : [given[2]! >> 1, sign(given[2]!)];
  if (third[0] !== k) return 0;
  s.order = [[i, sign(a)], [j, sign(b)], third];
  return 1;
};
const XYZ = (x: string): string => `float* ${x}x, float* ${x}y, float* ${x}z`;

export const IMU: LibClass = {
  make: { '()': () => new Imu() },
  methods: {
    'bool begin()': (m: Machine, s: Imu) => s.begin(m),
    'bool begin(I2C_Class* wires)': (m: Machine, s: Imu, w: Ref | Wires) => s.begin(m, w instanceof Ref ? (w.at[w.i] as Wires) : w),
    'bool init()': (m: Machine, s: Imu) => s.begin(m),
    'bool sleep()': (m: Machine, s: Imu) => s.sleep(m),
    'void setClock(uint32_t hertz)': () => undefined,
    'int update()': (m: Machine, s: Imu) => s.update(m),
    'imu_data_t getImuData()': (_m: Machine, s: Imu) => s.data,
    'void getImuData(imu_data_t* to)': (_m: Machine, s: Imu, r: Ref) => void (r.at[r.i] = s.data),
    [`bool getAccel(${XYZ('a')})`]: give('pull'),
    [`bool getAccelData(${XYZ('a')})`]: give('pull'),
    [`bool getGyro(${XYZ('g')})`]: give('turn'),
    [`bool getGyroData(${XYZ('g')})`]: give('turn'),
    // Only the M5Stack Gray and a few others have a compass.
    [`bool getMag(${XYZ('m')})`]: give(undefined),
    [`bool getGyroMag(${XYZ('m')})`]: give(undefined),
    'int16_t getRawData(size_t index)': (_m: Machine, s: Imu, i: number) => s.number(i),
    'bool getTemp(float* celsius)': (m: Machine, s: Imu, r: Ref) => {
      const fresh = m.time - s.at > 256 ? s.update(m) : 1;
      r.at[r.i] = s.kind ? s.celsius : 0;
      return Number(!!fresh);
    },
    'bool isEnabled()': (_m: Machine, s: Imu) => Number(s.kind > 0),
    'int getType()': (_m: Machine, s: Imu) => s.kind,
    'bool setAxisOrder(int first, int second, int third)': axes(0),
    'bool setAxisOrderRightHanded(int first, int second)': axes(1),
    'bool setAxisOrderLeftHanded(int first, int second)': axes(-1),
    // The chip here measures without errors, so there is nothing to correct.
    'void setCalibration(uint8_t accel, uint8_t gyro, uint8_t mag)': () => undefined,
    'bool saveOffsetToNVS()': () => 1,
    'bool loadOffsetFromNVS()': () => 0,
    'void clearOffsetData()': () => undefined,
    'int32_t getOffsetData(size_t index)': () => 0,
    'void setOffsetData(size_t index, int32_t value)': () => undefined,
    'bool setINTPinActiveLogic(bool level)': () => 1,
  },
};
/** `value` and `sensor` are second names for the same numbers. Programs only read them. */
export const INNER_CODE = `struct imu_3d_t { float x; float y; float z; float value[3]; };
struct imu_data_t { uint32_t usec; imu_3d_t accel; imu_3d_t gyro; imu_3d_t mag; float value[9]; imu_3d_t sensor[3]; };`;
export const INNER_NAMES: Record<string, number> = {
  ...Object.fromEntries(Object.entries(IMU_KINDS).flatMap(([k, v]) => ['', 'imu_t::', 'm5::', 'm5::imu_t::'].map((s) => [`${s}${k}`, v]))),
  ...Object.fromEntries(Object.entries({ axis_x_pos: 0, axis_x_neg: 1, axis_y_pos: 2, axis_y_neg: 3, axis_z_pos: 4, axis_z_neg: 5, sensor_index_accel: 0, sensor_index_gyro: 1, sensor_index_mag: 2, sensor_mask_none: 0, sensor_mask_accel: 1, sensor_mask_gyro: 2, sensor_mask_mag: 4 }).map(([k, v]) => [`IMU_Class::${k}`, v] as const).flatMap(([k, v]) => [[k, v], [`m5::${k}`, v]])),
};
