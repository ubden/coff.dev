import { takes } from '../core.ts';
import { Mpu6050 } from '../devices/measure-motion.ts';
import type { LibClass, Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { pairOf, put } from './measure-link.ts';
import { Mpu, MPU6050 } from './measure-motion.ts';
import { background, forget, hush, later, signal } from './tools-help.ts';

/** Microseconds from one packet to the next. */
const PERIOD = 10_000;
/** Bytes that wait in the chip at most. More than that, and it says that some are lost. */
const ROOM = 1024;
/** Bytes of the program that the library writes into the chip and reads back to compare. */
const PROGRAM = 1929;

/** Where the numbers lie in a packet, and how many counts one g has. The two headers differ in that. */
interface Form {
  size: number;
  /** Place of the first value, and bytes from one to the next. */
  pull: readonly [at: number, step: number];
  turn: readonly [at: number, step: number];
  perG: number;
}
const FORM_20: Form = { size: 42, turn: [16, 4], pull: [28, 4], perG: 8192 };
const FORM_612: Form = { size: 28, pull: [16, 2], turn: [22, 2], perG: 16384 };

/** The chip with the small processor in it, which works out how the board lies. */
class Dmp extends Mpu {
  readonly form: Form;
  loaded = false;
  on = false;
  /** When the first packet began, and how many the program has fetched since then. */
  private from = 0;
  private taken = 0;
  /** Turned around the axis that points up, in radians, and when that was worked out. */
  private heading = 0;
  private looked = 0;
  packet: number[] = [];
  private teller: number | undefined;

  constructor(address: number, form: Form) {
    super(address, 'initialize');
    this.form = form;
  }

  /** Writes the program into the chip. Gives 0 when it worked. */
  load(m: Machine): number {
    this.setGyro(m, 3);
    this.setAccel(m, 0);
    if (this.lost) return 1;
    this.loaded = true;
    // Each byte goes there and back, with the address and the place in front of every 16 of them.
    return later(m, (PROGRAM * 2.4 * 9e6) / this.wires(m).of(m).hertz, () => 0);
  }

  start(m: Machine, on: boolean): void {
    this.on = on && this.loaded;
    if (!on) return;
    if (!this.loaded) return this.missing(m);
    Object.assign(this, { from: m.time, looked: m.time, taken: 0 });
    this.announce(m);
  }

  private missing(m: Machine): void {
    if (this.loaded) m.world.note('mpu dmp on', 'Hiç paket gelmiyor, çünkü mpu.setDMPEnabled(true); yazılmamış.', 'No packet comes because mpu.setDMPEnabled(true); is missing.');
    else m.world.note('mpu dmp', 'DMP çalışmıyor, çünkü setup içinde mpu.dmpInitialize(); yok ya da başarısız oldu.', 'The DMP does not run because mpu.dmpInitialize(); is missing in setup or failed.');
  }

  /** Packets that wait in the chip. */
  waiting(m: Machine): number {
    if (!this.on) {
      this.missing(m);
      return 0;
    }
    return Math.floor((m.time - this.from) / PERIOD) - this.taken;
  }
  bytes(m: Machine): number {
    this.read(m, 0x72, 2);
    return Math.min(ROOM, this.waiting(m) * this.form.size);
  }
  /** Bit 1: a packet is ready, bit 4: some are lost. */
  state(m: Machine): number {
    const count = this.on ? this.waiting(m) : 0;
    return this.byte(m, 0x3a) | (count ? 2 : 0) | (count * this.form.size >= ROOM ? 0x10 : 0);
  }
  empty(m: Machine): void {
    this.byte(m, 0x6a);
    if (this.on) this.taken += this.waiting(m);
  }

  /** Fetches the newest packet and leaves nothing behind. */
  newest(m: Machine): boolean {
    this.read(m, 0x72, 2);
    const count = this.waiting(m);
    if (!count) return false;
    this.taken += count;
    this.packet = this.fetch(m);
    return !this.lost;
  }
  next(m: Machine): number[] {
    if (this.waiting(m) > 0) this.taken++;
    return (this.packet = this.fetch(m));
  }

  /** A packet: how the board lies as four numbers, how fast it turns and what pulls at it. */
  private fetch(m: Machine): number[] {
    const { size, pull, turn, perG } = this.form;
    const now = this.motion(m);
    // The rest of the bytes on the wires.
    this.read(m, 0x74, size - 14);
    this.heading += now.turn[2]! * (Math.PI / 180) * ((m.time - this.looked) / 1e6);
    this.looked = m.time;
    const [x, y, z] = now.pull as [number, number, number];
    const half = [Math.atan2(y, z), Math.atan2(-x, Math.hypot(y, z)), this.heading].map((a) => a / 2);
    const [cr, cp, ch] = half.map(Math.cos) as [number, number, number];
    const [sr, sp, sh] = half.map(Math.sin) as [number, number, number];
    const lies = [cr * cp * ch + sr * sp * sh, sr * cp * ch - cr * sp * sh, cr * sp * ch + sr * cp * sh, cr * cp * sh - sr * sp * ch];
    const packet = new Array<number>(size).fill(0);
    const place = (at: number, value: number) => {
      const n = Math.max(-32768, Math.min(32767, Math.round(value)));
      packet[at] = (n >> 8) & 255;
      packet[at + 1] = n & 255;
    };
    lies.forEach((q, i) => place(4 * i, q * 16384));
    now.pull.forEach((g, i) => place(pull[0] + i * pull[1], g * perG));
    now.turn.forEach((v, i) => place(turn[0] + i * turn[1], v * 16.4));
    return packet;
  }

  /** The numbers at some places of a packet. Without one it takes the last. */
  numbers(m: Machine, from: unknown, count: number, [at, step]: readonly [number, number]): number[] {
    takes(m, 12);
    const ref = from as Ref | 0;
    const bytes = ref ? (ref.at.slice(ref.i, ref.i + this.form.size) as number[]) : this.packet;
    return Array.from({ length: count }, (_, i) => (pairOf(bytes, at + i * step) << 16) >> 16);
  }

  /** The pin INT tells about every packet. A function that waits for this pin is called when they are connected. */
  private announce(m: Machine): void {
    let due = m.time + PERIOD;
    forget(m, this.teller);
    hush(m, Mpu6050, 'INT');
    this.teller = background(m, () => {
      hush(m, Mpu6050, 'INT');
      if (!this.on || m.time < due) return;
      due += Math.ceil((m.time - due + 1) / PERIOD) * PERIOD;
      signal(m, Mpu6050, 'INT');
    });
  }
}

/** Puts numbers into a list of the program. */
const spread = (to: Ref, values: readonly number[]): void => values.forEach((v, i) => (to.at[to.i + i] = v));

const methods: LibClass['methods'] = {
  ...MPU6050.classes!['MPU6050']!.methods,
  'uint8_t dmpInitialize()': (m: Machine, d: Dmp) => d.load(m),
  'void setDMPEnabled(bool on)': (m: Machine, d: Dmp, on: number) => d.start(m, !!on),
  'bool getDMPEnabled()': (_m: Machine, d: Dmp) => Number(d.on),
  'uint16_t dmpGetFIFOPacketSize()': (_m: Machine, d: Dmp) => d.form.size,
  'uint16_t getFIFOCount()': (m: Machine, d: Dmp) => d.bytes(m),
  'bool dmpPacketAvailable()': (m: Machine, d: Dmp) => Number(d.bytes(m) >= d.form.size),
  'void resetFIFO()': (m: Machine, d: Dmp) => d.empty(m),
  'uint8_t getIntStatus()': (m: Machine, d: Dmp) => d.state(m),
  'bool getIntFIFOBufferOverflowStatus()': (m: Machine, d: Dmp) => (d.state(m) >> 4) & 1,
  'void getFIFOBytes(uint8_t* data, uint8_t length)': (m: Machine, d: Dmp, to: Ref, length: number) => spread(to, d.next(m).slice(0, length)),
  'uint8_t dmpGetCurrentFIFOPacket(uint8_t* data)': (m: Machine, d: Dmp, to: Ref) => {
    if (!d.newest(m)) return 0;
    spread(to, d.packet);
    return 1;
  },
  'uint8_t dmpGetQuaternion(Quaternion* q, uint8_t* packet = 0)': (m: Machine, d: Dmp, to: Ref, packet: unknown) => {
    put(to, d.numbers(m, packet, 4, [0, 4]).map((n) => n / 16384));
    return 0;
  },
  'uint8_t dmpGetQuaternion(int16_t* data, uint8_t* packet = 0)': (m: Machine, d: Dmp, to: Ref, packet: unknown) => (spread(to, d.numbers(m, packet, 4, [0, 4])), 0),
  ...Object.fromEntries((['Accel', 'Gyro'] as const).flatMap((name) => {
    const place = (d: Dmp) => (name === 'Accel' ? d.form.pull : d.form.turn);
    return [
      [`uint8_t dmpGet${name}(VectorInt16* v, uint8_t* packet = 0)`, (m: Machine, d: Dmp, to: Ref, packet: unknown) => (put(to, d.numbers(m, packet, 3, place(d))), 0)],
      [`uint8_t dmpGet${name}(int16_t* data, uint8_t* packet = 0)`, (m: Machine, d: Dmp, to: Ref, packet: unknown) => (spread(to, d.numbers(m, packet, 3, place(d))), 0)],
    ];
  })),
  'uint8_t dmpGetGravity(VectorFloat* v, Quaternion* q)': (m: Machine, _d: Dmp, to: Ref, q: Ref) => (put(to, down(m, q)), 0),
  'uint8_t dmpGetEuler(float* data, Quaternion* q)': (m: Machine, _d: Dmp, to: Ref, q: Ref) => {
    const [w, x, y, z] = fields(q) as [number, number, number, number];
    takes(m, 600, 6);
    spread(to, [Math.atan2(2 * (x * y - w * z), 2 * (w * w + x * x) - 1), -Math.asin(Math.max(-1, Math.min(1, 2 * (x * z + w * y)))), Math.atan2(2 * (y * z - w * x), 2 * (w * w + z * z) - 1)].map(Math.fround));
    return 0;
  },
  'uint8_t dmpGetYawPitchRoll(float* data, Quaternion* q, VectorFloat* gravity)': (m: Machine, _d: Dmp, to: Ref, q: Ref, gravity: Ref) => {
    const [w, x, y, z] = fields(q) as [number, number, number, number];
    const [a, b, c] = fields(gravity) as [number, number, number];
    takes(m, 700, 7);
    const pitch = Math.atan2(a, Math.hypot(b, c));
    // Upside down the angle goes on beyond 90 degrees.
    const over = c < 0 ? (pitch > 0 ? Math.PI : -Math.PI) - pitch : pitch;
    spread(to, [Math.atan2(2 * (x * y - w * z), 2 * (w * w + x * x) - 1), over, Math.atan2(b, c)].map(Math.fround));
    return 0;
  },
  'uint8_t dmpGetLinearAccel(VectorInt16* v, VectorInt16* raw, VectorFloat* gravity)': (m: Machine, d: Dmp, to: Ref, raw: Ref, gravity: Ref) => {
    takes(m, 90);
    const g = fields(gravity);
    put(to, fields(raw).map((n, i) => Math.trunc(n - g[i]! * d.form.perG)));
    return 0;
  },
  'uint8_t dmpGetLinearAccelInWorld(VectorInt16* v, VectorInt16* real, Quaternion* q)': (m: Machine, _d: Dmp, to: Ref, real: Ref, q: Ref) => {
    takes(m, 400, 3);
    put(to, turned(fields(real), fields(q)).map(Math.trunc));
    return 0;
  },
};

/** A struct of the program is the list of its fields. */
const fields = (r: Ref): number[] => r.at[r.i] as number[];
/** Where up is, seen from the board. */
function down(m: Machine, q: Ref): number[] {
  const [w, x, y, z] = fields(q) as [number, number, number, number];
  takes(m, 120);
  return [2 * (x * z - w * y), 2 * (w * x + y * z), w * w - x * x - y * y + z * z].map(Math.fround);
}
/** The same arrow, seen from the room instead of from the board. */
function turned([a, b, c]: readonly number[], [w, x, y, z]: readonly number[]): number[] {
  const v = [a!, b!, c!];
  const u = [x!, y!, z!];
  const cross = (p: number[], r: number[]) => [p[1]! * r[2]! - p[2]! * r[1]!, p[2]! * r[0]! - p[0]! * r[2]!, p[0]! * r[1]! - p[1]! * r[0]!];
  const once = cross(u, v).map((n) => 2 * n);
  const twice = cross(u, once);
  return v.map((n, i) => n + w! * once[i]! + twice[i]!);
}

const header = (form: Form): Library => ({
  classes: { MPU6050: { make: { '(uint8_t address = 104)': (_m: Machine, address: number) => new Dmp(address, form) }, methods } },
  needs: ['MPU6050.h', 'I2Cdev.h', 'helper_3dmath.h'],
});
/** The older header of the DMP and the newer one. Both bring the class MPU6050 with more functions. */
export const MOTION_APPS_20 = header(FORM_20);
export const MOTION_APPS_612 = header(FORM_612);

/** How something lies as four numbers, and arrows with three. */
export const MATH_3D: Library = {
  code: `
class Quaternion {
 public:
  float w; float x; float y; float z;
  Quaternion() { w = 1.0f; x = 0.0f; y = 0.0f; z = 0.0f; }
  Quaternion(float nw, float nx, float ny, float nz) { w = nw; x = nx; y = ny; z = nz; }
  Quaternion getProduct(Quaternion q) {
    return Quaternion(w * q.w - x * q.x - y * q.y - z * q.z, w * q.x + x * q.w + y * q.z - z * q.y, w * q.y - x * q.z + y * q.w + z * q.x, w * q.z + x * q.y - y * q.x + z * q.w);
  }
  Quaternion getConjugate() { return Quaternion(w, -x, -y, -z); }
  float getMagnitude() { return sqrt(w * w + x * x + y * y + z * z); }
  void normalize() { float m = getMagnitude(); w /= m; x /= m; y /= m; z /= m; }
};
class VectorInt16 {
 public:
  int16_t x; int16_t y; int16_t z;
  VectorInt16() { x = 0; y = 0; z = 0; }
  VectorInt16(int16_t nx, int16_t ny, int16_t nz) { x = nx; y = ny; z = nz; }
  float getMagnitude() { return sqrt((float)x * x + (float)y * y + (float)z * z); }
};
class VectorFloat {
 public:
  float x; float y; float z;
  VectorFloat() { x = 0; y = 0; z = 0; }
  VectorFloat(float nx, float ny, float nz) { x = nx; y = ny; z = nz; }
  float getMagnitude() { return sqrt(x * x + y * y + z * z); }
};`,
};
