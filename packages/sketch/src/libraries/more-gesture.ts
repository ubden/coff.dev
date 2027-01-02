import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { Link, put } from './measure-link.ts';

/** Microseconds between two looks at what the chip has stored, and after which nobody waits any longer. */
const [LOOK, LONGEST] = [30_000, 3_000_000];

/** Reads the sets of four numbers that the APDS-9960 has stored: up, down, left, right. */
export function setsOf(m: Machine, d: Link): number[][] {
  const sets: number[][] = [];
  // A small board takes 32 bytes at a time.
  for (let left = d.byte(m, 0xae); left > 0; left -= 8) {
    const bytes = d.read(m, 0xfc, Math.min(8, left) * 4);
    for (let i = 0; i < bytes.length; i += 4) sets.push(bytes.slice(i, i + 4));
  }
  return sets;
}

/** Which of two eyes sees more, in hundredths of what both see. */
const leans = (a: number, b: number): number => (a + b ? ((a - b) * 100) / (a + b) : 0);

/** Calls `look` with new sets every 30 ms until it knows an answer or the chip has nothing more to say. */
function follow(m: Machine, d: Link, look: (sets: number[][]) => number | undefined, end: () => number): number {
  if (!(d.byte(m, 0xaf) & 1)) return 0;
  m.wait = {
    until: m.time + LONGEST,
    each: LOOK,
    test: () => {
      const sets = setsOf(m, d);
      const found = look(sets);
      if (found !== undefined) return found;
      return d.byte(m, 0xaf) & 1 || d.byte(m, 0xab) & 1 ? undefined : end();
    },
    late: 0,
  };
  return 0;
}

/** `readGesture` of Adafruit_APDS9960: 1 up, 2 down, 3 left, 4 right. It knows the answer as soon as the other eye sees more. */
export function adafruitGesture(m: Machine, d: Link): number {
  const before = [0, 0];
  return follow(
    m,
    d,
    (sets) => {
      for (const [u, down, l, r] of sets as [number, number, number, number][]) {
        for (const [i, by] of [u - down, l - r].entries()) {
          if (Math.abs(by) <= 13) continue;
          const side = Math.sign(by);
          if (before[i] === -side) return i * 2 + (side < 0 ? 1 : 2);
          before[i] = side;
        }
      }
      return undefined;
    },
    () => 0,
  );
}

/** `readGesture` of SparkFun_APDS9960: 1 left, 2 right, 3 up, 4 down, 5 nearer, 6 away. It waits for the hand to go. */
function sparkfunGesture(m: Machine, d: Link): number {
  const all: [number, number, number, number][] = [];
  return follow(
    m,
    d,
    (sets) => {
      // Without an end somebody holds a hand still. The first and the last numbers are enough.
      all.push(...(sets.filter((s) => s.every((n) => n > 10)) as typeof all));
      if (all.length > 400) all.splice(100, all.length - 200);
      return undefined;
    },
    () => {
      const [first, last] = [all[0], all.at(-1)];
      if (!first || !last || all.length < 5) return 0;
      const up = leans(last[0], last[1]) - leans(first[0], first[1]);
      const left = leans(last[2], last[3]) - leans(first[2], first[3]);
      if (Math.abs(up) >= 20 || Math.abs(left) >= 20) return Math.abs(up) > Math.abs(left) ? (up < 0 ? 3 : 4) : left < 0 ? 1 : 2;
      const sum = (part: typeof all) => part.reduce((n, s) => n + s[0] + s[1] + s[2] + s[3], 0) / part.length;
      const third = Math.ceil(all.length / 3);
      const grows = sum(all.slice(-third)) - sum(all.slice(0, third));
      return Math.abs(grows) < 40 ? 0 : grows > 0 ? 5 : 6;
    },
  );
}

/** The way of the SparkFun library to its chip. */
class Spark extends Link {
  constructor() {
    super(0x39, 'init');
  }
  start(m: Machine): number {
    if (!this.begin(m, 0x39) || ![0xab, 0x9c].includes(this.byte(m, 0x92))) return 0;
    const settings: [number, ...number[]][] = [
      [0x80, 0], [0x81, 219], [0x83, 246], [0x8e, 0x87], [0x9d, 0, 0], [0x8d, 0x60], [0x8f, 0x09], [0x89, 0], [0x8b, 50],
      [0x84, 255, 255, 0, 0], [0x8c, 0x11], [0x90, 1], [0x9f, 0], [0xa0, 40, 30, 0x40, 0x41, 0, 0, 0xc9, 0], [0xa9, 0, 0, 0],
    ];
    for (const [at, ...bytes] of settings) this.write(m, at, ...bytes);
    return Number(!this.lost);
  }
  bit(m: Machine, at: number, mask: number, on: number | boolean): number {
    this.change(m, at, mask, on ? mask : 0);
    return Number(!this.lost);
  }
  set(m: Machine, at: number, ...bytes: number[]): number {
    return Number(this.write(m, at, ...bytes) === 0);
  }
  clear(m: Machine, at: number): number {
    return Number(this.wires(m).send(m, this.address, [at]) === 0);
  }
  gestures(m: Machine, alarm: number): number {
    this.set(m, 0x83, 255);
    this.set(m, 0x8e, 0x89);
    this.change(m, 0x90, 0x30, 0x30);
    this.bit(m, 0xab, 2, alarm);
    return this.bit(m, 0x80, 0x4d, 1);
  }
}

const reads = (at: number, mask = 255, shift = 0) => (m: Machine, d: Spark) => (d.byte(m, at) & mask) >> shift;
const sets = (at: number, mask = 255, shift = 0) => (m: Machine, d: Spark, value: number) => (mask === 255 ? d.set(m, at, value) : (d.change(m, at, mask, value << shift), Number(!d.lost)));
const turns = (at: number, mask: number, on: boolean) => (m: Machine, d: Spark) => d.bit(m, at, mask, on);
const light = (at: number) => (m: Machine, d: Spark, to: unknown) => {
  const [low, high] = d.read(m, at, 2) as [number, number];
  put(to, low | (high << 8));
  return Number(!d.lost);
};

/** SparkFun_APDS9960.h: nearness, light and the way a hand passes. */
export const SPARKFUN_APDS9960: Library = {
  classes: {
    SparkFun_APDS9960: {
      make: { '()': () => new Spark() },
      methods: {
        'bool init()': (m: Machine, d: Spark) => d.start(m),
        'uint8_t getMode()': reads(0x80),
        'bool setMode(uint8_t mode, uint8_t enable)': (m: Machine, d: Spark, mode: number, on: number) => (mode > 7 ? 0 : d.bit(m, 0x80, mode === 7 ? 127 : 1 << mode, on)),
        'bool enablePower()': turns(0x80, 1, true),
        'bool disablePower()': turns(0x80, 1, false),
        'bool enableLightSensor(bool interrupts = false)': (m: Machine, d: Spark, alarm: number) => (d.change(m, 0x8f, 3, 1), d.bit(m, 0x80, 0x10, alarm), d.bit(m, 0x80, 3, 1)),
        'bool disableLightSensor()': turns(0x80, 0x12, false),
        'bool enableProximitySensor(bool interrupts = false)': (m: Machine, d: Spark, alarm: number) => (d.change(m, 0x8f, 0xcc, 8), d.bit(m, 0x80, 0x20, alarm), d.bit(m, 0x80, 5, 1)),
        'bool disableProximitySensor()': turns(0x80, 0x24, false),
        'bool enableGestureSensor(bool interrupts = true)': (m: Machine, d: Spark, alarm: number) => d.gestures(m, alarm),
        'bool disableGestureSensor()': (m: Machine, d: Spark) => (d.bit(m, 0xab, 3, 0), d.bit(m, 0x80, 0x40, 0)),
        'uint8_t getLEDDrive()': reads(0x8f, 0xc0, 6),
        'bool setLEDDrive(uint8_t drive)': sets(0x8f, 0xc0, 6),
        'uint8_t getGestureLEDDrive()': reads(0xa3, 0x18, 3),
        'bool setGestureLEDDrive(uint8_t drive)': sets(0xa3, 0x18, 3),
        'uint8_t getAmbientLightGain()': reads(0x8f, 3),
        'bool setAmbientLightGain(uint8_t gain)': sets(0x8f, 3),
        'uint8_t getProximityGain()': reads(0x8f, 0x0c, 2),
        'bool setProximityGain(uint8_t gain)': sets(0x8f, 0x0c, 2),
        'uint8_t getGestureGain()': reads(0xa3, 0x60, 5),
        'bool setGestureGain(uint8_t gain)': sets(0xa3, 0x60, 5),
        'bool getLightIntLowThreshold(uint16_t& threshold)': light(0x84),
        'bool setLightIntLowThreshold(uint16_t threshold)': (m: Machine, d: Spark, n: number) => d.set(m, 0x84, n & 255, n >> 8),
        'bool getLightIntHighThreshold(uint16_t& threshold)': light(0x86),
        'bool setLightIntHighThreshold(uint16_t threshold)': (m: Machine, d: Spark, n: number) => d.set(m, 0x86, n & 255, n >> 8),
        'bool getProximityIntLowThreshold(uint8_t& threshold)': (m: Machine, d: Spark, to: unknown) => (put(to, d.byte(m, 0x89)), Number(!d.lost)),
        'bool setProximityIntLowThreshold(uint8_t threshold)': sets(0x89),
        'bool getProximityIntHighThreshold(uint8_t& threshold)': (m: Machine, d: Spark, to: unknown) => (put(to, d.byte(m, 0x8b)), Number(!d.lost)),
        'bool setProximityIntHighThreshold(uint8_t threshold)': sets(0x8b),
        'uint8_t getAmbientLightIntEnable()': reads(0x80, 0x10, 4),
        'bool setAmbientLightIntEnable(uint8_t enable)': sets(0x80, 0x10, 4),
        'uint8_t getProximityIntEnable()': reads(0x80, 0x20, 5),
        'bool setProximityIntEnable(uint8_t enable)': sets(0x80, 0x20, 5),
        'uint8_t getGestureIntEnable()': reads(0xab, 2, 1),
        'bool setGestureIntEnable(uint8_t enable)': sets(0xab, 2, 1),
        'bool clearAmbientLightInt()': (m: Machine, d: Spark) => d.clear(m, 0xe6),
        'bool clearProximityInt()': (m: Machine, d: Spark) => d.clear(m, 0xe5),
        'bool readAmbientLight(uint16_t& value)': light(0x94),
        'bool readRedLight(uint16_t& value)': light(0x96),
        'bool readGreenLight(uint16_t& value)': light(0x98),
        'bool readBlueLight(uint16_t& value)': light(0x9a),
        'bool readProximity(uint8_t& value)': (m: Machine, d: Spark, to: unknown) => (put(to, d.byte(m, 0x9c)), Number(!d.lost)),
        'bool isGestureAvailable()': (m: Machine, d: Spark) => d.byte(m, 0xaf) & 1,
        'int readGesture()': (m: Machine, d: Spark) => {
          if ((d.byte(m, 0x80) & 0x41) === 0x41) return sparkfunGesture(m, d);
          m.world.note('apds gesture', 'Hareketler kapalı. setup içinde enableGestureSensor(true); yaz.', 'Gestures are off. Write enableGestureSensor(true); in setup.');
          return 0;
        },
      },
    },
  },
  constants: {
    APDS9960_I2C_ADDR: 0x39, APDS9960_ID_1: 0xab, APDS9960_ID_2: 0x9c,
    DIR_NONE: 0, DIR_LEFT: 1, DIR_RIGHT: 2, DIR_UP: 3, DIR_DOWN: 4, DIR_NEAR: 5, DIR_FAR: 6, DIR_ALL: 7,
    OFF: 0, ON: 1, POWER: 0, AMBIENT_LIGHT: 1, PROXIMITY: 2, WAIT: 3, AMBIENT_LIGHT_INT: 4, PROXIMITY_INT: 5, GESTURE: 6, ALL: 7,
    NA_STATE: 0, NEAR_STATE: 1, FAR_STATE: 2, ALL_STATE: 3,
    LED_DRIVE_100MA: 0, LED_DRIVE_50MA: 1, LED_DRIVE_25MA: 2, LED_DRIVE_12_5MA: 3, LED_BOOST_100: 0, LED_BOOST_150: 1, LED_BOOST_200: 2, LED_BOOST_300: 3,
    GWTIME_0MS: 0, GWTIME_2_8MS: 1, GWTIME_5_6MS: 2, GWTIME_8_4MS: 3, GWTIME_14_0MS: 4, GWTIME_22_4MS: 5, GWTIME_30_8MS: 6, GWTIME_39_2MS: 7,
    PGAIN_1X: 0, PGAIN_2X: 1, PGAIN_4X: 2, PGAIN_8X: 3, AGAIN_1X: 0, AGAIN_4X: 1, AGAIN_16X: 2, AGAIN_64X: 3, GGAIN_1X: 0, GGAIN_2X: 1, GGAIN_4X: 2, GGAIN_8X: 3,
  },
  needs: ['Wire.h'],
};
