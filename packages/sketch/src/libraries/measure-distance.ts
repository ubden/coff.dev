import { after, mode, write } from '../core.ts';
import type { Library } from '../library.ts';
import { FnRef, type Machine, type Ref } from '../machine.ts';
import { RANGE_BEAT } from '../devices/measure-light.ts';
import { enumOf, Link, pairOf, put, until } from './measure-link.ts';
import { background, forget } from './tools-help.ts';
import type { TwoWire } from './wire.ts';

/** Microseconds that the chip needs to get ready: it sets itself up and finds its best light cells and its temperature. */
const READY = 90_000;
/** Microseconds between two looks whether a measurement is over. */
const LOOK = 1000;
/** What comes back when nothing could be measured. */
const NOTHING = 65535;

/** What both libraries for the VL53L0X do with it. */
class Laser extends Link {
  /** Milliseconds it waits for a result, 0: for ever. */
  patience = 0;
  late = false;
  status = 0;
  /** It measures on and on by itself. */
  going = false;
  /** Microseconds for one measurement. */
  budget = 33_000;
  /** Settings of the library by Pololu that change nothing here. */
  limit = 0.25;
  readonly clocks = [14, 10];

  /** Looks who is there. The chip always starts at its first address and gets another one from here. */
  start(m: Machine, address: number, wire?: TwoWire): boolean {
    if (!this.begin(m, 0x29, wire)) {
      // It may have its new address from before.
      if (address === 0x29) return false;
      this.address = address;
    }
    const [first, second, third] = this.read(m, 0xc0, 3);
    if (first !== 0xee || second !== 0xaa || third !== 0x10) return false;
    this.calm(m);
    if (address !== this.address) this.move(m, address);
    this.pace(m, this.budget);
    return true;
  }
  /** After a reset of the board the chip still goes on with what it was told before. */
  calm(m: Machine): void {
    if (this.byte(m, 0) & 2) this.stop(m);
  }
  move(m: Machine, address: number): void {
    this.write(m, 0x8a, address & 127);
    this.address = address & 127;
  }
  pace(m: Machine, us: number): void {
    this.budget = us;
    const beats = Math.min(65535, Math.round(us / 1e6 / RANGE_BEAT));
    this.write(m, 0x71, beats >> 8, beats & 255);
  }
  once(m: Machine): void {
    this.write(m, 0, 1);
  }
  /** Measures again and again. `pause`: milliseconds from one start to the next. */
  on(m: Machine, pause: number): void {
    this.write(m, 4, pause >>> 24, (pause >> 16) & 255, (pause >> 8) & 255, pause & 255);
    this.write(m, 0, pause ? 4 : 2);
    this.going = true;
  }
  stop(m: Machine): void {
    this.write(m, 0, 1);
    this.going = false;
  }
  done(m: Machine): boolean {
    return (this.byte(m, 0x13) & 7) !== 0;
  }

  /** The result in millimetres. It says why when there is none: 4 means that no light came back. */
  result(m: Machine): number {
    const bytes = this.read(m, 0x14, 12);
    this.write(m, 0x0b, 1);
    const state = (bytes[0]! >> 3) & 15;
    this.status = this.lost ? 255 : state === 11 ? 0 : state === 6 || state === 9 ? 4 : 255;
    return pairOf(bytes, 10);
  }

  /** Waits for the next result. */
  wait<T>(m: Machine, then: () => T): unknown {
    this.late = false;
    return until(m, this.patience ? this.patience * 1000 : Infinity, LOOK, () => (this.done(m) ? then() : undefined), NOTHING);
  }
}

/** Fills in the struct of the library: only the distance and the state are known here. */
const report = (m: Machine, d: Laser, to: Ref): number => {
  const far = d.result(m);
  put(to, [Math.floor(m.time / 1000), d.budget, far, 0, 0, 0, 0, 0, 0, d.status]);
  return far;
};

export const ADAFRUIT_VL53L0X: Library = {
  code: `
struct VL53L0X_RangingMeasurementData_t {
  uint32_t TimeStamp; uint32_t MeasurementTimeUsec; uint16_t RangeMilliMeter; uint16_t RangeDMaxMilliMeter; uint32_t SignalRateRtnMegaCps;
  uint32_t AmbientRateRtnMegaCps; uint16_t EffectiveSpadRtnCount; uint8_t ZoneId; uint8_t RangeFractionalPart; uint8_t RangeStatus;
};
${enumOf('VL53L0X_Sense_config_t', 'VL53L0X_SENSE_DEFAULT VL53L0X_SENSE_LONG_RANGE VL53L0X_SENSE_HIGH_SPEED VL53L0X_SENSE_HIGH_ACCURACY')}`,
  classes: {
    Adafruit_VL53L0X: {
      make: { '()': () => new Laser(0x29, 'begin', 0) },
      methods: {
        'bool begin(uint8_t address = 41, bool debug = false)': (m: Machine, d: Laser, address: number) => ready(m, d.start(m, address)),
        'bool begin(uint8_t address, bool debug, TwoWire wire, VL53L0X_Sense_config_t config = 0)': (m: Machine, d: Laser, address: number, _debug: number, wire: TwoWire, config: number) => {
          d.budget = PACES[config] ?? 33_000;
          return ready(m, d.start(m, address, wire));
        },
        'bool configSensor(VL53L0X_Sense_config_t config)': (m: Machine, d: Laser, config: number) => (d.pace(m, PACES[config] ?? 33_000), 1),
        'bool setAddress(uint8_t address)': (m: Machine, d: Laser, address: number) => (d.move(m, address), Number(!d.lost)),
        'void rangingTest(VL53L0X_RangingMeasurementData_t* measure, bool debug = false)': (m: Machine, d: Laser, to: Ref) => measure(m, d, () => (report(m, d, to), 0)),
        'int8_t getSingleRangingMeasurement(VL53L0X_RangingMeasurementData_t* measure, bool debug = false)': (m: Machine, d: Laser, to: Ref) => measure(m, d, () => (report(m, d, to), 0)),
        'int8_t getRangingMeasurement(VL53L0X_RangingMeasurementData_t* measure, bool debug = false)': (m: Machine, d: Laser, to: Ref) => (report(m, d, to), 0),
        'uint16_t readRange()': (m: Machine, d: Laser) => measure(m, d, () => d.result(m)),
        'uint8_t readRangeStatus()': (_m: Machine, d: Laser) => d.status,
        'bool startRange()': (m: Machine, d: Laser) => (d.once(m), 1),
        'bool isRangeComplete()': (m: Machine, d: Laser) => Number(d.done(m)),
        'bool waitRangeComplete()': (m: Machine, d: Laser) => d.wait(m, () => 1),
        'uint16_t readRangeResult()': (m: Machine, d: Laser) => d.result(m),
        'bool startRangeContinuous(uint16_t period = 50)': (m: Machine, d: Laser, pause: number) => (d.on(m, pause), 1),
        'void stopRangeContinuous()': (m: Machine, d: Laser) => d.stop(m),
        'bool timeoutOccurred()': () => 0,
        'bool setMeasurementTimingBudgetMicroSeconds(uint32_t us)': (m: Machine, d: Laser, us: number) => (us < 20_000 ? 0 : (d.pace(m, us), 1)),
        'uint32_t getMeasurementTimingBudgetMicroSeconds()': (_m: Machine, d: Laser) => d.budget,
      },
    },
  },
  constants: { VL53L0X_I2C_ADDR: 0x29 },
  needs: ['Wire.h'],
};

/** Microseconds for one measurement in the ready-made settings: usual, far, fast and exact. */
const PACES = [33_000, 33_000, 20_000, 200_000];
const ready = (m: Machine, here: boolean): unknown => (here ? after(m, READY, () => 1) : 0);
/** Measures once, or takes the next result when it measures on and on. Without an answer it does not wait for ever. */
function measure(m: Machine, d: Laser, then: () => number): unknown {
  if (!d.going || !d.begun) d.once(m);
  if (d.lost || !d.begun) return NOTHING;
  return d.wait(m, then);
}

/** The next result of the library by Pololu, or 65535 when the patience is over. */
const nextOf = (m: Machine, d: Laser): unknown => {
  d.late = false;
  const end = m.time + (d.patience ? d.patience * 1000 : Infinity);
  const look = () => {
    if (d.done(m)) return d.result(m);
    if (m.time < end) return undefined;
    d.late = true;
    return NOTHING;
  };
  return until(m, Infinity, LOOK, look, NOTHING);
};

export const VL53L0X: Library = {
  classes: {
    VL53L0X: {
      // While nobody answers, Wire gives 255 for each byte.
      make: { '()': () => new Laser(0x29, 'init', 255) },
      methods: {
        'void setBus(TwoWire wire)': (_m: Machine, d: Laser, wire: TwoWire) => d.use(wire),
        'bool init(bool volts28 = true)': (m: Machine, d: Laser) => {
          d.begun = true;
          const bytes = d.read(m, 0xc0, 3);
          if (bytes[0] !== 0xee) return 0;
          d.calm(m);
          d.pace(m, 33_000);
          return after(m, READY, () => 1);
        },
        'void setAddress(uint8_t address)': (m: Machine, d: Laser, address: number) => d.move(m, address),
        'uint8_t getAddress()': (_m: Machine, d: Laser) => d.address,
        'void setTimeout(uint16_t ms)': (_m: Machine, d: Laser, ms: number) => void (d.patience = ms),
        'uint16_t getTimeout()': (_m: Machine, d: Laser) => d.patience,
        'bool timeoutOccurred()': (_m: Machine, d: Laser) => {
          const { late } = d;
          d.late = false;
          return Number(late);
        },
        'bool setMeasurementTimingBudget(uint32_t us)': (m: Machine, d: Laser, us: number) => (us < 20_000 ? 0 : (d.pace(m, us), 1)),
        'uint32_t getMeasurementTimingBudget()': (_m: Machine, d: Laser) => d.budget,
        'void startContinuous(uint32_t period = 0)': (m: Machine, d: Laser, pause: number) => d.on(m, pause),
        'void stopContinuous()': (m: Machine, d: Laser) => d.stop(m),
        'uint16_t readRangeContinuousMillimeters()': nextOf,
        'uint16_t readRangeSingleMillimeters()': (m: Machine, d: Laser) => {
          d.once(m);
          return nextOf(m, d);
        },
        // These two make the sensor see farther. Here it always sees as far as it can.
        'bool setSignalRateLimit(float limit)': (_m: Machine, d: Laser, limit: number) => (limit < 0 || limit > 511.99 ? 0 : ((d.limit = limit), 1)),
        'float getSignalRateLimit()': (_m: Machine, d: Laser) => Math.fround(d.limit),
        'bool setVcselPulsePeriod(int type, uint8_t clocks)': (_m: Machine, d: Laser, type: number, clocks: number) => {
          const allowed = type ? [8, 10, 12, 14] : [12, 14, 16, 18];
          if (!allowed.includes(clocks)) return 0;
          d.clocks[type ? 1 : 0] = clocks;
          return 1;
        },
        'uint8_t getVcselPulsePeriod(int type)': (_m: Machine, d: Laser, type: number) => d.clocks[type ? 1 : 0],
      },
      fields: { 'uint8_t last_status': (d: Laser) => (d.lost ? 2 : 0) },
    },
  },
  constants: { 'VL53L0X::VcselPeriodPreRange': 0, 'VL53L0X::VcselPeriodFinalRange': 1 },
  needs: ['Wire.h'],
};

/** Microseconds in which the sound goes one centimetre or one inch and back, as this library counts. */
const PER_CM = 57;
const PER_INCH = 146;
/** Longest time until the sensor begins to listen, in microseconds. */
const BEGINS = 5800;
/** Microseconds from one measurement to the next when it takes several. */
const PAUSE = 30_000;

/** Sends a sound. What comes back looks for the answer: its length in microseconds, 0 for nothing, undefined while it is under way. */
function sound(m: Machine, trigger: number, echo: number, max: number): () => number | undefined {
  mode(m, trigger, 'out');
  if (echo !== trigger) mode(m, echo, 'in');
  write(m, trigger, 0);
  m.time += 4;
  write(m, trigger, 1);
  m.time += 10;
  write(m, trigger, 0);
  if (echo === trigger) mode(m, echo, 'in');
  const begin = m.time;
  // A pin that nothing holds reads by chance, so its level says nothing.
  const open = m.world.volts(echo) === undefined;
  // The last sound is still under way.
  if (!open && m.world.level(echo)) return () => 0;
  const most = (Math.min(max, 500) + 1) * PER_CM;
  let from = -1;
  return () => {
    const high = !open && m.world.level(echo);
    if (from >= 0) return !high ? Math.round(m.time - from) : m.time - from > most ? 0 : undefined;
    if (high) from = m.time;
    else if (m.time - begin > BEGINS) {
      // The sensor itself knows best why it stays quiet.
      if (!m.world.bus.silent?.(echo)) m.world.note(`echo ${echo}`, `Uzaklık sensörü cevap vermiyor. Programda Trig için ${trigger}, Echo için ${echo} numaralı pin yazıyor: kablolar da öyle mi, sensörün elektriği var mı?`, `The distance sensor does not answer. The program uses pin ${trigger} for Trig and pin ${echo} for Echo: are the wires the same, and does the sensor have power?`);
      return 0;
    }
    return undefined;
  };
}

const each = (m: Machine): number => (m.world.chip.kind === 'avr' ? 4 : 2);
const ping = (m: Machine, trigger: number, echo: number, max: number): number => {
  m.wait = { until: Infinity, each: each(m), test: sound(m, trigger, echo, max) };
  return 0;
};
/** Measures several times. The one in the middle is the result, so single mistakes do not matter. */
const median = (m: Machine, trigger: number, echo: number, max: number, count: number): number => {
  const list: number[] = [];
  let [left, from, look] = [Math.max(1, count), m.time, sound(m, trigger, echo, max) as (() => number | undefined) | undefined];
  m.wait = {
    until: Infinity,
    each: each(m),
    test: () => {
      if (look) {
        const us = look();
        if (us === undefined) return undefined;
        if (us) list.push(us);
        look = undefined;
        if (!--left) return list.sort((a, b) => a - b)[list.length >> 1] ?? 0;
      }
      if (m.time - from >= PAUSE) [from, look] = [m.time, sound(m, trigger, echo, max)];
      return undefined;
    },
  };
  return 0;
};

/** The timer of the board. The library has one for all sensors, so a new start ends the last one. */
const timers = new WeakMap<Machine, { place?: number; us: number }>();
const timer = (m: Machine) => {
  let t = timers.get(m);
  if (!t) timers.set(m, (t = { us: 0 }));
  return t;
};
const stopTimer = (m: Machine): void => {
  const t = timer(m);
  forget(m, t.place);
  delete t.place;
};
const startTimer = (m: Machine, us: number, run: unknown): void => {
  stopTimer(m);
  if (!(run instanceof FnRef) || !(us > 0)) return;
  let due = m.time + us;
  timer(m).place = background(m, () => {
    if (m.time < due) return;
    due = Math.max(due + us, m.time);
    m.call(run);
  });
};
/** Measures while the program goes on. The board really calls `run` every 24 microseconds. Here once is enough: when the answer is there. */
const listen = (m: Machine, trigger: number, echo: number, max: number, run: unknown): void => {
  stopTimer(m);
  const look = sound(m, trigger, echo, max);
  const t = timer(m);
  t.us = 0;
  t.place = background(m, () => {
    const us = look();
    if (us === undefined) return;
    stopTimer(m);
    t.us = us;
    if (run instanceof FnRef) m.call(run);
  });
};

export const NEWPING: Library = {
  functions: {
    'void NewPing_listen(uint8_t trigger, uint8_t echo, unsigned int max, function run)': listen,
    'unsigned int NewPing_heard()': (m: Machine) => {
      const t = timer(m);
      const { us } = t;
      t.us = 0;
      return us;
    },
    'void NewPing_timer(unsigned long us, function run)': startTimer,
    'void NewPing_stop()': stopTimer,
    'unsigned int NewPing_ping(uint8_t trigger, uint8_t echo, unsigned int max)': ping,
    'unsigned long NewPing_median(uint8_t trigger, uint8_t echo, unsigned int max, uint8_t count)': median,
  },
  // Written in C++, because programs also call NewPing::convert_cm without an object.
  code: `
class NewPing {
  uint8_t trigger; uint8_t echo; unsigned int most;
 public:
  unsigned long ping_result;
  NewPing(uint8_t triggerPin, uint8_t echoPin, unsigned int max = 500) { trigger = triggerPin; echo = echoPin; most = max; ping_result = 0; }
  unsigned int ping(unsigned int max = 0) { if (max > 0) most = max; return NewPing_ping(trigger, echo, most); }
  unsigned long ping_cm(unsigned int max = 0) { return ping(max) / ${PER_CM}; }
  unsigned long ping_in(unsigned int max = 0) { return ping(max) / ${PER_INCH}; }
  unsigned long ping_median(uint8_t count = 5, unsigned int max = 0) { if (max > 0) most = max; return NewPing_median(trigger, echo, most, count); }
  void ping_timer(void (*run)(), unsigned int max = 0) { if (max > 0) most = max; NewPing_listen(trigger, echo, most, run); }
  bool check_timer() { unsigned int us = NewPing_heard(); if (us > 0) ping_result = us; return us > 0; }
  static void timer_us(unsigned int us, void (*run)()) { NewPing_timer(us, run); }
  static void timer_ms(unsigned long ms, void (*run)()) { NewPing_timer(ms * 1000, run); }
  static void timer_stop() { NewPing_stop(); }
  static unsigned int convert_cm(unsigned int us) { return us / ${PER_CM}; }
  static unsigned int convert_in(unsigned int us) { return us / ${PER_INCH}; }
};`,
  constants: { NO_ECHO: 0, US_ROUNDTRIP_CM: PER_CM, US_ROUNDTRIP_IN: PER_INCH, MAX_SENSOR_DISTANCE: 500 },
};
