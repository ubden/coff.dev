import type { Functions, Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { lowOf } from './motion-adxl345.ts';
import { Way } from './motion-link.ts';
import type { TwoWire } from './wire.ts';

/** The library of the maker for the LSM303AGR, as it is used for the chip on the back of the micro:bit. It is two sensors with an address each. */

const [OK, ERROR] = [0, 1];
/** Writes the values into the list of the program. */
const fill = (to: Ref, values: readonly number[]): void => values.forEach((v, i) => void (to.at[to.i + i] = v));

abstract class Side extends Way {
  /** Where the three axes lie. */
  protected abstract readonly axes: number;
  constructor(address: number, wire: Ref) {
    super(address, { wire: wire.at[wire.i] as TwoWire });
  }
  /** Each byte is asked for on its own. */
  raw(m: Machine): number[] {
    const bytes = Array.from({ length: 6 }, (_, i) => this.byte(m, this.axes + i));
    return [0, 2, 4].map((i) => lowOf(bytes, i));
  }
  /** The wires are not started here: that is the work of the program. */
  known(): void {
    this.begun = true;
  }
}

/** Measurements a second, and the number for each in the chip. */
const RATES = [1, 10, 25, 50, 100, 200, 400];
const RANGES = [2, 4, 8, 16];
/** Thousandths of g for one step, for each range: with 10 bits, with 8 and with 12. Table 3 of the datasheet. */
const STEPS = { normal: [3.9, 7.82, 15.63, 46.9], low: [15.63, 31.26, 62.52, 187.58], fine: [0.98, 1.95, 3.9, 11.72] };

class Pull extends Side {
  protected readonly axes = 0x28;
  private rate = 100;
  private on = false;
  constructor(wire: Ref) {
    super(0x19, wire);
  }

  start(m: Machine): number {
    this.known();
    this.change(m, 0x23, 0x80, 0x80);
    this.write(m, 0x2e, 0);
    this.change(m, 0x20, 0xf0, 0);
    this.change(m, 0x23, 0x30, 0);
    this.change(m, 0x20, 0x07, 0x07);
    [this.rate, this.on] = [100, false];
    return this.lost ? ERROR : OK;
  }
  enable(m: Machine, on: boolean): number {
    if (on === this.on) return OK;
    if (!on) this.rate = this.hertz(m);
    this.on = on;
    this.change(m, 0x20, 0xf0, on ? (RATES.indexOf(this.rate) + 1) << 4 : 0);
    return OK;
  }
  hertz(m: Machine): number {
    return RATES[(this.byte(m, 0x20) >> 4) - 1] ?? 0;
  }
  setRate(m: Machine, hertz: number): number {
    this.rate = RATES.find((r) => hertz <= r) ?? 400;
    if (this.on) this.change(m, 0x20, 0xf0, (RATES.indexOf(this.rate) + 1) << 4);
    return OK;
  }
  range(m: Machine): number {
    return (this.byte(m, 0x23) >> 4) & 3;
  }
  private way(m: Machine): { shift: number; steps: readonly number[] } {
    const fine = this.byte(m, 0x23) & 8;
    return fine ? { shift: 4, steps: STEPS.fine } : this.byte(m, 0x20) & 8 ? { shift: 8, steps: STEPS.low } : { shift: 6, steps: STEPS.normal };
  }
  step(m: Machine): number {
    return this.way(m).steps[this.range(m)]!;
  }
  steps(m: Machine): number[] {
    const { shift } = this.way(m);
    return this.raw(m).map((v) => v >> shift);
  }
}

const SPEEDS = [10, 20, 50, 100];

class North extends Side {
  protected readonly axes = 0x68;
  constructor(wire: Ref) {
    super(0x1e, wire);
  }
  start(m: Machine): number {
    this.known();
    this.change(m, 0x60, 3, 3);
    this.change(m, 0x62, 0x10, 0x10);
    this.change(m, 0x60, 0x0c, 0x0c);
    this.change(m, 0x62, 2, 0);
    return this.lost ? ERROR : OK;
  }
}

/** Thousandths of a gauss for one step. */
const GAUSS = 1.5;

const put = (to: Ref, value: number): number => {
  to.at[to.i] = value;
  return OK;
};
const common = (status: string): Functions => ({
  [`${status} ReadReg(uint8_t reg, uint8_t* data)`]: (m: Machine, d: Side, at: number, to: Ref) => put(to, d.byte(m, at)),
  [`${status} WriteReg(uint8_t reg, uint8_t data)`]: (m: Machine, d: Side, at: number, value: number) => (d.write(m, at, value), OK),
  [`${status} ReadID(uint8_t* p_id)`]: (m: Machine, d: Side, to: Ref) => put(to, d.byte(m, d instanceof Pull ? 0x0f : 0x4f)),
});

const status = (side: 'ACC' | 'MAG'): string => {
  const name = `LSM303AGR_${side}_STATUS`;
  return `typedef enum { ${name}_OK = 0, ${name}_ERROR, ${name}_TIMEOUT, ${name}_NOT_IMPLEMENTED } LSM303AGR_${side}_StatusTypeDef;`;
};
const A = 'LSM303AGR_ACC_StatusTypeDef';
const N = 'LSM303AGR_MAG_StatusTypeDef';

export const LSM303AGR: Record<string, Library> = {
  'LSM303AGR_ACC_Sensor.h': {
    code: status('ACC'),
    classes: {
      LSM303AGR_ACC_Sensor: {
        make: { '(TwoWire* i2c)': (_m: Machine, wire: Ref) => new Pull(wire) },
        methods: {
          ...common(A),
          [`${A} begin()`]: (m: Machine, d: Pull) => d.start(m),
          [`${A} end()`]: (m: Machine, d: Pull) => d.enable(m, false),
          [`${A} Enable()`]: (m: Machine, d: Pull) => d.enable(m, true),
          [`${A} Disable()`]: (m: Machine, d: Pull) => d.enable(m, false),
          [`${A} GetAxes(int32_t* pData)`]: (m: Machine, d: Pull, to: Ref) => {
            const step = d.step(m);
            fill(to, d.steps(m).map((v) => Math.trunc(v * step)));
            return OK;
          },
          [`${A} GetAxesRaw(int16_t* pData)`]: (m: Machine, d: Pull, to: Ref) => (fill(to, d.steps(m)), OK),
          [`${A} GetSensitivity(float* pfData)`]: (m: Machine, d: Pull, to: Ref) => put(to, Math.fround(d.step(m))),
          [`${A} GetODR(float* odr)`]: (m: Machine, d: Pull, to: Ref) => put(to, d.hertz(m)),
          [`${A} SetODR(float odr)`]: (m: Machine, d: Pull, hertz: number) => d.setRate(m, hertz),
          [`${A} GetFS(float* fullScale)`]: (m: Machine, d: Pull, to: Ref) => put(to, RANGES[d.range(m)]!),
          [`${A} SetFS(float fullScale)`]: (m: Machine, d: Pull, g: number) => {
            const i = RANGES.findIndex((r) => g <= r);
            d.change(m, 0x23, 0x30, (i < 0 ? 3 : i) << 4);
            return OK;
          },
        },
      },
    },
    needs: ['Wire.h'],
  },
  'LSM303AGR_MAG_Sensor.h': {
    code: status('MAG'),
    classes: {
      LSM303AGR_MAG_Sensor: {
        make: { '(TwoWire* i2c)': (_m: Machine, wire: Ref) => new North(wire) },
        methods: {
          ...common(N),
          [`${N} begin()`]: (m: Machine, d: North) => d.start(m),
          [`${N} end()`]: (m: Machine, d: North) => (d.change(m, 0x60, 3, 3), OK),
          [`${N} Enable()`]: (m: Machine, d: North) => (d.change(m, 0x60, 3, 0), OK),
          [`${N} Disable()`]: (m: Machine, d: North) => (d.change(m, 0x60, 3, 3), OK),
          [`${N} GetAxes(int32_t* pData)`]: (m: Machine, d: North, to: Ref) => (fill(to, d.raw(m).map((v) => Math.trunc(v * GAUSS))), OK),
          [`${N} GetAxesRaw(int16_t* pData)`]: (m: Machine, d: North, to: Ref) => (fill(to, d.raw(m)), OK),
          [`${N} GetSensitivity(float* pfData)`]: (_m: Machine, _d: North, to: Ref) => put(to, GAUSS),
          [`${N} GetODR(float* odr)`]: (m: Machine, d: North, to: Ref) => put(to, SPEEDS[(d.byte(m, 0x60) >> 2) & 3]!),
          [`${N} SetODR(float odr)`]: (m: Machine, d: North, hertz: number) => {
            const i = SPEEDS.findIndex((r) => hertz <= r);
            d.change(m, 0x60, 0x0c, (i < 0 ? 3 : i) << 2);
            return OK;
          },
          // The compass side has one range only.
          [`${N} GetFS(float* fullScale)`]: (_m: Machine, _d: North, to: Ref) => put(to, 50),
          [`${N} SetFS(float fullScale)`]: () => OK,
        },
      },
    },
    needs: ['Wire.h'],
  },
};
