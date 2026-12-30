import { takes } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { giveEvent, OneSensor } from './climate-sensor.ts';
import { put } from './measure-link.ts';
import { lowOf } from './motion-adxl345.ts';
import { Way, type Four } from './motion-link.ts';
import { SPI_OBJECT, type Spi } from './spi.ts';
import type { TwoWire } from './wire.ts';

const GRAVITY = 9.80665;
/** The library waits so many microseconds, on every board alike. */
const rests = (m: Machine, us: number): void => takes(m, us, us);

class Lis extends Way {
  raw = [0, 0, 0];
  g = [0, 0, 0];

  constructor(more: { four?: Four; wire?: TwoWire } = {}) {
    super(0x18, { ...more, goes: { wire: 0x80, spi: 0x40 } });
  }

  start(m: Machine, address: number, name: number): number {
    if (!this.begin(m, address)) return 0;
    if (this.byte(m, 0x0f) !== name) {
      this.stranger(m, 'LIS3DH');
      return 0;
    }
    // All axes 400 times a second, fine steps, and the first pin tells when new values are there.
    for (const [at, value] of [[0x20, 7], [0x20, 0x77], [0x23, 0x88]] as const) this.write(m, at, value);
    this.change(m, 0x22, 0x10, 0x10);
    this.write(m, 0x1f, 0x80);
    return 1;
  }

  get(m: Machine, at: number, shift: number, mask: number): number {
    return (this.byte(m, at) >> shift) & mask;
  }
  /** 0: saves power, 1: normal, 2: fine steps. */
  mode(m: Machine): number {
    return this.get(m, 0x23, 3, 1) ? 2 : this.get(m, 0x20, 3, 1) ? 0 : 1;
  }

  look(m: Machine): void {
    const bytes = this.read(m, 0x28, 6);
    this.raw = [0, 2, 4].map((i) => lowOf(bytes, i));
    const step = [1, 2, 4, 12][this.get(m, 0x23, 4, 3)]!;
    // In each mode the value takes another part of the 16 bits, which comes to the same in the end.
    this.mode(m);
    this.g = this.raw.map((v) => Math.fround((step * v) / 16000));
    takes(m, 80);
  }
}

const four = (spi: Spi | undefined, select: number, pins?: Four['pins']) => ({ four: { select, ...(spi ? { spi } : {}), ...(pins ? { pins } : {}) } });

export const ADAFRUIT_LIS3DH: Library = {
  code: `
typedef enum { LIS3DH_RANGE_16_G = 3, LIS3DH_RANGE_8_G = 2, LIS3DH_RANGE_4_G = 1, LIS3DH_RANGE_2_G = 0 } lis3dh_range_t;
typedef enum { LIS3DH_AXIS_X = 0, LIS3DH_AXIS_Y = 1, LIS3DH_AXIS_Z = 2 } lis3dh_axis_t;
typedef enum { LIS3DH_MODE_LOW_POWER = 0, LIS3DH_MODE_NORMAL = 1, LIS3DH_MODE_HIGH_RESOLUTION = 2 } lis3dh_mode_t;
typedef enum { LIS3DH_DATARATE_400_HZ = 7, LIS3DH_DATARATE_200_HZ = 6, LIS3DH_DATARATE_100_HZ = 5, LIS3DH_DATARATE_50_HZ = 4, LIS3DH_DATARATE_25_HZ = 3, LIS3DH_DATARATE_10_HZ = 2, LIS3DH_DATARATE_1_HZ = 1, LIS3DH_DATARATE_POWERDOWN = 0, LIS3DH_DATARATE_LOWPOWER_1K6HZ = 8, LIS3DH_DATARATE_LOWPOWER_5KHZ = 9 } lis3dh_dataRate_t;`,
  classes: {
    Adafruit_LIS3DH: {
      make: {
        '()': () => new Lis(),
        '(TwoWire* Wi)': (_m: Machine, wire: Ref) => new Lis({ wire: wire.at[wire.i] as TwoWire }),
        '(int8_t cspin)': (_m: Machine, select: number) => new Lis(four(SPI_OBJECT, select)),
        '(int8_t cspin, SPIClass* theSPI, uint32_t frequency = 500000)': (_m: Machine, select: number, spi: Ref) => new Lis(four(spi.at[spi.i] as Spi, select)),
        '(int8_t cspin, int8_t mosipin, int8_t misopin, int8_t sckpin, uint32_t frequency = 500000)': (_m: Machine, select: number, out: number, back: number, clock: number) => new Lis(four(undefined, select, { clock, out, in: back })),
      },
      fields: {
        'int16_t x': (d: Lis) => d.raw[0],
        'int16_t y': (d: Lis) => d.raw[1],
        'int16_t z': (d: Lis) => d.raw[2],
        'float x_g': (d: Lis) => d.g[0],
        'float y_g': (d: Lis) => d.g[1],
        'float z_g': (d: Lis) => d.g[2],
      },
      methods: {
        'bool begin(uint8_t addr = 24, uint8_t nWAI = 51)': (m: Machine, d: Lis, address: number, name: number) => d.start(m, address, name),
        'uint8_t getDeviceID()': (m: Machine, d: Lis) => d.byte(m, 0x0f),
        'bool haveNewData()': (m: Machine, d: Lis) => d.get(m, 0x27, 3, 1),
        'bool enableDRDY(bool enable_drdy = true, uint8_t int_pin = 1)': (m: Machine, d: Lis, on: number, pin: number) => (pin === 1 || pin === 2 ? Number(d.change(m, 0x22, 32 >> pin, on ? 32 >> pin : 0) === 0) : 0),
        'void read()': (m: Machine, d: Lis) => d.look(m),
        'int16_t readADC(uint8_t a)': (m: Machine, d: Lis, a: number) => (a < 1 || a > 3 ? 0 : lowOf(d.read(m, 6 + 2 * a, 2))),
        'lis3dh_mode_t getPerformanceMode()': (m: Machine, d: Lis) => d.mode(m),
        'void setPerformanceMode(lis3dh_mode_t mode)': (m: Machine, d: Lis, mode: number) => {
          d.change(m, 0x20, 8, mode === 0 ? 8 : 0);
          d.change(m, 0x23, 8, mode === 2 ? 8 : 0);
          rests(m, mode === 2 ? 7000 : 1000);
        },
        'void setRange(lis3dh_range_t range)': (m: Machine, d: Lis, range: number) => {
          d.change(m, 0x23, 0x30, range << 4);
          rests(m, 15_000);
        },
        'lis3dh_range_t getRange()': (m: Machine, d: Lis) => d.get(m, 0x23, 4, 3),
        'void setDataRate(lis3dh_dataRate_t dataRate)': (m: Machine, d: Lis, rate: number) => void d.change(m, 0x20, 0xf0, rate << 4),
        'lis3dh_dataRate_t getDataRate()': (m: Machine, d: Lis) => d.get(m, 0x20, 4, 15),
        'bool getEvent(sensors_event_t* event)': (m: Machine, d: Lis, to: Ref) => {
          d.look(m);
          giveEvent(m, to, 'acceleration', d.g.map((v) => v * GRAVITY), -1);
          return 1;
        },
        'void getSensor(sensor_t* sensor)': (_m: Machine, _d: Lis, to: Ref) => put(to, new OneSensor('LIS3DH', 'acceleration', -1, [0, 0, 0], () => 0).about),
        'void setClick(uint8_t c, uint8_t clickthresh, uint8_t timelimit = 10, uint8_t timelatency = 20, uint8_t timewindow = 255)': (m: Machine, d: Lis, taps: number, limit: number, ...times: number[]) => {
          d.change(m, 0x22, 0x80, taps ? 0x80 : 0);
          if (!taps) return void d.write(m, 0x38, 0);
          d.change(m, 0x24, 8, 8);
          if (taps < 3) d.write(m, 0x38, taps === 1 ? 0x15 : 0x2a);
          [limit, ...times].forEach((v, i) => d.write(m, 0x3a + i, v));
        },
        'uint8_t getClick()': (m: Machine, d: Lis) => d.byte(m, 0x39),
        'uint8_t readAndClearInterrupt()': (m: Machine, d: Lis) => d.byte(m, 0x31),
      },
    },
  },
  constants: { LIS3DH_DEFAULT_ADDRESS: 0x18, LIS3DH_REG_WHOAMI: 0x0f, LIS3DH_REG_CTRL1: 0x20, LIS3DH_REG_CTRL3: 0x22, LIS3DH_REG_CTRL4: 0x23, LIS3DH_REG_CTRL5: 0x24, LIS3DH_REG_STATUS2: 0x27, LIS3DH_REG_OUT_X_L: 0x28, LIS3DH_REG_INT1CFG: 0x30, LIS3DH_REG_CLICKCFG: 0x38, LIS3DH_REG_CLICKSRC: 0x39, LIS3DH_REG_CLICKTHS: 0x3a },
  needs: ['Adafruit_Sensor.h', 'Wire.h', 'SPI.h'],
};
