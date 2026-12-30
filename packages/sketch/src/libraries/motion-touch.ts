import { takes } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { Link } from './measure-link.ts';
import { lowOf } from './motion-adxl345.ts';
import type { TwoWire } from './wire.ts';

/** Places of the chip by the names that the library gives them. */
const PLACES = {
  TOUCHSTATUS_L: 0x00, TOUCHSTATUS_H: 0x01, FILTDATA_0L: 0x04, FILTDATA_0H: 0x05, BASELINE_0: 0x1e, MHDR: 0x2b, NHDR: 0x2c, NCLR: 0x2d, FDLR: 0x2e, MHDF: 0x2f, NHDF: 0x30, NCLF: 0x31, FDLF: 0x32, NHDT: 0x33, NCLT: 0x34, FDLT: 0x35,
  TOUCHTH_0: 0x41, RELEASETH_0: 0x42, DEBOUNCE: 0x5b, CONFIG1: 0x5c, CONFIG2: 0x5d, ECR: 0x5e, CHARGECURR_0: 0x5f, CHARGETIME_1: 0x6c, GPIODIR: 0x76, GPIOEN: 0x77, GPIOSET: 0x78, GPIOCLR: 0x79, GPIOTOGGLE: 0x7a, AUTOCONFIG0: 0x7b, AUTOCONFIG1: 0x7c, UPLIMIT: 0x7d, LOWLIMIT: 0x7e, TARGETLIMIT: 0x7f, SOFTRESET: 0x80,
};

class Touch extends Link {
  constructor() {
    super(0x5a);
  }
  start(m: Machine, address: number, wire: Ref | undefined, touch: number, release: number, auto: number): number {
    if (!this.begin(m, address, wire?.at[wire.i] as TwoWire | undefined)) return 0;
    this.set(m, PLACES.SOFTRESET, 0x63);
    takes(m, 1000, 1000);
    this.set(m, PLACES.ECR, 0);
    if (this.byte(m, PLACES.CONFIG2) !== 0x24) return 0;
    this.borders(m, touch, release);
    // How the chip goes after slow changes, and 16 microamperes for half a microsecond once in a millisecond.
    const ways: [number, number][] = [[PLACES.MHDR, 1], [PLACES.NHDR, 1], [PLACES.NCLR, 14], [PLACES.FDLR, 0], [PLACES.MHDF, 1], [PLACES.NHDF, 5], [PLACES.NCLF, 1], [PLACES.FDLF, 0], [PLACES.NHDT, 0], [PLACES.NCLT, 0], [PLACES.FDLT, 0], [PLACES.DEBOUNCE, 0], [PLACES.CONFIG1, 0x10], [PLACES.CONFIG2, 0x20]];
    for (const [at, value] of ways) this.set(m, at, value);
    this.auto(m, auto);
    this.set(m, PLACES.ECR, 0x8c);
    return 1;
  }
  /** Most places can only be written while the chip rests, so the library stops it for a moment. */
  set(m: Machine, at: number, value: number): void {
    const was = this.byte(m, PLACES.ECR);
    const stops = at !== PLACES.ECR && !(at >= 0x73 && at <= PLACES.GPIOTOGGLE);
    if (stops) this.write(m, PLACES.ECR, 0);
    this.write(m, at, value);
    if (stops) this.write(m, PLACES.ECR, was);
  }
  borders(m: Machine, touch: number, release: number): void {
    for (let i = 0; i < 12; i++) {
      this.set(m, PLACES.TOUCHTH_0 + 2 * i, touch);
      this.set(m, PLACES.RELEASETH_0 + 2 * i, release);
    }
  }
  auto(m: Machine, on: number): void {
    this.set(m, PLACES.AUTOCONFIG0, on ? 0x0b : 0x0a);
    if (!on) return;
    this.set(m, PLACES.UPLIMIT, 200);
    this.set(m, PLACES.TARGETLIMIT, 180);
    this.set(m, PLACES.LOWLIMIT, 130);
  }
  two(m: Machine, at: number): number {
    return lowOf(this.read(m, at, 2)) & 0xffff;
  }
}

const borders = (m: Machine, d: Touch, touch: number, release: number): void => d.borders(m, touch, release);

/** Adafruit_MPR121.h. */
export const ADAFRUIT_MPR121: Library = {
  classes: {
    Adafruit_MPR121: {
      make: { '()': () => new Touch() },
      methods: {
        'bool begin(uint8_t i2caddr = 90)': (m: Machine, d: Touch, address: number) => d.start(m, address, undefined, 12, 6, 0),
        'bool begin(uint8_t i2caddr, TwoWire* theWire, uint8_t touchThreshold = 12, uint8_t releaseThreshold = 6, bool autoconfig = false)': (m: Machine, d: Touch, address: number, wire: Ref, touch: number, release: number, auto: number) => d.start(m, address, wire, touch, release, auto),
        'uint16_t touched()': (m: Machine, d: Touch) => d.two(m, PLACES.TOUCHSTATUS_L) & 0x0fff,
        'uint16_t filteredData(uint8_t t)': (m: Machine, d: Touch, pad: number) => (pad > 12 ? 0 : d.two(m, PLACES.FILTDATA_0L + pad * 2)),
        'uint16_t baselineData(uint8_t t)': (m: Machine, d: Touch, pad: number) => (pad > 12 ? 0 : d.byte(m, PLACES.BASELINE_0 + pad) << 2),
        'void setThresholds(uint8_t touch, uint8_t release)': borders,
        'void setThreshholds(uint8_t touch, uint8_t release)': borders,
        'void setAutoconfig(bool autoconfig)': (m: Machine, d: Touch, on: number) => d.auto(m, on),
        'uint8_t readRegister8(uint8_t reg)': (m: Machine, d: Touch, at: number) => d.byte(m, at),
        'uint16_t readRegister16(uint8_t reg)': (m: Machine, d: Touch, at: number) => d.two(m, at),
        'void writeRegister(uint8_t reg, uint8_t value)': (m: Machine, d: Touch, at: number, value: number) => d.set(m, at, value),
      },
    },
  },
  constants: { MPR121_I2CADDR_DEFAULT: 0x5a, MPR121_TOUCH_THRESHOLD_DEFAULT: 12, MPR121_RELEASE_THRESHOLD_DEFAULT: 6, ...Object.fromEntries(Object.entries(PLACES).map(([name, at]) => [`MPR121_${name}`, at])) },
  needs: ['Wire.h'],
};
