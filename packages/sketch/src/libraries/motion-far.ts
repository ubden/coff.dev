import { EXTRA, GAIN, roundOf, roundsOf } from '../devices/motion-far.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { pairOf, until } from './measure-link.ts';
import { Wide } from './motion-link.ts';
import type { TwoWire } from './wire.ts';

/** Microseconds between two looks whether a measurement is over. */
const LOOK = 1000;
/** Settings for short, middle and long distances: the two lengths of the flashes, where the light may come back, and for how long it looks at once. */
const KINDS = [
  [0x07, 0x05, 0x38, 0x14],
  [0x0b, 0x09, 0x78, 0x0f],
  [0x0f, 0x0d, 0xb8, 0x0a],
] as const;

class Far extends Wide {
  private results: number[] = [];
  private fast = 0;

  /** Whether it is the right chip. */
  known(m: Machine): number {
    if (this.two(m, 0x10f) === 0xeacc) {
      this.fast = this.two(m, 6);
      return 1;
    }
    // The older sister understands places of one byte and has her name there.
    if (!this.lost && this.sister(m, 0xc0) === 0xee) m.world.note('far sister', 'Modülün üstündeki çip VL53L0X, kütüphane ise VL53L1X arıyor. Adları benzer ama ikisi birbirinin kütüphanesiyle çalışmaz. VL53L0X kütüphanesini kullan.', 'The chip on the module is a VL53L0X, but the library looks for a VL53L1X. The names are alike, but neither works with the library of the other. Use a library for the VL53L0X.');
    return 0;
  }

  private rounds(m: Machine, at: 0x5e | 0x61): number {
    return roundOf(this.fast, this.byte(m, at + 2));
  }
  /** Shares the time for one measurement between its two halves. */
  pace(m: Machine, us: number): void {
    const half = (us - EXTRA) / 2;
    for (const at of [0x5e, 0x61] as const) {
      let left = Math.max(0, Math.round(half / this.rounds(m, at)) - 1);
      let doubled = 0;
      for (; left > 255; doubled++) left = Math.floor(left / 2);
      this.write(m, at, doubled, left);
    }
  }
  paced(m: Machine): number {
    return Math.round(2 * roundsOf(this.two(m, 0x5e)) * this.rounds(m, 0x5e) + EXTRA);
  }
  kind(m: Machine, number: number): void {
    const us = this.paced(m);
    const [first, second, back, look] = KINDS[number]!;
    this.write(m, 0x4b, look);
    this.write(m, 0x60, first);
    this.write(m, 0x63, second);
    this.write(m, 0x69, back);
    this.pace(m, us);
  }

  done(m: Machine): number {
    const news = this.byte(m, 0x30) & 0x10 ? 0 : 1;
    return Number((this.byte(m, 0x31) & 1) === news && !this.lost);
  }
  /** Waits for a result, for ever when `us` is 0. */
  wait(m: Machine, us: number): unknown {
    if (!(this.byte(m, 0x87) & 0xf0) && !this.done(m)) m.world.note('far idle', 'Program bir mesafe bekliyor ama sensör ölçmüyor. setup içinde ölçümü başlat: startContinuous(50).', 'The program waits for a distance, but the sensor is not measuring. Start it in setup: startContinuous(50).');
    return until(m, us || Infinity, LOOK, () => (this.done(m) ? 1 : undefined), 0);
  }
  fetch(m: Machine): void {
    this.results = this.read(m, 0x89, 17);
  }
  number(at: number): number {
    return pairOf(this.results, at - 0x89);
  }
  get state(): number {
    return (this.results[0] ?? 0) & 31;
  }
  /** Millimetres. */
  get far(): number {
    return Math.round(this.number(0x96) / GAIN);
  }
}

const FAR: NonNullable<Library['classes']> = {
  _MotionFar: {
    make: { '()': () => new Far(0x29) },
    methods: {
      'void over(TwoWire& wire)': (_m: Machine, d: Far, wire: Ref) => d.use(wire.at[wire.i] as TwoWire),
      'void by(TwoWire* wire)': (_m: Machine, d: Far, wire: Ref) => d.use(wire.at[wire.i] as TwoWire),
      // The library by Pololu leaves it to the program to start the wires.
      'void here(uint8_t address)': (_m: Machine, d: Far, address: number) => void Object.assign(d, { address, begun: true }),
      'bool begin(uint8_t address)': (m: Machine, d: Far, address: number) => Number(d.begin(m, address)),
      'bool known()': (m: Machine, d: Far) => d.known(m),
      'uint8_t answer()': (_m: Machine, d: Far) => d.answer,
      'uint8_t get(uint16_t at)': (m: Machine, d: Far, at: number) => d.byte(m, at),
      'uint16_t two(uint16_t at)': (m: Machine, d: Far, at: number) => d.two(m, at),
      'uint32_t four(uint16_t at)': (m: Machine, d: Far, at: number) => d.read(m, at, 4).reduce((sum, b) => sum * 256 + b, 0),
      'void put(uint16_t at, uint8_t value)': (m: Machine, d: Far, at: number, value: number) => void d.write(m, at, value),
      'void put2(uint16_t at, uint16_t value)': (m: Machine, d: Far, at: number, value: number) => void d.write(m, at, value >> 8, value & 255),
      'void put4(uint16_t at, uint32_t value)': (m: Machine, d: Far, at: number, value: number) => void d.write(m, at, value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255),
      'void kind(uint8_t number)': (m: Machine, d: Far, number: number) => d.kind(m, number),
      'void pace(uint32_t us)': (m: Machine, d: Far, us: number) => d.pace(m, us),
      'uint32_t paced()': (m: Machine, d: Far) => d.paced(m),
      'bool done()': (m: Machine, d: Far) => d.done(m),
      'bool wait(uint32_t us)': (m: Machine, d: Far, us: number) => d.wait(m, us),
      'void fetch()': (m: Machine, d: Far) => d.fetch(m),
      'uint8_t state()': (_m: Machine, d: Far) => d.state,
      'uint16_t number(uint8_t at)': (_m: Machine, d: Far, at: number) => d.number(at),
      'uint16_t far()': (_m: Machine, d: Far) => d.far,
    },
  },
};

/** VL53L1X.h by Pololu. */
export const POLOLU_VL53L1X: Library = {
  classes: FAR,
  code: `
class VL53L1X {
public:
  enum regAddr : uint16_t { SOFT_RESET = 0x0000, I2C_SLAVE__DEVICE_ADDRESS = 0x0001, GPIO_HV_MUX__CTRL = 0x0030, GPIO__TIO_HV_STATUS = 0x0031, SYSTEM__INTERRUPT_CLEAR = 0x0086, SYSTEM__MODE_START = 0x0087, RESULT__RANGE_STATUS = 0x0089, IDENTIFICATION__MODEL_ID = 0x010F };
  enum DistanceMode { Short, Medium, Long, Unknown };
  enum RangeStatus : uint8_t { RangeValid = 0, SigmaFail = 1, SignalFail = 2, RangeValidMinRangeClipped = 3, OutOfBoundsFail = 4, HardwareFail = 5, RangeValidNoWrapCheckFail = 6, WrapTargetFail = 7, XtalkSignalFail = 9, SynchronizationInt = 10, MinRangeFail = 13, None = 255 };
  struct RangingData { uint16_t range_mm; RangeStatus range_status; float peak_signal_count_rate_MCPS; float ambient_count_rate_MCPS; };
  RangingData ranging_data;
  uint8_t last_status;
  VL53L1X() { _address = 0x29; _patience = 0; _late = false; _mode = Unknown; last_status = 0; ranging_data.range_mm = 0; ranging_data.range_status = None; ranging_data.peak_signal_count_rate_MCPS = 0; ranging_data.ambient_count_rate_MCPS = 0; }
  void setBus(TwoWire *bus) { _way.by(bus); }
  void setAddress(uint8_t address) { writeReg(1, address & 0x7F); _address = address & 0x7F; _way.here(_address); }
  uint8_t getAddress() { return _address; }
  bool init(bool io_2v8 = true) {
    _way.here(_address);
    if (!_way.known()) { last_status = _way.answer(); return false; }
    writeReg(0, 0);
    delayMicroseconds(100);
    writeReg(0, 1);
    delay(2);
    _address = 0x29;
    _way.here(_address);
    setDistanceMode(Long);
    setMeasurementTimingBudget(50000);
    return true;
  }
  void writeReg(uint16_t reg, uint8_t value) { _way.put(reg, value); last_status = _way.answer(); }
  void writeReg16Bit(uint16_t reg, uint16_t value) { _way.put2(reg, value); last_status = _way.answer(); }
  void writeReg32Bit(uint16_t reg, uint32_t value) { _way.put4(reg, value); last_status = _way.answer(); }
  uint8_t readReg(uint16_t reg) { uint8_t v = _way.get(reg); last_status = _way.answer(); return v; }
  uint16_t readReg16Bit(uint16_t reg) { uint16_t v = _way.two(reg); last_status = _way.answer(); return v; }
  uint32_t readReg32Bit(uint16_t reg) { uint32_t v = _way.four(reg); last_status = _way.answer(); return v; }
  bool setDistanceMode(DistanceMode mode) { if (mode > Long) return false; _way.kind(mode); _mode = mode; return true; }
  DistanceMode getDistanceMode() { return _mode; }
  bool setMeasurementTimingBudget(uint32_t budget_us) { if (budget_us <= 4528 || budget_us > 1104528) return false; _way.pace(budget_us); return true; }
  uint32_t getMeasurementTimingBudget() { return _way.paced(); }
  void setROISize(uint8_t width, uint8_t height) { if (width > 16) width = 16; if (height > 16) height = 16; if (width > 10 || height > 10) writeReg(0x7F, 199); writeReg(0x80, (height - 1) << 4 | (width - 1)); }
  void getROISize(uint8_t *width, uint8_t *height) { uint8_t v = readReg(0x80); *width = (v & 15) + 1; *height = (v >> 4) + 1; }
  void setROICenter(uint8_t spadNumber) { writeReg(0x7F, spadNumber); }
  uint8_t getROICenter() { return readReg(0x7F); }
  void startContinuous(uint32_t period_ms) { writeReg32Bit(0x6C, period_ms * readReg16Bit(0xDE)); writeReg(0x86, 1); writeReg(0x87, 0x40); }
  void stopContinuous() { writeReg(0x87, 0x80); }
  bool dataReady() { return (readReg(0x31) & 1) == 0; }
  uint16_t read(bool blocking = true) {
    if (blocking && !_way.wait((uint32_t)_patience * 1000)) { _late = true; return 0; }
    _way.fetch();
    last_status = _way.answer();
    ranging_data.range_mm = _way.far();
    ranging_data.range_status = _status(_way.state());
    ranging_data.peak_signal_count_rate_MCPS = _way.number(0x98) / 128.0;
    ranging_data.ambient_count_rate_MCPS = _way.number(0x90) / 128.0;
    writeReg(0x86, 1);
    return ranging_data.range_mm;
  }
  uint16_t readRangeContinuousMillimeters(bool blocking = true) { return read(blocking); }
  uint16_t readSingle(bool blocking = true) { writeReg(0x86, 1); writeReg(0x87, 0x10); return blocking ? read(true) : 0; }
  uint16_t readRangeSingleMillimeters(bool blocking = true) { return readSingle(blocking); }
  static const char *rangeStatusToString(RangeStatus status) {
    switch (status) {
      case RangeValid: return "range valid";
      case SigmaFail: return "sigma fail";
      case SignalFail: return "signal fail";
      case RangeValidMinRangeClipped: return "range valid, min range clipped";
      case OutOfBoundsFail: return "out of bounds fail";
      case HardwareFail: return "hardware fail";
      case RangeValidNoWrapCheckFail: return "range valid, no wrap check fail";
      case WrapTargetFail: return "wrap target fail";
      case XtalkSignalFail: return "xtalk signal fail";
      case SynchronizationInt: return "synchronization int";
      case MinRangeFail: return "min range fail";
      case None: return "no update";
    }
    return "unknown status";
  }
  void setTimeout(uint16_t timeout) { _patience = timeout; }
  uint16_t getTimeout() { return _patience; }
  bool timeoutOccurred() { bool late = _late; _late = false; return late; }
private:
  _MotionFar _way;
  uint8_t _address;
  uint16_t _patience;
  bool _late;
  DistanceMode _mode;
  // The chip has numbers of its own for how a measurement went. The first one after a start cannot be compared with one before.
  RangeStatus _status(uint8_t state) {
    switch (state) {
      case 9: return _way.number(0x8A) & 255 ? RangeValid : RangeValidNoWrapCheckFail;
      case 4: return SignalFail;
      case 5: return OutOfBoundsFail;
      case 6: return SigmaFail;
      case 7: return WrapTargetFail;
      case 8: return RangeValidMinRangeClipped;
    }
    return None;
  }
};`,
  needs: ['Wire.h'],
};

/** What the two libraries on top of the small driver by ST do in the same way. */
const SHARED = `
private:
  _MotionFar _way;
  // Tells how the last measurement went: 0 is good.
  uint8_t _how() { switch (_way.get(0x89) & 31) { case 9: return 0; case 6: return 1; case 4: return 2; case 8: return 3; case 5: return 4; case 7: return 7; } return 255; }
  bool _start(uint8_t address) {
    if (!_way.begin(0x29)) {
      // It may have its new address from before.
      if (address == 0x29 || !_way.begin(address)) return false;
    }
    if (!_way.known()) return false;
    _way.put(1, address);
    _way.begin(address);
    // 0 is the usual time without news, 1 is news.
    _way.put(0x30, 0x01);
    _way.kind(2);
    _way.pace(100000);
    _way.put4(0x6C, 3977);
    _way.put(0x87, 0x40);
    if (!_way.wait(1000000)) return false;
    _way.put(0x86, 1);
    _way.put(0x87, 0);
    return true;
  }
  bool _pace(uint16_t ms) {
    if (ms != 20 && ms != 33 && ms != 50 && ms != 100 && ms != 200 && ms != 500 && !(ms == 15 && _way.get(0x4B) == 0x14)) return false;
    _way.pace((uint32_t)ms * 1000);
    return true;
  }
  void _borders(uint16_t low, uint16_t high, uint8_t window, uint8_t nothing) { _way.put(0x46, (_way.get(0x46) & 0x47) | (window & 7) | (nothing ? 0x40 : 0)); _way.put2(0x72, high); _way.put2(0x74, low); }
  void _field(uint8_t x, uint8_t y, uint8_t center) { if (x > 16) x = 16; if (y > 16) y = 16; if (x > 10 || y > 10) center = 199; _way.put(0x7F, center); _way.put(0x80, (y - 1) << 4 | (x - 1)); }
  uint16_t _distance() { _way.fetch(); return _way.far(); }`;

export const ADAFRUIT_VL53L1X: Library = {
  classes: FAR,
  code: `
typedef int8_t VL53L1X_ERROR;
class Adafruit_VL53L1X {
public:
  VL53L1X_ERROR vl_status;
  Adafruit_VL53L1X(uint8_t shutdown_pin = -1, uint8_t irq_pin = -1) { _sleep = shutdown_pin; vl_status = 0; }
  bool begin(uint8_t i2c_addr = 0x29) { return _ready(i2c_addr); }
  bool begin(uint8_t i2c_addr, TwoWire *theWire, bool debug = false) { _way.by(theWire); return _ready(i2c_addr); }
  uint16_t sensorID() { return _way.two(0x10F); }
  bool startRanging() { _way.put(0x87, 0x40); return _good(); }
  bool stopRanging() { _way.put(0x87, 0); return _good(); }
  bool setTimingBudget(uint16_t ms) { vl_status = !_pace(ms); return vl_status == 0; }
  uint16_t getTimingBudget() { return (_way.paced() + 500) / 1000; }
  bool dataReady() { return _way.done(); }
  int16_t distance() { if (_how() != 0) return -1; uint16_t v = _distance(); return _good() ? v : -1; }
  bool clearInterrupt() { _way.put(0x86, 1); return _good(); }
  bool setIntPolarity(bool polarity) { return VL53L1X_SetInterruptPolarity(polarity) == 0; }
  bool getIntPolarity() { return !(_way.get(0x30) & 0x10); }
  VL53L1X_ERROR VL53L1X_SetInterruptPolarity(uint8_t polarity) { _way.put(0x30, (_way.get(0x30) & 0xEF) | (polarity & 1 ? 0 : 0x10)); return !_good(); }
  VL53L1X_ERROR VL53L1X_StartRanging() { return !startRanging(); }
  VL53L1X_ERROR VL53L1X_StopRanging() { return !stopRanging(); }
  VL53L1X_ERROR VL53L1X_ClearInterrupt() { return !clearInterrupt(); }
  VL53L1X_ERROR VL53L1X_CheckForDataReady(uint8_t *isDataReady) { *isDataReady = _way.done(); return !_good(); }
  VL53L1X_ERROR VL53L1X_GetDistance(uint16_t *distance) { *distance = _distance(); return !_good(); }
  VL53L1X_ERROR VL53L1X_GetRangeStatus(uint8_t *rangeStatus) { *rangeStatus = _how(); return !_good(); }
  VL53L1X_ERROR VL53L1X_SetTimingBudgetInMs(uint16_t ms) { return !_pace(ms); }
  VL53L1X_ERROR VL53L1X_GetTimingBudgetInMs(uint16_t *ms) { *ms = getTimingBudget(); return !_good(); }
  VL53L1X_ERROR VL53L1X_SetDistanceMode(uint16_t mode) { if (mode == 1) _way.kind(0); if (mode == 2) _way.kind(2); return !_good(); }
  VL53L1X_ERROR VL53L1X_GetDistanceMode(uint16_t *mode) { *mode = _way.get(0x4B) == 0x14 ? 1 : 2; return !_good(); }
  VL53L1X_ERROR VL53L1X_SetInterMeasurementInMs(uint16_t ms) { _way.put4(0x6C, _way.two(0xDE) * (uint32_t)ms); return !_good(); }
  VL53L1X_ERROR VL53L1X_SetDistanceThreshold(uint16_t low, uint16_t high, uint8_t window, uint8_t nothing) { _borders(low, high, window, nothing); return !_good(); }
  VL53L1X_ERROR VL53L1X_SetROI(uint16_t x, uint16_t y) { _field(x, y, 199); return !_good(); }${SHARED}
  int8_t _sleep;
  bool _good() { vl_status = _way.answer() ? -13 : 0; return vl_status == 0; }
  bool _ready(uint8_t address) {
    if (_sleep >= 0) { pinMode(_sleep, OUTPUT); digitalWrite(_sleep, LOW); delay(5); digitalWrite(_sleep, HIGH); }
    delay(5);
    if (_start(address)) return _good();
    vl_status = -13;
    return false;
  }
};`,
  constants: { VL53L1X_I2C_ADDR: 0x29 },
  needs: ['Wire.h'],
};

/** SparkFun_VL53L1X.h. A window in front of the sensor changes nothing here, so its correction stays at 0. */
export const SPARKFUN_VL53L1X: Library = {
  classes: FAR,
  code: `
struct DetectionConfig { uint16_t distanceMode = 1; uint16_t windowMode = 3; uint8_t IntOnNoTarget = 1; uint16_t thresholdHigh = 0; uint16_t thresholdLow = 0; };
class SFEVL53L1X {
public:
  SFEVL53L1X() { _sleep = -1; _address = 0x29; }
  SFEVL53L1X(TwoWire &i2cPort, int shutdownPin = -1, int interruptPin = -1) { _way.over(i2cPort); _sleep = shutdownPin; _address = 0x29; if (_sleep >= 0) pinMode(_sleep, OUTPUT); if (interruptPin >= 0) pinMode(interruptPin, INPUT); }
  // In this library 0 is good news.
  bool begin() { return !_start(_address); }
  bool begin(TwoWire &i2cPort) { _way.over(i2cPort); return begin(); }
  bool init() { return begin(); }
  bool checkID() { return getSensorID() == 0xEACC; }
  void sensorOn() { if (_sleep >= 0) digitalWrite(_sleep, HIGH); delay(10); }
  void sensorOff() { if (_sleep >= 0) digitalWrite(_sleep, LOW); delay(10); }
  void setI2CAddress(uint8_t addr) { _way.put(1, addr >> 1); _address = addr >> 1; _way.here(_address); }
  int getI2CAddress() { return _address << 1; }
  void clearInterrupt() { _way.put(0x86, 1); }
  void setInterruptPolarityHigh() { _way.put(0x30, _way.get(0x30) & 0xEF); }
  void setInterruptPolarityLow() { _way.put(0x30, _way.get(0x30) | 0x10); }
  uint8_t getInterruptPolarity() { return !(_way.get(0x30) & 0x10); }
  void startRanging() { _way.put(0x87, 0x40); }
  void startOneshotRanging() { _way.put(0x87, 0x10); }
  void stopRanging() { _way.put(0x87, 0); }
  bool checkForDataReady() { return _way.done(); }
  void setTimingBudgetInMs(uint16_t timingBudget) { _pace(timingBudget); }
  uint16_t getTimingBudgetInMs() { return (_way.paced() + 500) / 1000; }
  void setDistanceModeLong() { _way.kind(2); }
  void setDistanceModeShort() { _way.kind(0); }
  uint8_t getDistanceMode() { return _way.get(0x4B) == 0x14 ? 1 : 2; }
  void setIntermeasurementPeriod(uint16_t ms) { _way.put4(0x6C, _way.two(0xDE) * (uint32_t)ms); }
  uint16_t getIntermeasurementPeriod() { return _way.four(0x6C) / _way.two(0xDE); }
  bool checkBootState() { return _way.get(0xE5) & 1; }
  uint16_t getSensorID() { return _way.two(0x10F); }
  uint16_t getDistance() { return _distance(); }
  uint8_t getRangeStatus() { return _how(); }
  void setDistanceThreshold(uint16_t lowThresh, uint16_t hiThresh, uint8_t window) { _borders(lowThresh, hiThresh, window, 1); }
  uint16_t getDistanceThresholdWindow() { return _way.get(0x46) & 7; }
  uint16_t getDistanceThresholdLow() { return _way.two(0x74); }
  uint16_t getDistanceThresholdHigh() { return _way.two(0x72); }
  void setROI(uint8_t x, uint8_t y, uint8_t opticalCenter) { _field(x, y, opticalCenter); }
  uint16_t getROIX() { return (_way.get(0x80) & 15) + 1; }
  uint16_t getROIY() { return (_way.get(0x80) >> 4) + 1; }
  // How much of its own light comes back, and how much other light is there: in thousands of flashes a second.
  uint16_t getSignalRate() { return _way.two(0x98) * 8; }
  uint16_t getAmbientRate() { return _way.two(0x90) * 8; }
  uint16_t getSpadNb() { return _way.two(0x8C) >> 8; }
  uint16_t getSignalPerSpad() { return _each(0x98); }
  uint16_t getAmbientPerSpad() { return _each(0x90); }
  void setOffset(int16_t offset) { _way.put2(0x1E, offset * 4); _way.put2(0x20, 0); _way.put2(0x22, 0); }
  int16_t getOffset() { uint16_t v = _way.two(0x1E) << 3; return v >> 5; }
  void setXTalk(uint16_t xTalk) { _way.put2(0x16, ((uint32_t)xTalk << 9) / 1000); }
  uint16_t getXTalk() { return ((uint32_t)_way.two(0x16) * 1000) >> 9; }
  void setSignalThreshold(uint16_t signalThreshold) { _way.put2(0x66, signalThreshold >> 3); }
  uint16_t getSignalThreshold() { return _way.two(0x66) << 3; }
  void setSigmaThreshold(uint16_t sigmaThreshold) { if (sigmaThreshold < 0x4000) _way.put2(0x64, sigmaThreshold << 2); }
  uint16_t getSigmaThreshold() { return _way.two(0x64) >> 2; }
  void startTemperatureUpdate() { _mean(1); }
  // The thing in front of it has to stand at exactly this distance.
  void calibrateOffset(uint16_t targetDistanceInMm) { setOffset(0); setXTalk(0); setOffset((int16_t)targetDistanceInMm - _mean(50)); }
  void calibrateXTalk(uint16_t targetDistanceInMm) { setXTalk(0); _mean(50); }
  bool setThresholdConfig(DetectionConfig *config) {
    if (config->distanceMode == 1) _way.kind(0);
    if (config->distanceMode == 2) _way.kind(2);
    _borders(config->thresholdLow, config->thresholdHigh, config->windowMode, config->IntOnNoTarget);
    return !_way.answer();
  }
  bool getThresholdConfig(DetectionConfig *config) {
    config->distanceMode = getDistanceMode();
    config->windowMode = getDistanceThresholdWindow();
    config->IntOnNoTarget = 1;
    config->thresholdLow = getDistanceThresholdLow();
    config->thresholdHigh = getDistanceThresholdHigh();
    return !_way.answer();
  }${SHARED}
  uint16_t _each(uint8_t at) { uint16_t count = _way.two(0x8C); return count ? 2000.0 * _way.two(at) / count : 0; }
  int16_t _mean(uint8_t times) {
    int32_t sum = 0;
    startRanging();
    for (uint8_t i = 0; i < times; i++) { if (!_way.wait(2000000)) break; sum += _distance(); clearInterrupt(); }
    stopRanging();
    return sum / times;
  }
  int _sleep;
  uint8_t _address;
};`,
  constants: { DISTANCE_SHORT: 1, DISTANCE_LONG: 2, WINDOW_BELOW: 0, WINDOW_ABOVE: 1, WINDOW_OUT: 2, WINDOW_IN: 3 },
  needs: ['Wire.h'],
};
