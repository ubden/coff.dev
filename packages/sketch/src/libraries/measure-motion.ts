import { after, byName, mode, SerialLine, takes, write } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { giveEvent, OneSensor } from './climate-sensor.ts';
import { enumOf, Link, pairOf, put, signedOf } from './measure-link.ts';
import { repeat } from './tools-help.ts';
import type { TwoWire } from './wire.ts';

const RADIANS = Math.PI / 180;
const GRAVITY = 9.80665;
/** Counts for one degree per second in the four ranges of the chip. */
const TURNS = [131, 65.5, 32.8, 16.4] as const;

/** Acceleration in g, turning in degrees per second and degrees Celsius. */
interface Motion {
  pull: number[];
  turn: number[];
  warm: number;
}

/** What all libraries for the MPU-6050 do with it. */
export class Mpu extends Link {
  accel = 0;
  gyro = 0;

  /** Reads all values of one moment. */
  motion(m: Machine): Motion {
    const bytes = this.read(m, 0x3b, 14);
    const perG = 16384 >> this.accel;
    takes(m, 120);
    return {
      pull: [0, 2, 4].map((i) => signedOf(bytes, i) / perG),
      turn: [8, 10, 12].map((i) => signedOf(bytes, i) / TURNS[this.gyro]!),
      warm: signedOf(bytes, 6) / 340 + 36.53,
    };
  }
  setGyro(m: Machine, range: number): number {
    this.gyro = range & 3;
    return this.write(m, 0x1b, this.gyro << 3);
  }
  setAccel(m: Machine, range: number): number {
    this.accel = range & 3;
    return this.write(m, 0x1c, this.accel << 3);
  }
}

const PARTS = {
  accel: (d: Mpu) => new OneSensor('MPU6050_A', 'acceleration', 0x650a, [-156.9064, 156.9064, 0.061], (m) => d.motion(m).pull.map((v) => v * GRAVITY)),
  gyro: (d: Mpu) => new OneSensor('MPU6050_G', 'gyro', 0x650b, [-34.906586, 34.906586, 1.332312e-4], (m) => d.motion(m).turn.map((v) => v * RADIANS)),
  warm: (d: Mpu) => new OneSensor('MPU6050_T', 'temperature', 0x650c, [-40, 105, 0.00294], (m) => d.motion(m).warm),
};

/** Microseconds that the library waits after a reset, and once more after it has woken up the chip. */
const RESET = 110_000;
const WAKE = 100_000;

export const ADAFRUIT_MPU6050: Library = {
  code: `
${enumOf('mpu6050_accel_range_t', 'MPU6050_RANGE_2_G MPU6050_RANGE_4_G MPU6050_RANGE_8_G MPU6050_RANGE_16_G')}
${enumOf('mpu6050_gyro_range_t', 'MPU6050_RANGE_250_DEG MPU6050_RANGE_500_DEG MPU6050_RANGE_1000_DEG MPU6050_RANGE_2000_DEG')}
${enumOf('mpu6050_bandwidth_t', 'MPU6050_BAND_260_HZ MPU6050_BAND_184_HZ MPU6050_BAND_94_HZ MPU6050_BAND_44_HZ MPU6050_BAND_21_HZ MPU6050_BAND_10_HZ MPU6050_BAND_5_HZ')}
${enumOf('mpu6050_highpass_t', 'MPU6050_HIGHPASS_DISABLE MPU6050_HIGHPASS_5_HZ MPU6050_HIGHPASS_2_5_HZ MPU6050_HIGHPASS_1_25_HZ MPU6050_HIGHPASS_0_63_HZ MPU6050_HIGHPASS_UNUSED MPU6050_HIGHPASS_HOLD')}
${enumOf('mpu6050_cycle_rate_t', 'MPU6050_CYCLE_1_25_HZ MPU6050_CYCLE_5_HZ MPU6050_CYCLE_20_HZ MPU6050_CYCLE_40_HZ')}
${enumOf('mpu6050_clock_select_t', 'MPU6050_INTR_8MHz MPU6050_PLL_GYROX MPU6050_PLL_GYROY MPU6050_PLL_GYROZ MPU6050_PLL_EXT_32K MPU6050_PLL_EXT_19MHz')}`,
  classes: {
    Adafruit_MPU6050: {
      make: { '()': () => new Mpu(0x68) },
      methods: {
        'bool begin(uint8_t address = 104)': (m: Machine, d: Mpu, address: number) => startMpu(m, d, address),
        'bool begin(uint8_t address, TwoWire wire, int32_t id = 0)': (m: Machine, d: Mpu, address: number, wire: TwoWire) => startMpu(m, d, address, wire),
        'bool getEvent(sensors_event_t* accel, sensors_event_t* gyro, sensors_event_t* temp)': (m: Machine, d: Mpu, accel: Ref, gyro: Ref, temp: Ref) => {
          const { pull, turn, warm } = d.motion(m);
          giveEvent(m, accel, 'acceleration', pull.map((g) => g * GRAVITY), 0);
          giveEvent(m, gyro, 'gyro', turn.map((v) => v * RADIANS), 1);
          giveEvent(m, temp, 'temperature', [warm], 2);
          return 1;
        },
        'void setAccelerometerRange(mpu6050_accel_range_t range)': (m: Machine, d: Mpu, range: number) => void d.setAccel(m, range),
        'mpu6050_accel_range_t getAccelerometerRange()': (m: Machine, d: Mpu) => (d.byte(m, 0x1c) >> 3) & 3,
        'void setGyroRange(mpu6050_gyro_range_t range)': (m: Machine, d: Mpu, range: number) => void d.setGyro(m, range),
        'mpu6050_gyro_range_t getGyroRange()': (m: Machine, d: Mpu) => (d.byte(m, 0x1b) >> 3) & 3,
        'void setFilterBandwidth(mpu6050_bandwidth_t bandwidth)': (m: Machine, d: Mpu, band: number) => void d.change(m, 0x1a, 7, band),
        'mpu6050_bandwidth_t getFilterBandwidth()': (m: Machine, d: Mpu) => d.byte(m, 0x1a) & 7,
        'void setHighPassFilter(mpu6050_highpass_t filter)': (m: Machine, d: Mpu, filter: number) => void d.change(m, 0x1c, 7, filter),
        'mpu6050_highpass_t getHighPassFilter()': (m: Machine, d: Mpu) => d.byte(m, 0x1c) & 7,
        'void setSampleRateDivisor(uint8_t divisor)': (m: Machine, d: Mpu, n: number) => void d.write(m, 0x19, n),
        'uint8_t getSampleRateDivisor()': (m: Machine, d: Mpu) => d.byte(m, 0x19),
        'void setClock(mpu6050_clock_select_t clock)': (m: Machine, d: Mpu, clock: number) => void d.change(m, 0x6b, 7, clock),
        'mpu6050_clock_select_t getClock()': (m: Machine, d: Mpu) => d.byte(m, 0x6b) & 7,
        'bool enableSleep(bool on)': (m: Machine, d: Mpu, on: number) => Number(!d.change(m, 0x6b, 0x40, on ? 0x40 : 0)),
        'bool enableCycle(bool on)': (m: Machine, d: Mpu, on: number) => Number(!d.change(m, 0x6b, 0x20, on ? 0x20 : 0)),
        'void setCycleRate(mpu6050_cycle_rate_t rate)': (m: Machine, d: Mpu, rate: number) => void d.change(m, 0x6c, 0xc0, rate << 6),
        'mpu6050_cycle_rate_t getCycleRate()': (m: Machine, d: Mpu) => d.byte(m, 0x6c) >> 6,
        'void setInterruptPinPolarity(bool low)': (m: Machine, d: Mpu, low: number) => void d.change(m, 0x37, 0x80, low ? 0x80 : 0),
        'void setInterruptPinLatch(bool held)': (m: Machine, d: Mpu, held: number) => void d.change(m, 0x37, 0x20, held ? 0x20 : 0),
        'void setMotionInterrupt(bool on)': (m: Machine, d: Mpu, on: number) => void d.change(m, 0x38, 0x40, on ? 0x40 : 0),
        'void setMotionDetectionThreshold(uint8_t threshold)': (m: Machine, d: Mpu, n: number) => void d.write(m, 0x1f, n),
        'void setMotionDetectionDuration(uint8_t duration)': (m: Machine, d: Mpu, n: number) => void d.write(m, 0x20, n),
        'bool getMotionInterruptStatus()': (m: Machine, d: Mpu) => (d.byte(m, 0x3a) >> 6) & 1,
        'void reset()': (m: Machine, d: Mpu) => {
          d.write(m, 0x6b, 0x80);
          after(m, RESET, () => 0);
        },
        'Adafruit_Sensor* getAccelerometerSensor()': (_m: Machine, d: Mpu) => PARTS.accel(d).address,
        'Adafruit_Sensor* getGyroSensor()': (_m: Machine, d: Mpu) => PARTS.gyro(d).address,
        'Adafruit_Sensor* getTemperatureSensor()': (_m: Machine, d: Mpu) => PARTS.warm(d).address,
      },
    },
  },
  constants: { MPU6050_I2CADDR_DEFAULT: 0x68, MPU6050_DEVICE_ID: 0x68 },
  needs: ['Adafruit_Sensor.h', 'Wire.h'],
};

function startMpu(m: Machine, d: Mpu, address: number, wire?: TwoWire): number {
  if (!d.begin(m, address, wire) || d.byte(m, 0x75) !== 0x68) return 0;
  d.write(m, 0x6b, 0x80);
  d.write(m, 0x19, 0);
  d.write(m, 0x1a, 0);
  d.setGyro(m, 1);
  d.setAccel(m, 0);
  d.write(m, 0x6b, 1);
  return after(m, RESET + WAKE, () => 1);
}

/** The three axes of a function that writes to six or to three places. */
const three = (m: Machine, d: Mpu, at: number, to: Ref[]): void => {
  const bytes = d.read(m, at, at === 0x3b && to.length === 6 ? 14 : 6);
  takes(m, 30);
  to.forEach((ref, i) => put(ref, signedOf(bytes, i < 3 ? 2 * i : 2 * i + 2)));
};
const axis = (at: number) => (m: Machine, d: Mpu) => signedOf(d.read(m, at, 2));
const pairs = (at: number) => ({ get: axis(at), set: (m: Machine, d: Mpu, n: number) => void d.write(m, at, (n >> 8) & 255, n & 255) });
const correct = Object.fromEntries(
  [['XAccelOffset', 0x06], ['YAccelOffset', 0x08], ['ZAccelOffset', 0x0a], ['XGyroOffset', 0x13], ['YGyroOffset', 0x15], ['ZGyroOffset', 0x17]].flatMap(([name, at]) => {
    const { get, set } = pairs(at as number);
    return [[`int16_t get${name}()`, get], [`void set${name}(int16_t offset)`, set]];
  }),
);

const say = (m: Machine, text: string): void => void byName(m, SerialLine)?.write(m, text);
/** Searches the offsets of three axes and shows a dot for each round. The chip here has no error, so it finds the ones that are there. */
const calibrate = (m: Machine, d: Mpu, rounds: number): void => {
  d.motion(m);
  if (d.lost) return;
  let left = rounds;
  say(m, '>');
  repeat(m, () => {
    if (left-- <= 0) return undefined;
    say(m, '.');
    // A round is about a dozen measurements, a little more than a millisecond each.
    return m.time + 25_000;
  });
};
/** Bits of the interrupt registers: which events count, and which ones have happened. */
const events = Object.fromEntries(
  [['Freefall', 7], ['Motion', 6], ['ZeroMotion', 5], ['FIFOBufferOverflow', 4], ['DataReady', 0]].flatMap(([name, bit]) => [
    [`void setInt${name}Enabled(bool on)`, (m: Machine, d: Mpu, on: number) => void d.change(m, 0x38, 1 << (bit as number), on ? 255 : 0)],
    [`bool getInt${name}Enabled()`, (m: Machine, d: Mpu) => (d.byte(m, 0x38) >> (bit as number)) & 1],
    [`bool getInt${name}Status()`, (m: Machine, d: Mpu) => (d.byte(m, 0x3a) >> (bit as number)) & 1],
  ]),
);

/** The library "MPU6050" by Electronic Cats, which most other ones come from. It gives the plain counts of the chip. */
export const MPU6050: Library = {
  classes: {
    MPU6050: {
      make: { '(uint8_t address = 104)': (_m: Machine, address: number) => new Mpu(address, 'initialize') },
      methods: {
        'void initialize()': (m: Machine, d: Mpu) => {
          d.begun = true;
          d.write(m, 0x6b, 1);
          d.setGyro(m, 0);
          d.setAccel(m, 0);
        },
        'bool testConnection()': (m: Machine, d: Mpu) => {
          d.begun = true;
          return Number(d.byte(m, 0x75) === 0x68);
        },
        'uint8_t getDeviceID()': (m: Machine, d: Mpu) => (d.byte(m, 0x75) >> 1) & 63,
        'void getMotion6(int16_t* ax, int16_t* ay, int16_t* az, int16_t* gx, int16_t* gy, int16_t* gz)': (m: Machine, d: Mpu, ...to: Ref[]) => three(m, d, 0x3b, to),
        'void getAcceleration(int16_t* x, int16_t* y, int16_t* z)': (m: Machine, d: Mpu, ...to: Ref[]) => three(m, d, 0x3b, to),
        'void getRotation(int16_t* x, int16_t* y, int16_t* z)': (m: Machine, d: Mpu, ...to: Ref[]) => three(m, d, 0x43, to),
        'int16_t getAccelerationX()': axis(0x3b),
        'int16_t getAccelerationY()': axis(0x3d),
        'int16_t getAccelerationZ()': axis(0x3f),
        'int16_t getTemperature()': axis(0x41),
        'int16_t getRotationX()': axis(0x43),
        'int16_t getRotationY()': axis(0x45),
        'int16_t getRotationZ()': axis(0x47),
        'void setFullScaleAccelRange(uint8_t range)': (m: Machine, d: Mpu, range: number) => void d.setAccel(m, range),
        'uint8_t getFullScaleAccelRange()': (m: Machine, d: Mpu) => (d.byte(m, 0x1c) >> 3) & 3,
        'void setFullScaleGyroRange(uint8_t range)': (m: Machine, d: Mpu, range: number) => void d.setGyro(m, range),
        'uint8_t getFullScaleGyroRange()': (m: Machine, d: Mpu) => (d.byte(m, 0x1b) >> 3) & 3,
        'void setDLPFMode(uint8_t mode)': (m: Machine, d: Mpu, band: number) => void d.change(m, 0x1a, 7, band),
        'uint8_t getDLPFMode()': (m: Machine, d: Mpu) => d.byte(m, 0x1a) & 7,
        'void setRate(uint8_t rate)': (m: Machine, d: Mpu, n: number) => void d.write(m, 0x19, n),
        'uint8_t getRate()': (m: Machine, d: Mpu) => d.byte(m, 0x19),
        'void setClockSource(uint8_t source)': (m: Machine, d: Mpu, clock: number) => void d.change(m, 0x6b, 7, clock),
        'void setSleepEnabled(bool on)': (m: Machine, d: Mpu, on: number) => void d.change(m, 0x6b, 0x40, on ? 0x40 : 0),
        'bool getSleepEnabled()': (m: Machine, d: Mpu) => (d.byte(m, 0x6b) >> 6) & 1,
        'void setIntEnabled(uint8_t events)': (m: Machine, d: Mpu, bits: number) => void d.write(m, 0x38, bits),
        'uint8_t getIntEnabled()': (m: Machine, d: Mpu) => d.byte(m, 0x38),
        'uint8_t getIntStatus()': (m: Machine, d: Mpu) => d.byte(m, 0x3a),
        ...events,
        'void setMotionDetectionThreshold(uint8_t threshold)': (m: Machine, d: Mpu, n: number) => void d.write(m, 0x1f, n),
        'uint8_t getMotionDetectionThreshold()': (m: Machine, d: Mpu) => d.byte(m, 0x1f),
        'void setMotionDetectionDuration(uint8_t duration)': (m: Machine, d: Mpu, n: number) => void d.write(m, 0x20, n),
        'uint8_t getMotionDetectionDuration()': (m: Machine, d: Mpu) => d.byte(m, 0x20),
        'void setDHPFMode(uint8_t mode)': (m: Machine, d: Mpu, filter: number) => void d.change(m, 0x1c, 7, filter),
        'uint8_t getDHPFMode()': (m: Machine, d: Mpu) => d.byte(m, 0x1c) & 7,
        'void CalibrateAccel(uint8_t rounds = 15)': calibrate,
        'void CalibrateGyro(uint8_t rounds = 15)': calibrate,
        'void PrintActiveOffsets()': (m: Machine, d: Mpu) => {
          const bytes = [...d.read(m, 0x06, 6), ...d.read(m, 0x13, 6)];
          say(m, '\r\n//           X Accel  Y Accel  Z Accel   X Gyro   Y Gyro   Z Gyro\r\n//OFFSETS  ');
          say(m, `${[0, 2, 4, 6, 8, 10].map((i) => String(signedOf(bytes, i)).padStart(8)).join(',')}\r\n`);
        },
        'void reset()': (m: Machine, d: Mpu) => void d.write(m, 0x6b, 0x80),
        ...correct,
      },
    },
  },
  constants: {
    MPU6050_DEFAULT_ADDRESS: 0x68, MPU6050_ADDRESS_AD0_LOW: 0x68, MPU6050_ADDRESS_AD0_HIGH: 0x69, MPU6050_CLOCK_INTERNAL: 0, MPU6050_CLOCK_PLL_XGYRO: 1,
    ...Object.fromEntries([2, 4, 8, 16].map((g, i) => [`MPU6050_ACCEL_FS_${g}`, i])),
    ...Object.fromEntries([250, 500, 1000, 2000].map((v, i) => [`MPU6050_GYRO_FS_${v}`, i])),
    ...Object.fromEntries([256, 188, 98, 42, 20, 10, 5].map((v, i) => [`MPU6050_DLPF_BW_${v}`, i])),
    ...Object.fromEntries([['RESET', 0], ['5', 1], ['2P5', 2], ['1P25', 3], ['0P63', 4], ['HOLD', 7]].map(([name, i]) => [`MPU6050_DHPF_${name}`, i as number])),
    ...Object.fromEntries([['FF', 7], ['MOT', 6], ['ZMOT', 5], ['FIFO_OFLOW', 4], ['DMP_INT', 1], ['DATA_RDY', 0]].map(([name, bit]) => [`MPU6050_INTERRUPT_${name}_BIT`, bit as number])),
  },
  needs: ['Wire.h'],
};

/** Brings an angle back between -limit and +limit. */
const wrap = (angle: number, limit: number): number => angle - 2 * limit * Math.round(angle / (2 * limit));

/** The angles of the library MPU6050_light: fast changes come from the turning, the rest from where down is. */
class LightMpu extends Mpu {
  values: Motion = { pull: [0, 0, 0], turn: [0, 0, 0], warm: 0 };
  gyroOff = [0, 0, 0];
  accelOff = [0, 0, 0];
  angles = [0, 0, 0];
  /** Share of the turning in the angles. */
  share = 0.98;
  private last = 0;

  get pull(): number[] {
    return this.values.pull.map((v, i) => v - this.accelOff[i]!);
  }
  get turn(): number[] {
    return this.values.turn.map((v, i) => v - this.gyroOff[i]!);
  }
  fetch(m: Machine): void {
    this.values = this.motion(m);
  }
  /** Tilt that follows from where down is. */
  get tilts(): [number, number] {
    const [x, y, z] = this.pull as [number, number, number];
    const up = z < 0 ? -1 : 1;
    return [Math.atan2(y, up * Math.hypot(z, x)) / RADIANS, -Math.atan2(x, Math.hypot(z, y)) / RADIANS];
  }
  start(m: Machine): void {
    this.fetch(m);
    this.angles = [...this.tilts, 0];
    this.last = m.time;
  }
  update(m: Machine): void {
    this.fetch(m);
    takes(m, 700);
    const time = (m.time - this.last) / 1e6;
    this.last = m.time;
    const { turn, tilts, share } = this;
    const mix = (i: 0 | 1, limit: number) => wrap(tilts[i] + share * wrap(this.angles[i]! + turn[i]! * time - tilts[i], limit), limit);
    this.angles = [mix(0, 180), mix(1, 90), this.angles[2]! + turn[2]! * time];
  }
  /** Takes the mean of 500 measurements as zero. The board has to lie still for that. */
  settle(m: Machine, gyro: boolean, accel: boolean): void {
    const begin = m.time;
    this.motion(m);
    after(m, 499 * (m.time - begin) + 500_000, () => {
      this.fetch(m);
      if (gyro) this.gyroOff = [...this.values.turn];
      if (accel) this.accelOff = this.values.pull.map((v, i) => (i === 2 ? v - 1 : v));
      return 0;
    });
  }
}

const one = (read: (d: LightMpu) => number | undefined) => (m: Machine, d: LightMpu) => (takes(m, 2), Math.fround(read(d)!));
const each = (name: string, list: (d: LightMpu) => number[]) => Object.fromEntries(['X', 'Y', 'Z'].map((c, i) => [`float get${name}${c}()`, one((d) => list(d)[i])]));

export const MPU6050_LIGHT: Library = {
  classes: {
    MPU6050: {
      make: { '(TwoWire wire)': (_m: Machine, wire: TwoWire) => new LightMpu(0x68, 'begin', 255, wire) },
      methods: {
        'uint8_t begin(int gyro = 1, int accel = 0)': (m: Machine, d: LightMpu, gyro: number, accel: number) => {
          d.begun = true;
          const status = d.write(m, 0x6b, 1);
          d.write(m, 0x19, 0);
          d.write(m, 0x1a, 0);
          d.setGyro(m, gyro);
          d.setAccel(m, accel);
          d.start(m);
          return status;
        },
        'void calcOffsets(bool gyro = true, bool accel = true)': (m: Machine, d: LightMpu, gyro: number, accel: number) => d.settle(m, !!gyro, !!accel),
        'void calcGyroOffsets()': (m: Machine, d: LightMpu) => d.settle(m, true, false),
        'void calcAccOffsets()': (m: Machine, d: LightMpu) => d.settle(m, false, true),
        'void update()': (m: Machine, d: LightMpu) => d.update(m),
        'void fetchData()': (m: Machine, d: LightMpu) => d.fetch(m),
        'void setAddress(uint8_t address)': (_m: Machine, d: LightMpu, address: number) => void (d.address = address),
        'uint8_t getAddress()': (_m: Machine, d: LightMpu) => d.address,
        'uint8_t setGyroConfig(int range)': (m: Machine, d: LightMpu, range: number) => d.setGyro(m, range),
        'uint8_t setAccConfig(int range)': (m: Machine, d: LightMpu, range: number) => d.setAccel(m, range),
        'void setGyroOffsets(float x, float y, float z)': (_m: Machine, d: LightMpu, ...off: number[]) => void (d.gyroOff = off),
        'void setAccOffsets(float x, float y, float z)': (_m: Machine, d: LightMpu, ...off: number[]) => void (d.accelOff = off),
        'void setFilterGyroCoef(float share)': (_m: Machine, d: LightMpu, share: number) => void (d.share = share < 0 || share > 1 ? 0.98 : share),
        'void setFilterAccCoef(float share)': (_m: Machine, d: LightMpu, share: number) => void (d.share = share < 0 || share > 1 ? 0.98 : 1 - share),
        'float getFilterGyroCoef()': one((d) => d.share),
        'float getFilterAccCoef()': one((d) => 1 - d.share),
        'float getTemp()': one((d) => d.values.warm),
        ...each('Acc', (d) => d.pull),
        ...each('Gyro', (d) => d.turn),
        ...each('Angle', (d) => d.angles),
        'float getAccAngleX()': one((d) => d.tilts[0]),
        'float getAccAngleY()': one((d) => d.tilts[1]),
        ...Object.fromEntries(['X', 'Y', 'Z'].flatMap((c, i) => [[`float getGyro${c}offset()`, one((d) => d.gyroOff[i])], [`float getAcc${c}offset()`, one((d) => d.accelOff[i])]])),
      },
    },
  },
  needs: ['Wire.h'],
};

const STEP = 360 / 4096;
/** Values of getAngularSpeed for one step per second. */
const SPEEDS = [STEP, STEP * RADIANS, 60 / 4096, 1 / 4096];

class Angle extends Link {
  back = 0;
  /** A pin that chooses the direction. 255: the library turns the number round itself. */
  pin = 255;
  offset = 0;
  private last = { time: 0, angle: 0 };
  position = 0;
  private place = 0;

  word(m: Machine, at: number): number {
    return pairOf(this.read(m, at, 2)) & 4095;
  }

  turned(steps: number): number {
    return (this.pin === 255 && this.back ? -steps : steps) & 4095;
  }
  angle(m: Machine): number {
    return this.turned(this.word(m, 0x0e) + this.offset);
  }
  raw(m: Machine): number {
    return this.turned(this.word(m, 0x0c));
  }
  /** The short way from one angle to another. */
  private static way(from: number, to: number): number {
    return ((to - from + 2048) & 4095) - 2048;
  }
  speed(m: Machine, unit: number): number {
    const angle = this.angle(m);
    const time = (m.time - this.last.time) / 1e6;
    const way = Angle.way(this.last.angle, angle);
    this.last = { time: m.time, angle };
    takes(m, 60);
    return Math.fround((time ? way / time : 0) * (SPEEDS[unit] ?? STEP));
  }
  follow(m: Machine): number {
    const angle = this.angle(m);
    this.position += Angle.way(this.place, angle);
    this.place = angle;
    return this.position;
  }
  zero(m: Machine, position: number): number {
    const old = this.position;
    this.place = this.angle(m);
    this.position = position;
    return old;
  }
}

/** Settings of the chip with two bytes and with some bits of one byte. */
const placeOf = (name: string, at: number) => ({
  [`bool set${name}(uint16_t value)`]: (m: Machine, d: Angle, n: number) => (n > 4095 ? 0 : (d.write(m, at, n >> 8, n & 255), 1)),
  [`uint16_t get${name}()`]: (m: Machine, d: Angle) => d.word(m, at),
});
const bitsOf = (name: string, at: number, mask: number, shift: number) => ({
  [`bool set${name}(uint8_t value)`]: (m: Machine, d: Angle, n: number) => (n > mask >> shift ? 0 : (d.change(m, at, mask, n << shift), 1)),
  [`uint8_t get${name}()`]: (m: Machine, d: Angle) => (d.byte(m, at) & mask) >> shift,
});
const status = (bit: number) => (m: Machine, d: Angle) => Number((d.byte(m, 0x0b) & bit) !== 0);

export const AS5600: Library = {
  code: 'const char AS5600_LIB_VERSION[] = "0.6.7";',
  classes: {
    AS5600: {
      make: {
        '()': () => new Angle(0x36),
        '(TwoWire wire)': (_m: Machine, wire: TwoWire) => new Angle(0x36, 'begin', 0, wire),
      },
      methods: {
        'bool begin(uint8_t directionPin = 255)': (m: Machine, d: Angle, pin: number) => {
          d.begun = true;
          d.pin = pin;
          if (pin !== 255) mode(m, pin, 'out');
          turn(m, d, 0);
          return Number(d.here(m));
        },
        'bool isConnected()': (m: Machine, d: Angle) => {
          d.begun = true;
          return Number(d.here(m));
        },
        'uint8_t getAddress()': (_m: Machine, d: Angle) => d.address,
        'void setDirection(uint8_t direction = 0)': (m: Machine, d: Angle, direction: number) => turn(m, d, direction),
        'uint8_t getDirection()': (_m: Machine, d: Angle) => d.back,
        'uint16_t rawAngle()': (m: Machine, d: Angle) => d.raw(m),
        'uint16_t readAngle()': (m: Machine, d: Angle) => d.angle(m),
        'bool setOffset(float degrees)': (_m: Machine, d: Angle, degrees: number) => (Math.abs(degrees) > 36000 ? 0 : ((d.offset = Math.round(degrees / STEP) & 4095), 1)),
        'float getOffset()': (_m: Machine, d: Angle) => Math.fround(d.offset * STEP),
        'bool increaseOffset(float degrees)': (_m: Machine, d: Angle, degrees: number) => (Math.abs(degrees) > 36000 ? 0 : ((d.offset = Math.round(d.offset + degrees / STEP) & 4095), 1)),
        'float getAngularSpeed(uint8_t mode = 0, bool update = true)': (m: Machine, d: Angle, unit: number) => d.speed(m, unit),
        'int32_t getCumulativePosition(bool update = true)': (m: Machine, d: Angle) => d.follow(m),
        'int32_t getRevolutions()': (_m: Machine, d: Angle) => Math.trunc(d.position / 4096),
        'int32_t resetPosition(int32_t position = 0)': (_m: Machine, d: Angle, position: number) => {
          const old = d.position;
          d.position = position;
          return old;
        },
        'int32_t resetCumulativePosition(int32_t position = 0)': (m: Machine, d: Angle, position: number) => d.zero(m, position),
        'uint8_t readStatus()': (m: Machine, d: Angle) => d.byte(m, 0x0b),
        'uint8_t readAGC()': (m: Machine, d: Angle) => d.byte(m, 0x1a),
        'uint16_t readMagnitude()': (m: Machine, d: Angle) => d.word(m, 0x1b),
        'bool detectMagnet()': status(0x20),
        'bool magnetDetected()': status(0x20),
        'bool magnetTooWeak()': status(0x10),
        'bool magnetTooStrong()': status(0x08),
        'int lastError()': (_m: Machine, d: Angle) => {
          const error = d.lost ? -100 : 0;
          d.lost = false;
          return error;
        },
        'uint8_t getZMCO()': (m: Machine, d: Angle) => d.byte(m, 0) & 3,
        ...placeOf('ZPosition', 1),
        ...placeOf('MPosition', 3),
        ...placeOf('MaxAngle', 5),
        ...bitsOf('PowerMode', 8, 0x03, 0),
        ...bitsOf('Hysteresis', 8, 0x0c, 2),
        ...bitsOf('OutputMode', 8, 0x30, 4),
        ...bitsOf('PWMFrequency', 8, 0xc0, 6),
        ...bitsOf('SlowFilter', 7, 0x03, 0),
        ...bitsOf('FastFilter', 7, 0x1c, 2),
        ...bitsOf('WatchDog', 7, 0x20, 5),
      },
    },
  },
  constants: {
    AS5600_DEFAULT_ADDRESS: 0x36, AS5600_CLOCK_WISE: 0, AS5600_COUNTERCLOCK_WISE: 1, AS5600_SW_DIRECTION_PIN: 255,
    AS5600_RAW_TO_DEGREES: ['float', STEP], AS5600_DEGREES_TO_RAW: ['float', 1 / STEP], AS5600_RAW_TO_RADIANS: ['float', STEP * RADIANS], AS5600_RAW_TO_RPM: ['float', 60 / 4096],
    AS5600_MODE_DEGREES: 0, AS5600_MODE_RADIANS: 1, AS5600_MODE_RPM: 2, AS5600_MODE_RPS: 3,
    AS5600_OUTMODE_ANALOG_100: 0, AS5600_OUTMODE_ANALOG_90: 1, AS5600_OUTMODE_PWM: 2,
    AS5600_PWM_115: 0, AS5600_PWM_230: 1, AS5600_PWM_460: 2, AS5600_PWM_920: 3,
    AS5600_MAGNET_HIGH: 0x08, AS5600_MAGNET_LOW: 0x10, AS5600_MAGNET_DETECT: 0x20,
  },
  needs: ['Wire.h'],
};

function turn(m: Machine, d: Angle, direction: number): void {
  d.back = direction & 1;
  if (d.pin !== 255) write(m, d.pin, d.back);
}
