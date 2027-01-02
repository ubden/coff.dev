import { after, takes } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { enumOf, Link, put } from './measure-link.ts';
import { adafruitGesture } from './more-gesture.ts';
import type { TwoWire } from './wire.ts';

/** Words with the low byte first, as these two chips store them. */
const words = (bytes: readonly number[]): number[] => Array.from({ length: bytes.length >> 1 }, (_, i) => bytes[2 * i]! + 256 * bytes[2 * i + 1]!);

/** Brightness as the maker of the chips works it out of the counts. */
const luxOf = (r: number, g: number, b: number): number => -0.32466 * r + 1.57837 * g - 0.73191 * b;

/** Color temperature in kelvin: a candle has 1800, daylight 6500. */
function kelvinOf(r: number, g: number, b: number): number {
  const [x, y, z] = [-0.14282 * r + 1.54924 * g - 0.95641 * b, luxOf(r, g, b), -0.68202 * r + 0.77073 * g + 0.56332 * b];
  const sum = x + y + z;
  if (!sum) return 0;
  // The formula of McCamy, from the place of the color between red, green and blue.
  const n = (x / sum - 0.332) / (0.1858 - y / sum);
  return whole(449 * n ** 3 + 3525 * n ** 2 + 6823.3 * n + 5520.33);
}
/** As the program gets it when a number goes into 16 bits without a sign. */
const whole = (n: number): number => Math.trunc(n) & 0xffff;

/** The bit that starts each message to the TCS34725. */
const ORDER = 0x80;

class Color extends Link {
  time: number;
  gain: number;
  constructor(time: number, gain: number) {
    super(0x29);
    this.time = time;
    this.gain = gain;
  }
  /** Microseconds until a measurement is surely over. */
  get rest(): number {
    return (Math.floor(((256 - this.time) * 12) / 5) + 1) * 1000;
  }
  get(m: Machine, at: number): number {
    return this.byte(m, ORDER | at);
  }
  set(m: Machine, at: number, byte: number): void {
    this.write(m, ORDER | at, byte);
  }
  /** Clear, red, green and blue. */
  all(m: Machine): [number, number, number, number] {
    return [0x14, 0x16, 0x18, 0x1a].map((at) => words(this.read(m, ORDER | at, 2))[0]!) as [number, number, number, number];
  }
  start(m: Machine, address: number, wire?: TwoWire): number {
    if (!this.begin(m, address, wire) || ![0x44, 0x4d, 0x10].includes(this.get(m, 0x12))) return 0;
    this.set(m, 1, this.time);
    this.set(m, 0x0f, this.gain);
    return this.on(m, 1);
  }
  on(m: Machine, value: number): number {
    this.set(m, 0, 1);
    m.time += 3000;
    this.set(m, 0, 3);
    return after(m, this.rest, () => value);
  }
  off(m: Machine): void {
    this.set(m, 0, this.get(m, 0) & ~3);
  }
  /** Reads all four and waits until the next ones are there. */
  give(m: Machine, to: Ref[], then: () => void = () => undefined): void {
    const [c, r, g, b] = this.all(m);
    [r, g, b, c].forEach((n, i) => put(to[i], n));
    if (this.begun)
      after(m, this.rest, () => {
        then();
        return 0;
      });
  }
}

const TIMES = { '2_4MS': 0xff, '24MS': 0xf6, '50MS': 0xeb, '60MS': 0xe7, '101MS': 0xd6, '120MS': 0xce, '154MS': 0xc0, '180MS': 0xb5, '199MS': 0xad, '240MS': 0x9c, '300MS': 0x83, '360MS': 0x6a, '401MS': 0x59, '420MS': 0x51, '480MS': 0x38, '499MS': 0x30, '540MS': 0x1f, '600MS': 0x06, '614MS': 0x00 };

export const TCS34725: Library = {
  code: enumOf('tcs34725Gain_t', 'TCS34725_GAIN_1X TCS34725_GAIN_4X TCS34725_GAIN_16X TCS34725_GAIN_60X'),
  classes: {
    Adafruit_TCS34725: {
      make: { '(uint8_t time = 255, tcs34725Gain_t gain = 0)': (_m: Machine, time: number, gain: number) => new Color(time, gain) },
      methods: {
        'bool begin(uint8_t address = 41)': (m: Machine, d: Color, address: number) => d.start(m, address),
        'bool begin(uint8_t address, TwoWire wire)': (m: Machine, d: Color, address: number, wire: TwoWire) => d.start(m, address, wire),
        'bool init()': (m: Machine, d: Color) => d.start(m, d.address),
        'void setIntegrationTime(uint8_t time)': (m: Machine, d: Color, time: number) => {
          d.time = time;
          d.set(m, 1, time);
        },
        'void setGain(tcs34725Gain_t gain)': (m: Machine, d: Color, gain: number) => {
          d.gain = gain;
          d.set(m, 0x0f, gain);
        },
        'void getRawData(uint16_t* r, uint16_t* g, uint16_t* b, uint16_t* c)': (m: Machine, d: Color, ...to: Ref[]) => d.give(m, to),
        'void getRawDataOneShot(uint16_t* r, uint16_t* g, uint16_t* b, uint16_t* c)': (m: Machine, d: Color, ...to: Ref[]) => {
          d.set(m, 0, 1);
          m.time += 3000;
          d.set(m, 0, 3);
          after(m, d.rest, () => {
            const [c, r, g, b] = d.all(m);
            [r, g, b, c].forEach((n, i) => put(to[i], n));
            m.time += d.rest;
            d.off(m);
            return 0;
          });
        },
        'void getRGB(float* r, float* g, float* b)': (m: Machine, d: Color, ...to: Ref[]) => {
          const [c, ...colors] = d.all(m);
          colors.forEach((n, i) => put(to[i], c ? Math.fround((n / c) * 255) : 0));
          if (d.begun) after(m, d.rest, () => 0);
        },
        'uint16_t calculateColorTemperature(uint16_t r, uint16_t g, uint16_t b)': (m: Machine, _d: Color, r: number, g: number, b: number) => (takes(m, 250), kelvinOf(r, g, b)),
        'uint16_t calculateColorTemperature_dn40(uint16_t r, uint16_t g, uint16_t b, uint16_t c)': (m: Machine, d: Color, r: number, g: number, b: number, c: number) => {
          takes(m, 60);
          const steps = 256 - d.time;
          // With a short time the numbers bend before the end of the range.
          const most = steps > 63 ? 65535 : 1024 * steps * 0.75;
          if (!c || c >= most) return 0;
          const heat = Math.max(0, Math.floor((r + g + b - c) / 2));
          return r - heat ? whole(Math.floor((3810 * (b - heat)) / (r - heat)) + 1391) : 0;
        },
        'uint16_t calculateLux(uint16_t r, uint16_t g, uint16_t b)': (m: Machine, _d: Color, r: number, g: number, b: number) => (takes(m, 50), whole(luxOf(r, g, b))),
        'void write8(uint8_t place, uint8_t value)': (m: Machine, d: Color, at: number, value: number) => d.set(m, at, value),
        'uint8_t read8(uint8_t place)': (m: Machine, d: Color, at: number) => d.get(m, at),
        'uint16_t read16(uint8_t place)': (m: Machine, d: Color, at: number) => words(d.read(m, ORDER | at, 2))[0],
        'void setInterrupt(bool on)': (m: Machine, d: Color, on: number) => d.set(m, 0, (d.get(m, 0) & ~0x10) | (on ? 0x10 : 0)),
        'void clearInterrupt()': (m: Machine, d: Color) => void d.wires(m).send(m, d.address, [0xe6]),
        'void setIntLimits(uint16_t low, uint16_t high)': (m: Machine, d: Color, low: number, high: number) => [low & 255, low >> 8, high & 255, high >> 8].forEach((byte, i) => d.set(m, 4 + i, byte)),
        'void enable()': (m: Machine, d: Color) => void d.on(m, 0),
        'void disable()': (m: Machine, d: Color) => d.off(m),
      },
    },
  },
  constants: { TCS34725_ADDRESS: 0x29, ...Object.fromEntries(Object.entries(TIMES).map(([name, value]) => [`TCS34725_INTEGRATIONTIME_${name}`, value])) },
  needs: ['Wire.h'],
};

/** The APDS-9960. */
class Near extends Link {
  constructor() {
    super(0x39);
  }
  time(m: Machine, ms: number): void {
    // One step is 2.78 ms. The register counts down from 256.
    this.write(m, 0x81, Math.trunc(256 - Math.min(256, Math.max(0, ms / 2.78))) & 255);
  }
  start(m: Machine, ms: number, gain: number, address: number, wire?: TwoWire): number {
    if (!this.begin(m, address, wire) || this.byte(m, 0x92) !== 0xab) return 0;
    this.time(m, ms);
    this.change(m, 0x8f, 3, gain);
    this.clear(m);
    this.write(m, 0x80, 0);
    // Movements: from this nearness on, four sets before it says something, gain 4, ten pulses of 32 µs.
    this.write(m, 0xa0, 50, 0, 0x40, 0x40);
    this.write(m, 0xa6, 0xc9);
    return after(m, 10_000, () => {
      this.write(m, 0x80, 1);
      m.time += 10_000;
      return 1;
    });
  }
  clear(m: Machine): void {
    this.wires(m).send(m, this.address, [0xe7]);
  }
}

const flag = (at: number, bit: number) => (m: Machine, d: Near) => Number((d.byte(m, at) & bit) !== 0);
const turn = (at: number, mask: number) => (m: Machine, d: Near, on: number) => void d.change(m, at, mask, on ? mask : 0);
const field = (at: number, mask: number, shift: number) => ({ get: (m: Machine, d: Near) => (d.byte(m, at) & mask) >> shift, set: (m: Machine, d: Near, value: number) => void d.change(m, at, mask, value << shift) });
const nearGain = field(0x8f, 0x0c, 2);
const lightGain = field(0x8f, 0x03, 0);
const names = (start: string, list: string) => list.split(' ').map((n) => `APDS9960_${start}_${n}`).join(' ');

export const APDS9960: Library = {
  code: `
${enumOf('apds9960AGain_t', names('AGAIN', '1X 4X 16X 64X'))}
${enumOf('apds9960PGain_t', names('PGAIN', '1X 2X 4X 8X'))}
${enumOf('apds9960PPulseLen_t', names('PPULSELEN', '4US 8US 16US 32US'))}
${enumOf('apds9960LedDrive_t', names('LEDDRIVE', '100MA 50MA 25MA 12MA'))}
enum { APDS9960_DIMENSIONS_ALL = 0, APDS9960_DIMENSIONS_UP_DOWM, APDS9960_GESTURE_DIMENSIONS_LEFT_RIGHT };
enum { APDS9960_GFIFO_1 = 0, APDS9960_GFIFO_4, APDS9960_GFIFO_8, APDS9960_GFIFO_16 };
enum { APDS9960_GGAIN_1 = 0, APDS9960_GGAIN_2, APDS9960_GGAIN_4, APDS9960_GGAIN_8 };
${enumOf('apds9960LedBoost_t', names('LEDBOOST', '100PCNT 150PCNT 200PCNT 300PCNT'))}`,
  classes: {
    Adafruit_APDS9960: {
      make: { '()': () => new Near() },
      methods: {
        'bool begin(uint16_t ms = 10, apds9960AGain_t gain = 1, uint8_t address = 57)': (m: Machine, d: Near, ms: number, gain: number, address: number) => d.start(m, ms, gain, address),
        'bool begin(uint16_t ms, apds9960AGain_t gain, uint8_t address, TwoWire wire)': (m: Machine, d: Near, ms: number, gain: number, address: number, wire: TwoWire) => d.start(m, ms, gain, address, wire),
        'void setADCIntegrationTime(uint16_t ms)': (m: Machine, d: Near, ms: number) => d.time(m, ms),
        'float getADCIntegrationTime()': (m: Machine, d: Near) => Math.fround((256 - d.byte(m, 0x81)) * 2.78),
        'void setADCGain(apds9960AGain_t gain)': lightGain.set,
        'apds9960AGain_t getADCGain()': lightGain.get,
        'void setLED(apds9960LedDrive_t drive, apds9960LedBoost_t boost)': (m: Machine, d: Near, drive: number, boost: number) => {
          d.change(m, 0x90, 0x30, boost << 4);
          d.change(m, 0x8f, 0xc0, drive << 6);
        },
        'void enableProximity(bool on = true)': turn(0x80, 4),
        'void setProxGain(apds9960PGain_t gain)': nearGain.set,
        'apds9960PGain_t getProxGain()': nearGain.get,
        'void setProxPulse(apds9960PPulseLen_t length, uint8_t pulses)': (m: Machine, d: Near, length: number, pulses: number) => void d.write(m, 0x8e, (length << 6) | (Math.min(64, Math.max(1, pulses)) - 1)),
        'void enableProximityInterrupt()': (m: Machine, d: Near) => {
          d.change(m, 0x80, 0x20, 0x20);
          d.clear(m);
        },
        'void disableProximityInterrupt()': (m: Machine, d: Near) => void d.change(m, 0x80, 0x20, 0),
        'uint8_t readProximity()': (m: Machine, d: Near) => d.byte(m, 0x9c),
        'void setProximityInterruptThreshold(uint8_t low, uint8_t high, uint8_t persistence = 4)': (m: Machine, d: Near, low: number, high: number, times: number) => {
          d.write(m, 0x89, low);
          d.write(m, 0x8b, high);
          d.change(m, 0x8c, 0xf0, Math.min(7, times) << 4);
        },
        'bool getProximityInterrupt()': flag(0x93, 0x20),
        'void enableGesture(bool on = true)': (m: Machine, d: Near, on: number) => {
          if (!on) d.change(m, 0xab, 1, 0);
          d.change(m, 0x80, 0x40, on ? 0x40 : 0);
        },
        'void setGestureDimensions(uint8_t dims)': (m: Machine, d: Near, dims: number) => void d.change(m, 0xaa, 3, dims),
        'void setGestureFIFOThreshold(uint8_t sets)': (m: Machine, d: Near, sets: number) => void d.change(m, 0xa2, 0xc0, sets << 6),
        'void setGestureGain(uint8_t gain)': (m: Machine, d: Near, gain: number) => void d.change(m, 0xa3, 0x60, gain << 5),
        'void setGestureProximityThreshold(uint8_t near)': (m: Machine, d: Near, near: number) => void d.write(m, 0xa0, near),
        'void setGestureOffset(uint8_t up, uint8_t down, uint8_t left, uint8_t right)': (m: Machine, d: Near, up: number, down: number, left: number, right: number) => {
          d.write(m, 0xa4, up, down);
          d.write(m, 0xa7, left);
          d.write(m, 0xa9, right);
        },
        'bool gestureValid()': flag(0xaf, 1),
        'uint8_t readGesture()': (m: Machine, d: Near) => {
          const on = d.byte(m, 0x80);
          // The chip looks for a hand with its nearness sensor, so that one has to run as well.
          if (!(on & 0x40)) m.world.note('apds gesture', 'Hareketler kapalı. setup içinde enableGesture(true); yaz.', 'Gestures are off. Write enableGesture(true); in setup.');
          else if (!(on & 4)) m.world.note('apds gesture', 'Çip eli yakınlık sensörüyle fark eder, o ise kapalı. setup içinde enableProximity(true); da yaz.', 'The chip notices a hand with its proximity sensor, and that one is off. Write enableProximity(true); in setup as well.');
          return adafruitGesture(m, d);
        },
        'void resetCounts()': () => 0,
        'void enableColor(bool on = true)': turn(0x80, 2),
        'bool colorDataReady()': flag(0x93, 1),
        'void getColorData(uint16_t* r, uint16_t* g, uint16_t* b, uint16_t* c)': (m: Machine, d: Near, ...to: Ref[]) => {
          const [c, r, g, b] = [0x94, 0x96, 0x98, 0x9a].map((at) => words(d.read(m, at, 2))[0]!) as [number, number, number, number];
          [r, g, b, c].forEach((n, i) => put(to[i], n));
        },
        'uint16_t calculateColorTemperature(uint16_t r, uint16_t g, uint16_t b)': (m: Machine, _d: Near, r: number, g: number, b: number) => (takes(m, 250), kelvinOf(r, g, b)),
        'uint16_t calculateLux(uint16_t r, uint16_t g, uint16_t b)': (m: Machine, _d: Near, r: number, g: number, b: number) => (takes(m, 50), whole(luxOf(r, g, b))),
        'void enableColorInterrupt()': (m: Machine, d: Near) => void d.change(m, 0x80, 0x10, 0x10),
        'void disableColorInterrupt()': (m: Machine, d: Near) => void d.change(m, 0x80, 0x10, 0),
        'void clearInterrupt()': (m: Machine, d: Near) => d.clear(m),
        'void setIntLimits(uint16_t low, uint16_t high)': (m: Machine, d: Near, low: number, high: number) => void d.write(m, 0x84, low & 255, low >> 8, high & 255, high >> 8),
        'void enable(bool on = true)': turn(0x80, 1),
      },
    },
  },
  constants: { APDS9960_ADDRESS: 0x39, APDS9960_UP: 1, APDS9960_DOWN: 2, APDS9960_LEFT: 3, APDS9960_RIGHT: 4 },
  needs: ['Wire.h'],
};
