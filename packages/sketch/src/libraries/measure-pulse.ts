import { takes } from '../core.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { Link, put, until } from './measure-link.ts';
import type { TwoWire } from './wire.ts';

/** Samples that the library keeps until the program fetches them. */
const KEEP = 4;
/** Bytes that fit into one message of the library. */
const CHUNK = 32;
/** The number in the list whose value is the highest that is not above the given one. */
const step = (list: readonly number[], value: number): number => Math.max(0, list.findLastIndex((v) => v <= value));

/** The MAX30102 with the library that SparkFun wrote for its bigger brother MAX30105. */
class Pulse extends Link {
  /** Red, infrared and green of the last samples. */
  readonly kept = Array.from({ length: KEEP }, () => [0, 0, 0]);
  head = 0;
  tail = 0;
  /** Lights that take turns. */
  lights = 1;
  /** Values of new samples that the program has asked for since the last nextSample(). */
  private asked = 0;

  constructor() {
    super(0x57);
  }

  start(m: Machine, wire: TwoWire | undefined, hertz: number, address: number): number {
    const here = this.begin(m, address, wire);
    this.wires(m).of(m).hertz = hertz;
    return Number(here && this.byte(m, 0xff) === 0x15);
  }

  /** Sets everything up as for a finger on the glass. */
  setup(m: Machine, power: number, average: number, lights: number, rate: number, width: number, range: number): void {
    this.write(m, 9, 0x40);
    this.byte(m, 9);
    const steps = [1, 2, 4, 8, 16, 32].indexOf(average);
    this.change(m, 8, 0xe0, (steps < 0 ? 2 : steps) << 5);
    this.change(m, 8, 0x10, 0x10);
    this.change(m, 9, 7, lights === 3 ? 7 : lights === 2 ? 3 : 2);
    this.lights = lights === 3 ? 3 : lights === 2 ? 2 : 1;
    this.change(m, 10, 0x60, step([0, 4096, 8192, 16384], range) << 5);
    this.change(m, 10, 0x1c, step([0, 100, 200, 400, 800, 1000, 1600, 3200], rate) << 2);
    this.change(m, 10, 3, step([0, 118, 215, 411], width));
    for (const at of [0x0c, 0x0d, 0x0e, 0x10]) this.write(m, at, power);
    this.slot(m, 1, 1);
    if (lights > 1) this.slot(m, 2, 2);
    if (lights > 2) this.slot(m, 3, 3);
    this.empty(m);
  }
  slot(m: Machine, n: number, light: number): void {
    const [at, high] = [n < 3 ? 0x11 : 0x12, n % 2 === 0];
    this.change(m, at, high ? 0x70 : 7, high ? light << 4 : light);
  }
  empty(m: Machine): void {
    for (const at of [4, 5, 6]) this.write(m, at, 0);
  }

  /** Fetches all new samples from the chip. Only the last four stay. */
  check(m: Machine): number {
    const [from, to] = [this.byte(m, 6), this.byte(m, 4)];
    if (!this.begun || from === to) return 0;
    const count = (to - from + 32) % 32;
    const size = 3 * this.lights;
    const bytes: number[] = [];
    for (let left = count * size; left > 0; ) {
      const part = Math.min(left, CHUNK - (CHUNK % size));
      bytes.push(...this.read(m, 7, part));
      left -= part;
    }
    takes(m, count * this.lights * 8);
    for (let i = 0; i < bytes.length; i += 3) {
      const light = (i / 3) % this.lights;
      if (!light) this.head = (this.head + 1) % KEEP;
      this.kept[this.head]![light] = ((bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!) & 0x3ffff;
    }
    return count;
  }
  get waiting(): number {
    return (this.head - this.tail + KEEP) % KEEP;
  }
  /** The newest value of a light. It waits up to a quarter of a second for one. */
  newest(m: Machine, light: number): unknown {
    this.asked++;
    return until(m, 250_000, 1000, () => (this.check(m) ? this.kept[this.head]![light] : undefined), 0);
  }
  /** The program is done with the oldest sample. */
  next(m: Machine): void {
    if (this.waiting) this.tail = (this.tail + 1) % KEEP;
    if (this.asked > 1)
      m.world.note('max30102 pace', 'getRed() ve getIR() her seferinde yeni bir ölçüm bekler, aradaki ölçümler kaybolur ve nabız yanlış çıkar. nextSample() ile birlikte getFIFORed() ve getFIFOIR() yaz.', 'getRed() and getIR() each wait for a new sample, so the ones between are lost and the pulse comes out wrong. Together with nextSample() write getFIFORed() and getFIFOIR().');
    this.asked = 0;
  }
  warmth(m: Machine, then: (celsius: number) => number): unknown {
    this.write(m, 0x21, 1);
    return until(m, 100_000, 1000, () => (this.byte(m, 1) & 2 ? then(((this.byte(m, 0x1f) << 24) >> 24) + this.byte(m, 0x20) * 0.0625) : undefined), -999);
  }
}

const part = (at: number, mask: number, fixed?: number) => (m: Machine, d: Pulse, value = 0) => void d.change(m, at, mask, fixed ?? value);
const onOff = (name: string, at: number, mask: number) => ({ [`void enable${name}()`]: part(at, mask, mask), [`void disable${name}()`]: part(at, mask, 0) });
const strength = (at: number) => (m: Machine, d: Pulse, value: number) => void d.write(m, at, value);

/** What a program knows about the beat so far. */
interface Beat {
  mean: number;
  smooth: number;
  above: boolean;
  low: number;
  high: number;
}
const beats = new WeakMap<Machine, Beat>();

/** Says whether a heartbeat has just begun. It gets one sample after the other. */
function isBeat(m: Machine, sample: number): number {
  takes(m, 180);
  let b = beats.get(m);
  if (!b) beats.set(m, (b = { mean: sample, smooth: 0, above: false, low: 0, high: 0 }));
  // The slow part of the light is the finger itself, only the rest is the pulse.
  b.mean += (sample - b.mean) / 32;
  b.smooth += (sample - b.mean - b.smooth) / 4;
  b.low = Math.min(b.low, b.smooth);
  b.high = Math.max(b.high, b.smooth);
  const above = b.smooth > 0;
  const rose = above && !b.above;
  b.above = above;
  if (!rose) return 0;
  const swing = b.high - b.low;
  [b.low, b.high] = [0, 0];
  // A finger that comes or goes swings much more, and noise much less.
  return Number(swing > Math.max(20, b.mean * 5e-4) && swing < b.mean * 0.05);
}

const listOf = (from: unknown, count: number): number[] => (from instanceof Ref ? from.at.slice(from.i, from.i + count).map(Number) : []);
const mean = (list: readonly number[]): number => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);

/** Pulse and oxygen out of some seconds of both lights, 25 samples each second. */
function oxygen(m: Machine, irFrom: unknown, count: number, redFrom: unknown, percent: unknown, percentOk: unknown, rate: unknown, rateOk: unknown): void {
  takes(m, count * 200);
  // The very first sample of the library is empty.
  const begin = Math.max(0, listOf(irFrom, count).findIndex((v) => v > 0));
  const [ir, red] = [listOf(irFrom, count).slice(begin), listOf(redFrom, count).slice(begin)];
  const [irMean, redMean] = [mean(ir), mean(red)];
  const swing = (list: number[], middle: number) => (middle ? Math.sqrt(mean(list.map((v) => (v - middle) ** 2))) / middle : 0);
  const smooth = ir.slice(0, -3).map((_, i) => mean(ir.slice(i, i + 4)) - irMean);
  const deep = Math.min(...smooth) * 0.3;
  // Each beat has one lowest place.
  const lows = smooth.flatMap((v, i) => (i > 0 && v < deep && v < smooth[i - 1]! && v <= (smooth[i + 1] ?? Infinity) ? [i] : [])).filter((v, i, all) => !i || v - all[i - 1]! > 4);
  const [first, last] = [lows[0] ?? 0, lows.at(-1) ?? 0];
  const fast = lows.length > 1 ? Math.trunc((25 * 60 * (lows.length - 1)) / (last - first)) : -999;
  put(rate, fast);
  put(rateOk, Number(fast !== -999));
  const [inIr, inRed] = [swing(ir, irMean), swing(red, redMean)];
  const share = inIr ? inRed / inIr : 0;
  const ok = lows.length > 1 && share > 0.02 && share < 1.84;
  put(percent, ok ? Math.round(-45.06 * share * share + 30.354 * share + 94.845) : -999);
  put(percentOk, Number(ok));
}

export const MAX30105: Library = {
  classes: {
    MAX30105: {
      make: { '()': () => new Pulse() },
      methods: {
        'bool begin()': (m: Machine, d: Pulse) => d.start(m, undefined, 100_000, 0x57),
        'bool begin(TwoWire wire, uint32_t speed = 100000, uint8_t address = 87)': (m: Machine, d: Pulse, wire: TwoWire, hertz: number, address: number) => d.start(m, wire, hertz, address),
        'void setup(uint8_t power = 31, uint8_t average = 4, uint8_t lights = 3, int rate = 400, int width = 411, int range = 4096)': (m: Machine, d: Pulse, ...how: [number, number, number, number, number, number]) => d.setup(m, ...how),
        'uint32_t getRed()': (m: Machine, d: Pulse) => d.newest(m, 0),
        'uint32_t getIR()': (m: Machine, d: Pulse) => d.newest(m, 1),
        'uint32_t getGreen()': (m: Machine, d: Pulse) => d.newest(m, 2),
        'bool safeCheck(uint8_t ms)': (m: Machine, d: Pulse, ms: number) => until(m, ms * 1000, 1000, () => (d.check(m) ? 1 : undefined), 0),
        'uint16_t check()': (m: Machine, d: Pulse) => d.check(m),
        'uint8_t available()': (m: Machine, d: Pulse) => (takes(m, 2), d.waiting),
        'void nextSample()': (m: Machine, d: Pulse) => d.next(m),
        'uint32_t getFIFORed()': (_m: Machine, d: Pulse) => d.kept[d.tail]![0],
        'uint32_t getFIFOIR()': (_m: Machine, d: Pulse) => d.kept[d.tail]![1],
        'uint32_t getFIFOGreen()': (_m: Machine, d: Pulse) => d.kept[d.tail]![2],
        'void softReset()': (m: Machine, d: Pulse) => void d.write(m, 9, 0x40),
        'void shutDown()': part(9, 0x80, 0x80),
        'void wakeUp()': part(9, 0x80, 0),
        'void setLEDMode(uint8_t mode)': part(9, 7),
        'void setADCRange(uint8_t range)': part(10, 0x60),
        'void setSampleRate(uint8_t rate)': part(10, 0x1c),
        'void setPulseWidth(uint8_t width)': part(10, 3),
        'void setPulseAmplitudeRed(uint8_t value)': strength(0x0c),
        'void setPulseAmplitudeIR(uint8_t value)': strength(0x0d),
        'void setPulseAmplitudeGreen(uint8_t value)': strength(0x0e),
        'void setPulseAmplitudeProximity(uint8_t value)': strength(0x10),
        'void setProximityThreshold(uint8_t value)': strength(0x30),
        'void enableSlot(uint8_t slot, uint8_t light)': (m: Machine, d: Pulse, n: number, light: number) => d.slot(m, n, light),
        'void disableSlots()': (m: Machine, d: Pulse) => void (d.write(m, 0x11, 0), d.write(m, 0x12, 0)),
        'uint8_t getINT1()': (m: Machine, d: Pulse) => d.byte(m, 0),
        'uint8_t getINT2()': (m: Machine, d: Pulse) => d.byte(m, 1),
        ...onOff('AFULL', 2, 0x80),
        ...onOff('DATARDY', 2, 0x40),
        ...onOff('ALCOVF', 2, 0x20),
        ...onOff('PROXINT', 2, 0x10),
        ...onOff('DIETEMPRDY', 3, 2),
        ...onOff('FIFORollover', 8, 0x10),
        'void setFIFOAverage(uint8_t samples)': part(8, 0xe0),
        'void setFIFOAlmostFull(uint8_t samples)': part(8, 15),
        'uint8_t getWritePointer()': (m: Machine, d: Pulse) => d.byte(m, 4),
        'uint8_t getReadPointer()': (m: Machine, d: Pulse) => d.byte(m, 6),
        'void clearFIFO()': (m: Machine, d: Pulse) => d.empty(m),
        'float readTemperature()': (m: Machine, d: Pulse) => d.warmth(m, Math.fround),
        'float readTemperatureF()': (m: Machine, d: Pulse) => d.warmth(m, (c) => Math.fround(c * 1.8 + 32)),
        'uint8_t getRevisionID()': (m: Machine, d: Pulse) => d.byte(m, 0xfe),
        'uint8_t readPartID()': (m: Machine, d: Pulse) => d.byte(m, 0xff),
        'uint8_t readRegister8(uint8_t address, uint8_t place)': (m: Machine, d: Pulse, _address: number, at: number) => d.byte(m, at),
        'void writeRegister8(uint8_t address, uint8_t place, uint8_t value)': (m: Machine, d: Pulse, _address: number, at: number, value: number) => void d.write(m, at, value),
      },
    },
  },
  constants: { MAX30105_ADDRESS: 0x57, I2C_SPEED_STANDARD: ['uint32_t', 100000], I2C_SPEED_FAST: ['uint32_t', 400000], I2C_BUFFER_LENGTH: CHUNK },
  needs: ['Wire.h'],
};

export const HEART_RATE: Library = { functions: { 'bool checkForBeat(int32_t sample)': isBeat } };

export const OXYGEN: Library = {
  functions: Object.fromEntries(
    // The examples use small numbers on boards with little memory.
    ['uint32_t', 'uint16_t'].map((type) => [`void maxim_heart_rate_and_oxygen_saturation(${type}* ir, int32_t length, ${type}* red, int32_t* spo2, int8_t* validSPO2, int32_t* heartRate, int8_t* validHeartRate)`, (m: Machine, ...values: [unknown, number, unknown, unknown, unknown, unknown, unknown]) => oxygen(m, ...values)]),
  ),
  constants: { FreqS: ['int32_t', 25], BUFFER_SIZE: ['int32_t', 100] },
};
