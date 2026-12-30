import type { Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { Link } from './measure-link.ts';
import type { TwoWire } from './wire.ts';

const FIRST = 'begin';

/** The way to a PAJ7620U2. The libraries write some two hundred settings; only those are written here that change what the chip does. */
class Hand extends Link {
  /** 0 when the chip is there and runs, 1 without an answer, 2 when it is another chip. */
  start(m: Machine, wire?: TwoWire): number {
    this.begin(m, this.address, wire);
    // The first message only wakes the chip, so the libraries send it twice.
    this.write(m, 0xef, 0);
    if (this.write(m, 0xef, 0)) return 1;
    const [low, high] = this.read(m, 0x00, 2);
    if (this.lost) return 1;
    if (low !== 0x20 || high !== 0x76) {
      m.world.note('paj7620 chip', 'I2C cevabı geldi ama bu çip PAJ7620U2 değil. Modülünün üstündeki çip başka olabilir.', 'Something answered over I2C, but it is not a PAJ7620U2. The chip on your module may be another one.');
      return 2;
    }
    this.write(m, 0x41, 0xff);
    this.write(m, 0x42, 0x01);
    this.write(m, 0xef, 1);
    // How the lens turns the picture over, about 120 pictures in a second, and then go.
    this.write(m, 0x04, 0x02);
    this.write(m, 0x65, 0xac);
    this.write(m, 0x74, 0x00);
    this.write(m, 0x72, 0x01);
    this.write(m, 0xef, 0);
    return 0;
  }
  get(m: Machine, at: number): number {
    return this.byte(m, at);
  }
  /** A place in the second book of the chip. */
  far(m: Machine, at: number, value: number): void {
    this.write(m, 0xef, 1);
    this.write(m, at, value);
    this.write(m, 0xef, 0);
  }
  flip(m: Machine, mask: number): void {
    this.write(m, 0xef, 1);
    this.write(m, 0x04, this.byte(m, 0x04) ^ mask);
    this.write(m, 0xef, 0);
  }
}

const hand = (name: string, first = FIRST): NonNullable<Library['classes']> => ({
  [name]: {
    make: { '()': () => new Hand(0x73, first) },
    methods: {
      'uint8_t start()': (m: Machine, d: Hand) => d.start(m),
      'void by(TwoWire* wire)': (_m: Machine, d: Hand, wire: Ref) => d.use(wire.at[wire.i] as TwoWire),
      'uint8_t start(TwoWire* wire)': (m: Machine, d: Hand, wire: Ref) => d.start(m, wire.at[wire.i] as TwoWire),
      'uint8_t get(uint8_t at)': (m: Machine, d: Hand, at: number) => d.get(m, at),
      'void far(uint8_t at, uint8_t value)': (m: Machine, d: Hand, at: number, value: number) => d.far(m, at, value),
      'void flip(uint8_t mask)': (m: Machine, d: Hand, mask: number) => d.flip(m, mask),
    },
  },
});

/** RevEng_PAJ7620.h by Aaron Crandall, the one that most lessons use. Left out: the speed of the hand and following a finger. */
export const REVENG_PAJ7620: Library = {
  classes: hand('_MotionRevEngHand'),
  code: `
enum Gesture { GES_NONE = 0, GES_UP, GES_DOWN, GES_LEFT, GES_RIGHT, GES_FORWARD, GES_BACKWARD, GES_CLOCKWISE, GES_ANTICLOCKWISE, GES_WAVE };
class RevEng_PAJ7620 {
public:
  RevEng_PAJ7620() { _entry = 0; _exit = 200; }
  uint8_t begin() { return _way.start() == 0; }
  uint8_t begin(TwoWire *wire) { return _way.start(wire) == 0; }
  Gesture readGesture() {
    uint8_t seen = _way.get(0x43);
    for (uint8_t i = 0; i < 4; i++) {
      if (seen != (1 << i)) continue;
      // A hand that comes nearer or goes away often seems to move sideways first, so the library looks once more.
      delay(_entry);
      uint8_t more = _way.get(0x43);
      if (more == 16) { delay(_exit); return GES_FORWARD; }
      if (more == 32) { delay(_exit); return GES_BACKWARD; }
      return (Gesture)(GES_UP + i);
    }
    switch (seen) {
      case 16: delay(_exit); return GES_FORWARD;
      case 32: delay(_exit); return GES_BACKWARD;
      case 64: return GES_CLOCKWISE;
      case 128: return GES_ANTICLOCKWISE;
    }
    return _way.get(0x44) == 1 ? GES_WAVE : GES_NONE;
  }
  void clearGestureInterrupts() { _way.get(0x43); _way.get(0x44); }
  void setGestureEntryTime(unsigned long ms) { _entry = ms; }
  void setGestureExitTime(unsigned long ms) { _exit = ms; }
  int getWaveCount() { return _way.get(0xB7) & 15; }
  int getNoObjectCount() { return _way.get(0xB8); }
  bool isObjectInView() { return getNoObjectCount() == 0; }
  void setNormalSpeed() { _way.far(0x65, 0xAC); }
  void setGameSpeed() { _way.far(0x65, 0x30); }
  void disable() { _way.far(0x72, 0); }
  void enable() { _way.far(0x72, 1); }
  void invertXAxis() { _way.flip(1); }
  void invertYAxis() { _way.flip(2); }
private:
  _MotionRevEngHand _way;
  unsigned long _entry, _exit;
};
`,
  needs: ['Wire.h'],
};

/** paj7620.h of the first Grove library. It names the directions for a chip that sits turned the other way. */
export const GROVE_PAJ7620: Library = {
  constants: {
    PAJ7620_ID: 0x73, PAJ7620_REGITER_BANK_SEL: 0xef, PAJ7620_BANK0: 0, PAJ7620_BANK1: 1, PAJ7620_ADDR_SUSPEND_CMD: 0x03,
    PAJ7620_ADDR_GES_PS_DET_MASK_0: 0x41, PAJ7620_ADDR_GES_PS_DET_MASK_1: 0x42, PAJ7620_ADDR_GES_PS_DET_FLAG_0: 0x43, PAJ7620_ADDR_GES_PS_DET_FLAG_1: 0x44, PAJ7620_ADDR_OPERATION_ENABLE: 0x72, PAJ7620_ENABLE: 1, PAJ7620_DISABLE: 0,
    GES_RIGHT_FLAG: 1, GES_LEFT_FLAG: 2, GES_UP_FLAG: 4, GES_DOWN_FLAG: 8, GES_FORWARD_FLAG: 16, GES_BACKWARD_FLAG: 32, GES_CLOCKWISE_FLAG: 64, GES_COUNT_CLOCKWISE_FLAG: 128, GES_WAVE_FLAG: 1,
  },
  code: `
typedef enum { BANK0 = 0, BANK1 } bank_e;
uint8_t paj7620WriteReg(uint8_t addr, uint8_t cmd) {
  Wire.beginTransmission(PAJ7620_ID);
  Wire.write(addr);
  Wire.write(cmd);
  uint8_t error = Wire.endTransmission();
  if (error) Serial.print("Transmission error!!!\\n");
  return error;
}
uint8_t paj7620ReadReg(uint8_t addr, uint8_t qty, uint8_t data[]) {
  Wire.beginTransmission(PAJ7620_ID);
  Wire.write(addr);
  uint8_t error = Wire.endTransmission();
  if (error) { Serial.print("Transmission error!!!\\n"); return error; }
  Wire.requestFrom((int)PAJ7620_ID, (int)qty);
  for (uint8_t i = 0; Wire.available(); i++) data[i] = Wire.read();
  return 0;
}
void paj7620SelectBank(bank_e bank) { paj7620WriteReg(PAJ7620_REGITER_BANK_SEL, bank == BANK0 ? 0 : 1); }
uint8_t paj7620Init(void) {
  uint8_t error, id[2] = { 0, 0 };
  delayMicroseconds(700);
  Wire.begin();
  Serial.println("INIT SENSOR...");
  paj7620SelectBank(BANK0);
  paj7620SelectBank(BANK0);
  for (uint8_t i = 0; i < 2; i++) { error = paj7620ReadReg(i, 1, &id[i]); if (error) return error; }
  Serial.print("Addr0 =");
  Serial.print(id[0], HEX);
  Serial.print(",  Addr1 =");
  Serial.println(id[1], HEX);
  if (id[0] != 0x20 || id[1] != 0x76) return 0xff;
  Serial.println("wake-up finish.");
  paj7620WriteReg(0x41, 0xFF);
  paj7620WriteReg(0x42, 0x01);
  paj7620SelectBank(BANK1);
  paj7620WriteReg(0x04, 0x02);
  paj7620WriteReg(0x65, 0xAC);
  paj7620WriteReg(0x74, 0x00);
  paj7620WriteReg(0x72, 0x01);
  paj7620SelectBank(BANK0);
  Serial.println("Paj7620 initialize register finished.");
  return 0;
}
`,
  needs: ['Wire.h'],
};

/** Gesture.h, which the Grove library has now. The PAG7660 that it knows too is left out. */
export const GROVE_GESTURE: Library = {
  classes: hand('_MotionGroveHand', 'init'),
  code: `
typedef enum { UP = 0, DOWN, LEFT, RIGHT, PUSH, POLL, CLOCKWISE, ANTI_CLOCKWISE, WAVE, PAJ7620_GESTURE_COUNT } paj7620_gesture_t;
class paj7620 {
public:
  paj7620() {}
  bool init() {
    delay(60);
    if (_way.start() != 0) return false;
    _way.far(0x65, 0x30);
    return true;
  }
  bool getResult(paj7620_gesture_t &res) {
    uint16_t seen = _way.get(0x44) << 8;
    seen += _way.get(0x43);
    for (uint8_t i = 0; i < PAJ7620_GESTURE_COUNT; i++) {
      if (seen == (1 << i)) { res = (paj7620_gesture_t)i; _way.get(0x44); _way.get(0x43); return true; }
    }
    return false;
  }
private:
  _MotionGroveHand _way;
};
`,
  needs: ['Wire.h'],
};

/** DFRobot_PAJ7620U2.h. */
export const DFROBOT_PAJ7620: Library = {
  constants: { ERR_OK: 0, ERR_DATA_BUS: -1, ERR_IC_VERSION: -2 },
  classes: hand('_MotionDfHand'),
  code: `
class DFRobot_PAJ7620U2 {
public:
  typedef enum {
    eGestureNone = 0, eGestureRight = 1, eGestureLeft = 2, eGestureUp = 4, eGestureDown = 8, eGestureForward = 16, eGestureBackward = 32,
    eGestureClockwise = 64, eGestureAntiClockwise = 128, eGestureWave = 256, eGestureWaveSlowlyDisorder = 512,
    eGestureWaveSlowlyLeftRight = 3, eGestureWaveSlowlyUpDown = 12, eGestureWaveSlowlyForwardBackward = 48, eGestureAll = 255
  } eGesture_t;
  // The examples of the library write paj.eGestureNone.
  int eGestureNone;
  DFRobot_PAJ7620U2() { _fast = true; eGestureNone = 0; }
  DFRobot_PAJ7620U2(TwoWire *wire) { _way.by(wire); _fast = true; eGestureNone = 0; }
  int begin() {
    uint8_t answer = _way.start();
    if (answer == 1) return ERR_DATA_BUS;
    // The library writes the number of the chip to the serial monitor.
    if (answer == 2) return ERR_IC_VERSION;
    Serial.println(0x7620);
    return ERR_OK;
  }
  void setGestureHighRate(bool b) { _fast = b; }
  eGesture_t getGesture() {
    if (_way.get(0x44) == 1) { delay(1000); return eGestureWave; }
    uint16_t seen = _way.get(0x43);
    if (!_fast) { delay(2000); seen |= _way.get(0x43); }
    switch (seen) {
      case 0: case 1: case 2: case 4: case 8: case 64: case 128: break;
      case 16: case 32: delay(_fast ? 200 : 1000); break;
      default:
        if (_way.get(0x44)) return eGestureWave;
        if (seen != 3 && seen != 12 && seen != 48) return eGestureWaveSlowlyDisorder;
    }
    return (eGesture_t)seen;
  }
  String gestureDescription(eGesture_t gesture) {
    switch (gesture) {
      case 0: return "None";
      case eGestureRight: return "Right";
      case eGestureLeft: return "Left";
      case eGestureUp: return "Up";
      case eGestureDown: return "Down";
      case eGestureForward: return "Forward";
      case eGestureBackward: return "Backward";
      case eGestureClockwise: return "Clockwise";
      case eGestureAntiClockwise: return "Anti-Clockwise";
      case eGestureWave: return "Wave";
      case eGestureWaveSlowlyDisorder: return "WaveSlowlyDisorder";
      case eGestureWaveSlowlyLeftRight: return "WaveSlowlyLeftRight";
      case eGestureWaveSlowlyUpDown: return "WaveSlowlyUpDown";
      case eGestureWaveSlowlyForwardBackward: return "WaveSlowlyForwardBackward";
    }
    return "";
  }
private:
  _MotionDfHand _way;
  bool _fast;
};
`,
  needs: ['Wire.h'],
};
