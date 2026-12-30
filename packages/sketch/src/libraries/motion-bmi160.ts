import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { until } from './measure-link.ts';
import { Way } from './motion-link.ts';
import { SPI_OBJECT } from './spi.ts';

class Bmi extends Way {
  /** Whether somebody answers and is a BMI160. */
  known(m: Machine): number {
    if (this.byte(m, 0) === 0xd1) return 1;
    if (!this.lost) this.stranger(m, 'BMI160');
    return 0;
  }
}

const way = (name: string, first: string): NonNullable<Library['classes']> => ({
  [name]: {
    make: { '()': () => new Bmi(0x68, { first }) },
    methods: {
      'bool wire(uint8_t address)': (m: Machine, d: Bmi, address: number) => ((d.four = undefined), d.begin(m, address)),
      'bool spi(int select)': (m: Machine, d: Bmi, select: number) => ((d.four = { spi: SPI_OBJECT, select }), d.begin(m, 0)),
      'bool known()': (m: Machine, d: Bmi) => d.known(m),
      'bool lost()': (_m: Machine, d: Bmi) => d.lost,
      'uint8_t get(uint8_t at)': (m: Machine, d: Bmi, at: number) => d.byte(m, at),
      'void put(uint8_t at, uint8_t value)': (m: Machine, d: Bmi, at: number, value: number) => void d.write(m, at, value),
      'void set(uint8_t at, uint8_t mask, uint8_t bits)': (m: Machine, d: Bmi, at: number, mask: number, bits: number) => void d.change(m, at, mask, bits),
      'void two(uint8_t at, int16_t* to, int count)': (m: Machine, d: Bmi, at: number, to: { at: unknown[]; i: number }, count: number) => {
        const bytes = d.read(m, at, 2 * count);
        for (let i = 0; i < count; i++) to.at[to.i + i] = ((bytes[2 * i]! | (bytes[2 * i + 1]! << 8)) << 16) >> 16;
      },
      'bool wait(uint8_t at, uint8_t mask, uint8_t bits)': (m: Machine, d: Bmi, at: number, mask: number, bits: number) => until(m, Infinity, 1000, () => ((d.byte(m, at) & mask) === bits ? 1 : undefined), 0),
    },
  },
});

/** DFRobot_BMI160.h. The library waits long between two messages. SPI and the settings behind its structures are left out, as the library itself has no functions for them. */
export const DFROBOT_BMI160: Library = {
  constants: { BMI160_OK: 0, BMI160_E_NULL_PTR: -1, BMI160_E_COM_FAIL: -2, BMI160_E_DEV_NOT_FOUND: -3, BMI160_I2C_ADDR: 0x68 },
  classes: way('_MotionBmiD', 'I2cInit'),
  code: `
class DFRobot_BMI160 {
public:
  uint8_t onlyAccel = 1;
  uint8_t onlyGyro = 2;
  uint8_t bothAccelGyro = 3;
  uint8_t stepNormalPowerMode = 0;
  uint8_t stepLowPowerMode = 1;
  DFRobot_BMI160() { _on = false; }
  int8_t I2cInit(int8_t i2c_addr = 0x68) {
    _on = true;
    _way.wire(i2c_addr);
    delay(12);
    if (!_way.known()) return -3;
    softReset();
    _put(0x40, 0x2C); _put(0x41, 3); _put(0x42, 0x2D); _put(0x43, 0);
    _put(0x7E, 0x11); delay(5);
    _put(0x7E, 0x15); delay(81);
    return 0;
  }
  int8_t softReset() {
    // Programs call this before I2cInit too. Nothing can arrive then.
    if (_on) _put(0x7E, 0xB6);
    delay(15);
    return 0;
  }
  int8_t getSensorData(uint8_t type, int16_t *data) {
    if (type == 1) return getAccelData(data);
    if (type == 2) return getGyroData(data);
    if (type == 3) return getAccelGyroData(data);
    return -5;
  }
  int8_t getAccelData(int16_t *data) { return _look(0x12, data, 3); }
  int8_t getGyroData(int16_t *data) { return _look(0x0C, data, 3); }
  int8_t getAccelGyroData(int16_t *data) { return _look(0x0C, data, 6); }
  int8_t getAccelData(int16_t *data, uint32_t *timestamp) { *timestamp = _time(); return getAccelData(data); }
  int8_t getGyroData(int16_t *data, uint32_t *timestamp) { *timestamp = _time(); return getGyroData(data); }
  int8_t getAccelGyroData(int16_t *data, uint32_t *timestamp) { timestamp[0] = timestamp[1] = _time(); return getAccelGyroData(data); }
  int8_t setInt(int intNum) {
    if (intNum != 1 && intNum != 2) return -1;
    _way.set(0x52, 8, 8);
    _way.set(0x53, intNum == 1 ? 0x0F : 0xF0, intNum == 1 ? 0x0B : 0xB0);
    _way.set(intNum == 1 ? 0x55 : 0x57, 1, 1);
    return 0;
  }
  int8_t setStepCounter() { _way.set(0x7B, 8, 8); return 0; }
  int8_t readStepCounter(uint16_t *stepVal) { int16_t n[1]; _look(0x78, n, 1); *stepVal = n[0]; return 0; }
  int8_t setStepPowerMode(uint8_t model) {
    bool low = model == stepLowPowerMode;
    _put(0x40, low ? 0xA7 : 0x2C); _put(0x42, low ? 0x27 : 0x2D);
    _put(0x7E, low ? 0x12 : 0x11); delay(5);
    _put(0x7E, low ? 0x14 : 0x15); if (!low) delay(81);
    return 0;
  }
private:
  void _put(uint8_t at, uint8_t value) { _way.put(at, value); delay(2); }
  int8_t _look(uint8_t at, int16_t *data, int count) { delay(11 + 2 * count); _way.two(at, data, count); return 0; }
  uint32_t _time() { return _way.get(0x18) | ((uint32_t)_way.get(0x19) << 8) | ((uint32_t)_way.get(0x1A) << 16); }
  _MotionBmiD _way;
  bool _on;
};
`,
  needs: ['Wire.h', 'SPI.h'],
};

const FEATURES = 'FREEFALL SHOCK MOTION ZERO_MOTION STEP TAP TAP_SHOCK TAP_QUIET DOUBLE_TAP FIFO_FULL DATA_READY'.split(' ');

/** BMI160Gen.h: the functions of the Arduino 101 for this chip. */
export const BMI160_GEN: Library = {
  constants: { ...Object.fromEntries(FEATURES.map((name, i) => [`CURIE_IMU_${name}`, i])), X_AXIS: 0, Y_AXIS: 1, Z_AXIS: 2, POSITIVE: 0, NEGATIVE: 1 },
  classes: way('_MotionBmiG', 'begin'),
  code: `
// The class has a function of the same name, so these two stand outside.
void _bmiHook(int pin, void (*callback)(void)) { attachInterrupt(digitalPinToInterrupt(pin), callback, FALLING); }
void _bmiUnhook(int pin) { detachInterrupt(digitalPinToInterrupt(pin)); }
class BMI160GenClass {
public:
  typedef enum { INVALID_MODE = -1, I2C_MODE = 1, SPI_MODE = 2 } Mode;
  bool begin(const int spi_cs_pin = 10, const int intr_pin = 2) { return begin(SPI_MODE, spi_cs_pin, intr_pin); }
  bool begin(Mode mode, const int arg1 = 0x68, const int arg2 = 2) {
    _pin = arg2;
    if (mode == SPI_MODE) _way.spi(arg1);
    else if (mode != I2C_MODE) return false;
    else if (!_way.wire(arg1)) Serial.println("BMI160GenClass::i2c_init(): I2C failed.");
    // The first reading only tells the chip which wires are used.
    _way.get(0x7F);
    _way.put(0x7E, 0xB6); delay(1);
    _way.get(0x7F); delay(1);
    if (!_way.known() && mode == I2C_MODE) while (_way.lost()) { Serial.println("Wire.endTransmission() failed."); _way.get(3); delay(1); }
    // It waits for ever when another chip answers, or none.
    _way.put(0x7E, 0x11); delay(1);
    while (((_way.get(0x03) >> 4) & 3) != 1) delay(1);
    _way.put(0x7E, 0x15); delay(1);
    while (((_way.get(0x03) >> 2) & 3) != 1) delay(1);
    _way.put(0x43, 3); _way.put(0x41, 3);
    _way.put(0x55, 0xFF); _way.put(0x56, 0xF0); _way.put(0x57, 0);
    return getDeviceID() == 0xD1;
  }
  uint8_t getDeviceID() { return _way.get(0); }
  bool testConnection() { return getDeviceID() == 0xD1; }

  int getGyroRate() { return 25 << ((_way.get(0x42) & 15) - 6); }
  void setGyroRate(int rate) { uint8_t code = 6; while (code < 13 && rate > (25 << (code - 6))) code++; _way.set(0x42, 15, code); }
  float getAccelerometerRate() { return 12.5 * (1 << ((_way.get(0x40) & 15) - 5)); }
  void setAccelerometerRate(float rate) { uint8_t code = 5; while (code < 12 && rate > 12.5 * (1 << (code - 5))) code++; _way.set(0x40, 15, code); }
  int getGyroRange() { return 2000 >> (_way.get(0x43) & 7); }
  void setGyroRange(int range) { _way.set(0x43, 7, range >= 2000 ? 0 : range >= 1000 ? 1 : range >= 500 ? 2 : range >= 250 ? 3 : 4); }
  int getAccelerometerRange() { uint8_t code = _way.get(0x41) & 15; return code == 12 ? 16 : code == 8 ? 8 : code == 5 ? 4 : 2; }
  void setAccelerometerRange(int range) { _way.set(0x41, 15, range <= 2 ? 3 : range <= 4 ? 5 : range <= 8 ? 8 : 12); }

  void autoCalibrateGyroOffset() { _zero(0x40); setGyroOffsetEnabled(true); }
  void autoCalibrateAccelerometerOffset(int axis, int target) {
    if (axis < 0 || axis > 2 || target < -1 || target > 1) return;
    _zero((target == 1 ? 1 : target == -1 ? 2 : 3) << (4 - 2 * axis));
    setAccelOffsetEnabled(true);
  }
  void noGyroOffset() { setGyroOffsetEnabled(false); }
  void noAccelerometerOffset() { setAccelOffsetEnabled(false); }
  bool gyroOffsetEnabled() { return _way.get(0x77) >> 7; }
  bool accelerometerOffsetEnabled() { return (_way.get(0x77) >> 6) & 1; }
  void setGyroOffsetEnabled(bool on) { _way.set(0x77, 0x80, on ? 0x80 : 0); }
  void setAccelOffsetEnabled(bool on) { _way.set(0x77, 0x40, on ? 0x40 : 0); }
  float getAccelerometerOffset(int axis) { if (axis < 0 || axis > 2) return -1; return (int8_t)_way.get(0x71 + axis) * 3.9; }
  void setAccelerometerOffset(int axis, float offset) { if (axis < 0 || axis > 2) return; int n = offset / 3.9; _way.put(0x71 + axis, (uint8_t)constrain(n, -128, 127)); }
  float getGyroOffset(int axis) {
    if (axis < 0 || axis > 2) return -1;
    int n = _way.get(0x74 + axis) | (((_way.get(0x77) >> (2 * axis)) & 3) << 8);
    return (n > 511 ? n - 1024 : n) * 0.061;
  }
  void setGyroOffset(int axis, float offset) {
    if (axis < 0 || axis > 2) return;
    int n = offset / 0.061;
    n = constrain(n, -512, 511);
    _way.put(0x74 + axis, n & 255);
    _way.set(0x77, 3 << (2 * axis), ((n >> 8) & 3) << (2 * axis));
  }

  void readMotionSensor(int &ax, int &ay, int &az, int &gx, int &gy, int &gz) { int16_t v[6]; _way.two(0x0C, v, 6); gx = v[0]; gy = v[1]; gz = v[2]; ax = v[3]; ay = v[4]; az = v[5]; }
  void readAccelerometer(int &x, int &y, int &z) { int16_t v[3]; _way.two(0x12, v, 3); x = v[0]; y = v[1]; z = v[2]; }
  void readGyro(int &x, int &y, int &z) { int16_t v[3]; _way.two(0x0C, v, 3); x = v[0]; y = v[1]; z = v[2]; }
  int readAccelerometer(int axis) { return axis < 0 || axis > 2 ? 0 : _one(0x12 + 2 * axis); }
  int readGyro(int axis) { return axis < 0 || axis > 2 ? 0 : _one(0x0C + 2 * axis); }
  int readTemperature() { return _one(0x20); }
  int16_t getTemperature() { return _one(0x20); }
  void getMotion6(int16_t *ax, int16_t *ay, int16_t *az, int16_t *gx, int16_t *gy, int16_t *gz) { int16_t v[6]; _way.two(0x0C, v, 6); *gx = v[0]; *gy = v[1]; *gz = v[2]; *ax = v[3]; *ay = v[4]; *az = v[5]; }
  void getAcceleration(int16_t *x, int16_t *y, int16_t *z) { int16_t v[3]; _way.two(0x12, v, 3); *x = v[0]; *y = v[1]; *z = v[2]; }
  void getRotation(int16_t *x, int16_t *y, int16_t *z) { int16_t v[3]; _way.two(0x0C, v, 3); *x = v[0]; *y = v[1]; *z = v[2]; }

  float getDetectionThreshold(int feature) { float step = _step(feature); return step ? (_way.get(_edge(feature)) + 0.5) * step : -1; }
  void setDetectionThreshold(int feature, float threshold) {
    float step = _step(feature);
    if (!step) return;
    int n = threshold / step - 0.5;
    _way.put(_edge(feature), constrain(n, 0, feature == CURIE_IMU_TAP || feature == CURIE_IMU_DOUBLE_TAP ? 31 : 255));
  }
  void setDetectionDuration(int feature, float value) {
    int n = 0;
    if (feature == CURIE_IMU_SHOCK) { n = value / 2.5 - 1; _way.put(0x5D, constrain(n, 0, 255)); }
    else if (feature == CURIE_IMU_MOTION) { n = value * getAccelerometerRate(); _way.set(0x5F, 3, constrain(n, 1, 4) - 1); }
    else if (feature == CURIE_IMU_TAP_SHOCK) _way.set(0x63, 0x40, value > 50 ? 0x40 : 0);
    else if (feature == CURIE_IMU_TAP_QUIET) _way.set(0x63, 0x80, value > 20 ? 0 : 0x80);
    else if (feature == CURIE_IMU_DOUBLE_TAP) _way.set(0x63, 7, value <= 50 ? 0 : value <= 100 ? 1 : value <= 150 ? 2 : value <= 200 ? 3 : value <= 250 ? 4 : value <= 375 ? 5 : value <= 500 ? 6 : 7);
  }

  void interrupts(int feature) { _allow(feature, true); }
  void noInterrupts(int feature) { _allow(feature, false); }
  bool interruptsEnabled(int feature) { return (_way.get(_place(feature)) & _bits(feature)) != 0; }
  bool getInterruptStatus(int feature) {
    switch (feature) {
      case CURIE_IMU_TAP: return (_way.get(0x1C) >> 5) & 1;
      case CURIE_IMU_DOUBLE_TAP: return (_way.get(0x1C) >> 4) & 1;
      case CURIE_IMU_MOTION: return (_way.get(0x1C) >> 2) & 1;
      case CURIE_IMU_STEP: return _way.get(0x1C) & 1;
      case CURIE_IMU_ZERO_MOTION: return _way.get(0x1D) >> 7;
      case CURIE_IMU_FIFO_FULL: return (_way.get(0x1D) >> 5) & 1;
      case CURIE_IMU_DATA_READY: return (_way.get(0x1D) >> 4) & 1;
      case CURIE_IMU_FREEFALL: return (_way.get(0x1D) >> 3) & 1;
      case CURIE_IMU_SHOCK: return (_way.get(0x1D) >> 2) & 1;
    }
    return false;
  }
  bool tapDetected(int axis, int direction) { return _found(0x1E, 4, axis, direction); }
  bool motionDetected(int axis, int direction) { return _found(0x1E, 0, axis, direction); }
  bool shockDetected(int axis, int direction) { return _found(0x1F, 0, axis, direction); }
  void setIntTapEnabled(bool on) { _allow(CURIE_IMU_TAP, on); }
  void setIntDoubleTapEnabled(bool on) { _allow(CURIE_IMU_DOUBLE_TAP, on); }
  void setIntMotionEnabled(bool on) { _allow(CURIE_IMU_MOTION, on); }
  void setIntShockEnabled(bool on) { _allow(CURIE_IMU_SHOCK, on); }
  void setIntDataReadyEnabled(bool on) { _allow(CURIE_IMU_DATA_READY, on); }

  void attachInterrupt(void (*callback)(void)) {
    // Goes to 0 for 10 thousandths of a second.
    _way.set(0x54, 15, 6);
    _way.set(0x53, 15, 8);
    if (_pin >= 0) _bmiHook(_pin, callback);
  }
  void detachInterrupt() { _way.set(0x53, 8, 0); if (_pin >= 0) _bmiUnhook(_pin); }

  int getStepCount() { return _one(0x78); }
  void resetStepCount() { _way.put(0x7E, 0xB2); }
  void setStepCountEnabled(bool on) { _way.set(0x7B, 8, on ? 8 : 0); }
private:
  int _one(uint8_t at) { int16_t v[1]; _way.two(at, v, 1); return v[0]; }
  void _zero(uint8_t how) { _way.put(0x69, how); _way.put(0x7E, 3); _way.wait(0x1B, 8, 8); }
  bool _tap(int f) { return f == CURIE_IMU_TAP || f == CURIE_IMU_DOUBLE_TAP; }
  uint8_t _edge(int f) { return f == CURIE_IMU_SHOCK ? 0x5E : f == CURIE_IMU_MOTION ? 0x60 : 0x64; }
  float _step(int f) { float g = getAccelerometerRange() / 2; return f == CURIE_IMU_SHOCK ? 7.81 * g : f == CURIE_IMU_MOTION ? 3.91 * g : _tap(f) ? 62.5 * g : 0; }
  uint8_t _place(int f) { return _tap(f) || f == CURIE_IMU_MOTION ? 0x50 : f == CURIE_IMU_STEP || f == CURIE_IMU_ZERO_MOTION ? 0x52 : 0x51; }
  uint8_t _bits(int f) {
    switch (f) {
      case CURIE_IMU_TAP: case CURIE_IMU_FIFO_FULL: return 0x20;
      case CURIE_IMU_DOUBLE_TAP: case CURIE_IMU_DATA_READY: return 0x10;
      case CURIE_IMU_STEP: case CURIE_IMU_FREEFALL: return 8;
      case CURIE_IMU_MOTION: case CURIE_IMU_SHOCK: case CURIE_IMU_ZERO_MOTION: return 7;
    }
    return 0;
  }
  void _allow(int f, bool on) { uint8_t bits = _bits(f); if (bits) _way.set(_place(f), bits, on ? bits : 0); }
  bool _found(uint8_t at, uint8_t shift, int axis, int direction) { uint8_t v = _way.get(at) >> shift; return ((v >> axis) & 1) && ((v >> 3) & 1) == (direction == NEGATIVE); }
  _MotionBmiG _way;
  int _pin;
};
BMI160GenClass BMI160;
`,
  needs: ['Wire.h', 'SPI.h'],
};
