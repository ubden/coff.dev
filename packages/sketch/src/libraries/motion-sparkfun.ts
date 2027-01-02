import { after } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { lowOf } from './motion-adxl345.ts';
import { Way } from './motion-link.ts';
import { SPI_OBJECT, type Spi } from './spi.ts';
import { TwoWire } from './wire.ts';

/** The way to the chip in the classes below. */
const BUS: NonNullable<Library['classes']> = {
  _MotionBus: {
    make: {
      '()': () => new Way(0),
      '(uint8_t mode, uint8_t arg, uint8_t wire, uint8_t spi)': (_m: Machine, mode: number, arg: number, wire: number, spi: number) => new Way(arg, { goes: { wire, spi }, ...(mode === 1 && SPI_OBJECT ? { four: { spi: SPI_OBJECT, select: arg } } : {}) }),
    },
    methods: {
      // IMU_HW_ERROR (1) when another chip answers, or none.
      'uint8_t begin(uint8_t arg, uint8_t a, uint8_t b)': (m: Machine, d: Way, arg: number, a: number, b: number) => {
        d.begin(m, arg);
        const name = d.byte(m, 0x0f);
        if (name === a || name === b) return 0;
        if (!d.lost) d.stranger(m, a === 0x33 ? 'LIS3DH' : a === 0x6c ? 'LSM6DSOX' : 'LSM6DS3');
        return 1;
      },
      // On the XIAO nRF52840 Sense the chip sits on wires of its own, and pin 15 gives it power.
      'void inside()': (m: Machine, d: Way) => {
        if (m.world.chip.pins.get(15)?.id !== 'P1.08') return undefined;
        d.use(new TwoWire(1));
        m.world.drive(15, 'high');
        return after(m, 10_000, () => undefined);
      },
      'void over(TwoWire& wire)': (_m: Machine, d: Way, wire: Ref) => d.use(wire.at[wire.i] as TwoWire),
      'void over(uint8_t select)': (_m: Machine, d: Way, select: number) => void (d.four = { spi: SPI_OBJECT as Spi, select }),
      'uint8_t get(uint8_t at)': (m: Machine, d: Way, at: number) => d.byte(m, at),
      'int16_t two(uint8_t at)': (m: Machine, d: Way, at: number) => lowOf(d.read(m, at, 2)),
      'void put(uint8_t at, uint8_t value)': (m: Machine, d: Way, at: number, value: number) => void d.write(m, at, value),
      'bool lost()': (_m: Machine, d: Way) => Number(d.lost),
    },
  },
};

const STATUS = 'typedef enum { IMU_SUCCESS, IMU_HW_ERROR, IMU_NOT_SUPPORTED, IMU_GENERIC_ERROR, IMU_OUT_OF_BOUNDS, IMU_ALL_ONES_WARNING } status_t;';
/** Reading and writing registers. The two older libraries keep it in a class of its own, which programs also use alone. */
const CORE = `
  status_t readRegister(uint8_t *to, uint8_t at) { *to = _bus.get(at); return _status(); }
  status_t readRegisterInt16(int16_t *to, uint8_t at) { *to = _bus.two(at); return _status(); }
  status_t readRegisterRegion(uint8_t *to, uint8_t at, uint8_t count) { for (uint8_t i = 0; i < count; i++) to[i] = _bus.get(at + i); return _status(); }
  status_t writeRegister(uint8_t at, uint8_t value) { _bus.put(at, value); return _status(); }
protected:
  _MotionBus _bus;
  uint8_t _arg;
  status_t _status() { return _bus.lost() ? IMU_HW_ERROR : IMU_SUCCESS; }`;
const COUNTERS = 'uint16_t allOnesCounter = 0, nonSuccessCounter = 0;';
const RAW = 'int16_t _raw(uint8_t at) { int16_t v = _bus.two(at); if (_bus.lost()) nonSuccessCounter++; return v; }';

/** SparkFunLIS3DH.h. Its memory for many values (fifo…) is left out, because the chip has none here. */
export const SPARKFUN_LIS3DH: Library = {
  classes: BUS,
  code: `${STATUS}
struct SensorSettings {
  uint8_t adcEnabled, tempEnabled;
  uint16_t accelSampleRate;
  uint8_t accelRange, xAccelEnabled, yAccelEnabled, zAccelEnabled, fifoEnabled, fifoMode, fifoThreshold;
};
class LIS3DHCore {
public:
  LIS3DHCore(uint8_t busType, uint8_t inputArg = 0x19) : _bus(busType, inputArg, 0x80, 0x40), _arg(inputArg) {}
  status_t beginCore() { return (status_t)_bus.begin(_arg, 0x33, 0x33); }${CORE}
};
class LIS3DH : public LIS3DHCore {
public:
  SensorSettings settings;
  ${COUNTERS}
  LIS3DH(uint8_t busType = 0, uint8_t inputArg = 0x19) : LIS3DHCore(busType, inputArg) {
    settings.adcEnabled = 1; settings.tempEnabled = 1;
    settings.accelSampleRate = 50; settings.accelRange = 2;
    settings.xAccelEnabled = 1; settings.yAccelEnabled = 1; settings.zAccelEnabled = 1;
    settings.fifoEnabled = 0; settings.fifoMode = 0; settings.fifoThreshold = 20;
  }
  status_t begin() { status_t state = beginCore(); applySettings(); return state; }
  void applySettings() {
    writeRegister(0x1F, settings.tempEnabled << 6 | settings.adcEnabled << 7);
    uint8_t rate = 7;
    switch (settings.accelSampleRate) {
      case 1: rate = 1; break;
      case 10: rate = 2; break;
      case 25: rate = 3; break;
      case 50: rate = 4; break;
      case 100: rate = 5; break;
      case 200: rate = 6; break;
      case 1600: rate = 8; break;
      case 5000: rate = 9; break;
    }
    writeRegister(0x20, rate << 4 | settings.zAccelEnabled << 2 | settings.yAccelEnabled << 1 | settings.xAccelEnabled);
    uint8_t range = settings.accelRange == 2 ? 0 : settings.accelRange == 4 ? 1 : settings.accelRange == 8 ? 2 : 3;
    writeRegister(0x23, 0x88 | range << 4);
  }
  int16_t readRawAccelX() { return _raw(0x28); }
  int16_t readRawAccelY() { return _raw(0x2A); }
  int16_t readRawAccelZ() { return _raw(0x2C); }
  float calcAccel(int16_t raw) {
    switch (settings.accelRange) {
      case 2: return raw / 15987.0;
      case 4: return raw / 7840.0;
      case 8: return raw / 3883.0;
      case 16: return raw / 1280.0;
    }
    return 0;
  }
  float readFloatAccelX() { return calcAccel(readRawAccelX()); }
  float readFloatAccelY() { return calcAccel(readRawAccelY()); }
  float readFloatAccelZ() { return calcAccel(readRawAccelZ()); }
  uint16_t read10bitADC1() { return _volts(0x08); }
  uint16_t read10bitADC2() { return _volts(0x0A); }
  uint16_t read10bitADC3() { return _volts(0x0C); }
private:
  ${RAW}
  // The chip counts downwards while the voltage rises.
  uint16_t _volts(uint8_t at) { return (32768L - _raw(at)) >> 6; }
};`,
  constants: { I2C_MODE: 0, SPI_MODE: 1, LIS3DH_WHO_AM_I: 0x0f, LIS3DH_CTRL_REG1: 0x20, LIS3DH_CTRL_REG2: 0x21, LIS3DH_CTRL_REG3: 0x22, LIS3DH_CTRL_REG4: 0x23, LIS3DH_CTRL_REG5: 0x24, LIS3DH_CTRL_REG6: 0x25, LIS3DH_STATUS_REG_AUX: 0x07, LIS3DH_OUT_ADC1_L: 0x08, LIS3DH_OUT_ADC2_L: 0x0a, LIS3DH_OUT_ADC3_L: 0x0c, LIS3DH_TEMP_CFG_REG: 0x1f, LIS3DH_REFERENCE: 0x26, LIS3DH_FIFO_CTRL_REG: 0x2e, LIS3DH_FIFO_SRC_REG: 0x2f, LIS3DH_STATUS_REG2: 0x27, LIS3DH_OUT_X_L: 0x28, LIS3DH_OUT_Y_L: 0x2a, LIS3DH_OUT_Z_L: 0x2c, LIS3DH_INT1_CFG: 0x30, LIS3DH_INT1_SRC: 0x31, LIS3DH_INT1_THS: 0x32, LIS3DH_INT1_DURATION: 0x33, LIS3DH_CLICK_CFG: 0x38, LIS3DH_CLICK_SRC: 0x39, LIS3DH_CLICK_THS: 0x3a, LIS3DH_TIME_LIMIT: 0x3b, LIS3DH_TIME_LATENCY: 0x3c, LIS3DH_TIME_WINDOW: 0x3d },
  needs: ['Wire.h', 'SPI.h'],
};

/** SparkFunLSM6DS3.h, also without the memory for many values. */
export const SPARKFUN_LSM6DS3: Library = {
  classes: BUS,
  code: `${STATUS}
struct SensorSettings {
  uint8_t gyroEnabled;
  uint16_t gyroRange, gyroSampleRate, gyroBandWidth;
  uint8_t gyroFifoEnabled, gyroFifoDecimation, accelEnabled, accelODROff;
  uint16_t accelRange, accelSampleRate, accelBandWidth;
  uint8_t accelFifoEnabled, accelFifoDecimation, tempEnabled, commMode;
  uint16_t fifoThreshold;
  int16_t fifoSampleRate;
  uint8_t fifoModeWord;
};
class LSM6DS3Core {
public:
  LSM6DS3Core(uint8_t busType, uint8_t inputArg = 0x6B) : _bus(busType, inputArg, 0, 0), _arg(inputArg) {}
  status_t beginCore() { return (status_t)_bus.begin(_arg, 0x69, 0x6A); }
  status_t embeddedPage() { return writeRegister(0x01, 0x80); }
  status_t basePage() { return writeRegister(0x01, 0); }${CORE}
};
class LSM6DS3 : public LSM6DS3Core {
public:
  SensorSettings settings;
  ${COUNTERS}
  LSM6DS3(uint8_t busType = 0, uint8_t inputArg = 0x6B) : LSM6DS3Core(busType, inputArg) {
    settings.gyroEnabled = 1; settings.gyroRange = 2000; settings.gyroSampleRate = 416; settings.gyroBandWidth = 400;
    settings.gyroFifoEnabled = 1; settings.gyroFifoDecimation = 1;
    settings.accelEnabled = 1; settings.accelODROff = 1; settings.accelRange = 16; settings.accelSampleRate = 416; settings.accelBandWidth = 100;
    settings.accelFifoEnabled = 1; settings.accelFifoDecimation = 1;
    settings.tempEnabled = 1; settings.commMode = 1; settings.fifoThreshold = 3000; settings.fifoSampleRate = 10; settings.fifoModeWord = 0;
  }
  // It gives back the settings that it really uses.
  status_t begin(SensorSettings *wanted = NULL) {
    if (wanted) settings = *wanted;
    status_t state = _setup();
    if (wanted) *wanted = settings;
    return state;
  }
  int16_t readRawAccelX() { return _raw(0x28); }
  int16_t readRawAccelY() { return _raw(0x2A); }
  int16_t readRawAccelZ() { return _raw(0x2C); }
  int16_t readRawGyroX() { return _raw(0x22); }
  int16_t readRawGyroY() { return _raw(0x24); }
  int16_t readRawGyroZ() { return _raw(0x26); }
  float calcAccel(int16_t raw) { return raw * 0.061 * (settings.accelRange >> 1) / 1000; }
  float calcGyro(int16_t raw) { return raw * 4.375 * (settings.gyroRange == 245 ? 2 : settings.gyroRange / 125) / 1000; }
  float readFloatAccelX() { return calcAccel(readRawAccelX()); }
  float readFloatAccelY() { return calcAccel(readRawAccelY()); }
  float readFloatAccelZ() { return calcAccel(readRawAccelZ()); }
  float readFloatGyroX() { return calcGyro(readRawGyroX()); }
  float readFloatGyroY() { return calcGyro(readRawGyroY()); }
  float readFloatGyroZ() { return calcGyro(readRawGyroZ()); }
  int16_t readRawTemp() { return _raw(0x20); }
  float readTempC() { return readRawTemp() / 16.0 + 25; }
  float readTempF() { return readTempC() * 9 / 5 + 32; }
private:
  ${RAW}
  status_t _setup() {
    status_t state = beginCore();
    uint8_t v = 0;
    if (settings.accelEnabled) {
      uint16_t band = settings.accelBandWidth;
      if (band != 50 && band != 100 && band != 200) settings.accelBandWidth = 400;
      v = band == 50 ? 3 : band == 100 ? 2 : band == 200 ? 1 : 0;
      switch (settings.accelRange) {
        case 2: break;
        case 4: v |= 0x08; break;
        case 8: v |= 0x0C; break;
        default: settings.accelRange = 16; v |= 0x04;
      }
      v |= _rate(settings.accelSampleRate) << 4;
    }
    writeRegister(0x10, v);
    writeRegister(0x13, (_bus.get(0x13) & 0x7F) | (settings.accelODROff ? 0x80 : 0));
    v = 0;
    if (settings.gyroEnabled) {
      switch (settings.gyroRange) {
        case 125: v = 0x02; break;
        case 245: break;
        case 500: v = 0x04; break;
        case 1000: v = 0x08; break;
        default: settings.gyroRange = 2000; v = 0x0C;
      }
      v |= _rate(settings.gyroSampleRate) << 4;
    }
    writeRegister(0x11, v);
    return state;
  }
  uint8_t _rate(uint16_t &hertz) {
    switch (hertz) {
      case 13: return 1;
      case 26: return 2;
      case 52: return 3;
      case 208: return 5;
      case 416: return 6;
      case 833: return 7;
      case 1660: return 8;
      case 3330: return 9;
      case 6660: return 10;
    }
    hertz = 104;
    return 4;
  }
};`,
  constants: { I2C_MODE: 0, SPI_MODE: 1, LSM6DS3_ACC_GYRO_WHO_AM_I_REG: 0x0f, LSM6DS3_ACC_GYRO_INT1_CTRL: 0x0d, LSM6DS3_ACC_GYRO_INT2_CTRL: 0x0e, LSM6DS3_ACC_GYRO_CTRL1_XL: 0x10, LSM6DS3_ACC_GYRO_CTRL2_G: 0x11, LSM6DS3_ACC_GYRO_CTRL3_C: 0x12, LSM6DS3_ACC_GYRO_CTRL4_C: 0x13, LSM6DS3_ACC_GYRO_WAKE_UP_SRC: 0x1b, LSM6DS3_ACC_GYRO_TAP_SRC: 0x1c, LSM6DS3_ACC_GYRO_STATUS_REG: 0x1e, LSM6DS3_ACC_GYRO_OUT_TEMP_L: 0x20, LSM6DS3_ACC_GYRO_OUTX_L_G: 0x22, LSM6DS3_ACC_GYRO_OUTX_L_XL: 0x28, LSM6DS3_ACC_GYRO_TAP_CFG1: 0x58, LSM6DS3_ACC_GYRO_TAP_THS_6D: 0x59, LSM6DS3_ACC_GYRO_INT_DUR2: 0x5a, LSM6DS3_ACC_GYRO_WAKE_UP_THS: 0x5b, LSM6DS3_ACC_GYRO_WAKE_UP_DUR: 0x5c, LSM6DS3_ACC_GYRO_FREE_FALL: 0x5d, LSM6DS3_ACC_GYRO_MD1_CFG: 0x5e, LSM6DS3_ACC_GYRO_MD2_CFG: 0x5f,
    LSM6DS3_ACC_GYRO_FUNC_CFG_ACCESS: 0x01, LSM6DS3_ACC_GYRO_FIFO_CTRL1: 0x06, LSM6DS3_ACC_GYRO_FIFO_CTRL2: 0x07, LSM6DS3_ACC_GYRO_FIFO_CTRL3: 0x08, LSM6DS3_ACC_GYRO_FIFO_CTRL4: 0x09, LSM6DS3_ACC_GYRO_FIFO_CTRL5: 0x0a, LSM6DS3_ACC_GYRO_CTRL5_C: 0x14, LSM6DS3_ACC_GYRO_CTRL6_G: 0x15, LSM6DS3_ACC_GYRO_CTRL7_G: 0x16, LSM6DS3_ACC_GYRO_CTRL8_XL: 0x17, LSM6DS3_ACC_GYRO_CTRL9_XL: 0x18, LSM6DS3_ACC_GYRO_CTRL10_C: 0x19, LSM6DS3_ACC_GYRO_D6D_SRC: 0x1d,
    LSM6DS3_ACC_GYRO_OUTY_L_G: 0x24, LSM6DS3_ACC_GYRO_OUTZ_L_G: 0x26, LSM6DS3_ACC_GYRO_OUTY_L_XL: 0x2a, LSM6DS3_ACC_GYRO_OUTZ_L_XL: 0x2c, LSM6DS3_ACC_GYRO_STEP_COUNTER_L: 0x4b, LSM6DS3_ACC_GYRO_STEP_COUNTER_H: 0x4c, LSM6DS3_ACC_GYRO_FUNC_SRC: 0x53, LSM6DS3_ACC_GYRO_SLV1_SUBADD: 0x06,
    LSM6DS3_ACC_GYRO_BW_XL_400Hz: 0, LSM6DS3_ACC_GYRO_BW_XL_200Hz: 1, LSM6DS3_ACC_GYRO_BW_XL_100Hz: 2, LSM6DS3_ACC_GYRO_BW_XL_50Hz: 3, LSM6DS3_ACC_GYRO_BW_SCAL_ODR_DISABLED: 0, LSM6DS3_ACC_GYRO_BW_SCAL_ODR_ENABLED: 0x80,
    LSM6DS3_ACC_GYRO_FS_XL_2g: 0, LSM6DS3_ACC_GYRO_FS_XL_16g: 4, LSM6DS3_ACC_GYRO_FS_XL_4g: 8, LSM6DS3_ACC_GYRO_FS_XL_8g: 12, LSM6DS3_ACC_GYRO_FS_G_245dps: 0, LSM6DS3_ACC_GYRO_FS_G_500dps: 4, LSM6DS3_ACC_GYRO_FS_G_1000dps: 8, LSM6DS3_ACC_GYRO_FS_G_2000dps: 12,
    // How many times in a second, for both sensors.
    ...Object.fromEntries(['POWER_DOWN', '13Hz', '26Hz', '52Hz', '104Hz', '208Hz', '416Hz', '833Hz', '1660Hz', '3330Hz', '6660Hz'].flatMap((name, i) => [[`LSM6DS3_ACC_GYRO_ODR_XL_${name}`, i << 4], [`LSM6DS3_ACC_GYRO_ODR_G_${name}`, i << 4]])),
  },
  needs: ['Wire.h', 'SPI.h'],
};

/** LSM6DS3.h of Seeed, which grew out of the one of SparkFun: another address, the newer chip with its finer thermometer, and the one on the XIAO Sense. */
export const SEEED_LSM6DS3: Library = {
  ...SPARKFUN_LSM6DS3,
  code: SPARKFUN_LSM6DS3.code!
    .replace('LSM6DS3(uint8_t busType = 0, uint8_t inputArg = 0x6B)', 'LSM6DS3(uint8_t busType = 0, uint8_t inputArg = 0x6A)')
    .replace('status_t beginCore() { return', 'status_t beginCore() { _bus.inside(); return')
    .replace('readRawTemp() / 16.0', 'readRawTemp() / (_bus.get(0x0F) == 0x69 ? 16.0 : 256.0)'),
};

/** SparkFunLSM6DSO.h. Left out: the memory for many values, counting steps and taps. */
export const SPARKFUN_LSM6DSO: Library = {
  classes: BUS,
  code: `
typedef enum { IMU_SUCCESS = 0, IMU_HW_ERROR, IMU_NOT_SUPPORTED, IMU_OUT_OF_BOUNDS, IMU_ALL_ONES_WARNING, IMU_GENERIC_ERROR = 255 } status_t;
class LSM6DSO {
public:
  LSM6DSO() : _bus(0, 0x6B, 0, 0) {}
  bool begin(uint8_t deviceAddress = 0x6B) { return _start(deviceAddress); }
  bool begin(uint8_t deviceAddress, TwoWire &i2cPort) { _bus.over(i2cPort); return _start(deviceAddress); }
  bool beginSPI(uint8_t csPin, uint32_t spiPortSpeed = 10000000) { _bus.over(csPin); return _bus.begin(csPin, 0x6C, 0x6C) == 0; }
  bool initialize(uint8_t settings = 0) {
    setIncrement();
    if (settings == 4) { setAccelDataRate(52); return true; }
    if (settings > 2) return true;
    if (settings == 2) { setInterruptOne(1); setInterruptTwo(2); }
    setAccelRange(8); setAccelDataRate(416); setGyroRange(500); setGyroDataRate(416);
    if (settings == 0) setBlockDataUpdate(true);
    return true;
  }
  bool setAccelRange(uint8_t range) {
    if (range > 16) return false;
    uint8_t bits = range == 16 ? 0x04 : range == 4 ? 0x08 : range == 8 ? 0x0C : 0;
    return _set(0x10, 0x0C, bits);
  }
  uint8_t getAccelRange() { uint8_t v = _bus.get(0x10) >> 2 & 3; return _bus.lost() ? 255 : v == 0 ? 2 : v == 1 ? 16 : v == 2 ? 4 : 8; }
  bool setAccelDataRate(uint16_t rate) { return rate < 16 || rate > 6660 ? false : _set(0x10, 0xF0, _rate(rate) << 4); }
  bool setGyroDataRate(uint16_t rate) { return rate > 6660 ? false : _set(0x11, 0xF0, _rate(rate) << 4); }
  float getAccelDataRate() { return _hertz(0x10); }
  float getGyroDataRate() { return _hertz(0x11); }
  bool setGyroRange(uint16_t range) {
    if (range < 125 || range > 2000) return false;
    uint8_t bits = range == 125 ? 0x02 : range == 500 ? 0x04 : range == 1000 ? 0x08 : range == 2000 ? 0x0C : 0;
    return _set(0x11, 0x0F, bits);
  }
  uint16_t getGyroRange() { uint8_t v = _bus.get(0x11) & 15; return _bus.lost() ? 255 : v == 2 ? 125 : v == 0 ? 250 : v == 4 ? 500 : v == 8 ? 1000 : v == 12 ? 2000 : 255; }
  bool setBlockDataUpdate(bool enable) { return _set(0x12, 0x40, enable ? 0x40 : 0); }
  bool setIncrement(bool enable = true) { return _set(0x12, 0x04, enable ? 0x04 : 0); }
  bool softwareReset() { return _set(0x12, 0x01, 0x01); }
  bool setInterruptOne(uint8_t setting) { return _set(0x0D, setting | 1, setting); }
  uint8_t getInterruptOne() { return _bus.get(0x0D); }
  bool setInterruptTwo(uint8_t setting) { return _set(0x0E, setting | 1, setting); }
  uint8_t listenDataReady() { uint8_t v = _bus.get(0x1E); return _bus.lost() ? 255 : v; }
  int16_t readRawAccelX() { return _raw(0x28); }
  int16_t readRawAccelY() { return _raw(0x2A); }
  int16_t readRawAccelZ() { return _raw(0x2C); }
  int16_t readRawGyroX() { return _raw(0x22); }
  int16_t readRawGyroY() { return _raw(0x24); }
  int16_t readRawGyroZ() { return _raw(0x26); }
  float calcAccel(int16_t raw) { uint8_t v = _bus.get(0x10) >> 2 & 3; return raw * (v == 0 ? 0.061 : v == 1 ? 0.488 : v == 2 ? 0.122 : 0.244) / 1000; }
  float calcGyro(int16_t raw) { uint8_t v = _bus.get(0x11); return raw * (v & 2 ? 4.375 : 8.75 * (1 << (v >> 2 & 3))) / 1000; }
  float readFloatAccelX() { return calcAccel(readRawAccelX()); }
  float readFloatAccelY() { return calcAccel(readRawAccelY()); }
  float readFloatAccelZ() { return calcAccel(readRawAccelZ()); }
  float readFloatGyroX() { return calcGyro(readRawGyroX()); }
  float readFloatGyroY() { return calcGyro(readRawGyroY()); }
  float readFloatGyroZ() { return calcGyro(readRawGyroZ()); }
  int16_t readRawTemp() { return _raw(0x20); }
  float readTempC() { return readRawTemp() / 256.0 + 25; }
  float readTempF() { return readTempC() * 9 / 5 + 32; }
  ${COUNTERS}${CORE}
  ${RAW}
  // The chip may be another one: this library only looks whether somebody answers.
  bool _start(uint8_t address) { if (address != 0x6B && address != 0x6A) return false; _arg = address; _bus.begin(address, 0x6C, 0x6C); return !_bus.lost(); }
  bool _set(uint8_t at, uint8_t mask, uint8_t bits) { uint8_t v = _bus.get(at); if (_bus.lost()) return false; _bus.put(at, (v & ~mask) | bits); return !_bus.lost(); }
  uint8_t _rate(uint16_t hertz) {
    switch (hertz) {
      case 125: case 16: return 1;
      case 26: return 2;
      case 52: return 3;
      case 104: return 4;
      case 208: return 5;
      case 416: return 6;
      case 833: return 7;
      case 1660: return 8;
      case 3330: return 9;
      case 6660: return 10;
    }
    return 0;
  }
  float _hertz(uint8_t at) {
    uint8_t v = _bus.get(at) >> 4;
    return v == 0 ? 0 : v == 1 || v == 11 ? 12.5 : v < 7 ? 26 * (1 << (v - 2)) : v == 7 ? 833 : v == 8 ? 1660 : v == 9 ? 3330 : 6660;
  }
};`,
  constants: { I2C_MODE: 0, SPI_MODE: 1, DEFAULT_ADDRESS: 0x6b, ALT_ADDRESS: 0x6a, ACCEL_DATA_READY: 1, GYRO_DATA_READY: 2, TEMP_DATA_READY: 4, ALL_DATA_READY: 7, BASIC_SETTINGS: 0, SOFT_INT_SETTINGS: 1, HARD_INT_SETTINGS: 2, FIFO_SETTINGS: 3, PEDOMETER_SETTINGS: 4, TAP_SETTINGS: 5, FREE_FALL_SETTINGS: 6, INT1_DRDY_XL_ENABLED: 1, INT1_DRDY_G_ENABLED: 2, INT2_DRDY_XL_ENABLED: 1, INT2_DRDY_G_ENABLED: 2, INT2_DRDY_TEMP_ENABLED: 4 },
  needs: ['Wire.h', 'SPI.h'],
};
