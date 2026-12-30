import type { Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { until } from './measure-link.ts';
import { Wide } from './motion-link.ts';
import type { TwoWire } from './wire.ts';

/** Microseconds between two looks whether a measurement is over. */
const LOOK = 500;

class Near extends Wide {
  /** Whether it is the right chip. */
  known(m: Machine): number {
    if (this.byte(m, 0) === 0xb4) return 1;
    if (this.lost) return 0;
    // Its sisters have the same address: the VL53L0X with places of one byte, the VL53L1X with its name at 0x10F.
    const sister = this.two(m, 0x10f) === 0xeacc ? 'VL53L1X' : this.sister(m, 0xc0) === 0xee ? 'VL53L0X' : undefined;
    if (sister) m.world.note('near sister', `I2C cevabı geldi ama modülün üstündeki çip VL6180X değil, ${sister}. Adresleri aynıdır, kütüphaneleri başkadır.`, `Something answered over I2C, but the chip on the module is not a VL6180X; it is a ${sister}. They share the address, but each needs its own library.`);
    return 0;
  }
  /** Waits until some bits of a place have a value, for ever when `us` is 0. */
  wait(m: Machine, at: number, mask: number, value: number, us: number): unknown {
    const look = (): number | undefined => ((this.byte(m, at) & mask) === value ? 1 : undefined);
    if (!this.begun || this.lost) return 0;
    return until(m, us || Infinity, LOOK, look, 0);
  }
}

const near = (name: string, first: string): NonNullable<Library['classes']> => ({
  [name]: {
    make: { '()': () => new Near(0x29, first) },
    methods: {
      'void by(TwoWire* wire)': (_m: Machine, d: Near, wire: Ref) => d.use(wire.at[wire.i] as TwoWire),
      'bool begin(uint8_t address)': (m: Machine, d: Near, address: number) => d.begin(m, address),
      'void to(uint8_t address)': (_m: Machine, d: Near, address: number) => void (d.address = address),
      'uint8_t where()': (_m: Machine, d: Near) => d.address,
      'bool known()': (m: Machine, d: Near) => d.known(m),
      'uint8_t get(uint16_t at)': (m: Machine, d: Near, at: number) => d.byte(m, at),
      'uint16_t two(uint16_t at)': (m: Machine, d: Near, at: number) => d.two(m, at),
      'uint8_t put(uint16_t at, uint8_t value)': (m: Machine, d: Near, at: number, value: number) => d.write(m, at, value),
      'uint8_t put2(uint16_t at, uint16_t value)': (m: Machine, d: Near, at: number, value: number) => d.write(m, at, value >> 8, value & 255),
      'bool wait(uint16_t at, uint8_t mask, uint8_t value, uint32_t us)': (m: Machine, d: Near, at: number, mask: number, value: number, us: number) => d.wait(m, at, mask, value, us),
      'uint8_t answer()': (_m: Machine, d: Near) => d.answer,
    },
  },
});

/** What the libraries write after a fresh start and what the chip here cares about: 48 looks for the average, a message for every result. */
const FRESH = `_way.put2(0x096, 253); _way.put(0x10A, 0x30); _way.put(0x03F, 0x46); _way.put(0x031, 0xFF); _way.put2(0x040, 0x63); _way.put(0x02E, 1); _way.put(0x01B, 9); _way.put(0x03E, 0x31); _way.put(0x014, 0x24);`;
const ERRORS = { NONE: 0, SYSERR_1: 1, ECEFAIL: 6, NOCONVERGE: 7, RANGEIGNORE: 8, SNR: 11, RAWUFLOW: 12, RAWOFLOW: 13, RANGEUFLOW: 14, RANGEOFLOW: 15 };
const errors = Object.fromEntries(Object.entries(ERRORS).map(([name, value]) => [`VL6180X_ERROR_${name}`, value]));

/** Adafruit_VL6180X.h. */
export const ADAFRUIT_VL6180X: Library = {
  constants: {
    ...errors, VL6180X_ERROR_SYSERR_5: 5, VL6180X_DEFAULT_I2C_ADDR: 0x29,
    VL6180X_ALS_GAIN_20: 0, VL6180X_ALS_GAIN_10: 1, VL6180X_ALS_GAIN_5: 2, VL6180X_ALS_GAIN_2_5: 3, VL6180X_ALS_GAIN_1_67: 4, VL6180X_ALS_GAIN_1_25: 5, VL6180X_ALS_GAIN_1: 6, VL6180X_ALS_GAIN_40: 7,
  },
  classes: near('_MotionNear', 'begin'),
  code: `
class Adafruit_VL6180X {
public:
  Adafruit_VL6180X(uint8_t i2caddr = 0x29) { _way.to(i2caddr); }
  bool begin() {
    if (!_way.begin(_way.where()) || !_way.known()) return false;
    // Only after a fresh start: the settings stay in the chip while it has power.
    if (_way.get(0x016) & 1) { ${FRESH} _way.put(0x011, 0x10); _way.put(0x016, 0); }
    return true;
  }
  bool begin(TwoWire *theWire) { _way.by(theWire); return begin(); }
  bool setAddress(uint8_t newAddr) { _way.put(0x212, newAddr & 0x7F); return _way.begin(newAddr); }
  uint8_t getAddress() { return _way.where(); }
  uint8_t readRange() { startRange(); waitRangeComplete(); return readRangeResult(); }
  bool startRange() { _way.wait(0x04D, 1, 1, 0); _way.put(0x018, 1); return true; }
  bool isRangeComplete() { return (_way.get(0x04F) & 4) != 0; }
  bool waitRangeComplete() { _way.wait(0x04F, 4, 4, 0); return true; }
  uint8_t readRangeResult() { uint8_t mm = _way.get(0x062); _way.put(0x015, 7); return mm; }
  uint8_t readRangeStatus() { return _way.get(0x04D) >> 4; }
  void startRangeContinuous(uint16_t period_ms = 50) {
    uint8_t steps = 0;
    if (period_ms > 10) steps = period_ms < 2550 ? period_ms / 10 - 1 : 254;
    _way.put(0x01B, steps);
    _way.put(0x018, 3);
  }
  void stopRangeContinuous() { _way.put(0x018, 1); }
  float readLux(uint8_t gain) {
    const float times[] = { 20, 10, 5, 2.5, 1.67, 1.25, 1, 40 };
    _way.put(0x014, (_way.get(0x014) & ~0x38) | 0x20);
    _way.put2(0x040, 100);
    if (gain > 7) gain = 7;
    _way.put(0x03F, 0x40 | gain);
    _way.put(0x038, 1);
    _way.wait(0x04F, 0x38, 0x20, 0);
    float lux = _way.two(0x050);
    _way.put(0x015, 7);
    return lux * 0.32 / times[gain];
  }
  void setOffset(uint8_t offset) { _way.put(0x024, offset); }
  void getID(uint8_t *id_ptr) { for (uint8_t i = 0; i < 8; i++) if (i != 5) id_ptr[i] = _way.get(i); }
private:
  _MotionNear _way;
};
`,
  needs: ['Wire.h'],
};

/** VL6180X.h of Pololu. */
export const POLOLU_VL6180X: Library = {
  constants: { ...errors, VL6180X_ERROR_SYSERR_2: 2, VL6180X_ERROR_SYSERR_3: 3, VL6180X_ERROR_SYSERR_4: 4, VL6180X_ERROR_SYSERR_5: 5 },
  classes: near('_MotionNearP', 'init'),
  code: `
class VL6180X {
public:
  enum regAddr {
    IDENTIFICATION__MODEL_ID = 0x000, SYSTEM__MODE_GPIO0 = 0x010, SYSTEM__MODE_GPIO1 = 0x011, SYSTEM__INTERRUPT_CONFIG_GPIO = 0x014, SYSTEM__INTERRUPT_CLEAR = 0x015,
    SYSTEM__FRESH_OUT_OF_RESET = 0x016, SYSRANGE__START = 0x018, SYSRANGE__THRESH_HIGH = 0x019, SYSRANGE__THRESH_LOW = 0x01A, SYSRANGE__INTERMEASUREMENT_PERIOD = 0x01B,
    SYSRANGE__MAX_CONVERGENCE_TIME = 0x01C, SYSRANGE__PART_TO_PART_RANGE_OFFSET = 0x024, SYSRANGE__RANGE_CHECK_ENABLES = 0x02D, SYSRANGE__VHV_RECALIBRATE = 0x02E, SYSRANGE__VHV_REPEAT_RATE = 0x031,
    SYSALS__START = 0x038, SYSALS__THRESH_HIGH = 0x03A, SYSALS__THRESH_LOW = 0x03C, SYSALS__INTERMEASUREMENT_PERIOD = 0x03E, SYSALS__ANALOGUE_GAIN = 0x03F, SYSALS__INTEGRATION_PERIOD = 0x040,
    RESULT__RANGE_STATUS = 0x04D, RESULT__ALS_STATUS = 0x04E, RESULT__INTERRUPT_STATUS_GPIO = 0x04F, RESULT__ALS_VAL = 0x050, RESULT__RANGE_VAL = 0x062, RESULT__RANGE_RAW = 0x064,
    RANGE_SCALER = 0x096, READOUT__AVERAGING_SAMPLE_PERIOD = 0x10A, I2C_SLAVE__DEVICE_ADDRESS = 0x212, INTERLEAVED_MODE__ENABLE = 0x2A3
  };
  uint8_t last_status;
  VL6180X() { last_status = 0; _scale = 0; _offset = 0; _timeout = 0; _late = false; }
  void setBus(TwoWire *bus) { _way.by(bus); }
  void setAddress(uint8_t new_addr) { writeReg(0x212, new_addr & 0x7F); if (last_status == 0) _way.to(new_addr); }
  uint8_t getAddress() { return _way.where(); }
  void init() {
    _way.begin(_way.where());
    _way.known();
    _offset = (int8_t)readReg(0x024);
    if (readReg(0x016) == 1) { _scale = 1; writeReg16Bit(0x096, 253); writeReg(0x016, 0); return; }
    uint16_t s = readReg16Bit(0x096);
    _scale = s == 84 ? 3 : s == 127 ? 2 : 1;
    _offset *= _scale;
  }
  void configureDefault() { ${FRESH} writeReg(0x01C, 0x31); writeReg(0x2A3, 0); setScaling(1); }
  void setScaling(uint8_t new_scaling) {
    const uint16_t numbers[] = { 0, 253, 127, 84 };
    if (new_scaling < 1 || new_scaling > 3) return;
    _scale = new_scaling;
    writeReg16Bit(0x096, numbers[_scale]);
    writeReg(0x024, _offset / _scale);
    writeReg(0x021, 20 / _scale);
    writeReg(0x02D, (readReg(0x02D) & 0xFE) | (_scale == 1 ? 1 : 0));
  }
  uint8_t getScaling() { return _scale; }
  void writeReg(uint16_t reg, uint8_t value) { last_status = _way.put(reg, value); }
  void writeReg16Bit(uint16_t reg, uint16_t value) { last_status = _way.put2(reg, value); }
  uint8_t readReg(uint16_t reg) { uint8_t v = _way.get(reg); last_status = _way.answer(); return v; }
  uint16_t readReg16Bit(uint16_t reg) { uint16_t v = _way.two(reg); last_status = _way.answer(); return v; }
  uint8_t readRangeSingle() { writeReg(0x018, 1); return readRangeContinuous(); }
  uint16_t readRangeSingleMillimeters() { return (uint16_t)_scale * readRangeSingle(); }
  uint16_t readAmbientSingle() { writeReg(0x038, 1); return readAmbientContinuous(); }
  void startRangeContinuous(uint16_t period = 100) { writeReg(0x01B, _steps(period)); writeReg(0x018, 3); }
  void startAmbientContinuous(uint16_t period = 500) { writeReg(0x03E, _steps(period)); writeReg(0x038, 3); }
  void startInterleavedContinuous(uint16_t period = 500) { writeReg(0x2A3, 1); startAmbientContinuous(period); }
  void stopContinuous() { writeReg(0x018, 1); writeReg(0x038, 1); writeReg(0x2A3, 0); }
  uint8_t readRangeContinuous() {
    if (!_way.wait(0x04F, 7, 4, _timeout * 1000UL)) { _late = true; return 255; }
    uint8_t range = readReg(0x062);
    writeReg(0x015, 1);
    return range;
  }
  uint16_t readRangeContinuousMillimeters() { return (uint16_t)_scale * readRangeContinuous(); }
  uint16_t readAmbientContinuous() {
    if (!_way.wait(0x04F, 0x38, 0x20, _timeout * 1000UL)) { _late = true; return 0; }
    uint16_t ambient = readReg16Bit(0x050);
    writeReg(0x015, 2);
    return ambient;
  }
  void setTimeout(uint16_t timeout) { _timeout = timeout; }
  uint16_t getTimeout() { return _timeout; }
  bool timeoutOccurred() { bool was = _late; _late = false; return was; }
  uint8_t readRangeStatus() { return readReg(0x04D) >> 4; }
private:
  uint8_t _steps(uint16_t period) { int16_t n = (int16_t)(period / 10) - 1; return n < 0 ? 0 : n > 254 ? 254 : n; }
  _MotionNearP _way;
  uint8_t _scale;
  int8_t _offset;
  uint16_t _timeout;
  bool _late;
};
`,
  needs: ['Wire.h'],
};
