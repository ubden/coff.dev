import { takes } from '../core.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { giveEvent, OneSensor } from './climate-sensor.ts';
import { lowOf } from './motion-adxl345.ts';
import { Way } from './motion-link.ts';
import { SPI_OBJECT, type Spi } from './spi.ts';
import type { TwoWire } from './wire.ts';

const GRAVITY = 9.80665;
const RADIANS = Math.PI / 180;
const rests = (m: Machine, us: number): void => takes(m, us, us);
/** Measurements a second by the setting. */
const RATES = [0, 12.5, 26, 52, 104, 208, 416, 833, 1660, 3330, 6660];
/** Thousandths of a g and of a degree a second for one step, by the setting of the range. */
const PULLS = [0.061, 0.488, 0.122, 0.244];
const TURNS: Record<number, number> = { 0: 8.75, 1: 140, 2: 4.375, 4: 17.5, 8: 35, 12: 70 };

/** What the libraries for this family share. Left out: the pointers to the single sensors but the thermometer. */
class Six extends Way {
  raw = [0, 0, 0, 0, 0, 0, 0];
  accel = [0, 0, 0];
  gyro = [0, 0, 0];
  celsius = 0;
  sensor = 0;
  private readonly title: string;
  private readonly name: number;
  private readonly steps: number;
  constructor(title: string, name: number, steps: number) {
    super(0x6a, { first: 'begin_I2C' });
    this.title = title;
    this.name = name;
    this.steps = steps;
  }

  start(m: Machine, address: number, wire?: TwoWire): number {
    if (!this.begin(m, address, wire)) return 0;
    if (this.byte(m, 0x0f) !== this.name) {
      this.stranger(m, this.title);
      return 0;
    }
    this.change(m, 0x12, 1, 1);
    // Data are only renewed when both bytes were fetched; then 104 measurements a second, up to 4 g and 2000 degrees a second.
    if (this.name !== 0x69) this.change(m, 0x12, 0x40, 0x40);
    this.change(m, 0x10, 0xfc, 0x48);
    this.change(m, 0x11, 0xfe, 0x4c);
    rests(m, 10_000);
    return 1;
  }

  look(m: Machine): void {
    const bytes = this.read(m, 0x20, 14);
    this.raw = [0, 2, 4, 6, 8, 10, 12].map((i) => lowOf(bytes, i));
    this.celsius = Math.fround(this.raw[0]! / this.steps + 25);
    const turn = TURNS[this.turnRange] ?? 1;
    this.gyro = this.raw.slice(1, 4).map((v) => Math.fround((v * turn * RADIANS) / 1000));
    this.accel = this.raw.slice(4).map((v) => Math.fround((v * PULLS[this.pullRange]! * GRAVITY) / 1000));
    takes(m, 200);
  }
  /** The library remembers the ranges it has set. */
  pullRange = 2;
  turnRange = 12;

  three(m: Machine, at: number, scale: number, to: Ref[]): number {
    const bytes = this.read(m, at, 6);
    to.forEach((ref, i) => (ref.at[ref.i] = this.lost ? NaN : Math.fround((lowOf(bytes, 2 * i) * scale) / 32768)));
    return Number(!this.lost);
  }
}

/** What the headers of the single chips share. A program may name more than one of them. */
export const ADAFRUIT_LSM6DS: Library = {
  code: `
typedef enum data_rate { LSM6DS_RATE_SHUTDOWN, LSM6DS_RATE_12_5_HZ, LSM6DS_RATE_26_HZ, LSM6DS_RATE_52_HZ, LSM6DS_RATE_104_HZ, LSM6DS_RATE_208_HZ, LSM6DS_RATE_416_HZ, LSM6DS_RATE_833_HZ, LSM6DS_RATE_1_66K_HZ, LSM6DS_RATE_3_33K_HZ, LSM6DS_RATE_6_66K_HZ } lsm6ds_data_rate_t;
typedef enum accel_range { LSM6DS_ACCEL_RANGE_2_G, LSM6DS_ACCEL_RANGE_16_G, LSM6DS_ACCEL_RANGE_4_G, LSM6DS_ACCEL_RANGE_8_G } lsm6ds_accel_range_t;
typedef enum gyro_range { LSM6DS_GYRO_RANGE_125_DPS = 2, LSM6DS_GYRO_RANGE_250_DPS = 0, LSM6DS_GYRO_RANGE_500_DPS = 4, LSM6DS_GYRO_RANGE_1000_DPS = 8, LSM6DS_GYRO_RANGE_2000_DPS = 12, ISM330DHCX_GYRO_RANGE_4000_DPS = 1 } lsm6ds_gyro_range_t;
typedef enum hpf_range { LSM6DS_HPF_ODR_DIV_50 = 0, LSM6DS_HPF_ODR_DIV_100 = 1, LSM6DS_HPF_ODR_DIV_9 = 2, LSM6DS_HPF_ODR_DIV_400 = 3 } lsm6ds_hp_filter_t;`,
  constants: { LSM6DS_I2CADDR_DEFAULT: 0x6a },
  needs: ['Adafruit_Sensor.h', 'Wire.h', 'SPI.h'],
};

const resetSteps = (m: Machine, d: Six): void => {
  d.change(m, 0x19, 2, 2);
  takes(m, 1000);
  d.change(m, 0x19, 2, 0);
};

const family = (name: string, title: string, chip: number, steps: number, more: Record<string, number>): Library => ({
  classes: {
    [name]: {
      make: { '()': () => new Six(title, chip, steps) },
      fields: {
        ...Object.fromEntries(['rawTemp', 'rawGyroX', 'rawGyroY', 'rawGyroZ', 'rawAccX', 'rawAccY', 'rawAccZ'].map((f, i) => [`int16_t ${f}`, (d: Six) => d.raw[i]])),
        ...Object.fromEntries(['accX', 'accY', 'accZ'].map((f, i) => [`float ${f}`, (d: Six) => d.accel[i]])),
        ...Object.fromEntries(['gyroX', 'gyroY', 'gyroZ'].map((f, i) => [`float ${f}`, (d: Six) => d.gyro[i]])),
        'float temperature': (d: Six) => d.celsius,
      },
      methods: {
        'bool begin_I2C(uint8_t i2c_addr = 106)': (m: Machine, d: Six, address: number) => d.start(m, address),
        'bool begin_I2C(uint8_t i2c_addr, TwoWire* wire, int32_t sensorID = 0)': (m: Machine, d: Six, address: number, wire: Ref, id: number) => ((d.sensor = id), d.start(m, address, wire.at[wire.i] as TwoWire)),
        'bool begin_SPI(uint8_t cs_pin)': (m: Machine, d: Six, select: number) => ((d.four = { select, spi: SPI_OBJECT as Spi }), d.start(m, 0)),
        'bool begin_SPI(uint8_t cs_pin, SPIClass* theSPI, int32_t sensorID = 0, uint32_t frequency = 1000000)': (m: Machine, d: Six, select: number, spi: Ref, id: number) => ((d.sensor = id), (d.four = { select, spi: spi.at[spi.i] as Spi }), d.start(m, 0)),
        'bool begin_SPI(int8_t cs_pin, int8_t sck_pin, int8_t miso_pin, int8_t mosi_pin, int32_t sensorID = 0, uint32_t frequency = 1000000)': (m: Machine, d: Six, select: number, clock: number, back: number, out: number, id: number) => ((d.sensor = id), (d.four = { select, pins: { clock, in: back, out } }), d.start(m, 0)),
        'bool getEvent(sensors_event_t* accel, sensors_event_t* gyro, sensors_event_t* temp)': (m: Machine, d: Six, accel: Ref, gyro: Ref, temp: Ref) => {
          d.look(m);
          giveEvent(m, accel, 'acceleration', d.accel, d.sensor);
          giveEvent(m, gyro, 'gyro', d.gyro, d.sensor + 1);
          giveEvent(m, temp, 'temperature', [d.celsius], d.sensor + 2);
          return 1;
        },
        'lsm6ds_data_rate_t getAccelDataRate()': (m: Machine, d: Six) => d.byte(m, 0x10) >> 4,
        'void setAccelDataRate(lsm6ds_data_rate_t data_rate)': (m: Machine, d: Six, rate: number) => void d.change(m, 0x10, 0xf0, rate << 4),
        'lsm6ds_accel_range_t getAccelRange()': (m: Machine, d: Six) => (d.pullRange = (d.byte(m, 0x10) >> 2) & 3),
        'void setAccelRange(lsm6ds_accel_range_t new_range)': (m: Machine, d: Six, range: number) => {
          d.change(m, 0x10, 0x0c, range << 2);
          d.pullRange = range;
        },
        'lsm6ds_data_rate_t getGyroDataRate()': (m: Machine, d: Six) => d.byte(m, 0x11) >> 4,
        'void setGyroDataRate(lsm6ds_data_rate_t data_rate)': (m: Machine, d: Six, rate: number) => void d.change(m, 0x11, 0xf0, rate << 4),
        'lsm6ds_gyro_range_t getGyroRange()': (m: Machine, d: Six) => (d.turnRange = d.byte(m, 0x11) & 15),
        'void setGyroRange(lsm6ds_gyro_range_t new_range)': (m: Machine, d: Six, range: number) => {
          d.change(m, 0x11, 0x0f, range);
          d.turnRange = range;
        },
        'void reset()': (m: Machine, d: Six) => void d.change(m, 0x12, 1, 1),
        'void configIntOutputs(bool active_low, bool open_drain)': (m: Machine, d: Six, low: number, open: number) => void d.change(m, 0x12, 0x30, (low ? 0x20 : 0) | (open ? 0x10 : 0)),
        'void configInt1(bool drdy_temp, bool drdy_g, bool drdy_xl, bool step_detect = false, bool wakeup = false)': (m: Machine, d: Six, temp: number, gyro: number, accel: number, step: number, wake: number) => {
          d.write(m, 0x0d, (step << 7) | (temp << 2) | (gyro << 1) | accel);
          d.change(m, 0x5e, 0x20, wake ? 0x20 : 0);
        },
        'void configInt2(bool drdy_temp, bool drdy_g, bool drdy_xl)': (m: Machine, d: Six, temp: number, gyro: number, accel: number) => void d.change(m, 0x0e, 7, (temp << 2) | (gyro << 1) | accel),
        'void highPassFilter(bool enabled, lsm6ds_hp_filter_t filter)': (m: Machine, d: Six, on: number, filter: number) => void d.change(m, 0x17, 0x64, (on ? 4 : 0) | (filter << 5)),
        'void enableWakeup(bool enable, uint8_t duration = 0, uint8_t thresh = 20)': (m: Machine, d: Six, on: number, lasts: number, limit: number) => {
          d.change(m, 0x58, 0x90, on ? 0x90 : 0);
          if (!on) return;
          d.change(m, 0x5c, 0x60, (lasts & 3) << 5);
          d.change(m, 0x5b, 0x3f, limit & 0x3f);
        },
        'bool awake()': (m: Machine, d: Six) => (d.byte(m, 0x1b) >> 3) & 1,
        'bool shake()': (m: Machine, d: Six) => ((d.byte(m, 0x58) & 0x90) === 0x90 ? (d.byte(m, 0x1b) >> 3) & 1 : 0),
        // The simulator does not count steps, so the number stays 0.
        'void enablePedometer(bool enable)': (m: Machine, d: Six, on: number) => {
          d.change(m, 0x58, 0x40, on ? 0x40 : 0);
          d.change(m, 0x19, 4, on ? 4 : 0);
          resetSteps(m, d);
          if (on && chip === 0x6a) m.world.note('lsm6ds steps', 'Bu kütüphane adım sayacını LSM6DS33 çipine göre açar, LSM6DS3TR-C çipinde sayı 0 kalır. Sayması için 0x19 yazmacına 0x14 yaz.', 'This library switches the step counter on in the way of the LSM6DS33, with the LSM6DS3TR-C the number stays 0. Write 0x14 to register 0x19 to make it count.');
          else if (on && chip === 0x6c) m.world.note('lsm6ds steps', 'Bu kütüphane adım sayacını LSM6DS33 çipine göre açar, LSM6DSOX çipinde sayı 0 kalır.', 'This library switches the step counter on in the way of the LSM6DS33, with the LSM6DSOX the number stays 0.');
        },
        'void resetPedometer()': resetSteps,
        // Nothing is connected to the second bus of the chip, so its resistors change nothing.
        'void enableI2CMasterPullups(bool enable_pullups)': () => undefined,
        ...(chip === 0x6c ? { 'void disableSPIMasterPullups(bool disable_pullups)': () => undefined } : {}),
        'uint16_t readPedometer()': (m: Machine, d: Six) => lowOf(d.read(m, 0x4b, 2)) & 0xffff,
        'float accelerationSampleRate()': (m: Machine, d: Six) => RATES[d.byte(m, 0x10) >> 4] ?? 0,
        'int accelerationAvailable()': (m: Machine, d: Six) => d.byte(m, 0x1e) & 1,
        'int readAcceleration(float& x, float& y, float& z)': (m: Machine, d: Six, ...to: Ref[]) => d.three(m, 0x28, 4, to),
        'float gyroscopeSampleRate()': (m: Machine, d: Six) => RATES[d.byte(m, 0x11) >> 4] ?? 0,
        'int gyroscopeAvailable()': (m: Machine, d: Six) => (d.byte(m, 0x1e) >> 1) & 1,
        'int readGyroscope(float& x, float& y, float& z)': (m: Machine, d: Six, ...to: Ref[]) => d.three(m, 0x22, 2000, to),
        'Adafruit_Sensor* getTemperatureSensor()': (_m: Machine, d: Six) => new OneSensor('LSM6DS_T', 'temperature', 0x6d0, [-40, 85, 1], (m) => (d.look(m), d.celsius)).address,
        'Adafruit_Sensor* getAccelerometerSensor()': (_m: Machine, d: Six) => new OneSensor('LSM6DS_A', 'acceleration', 0x6d1, [-156.9064, 156.9064, 0.061], (m) => (d.look(m), d.accel)).address,
        'Adafruit_Sensor* getGyroSensor()': (_m: Machine, d: Six) => new OneSensor('LSM6DS_G', 'gyro', 0x6d2, [-34.91, 34.91, 7.6358e-5], (m) => (d.look(m), d.gyro)).address,
      },
    },
  },
  constants: more,
  needs: ['Adafruit_LSM6DS.h'],
});

export const ADAFRUIT_LSM6DS3TRC = family('Adafruit_LSM6DS3TRC', 'LSM6DS3TR-C', 0x6a, 256, { LSM6DS3TRC_CHIP_ID: 0x6a });
export const ADAFRUIT_LSM6DSOX = family('Adafruit_LSM6DSOX', 'LSM6DSOX', 0x6c, 256, { LSM6DSOX_CHIP_ID: 0x6c });
export const ADAFRUIT_LSM6DS3 = family('Adafruit_LSM6DS3', 'LSM6DS3', 0x69, 16, { LSM6DS3_CHIP_ID: 0x69 });
export const ADAFRUIT_LSM6DS33 = family('Adafruit_LSM6DS33', 'LSM6DS33', 0x69, 16, { LSM6DS33_CHIP_ID: 0x69 });
