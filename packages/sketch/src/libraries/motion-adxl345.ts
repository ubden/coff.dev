import { byName, SerialLine, takes } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { giveEvent, OneSensor } from './climate-sensor.ts';
import { put } from './measure-link.ts';
import { Way } from './motion-link.ts';
import { SPI_OBJECT } from './spi.ts';

const GRAVITY = 9.80665;
/** The library takes 4 thousandths of a g for each step. */
const PER_STEP = 0.004;

/** Two bytes with the low one first, as a number with a sign. */
export const lowOf = (bytes: readonly number[], at = 0): number => (((bytes[at + 1] ?? 0) << 24) >> 16) | (bytes[at] ?? 0);

const GOES = { spi: 0x40 };

class Unified extends Way {
  id = -1;
  axis(m: Machine, i: number): number {
    return lowOf(this.read(m, 0x32 + 2 * i, 2));
  }
  all(m: Machine): number[] {
    const values = [0, 1, 2].map((i) => Math.fround(this.axis(m, i) * PER_STEP * GRAVITY));
    takes(m, 60);
    return values;
  }
}

export const ADAFRUIT_ADXL345: Library = {
  code: `
typedef enum { ADXL345_DATARATE_3200_HZ = 15, ADXL345_DATARATE_1600_HZ = 14, ADXL345_DATARATE_800_HZ = 13, ADXL345_DATARATE_400_HZ = 12, ADXL345_DATARATE_200_HZ = 11, ADXL345_DATARATE_100_HZ = 10, ADXL345_DATARATE_50_HZ = 9, ADXL345_DATARATE_25_HZ = 8, ADXL345_DATARATE_12_5_HZ = 7, ADXL345_DATARATE_6_25HZ = 6, ADXL345_DATARATE_3_13_HZ = 5, ADXL345_DATARATE_1_56_HZ = 4, ADXL345_DATARATE_0_78_HZ = 3, ADXL345_DATARATE_0_39_HZ = 2, ADXL345_DATARATE_0_20_HZ = 1, ADXL345_DATARATE_0_10_HZ = 0 } dataRate_t;
typedef enum { ADXL345_RANGE_16_G = 3, ADXL345_RANGE_8_G = 2, ADXL345_RANGE_4_G = 1, ADXL345_RANGE_2_G = 0 } range_t;`,
  classes: {
    Adafruit_ADXL345_Unified: {
      make: {
        '(int32_t id = -1)': (_m: Machine, id: number) => Object.assign(new Unified(0x53, { goes: GOES }), { id }),
        '(uint8_t clock, uint8_t miso, uint8_t mosi, uint8_t select, int32_t id = -1)': (_m: Machine, clock: number, back: number, out: number, select: number, id: number) => Object.assign(new Unified(0x53, { goes: GOES, four: { select, pins: { clock, in: back, out } } }), { id }),
      },
      methods: {
        'bool begin(uint8_t address = 83)': (m: Machine, d: Unified, address: number) => {
          if (!d.begin(m, address)) return 0;
          if (d.byte(m, 0) !== 0xe5) {
            d.stranger(m, 'ADXL345');
            return 0;
          }
          d.write(m, 0x2d, 8);
          return 1;
        },
        'void setRange(range_t range)': (m: Machine, d: Unified, range: number) => void d.change(m, 0x31, 0x0b, range | 8),
        'range_t getRange()': (m: Machine, d: Unified) => d.byte(m, 0x31) & 3,
        'void setDataRate(dataRate_t rate)': (m: Machine, d: Unified, rate: number) => void d.write(m, 0x2c, rate),
        'dataRate_t getDataRate()': (m: Machine, d: Unified) => d.byte(m, 0x2c) & 15,
        'bool getEvent(sensors_event_t* event)': (m: Machine, d: Unified, to: Ref) => {
          giveEvent(m, to, 'acceleration', d.all(m), d.id);
          return 1;
        },
        'void getSensor(sensor_t* sensor)': (_m: Machine, d: Unified, to: Ref) => put(to, new OneSensor('ADXL345', 'acceleration', d.id, [-156.9064, 156.9064, 0.03923], (m) => d.all(m)[0]!).about),
        'uint8_t getDeviceID()': (m: Machine, d: Unified) => d.byte(m, 0),
        'void writeRegister(uint8_t at, uint8_t value)': (m: Machine, d: Unified, at: number, value: number) => void d.write(m, at, value),
        'uint8_t readRegister(uint8_t at)': (m: Machine, d: Unified, at: number) => d.byte(m, at),
        'int16_t read16(uint8_t at)': (m: Machine, d: Unified, at: number) => lowOf(d.read(m, at, 2)),
        'int16_t getX()': (m: Machine, d: Unified) => d.axis(m, 0),
        'int16_t getY()': (m: Machine, d: Unified) => d.axis(m, 1),
        'int16_t getZ()': (m: Machine, d: Unified) => d.axis(m, 2),
      },
    },
  },
  constants: { ADXL345_DEFAULT_ADDRESS: 0x53, ADXL345_MG2G_MULTIPLIER: ['float', PER_STEP], ADXL345_REG_DEVID: 0, ADXL345_REG_BW_RATE: 0x2c, ADXL345_REG_POWER_CTL: 0x2d, ADXL345_REG_INT_ENABLE: 0x2e, ADXL345_REG_INT_MAP: 0x2f, ADXL345_REG_INT_SOURCE: 0x30, ADXL345_REG_DATA_FORMAT: 0x31, ADXL345_REG_THRESH_TAP: 0x1d, ADXL345_REG_DUR: 0x21, ADXL345_REG_LATENT: 0x22, ADXL345_REG_WINDOW: 0x23, ADXL345_REG_TAP_AXES: 0x2a, ADXL345_REG_DATAX0: 0x32, ADXL345_REG_DATAY0: 0x34, ADXL345_REG_DATAZ0: 0x36 },
  needs: ['Adafruit_Sensor.h', 'Wire.h', 'SPI.h'],
};

/** The library of SparkFun. It has its own gains for the function that gives g. */
class Spark extends Way {
  gains = [0.0037639, 0.00376009, 0.00349265];
  /** Three axes. */
  all(m: Machine): number[] {
    const bytes = this.read(m, 0x32, 6);
    return [0, 2, 4].map((i) => lowOf(bytes, i));
  }
}

type Row = readonly [name: string, at: number, bit: number];

/** Functions that ask for one bit and set it. */
const bits = (rows: readonly (readonly [ask: string, set: string, at: number, bit: number])[]): Functions =>
  Object.fromEntries(
    rows.flatMap(([ask, set, at, bit]) => [
      [`bool ${ask}()`, (m: Machine, d: Spark) => (d.byte(m, at) >> bit) & 1],
      [`void ${set}(bool on)`, (m: Machine, d: Spark, on: number) => void d.change(m, at, 1 << bit, on ? 1 << bit : 0)],
    ]),
  );
/** Functions for a whole place in the memory. */
const bytes = (rows: Record<string, number>): Functions =>
  Object.fromEntries(
    Object.entries(rows).flatMap(([name, at]) => [
      [`int get${name}()`, (m: Machine, d: Spark) => d.byte(m, at)],
      [`void set${name}(int value)`, (m: Machine, d: Spark, value: number) => void d.write(m, at, Math.max(0, Math.min(255, value)))],
    ]),
  );
const flags = (rows: readonly Row[]): Functions => Object.fromEntries(rows.map(([name, at, bit]) => [`bool ${name}()`, (m: Machine, d: Spark) => (d.byte(m, at) >> bit) & 1]));
/** Three bits next to each other for x, y and z. */
const axes = (name: string, at: number, shift: number): Functions => ({
  [`void ${name}(bool x, bool y, bool z)`]: (m: Machine, d: Spark, x: number, y: number, z: number) => void d.change(m, at, 7 << shift, ((x ? 4 : 0) | (y ? 2 : 0) | (z ? 1 : 0)) << shift),
});
const alarm = (name: string, bit: number): Functions => ({ [`void ${name}(bool on)`]: (m: Machine, d: Spark, on: number) => void d.change(m, 0x2e, 1 << bit, on ? 1 << bit : 0) });

const EVENTS = { DATA_READY: 7, SINGLE_TAP: 6, DOUBLE_TAP: 5, ACTIVITY: 4, INACTIVITY: 3, FREE_FALL: 2, WATERMARK: 1, OVERRUNY: 0 };
const SPEEDS = ['0_05', '0_10', '0_20', '0_39', '0_78', '1_56', '3_13', '6_25', '12_5', '25', '50', '100', '200', '400', '800', '1600'];

export const SPARKFUN_ADXL345: Library = {
  classes: {
    ADXL345: {
      make: {
        '()': () => new Spark(0x53, { first: 'powerOn' }),
        '(int select)': (_m: Machine, select: number) => new Spark(0x53, { first: 'powerOn', goes: GOES, four: { spi: SPI_OBJECT, select } }),
      },
      methods: {
        'void powerOn()': (m: Machine, d: Spark) => {
          d.begin(m, 0x53);
          for (const v of [0, 16, 8]) d.write(m, 0x2d, v);
        },
        'void readAccel(int* x, int* y, int* z)': (m: Machine, d: Spark, ...to: Ref[]) => d.all(m).forEach((v, i) => put(to[i], v)),
        'void readAccel(int* xyz)': (m: Machine, d: Spark, to: Ref) => d.all(m).forEach((v, i) => void (to.at[to.i + i] = v)),
        'void get_Gxyz(double* xyz)': (m: Machine, d: Spark, to: Ref) => d.all(m).forEach((v, i) => void (to.at[to.i + i] = Math.fround(v * d.gains[i]!))),
        'void setAxisGains(double* gains)': (_m: Machine, d: Spark, from: Ref) => void (d.gains = [0, 1, 2].map((i) => Number(from.at[from.i + i]))),
        'void setAxisOffset(int x, int y, int z)': (m: Machine, d: Spark, ...own: number[]) => own.forEach((v, i) => void d.write(m, 0x1e + i, v & 255)),
        'void getAxisOffset(int* x, int* y, int* z)': (m: Machine, d: Spark, ...to: Ref[]) => to.forEach((ref, i) => put(ref, d.byte(m, 0x1e + i))),
        ...bytes({ TapThreshold: 0x1d, TapDuration: 0x21, DoubleTapLatency: 0x22, DoubleTapWindow: 0x23, ActivityThreshold: 0x24, InactivityThreshold: 0x25, TimeInactivity: 0x26, FreeFallThreshold: 0x28, FreeFallDuration: 0x29 }),
        ...flags([['isActivityXEnabled', 0x27, 6], ['isActivityYEnabled', 0x27, 5], ['isActivityZEnabled', 0x27, 4], ['isInactivityXEnabled', 0x27, 2], ['isInactivityYEnabled', 0x27, 1], ['isInactivityZEnabled', 0x27, 0], ['isActivitySourceOnX', 0x2b, 6], ['isActivitySourceOnY', 0x2b, 5], ['isActivitySourceOnZ', 0x2b, 4], ['isTapSourceOnX', 0x2b, 2], ['isTapSourceOnY', 0x2b, 1], ['isTapSourceOnZ', 0x2b, 0], ['isAsleep', 0x2b, 3]]),
        ...bits([['isActivityAc', 'setActivityAc', 0x27, 7], ['isInactivityAc', 'setInactivityAc', 0x27, 3], ['getSuppressBit', 'setSuppressBit', 0x2a, 3], ['isTapDetectionOnX', 'setTapDetectionOnX', 0x2a, 2], ['isTapDetectionOnY', 'setTapDetectionOnY', 0x2a, 1], ['isTapDetectionOnZ', 'setTapDetectionOnZ', 0x2a, 0], ['isLowPower', 'setLowPower', 0x2c, 4], ['getSelfTestBit', 'setSelfTestBit', 0x31, 7], ['getSpiBit', 'setSpiBit', 0x31, 6], ['getInterruptLevelBit', 'setInterruptLevelBit', 0x31, 5], ['getFullResBit', 'setFullResBit', 0x31, 3], ['getJustifyBit', 'setJustifyBit', 0x31, 2]]),
        ...axes('setTapDetectionOnXYZ', 0x2a, 0),
        ...axes('setActivityXYZ', 0x27, 4),
        ...axes('setInactivityXYZ', 0x27, 0),
        'double getRate()': (m: Machine, d: Spark) => 3200 / 2 ** (15 - (d.byte(m, 0x2c) & 15)),
        'void setRate(double rate)': (m: Machine, d: Spark, rate: number) => void d.change(m, 0x2c, 15, Math.max(0, Math.min(15, Math.floor(Math.log2(rate / 6.25)) + 6))),
        'void set_bw(uint8_t code)': (m: Machine, d: Spark, code: number) => void d.write(m, 0x2c, code & 15),
        'uint8_t get_bw_code()': (m: Machine, d: Spark) => d.byte(m, 0x2c),
        'bool triggered(uint8_t found, int which)': (_m: Machine, _d: Spark, found: number, which: number) => (found >> which) & 1,
        'uint8_t getInterruptSource()': (m: Machine, d: Spark) => d.byte(m, 0x30),
        'bool getInterruptSource(uint8_t which)': (m: Machine, d: Spark, which: number) => (d.byte(m, 0x30) >> which) & 1,
        'bool getInterruptMapping(uint8_t which)': (m: Machine, d: Spark, which: number) => (d.byte(m, 0x2f) >> which) & 1,
        'void setInterruptMapping(uint8_t which, bool pin)': (m: Machine, d: Spark, which: number, pin: number) => void d.change(m, 0x2f, 1 << which, pin ? 1 << which : 0),
        'bool isInterruptEnabled(uint8_t which)': (m: Machine, d: Spark, which: number) => (d.byte(m, 0x2e) >> which) & 1,
        'void setInterrupt(uint8_t which, bool on)': (m: Machine, d: Spark, which: number, on: number) => void d.change(m, 0x2e, 1 << which, on ? 1 << which : 0),
        // 1 stands for the pin INT1 and 2 for the pin INT2.
        'void setImportantInterruptMapping(int one, int two, int fall, int active, int quiet)': (m: Machine, d: Spark, ...pins: number[]) => [6, 5, 2, 4, 3].forEach((bit, i) => void d.change(m, 0x2f, 1 << bit, pins[i] === 2 ? 1 << bit : 0)),
        ...alarm('InactivityINT', 3),
        ...alarm('ActivityINT', 4),
        ...alarm('FreeFallINT', 2),
        ...alarm('doubleTapINT', 5),
        ...alarm('singleTapINT', 6),
        'void getRangeSetting(uint8_t* range)': (m: Machine, d: Spark, to: Ref) => put(to, d.byte(m, 0x31) & 3),
        'void setRangeSetting(int range)': (m: Machine, d: Spark, range: number) => {
          const code = [2, 4, 8, 16].indexOf(range);
          if (code < 0) m.world.note('adxl345 range', 'setRangeSetting yalnız 2, 4, 8 ya da 16 alır.', 'setRangeSetting only takes 2, 4, 8 or 16.');
          else d.change(m, 0x31, 3, code);
        },
        'void printAllRegister()': (m: Machine, d: Spark) => {
          const line = byName(m, SerialLine);
          d.read(m, 0, 57).forEach((v, i) => line?.write(m, `0x${i.toString(16).toUpperCase()}: B${v.toString(2).padStart(8, '0')}\r\n`));
        },
      },
      fields: { 'bool status': (d: Spark) => Number(!d.lost), 'uint8_t error_code': (d: Spark) => Number(d.lost) },
    },
  },
  constants: {
    ADXL345_DEVID: 0, ADXL345_THRESH_TAP: 0x1d, ADXL345_BW_RATE: 0x2c, ADXL345_POWER_CTL: 0x2d, ADXL345_INT_ENABLE: 0x2e, ADXL345_INT_MAP: 0x2f, ADXL345_INT_SOURCE: 0x30, ADXL345_DATA_FORMAT: 0x31, ADXL345_DATAX0: 0x32,
    ADXL345_INT1_PIN: 0, ADXL345_INT2_PIN: 1, ADXL345_OK: 1, ADXL345_ERROR: 0, ADXL345_NO_ERROR: 0, ADXL345_READ_ERROR: 1, ADXL345_BAD_ARG: 2,
    ...Object.fromEntries(Object.entries(EVENTS).flatMap(([name, bit]) => [[`ADXL345_${name}`, bit], [`ADXL345_INT_${name}_BIT`, bit]])),
    ...Object.fromEntries(SPEEDS.map((name, i) => [`ADXL345_BW_${name}`, i])),
  },
  needs: ['Wire.h', 'SPI.h'],
};
