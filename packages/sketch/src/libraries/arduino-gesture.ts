import { digital, mode } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { Link, put } from './measure-link.ts';
import { setsOf } from './more-gesture.ts';
import type { TwoWire } from './wire.ts';

/** What the functions of this library say for a way: none is -1. */
const [NONE, UP, DOWN, LEFT, RIGHT] = [-1, 0, 1, 2, 3];
/** Below this number no eye sees a hand. */
const DARK = 30;

/**
 * The way of Arduino_APDS9960 to its chip. It switches light and nearness off after each result, and looks at the eyes only
 * while the program asks for a movement: how much more one eye sees than the one across, when the hand comes and when it goes.
 */
class Hands extends Link {
  /** Pin that goes to 0 when the chip has stored something. Below 0: there is none. */
  private alarm: number;
  private limit = 20;
  private found = NONE;
  /** No hand was there, and how the eyes differed when it came and the last time. */
  private empty = false;
  private came: readonly [number, number] = [0, 0];
  private left: readonly [number, number] = [0, 0];

  constructor(wire?: TwoWire, alarm = -1) {
    super(0x39, 'begin', 0, wire);
    this.alarm = alarm;
  }

  start(m: Machine): number {
    [this.found, this.empty, this.came, this.left] = [NONE, false, [0, 0], [0, 0]];
    if (!this.begin(m, 0x39) || this.byte(m, 0x92) !== 0xab) return 0;
    // All off, strong flashes, the alarm and the eyes on, 10 ms for the light and a gain of 16.
    for (const [at, byte] of [[0x80, 0], [0x83, 0xff], [0xa6, 0x8f], [0x8e, 0x8f], [0xab, 3], [0x80, 9], [0x81, 253], [0x8f, 2]] as const) this.write(m, at, byte);
    if (this.alarm >= 0) mode(m, this.alarm, 'in');
    m.time += 10_000;
    return Number(!this.lost);
  }
  listen(pin: number): void {
    this.alarm = pin;
  }
  sharp(percent: number): void {
    this.limit = 100 - Math.min(100, percent);
  }

  waves(m: Machine): number {
    this.change(m, 0x80, 0x40, 0x40);
    if (this.alarm >= 0 && digital(m, this.alarm) === 1) return 0;
    if (!(this.byte(m, 0xaf) & 1)) return Number(this.found !== NONE);
    for (const [u, d, l, r] of setsOf(m, this) as [number, number, number, number][]) this.look(u, d, l, r);
    return Number(this.found !== NONE);
  }
  private look(u: number, d: number, l: number, r: number): void {
    if (Math.max(u, d, l, r) < DARK) {
      this.empty = true;
      const [x, y] = [this.came[0] - this.left[0], this.came[1] - this.left[1]];
      if (Math.abs(x) > this.limit) this.found = x < 0 ? LEFT : RIGHT;
      if (Math.abs(y) > this.limit) this.found = y < 0 ? DOWN : UP;
      [this.came, this.left] = [[0, 0], [0, 0]];
      return;
    }
    this.left = [r - l, u - d];
    if (this.empty) this.came = this.left;
    this.empty = false;
  }
  way(): number {
    const { found } = this;
    this.found = NONE;
    return found;
  }

  /** Switches light (2) or nearness (4) on and says whether a result is there. */
  ready(m: Machine, what: 2 | 4): number {
    this.change(m, 0x80, what, what);
    return (this.byte(m, 0x93) & (what >> 1)) && !this.lost ? 1 : 0;
  }
  off(m: Machine, what: 2 | 4): void {
    this.change(m, 0x80, what, 0);
  }
  color(m: Machine, to: readonly unknown[]): number {
    const bytes = this.read(m, 0x94, 8);
    const well = !this.lost;
    const [clear, ...rest] = [0, 2, 4, 6].map((i) => (well ? bytes[i]! + 256 * bytes[i + 1]! : -1));
    [...rest, clear].forEach((n, i) => to[i] !== undefined && put(to[i], n));
    if (well) this.off(m, 2);
    return Number(well);
  }
  near(m: Machine): number {
    const byte = this.byte(m, 0x9c);
    if (this.lost) return -1;
    this.off(m, 4);
    return 255 - byte;
  }
}

/** Arduino_APDS9960.h: the sensor on the Nano 33 BLE Sense, which works with a module too. */
export const ARDUINO_APDS9960: Library = {
  classes: {
    APDS9960: {
      make: { '(TwoWire& wire, int alarm)': (_m: Machine, wire: Ref, alarm: number) => new Hands(wire.at[wire.i] as TwoWire, alarm) },
      methods: {
        'bool begin()': (m: Machine, d: Hands) => d.start(m),
        'void end()': (m: Machine, d: Hands) => void d.write(m, 0x80, 0),
        'int gestureAvailable()': (m: Machine, d: Hands) => d.waves(m),
        'int readGesture()': (_m: Machine, d: Hands) => d.way(),
        'void setGestureSensitivity(uint8_t percent)': (_m: Machine, d: Hands, percent: number) => d.sharp(percent),
        'int colorAvailable()': (m: Machine, d: Hands) => d.ready(m, 2),
        'bool readColor(int& r, int& g, int& b)': (m: Machine, d: Hands, ...to: unknown[]) => d.color(m, to),
        'bool readColor(int& r, int& g, int& b, int& c)': (m: Machine, d: Hands, ...to: unknown[]) => d.color(m, to),
        'int proximityAvailable()': (m: Machine, d: Hands) => d.ready(m, 4),
        'int readProximity()': (m: Machine, d: Hands) => d.near(m),
        'void setInterruptPin(int pin)': (_m: Machine, d: Hands, pin: number) => d.listen(pin),
        'bool setLEDBoost(uint8_t boost)': (m: Machine, d: Hands, boost: number) => (d.change(m, 0x90, 0x30, boost << 4), Number(!d.lost)),
      },
    },
  },
  objects: { APDS: ['APDS9960', () => new Hands()] },
  constants: { GESTURE_NONE: NONE, GESTURE_UP: UP, GESTURE_DOWN: DOWN, GESTURE_LEFT: LEFT, GESTURE_RIGHT: RIGHT },
  needs: ['Wire.h'],
};
