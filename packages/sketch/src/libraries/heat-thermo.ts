import { after, takes } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { enumOf, pairOf, signedOf, until } from './measure-link.ts';
import { outputs, shift, SPI_OBJECT, type Spi } from './spi.ts';

/** How a program reaches such a chip: over the SPI pins of the board or over any four pins. */
type Way = { select: number } & ({ spi: Spi } | { clock: number; back: number; out?: number });

const fahrenheit = (celsius: number): number => (celsius * 9) / 5 + 32;

/** The MAX6675 library moves the pins itself, 10 microseconds for each step. */
const SLOW = 5e4;

class Six {
  readonly way: Way & { clock: number; back: number };
  constructor(m: Machine, clock: number, select: number, back: number) {
    this.way = { clock, select, back };
    outputs(m, select, clock);
  }
  /** Not a number while the probe has no contact. */
  celsius(m: Machine): number {
    const { clock, select, back } = this.way;
    const word = pairOf(shift(m, { clock, in: back, select }, [0, 0], SLOW));
    return word & 4 ? NaN : (word >> 3) / 4;
  }
}

export const MAX6675: Library = {
  classes: {
    MAX6675: {
      make: { '(int8_t clock, int8_t select, int8_t data)': (m: Machine, clock: number, select: number, back: number) => new Six(m, clock, select, back) },
      methods: {
        'float readCelsius()': (m: Machine, d: Six) => d.celsius(m),
        'float readFahrenheit()': (m: Machine, d: Six) => fahrenheit(d.celsius(m)),
        'float readFarenheit()': (m: Machine, d: Six) => fahrenheit(d.celsius(m)),
      },
    },
  },
};

/** What the libraries for the other three chips share. */
class Chip {
  readonly way: Way;
  begun = false;
  constructor(way: Way) {
    this.way = way;
  }
  open(m: Machine): void {
    const { way } = this;
    this.begun = true;
    if ('spi' in way) {
      if (!way.spi.of(m).begun) way.spi.begin(m);
      outputs(m, way.select);
    } else outputs(m, way.select, way.clock, way.out);
  }
  /** One message: CS goes down, the bytes go out and others come in, CS goes up. */
  talk(m: Machine, bytes: readonly number[]): number[] {
    const { way } = this;
    if (!this.begun) {
      m.world.note(`thermo ${way.select}`, 'Sensör okunamıyor, çünkü setup içinde ….begin() yok.', 'The sensor cannot be read because ….begin() is missing in setup.');
      return bytes.map(() => 0);
    }
    if ('spi' in way) {
      way.spi.speed(m, 1e6);
      return way.spi.swap(m, bytes, way.select);
    }
    return shift(m, { clock: way.clock, in: way.back, out: way.out, select: way.select }, bytes, 1e5);
  }
  read(m: Machine, at: number, count = 1): number[] {
    return this.talk(m, [at, ...new Array<number>(count).fill(255)]).slice(1);
  }
  byte(m: Machine, at: number): number {
    return this.read(m, at)[0]!;
  }
  write(m: Machine, at: number, ...bytes: number[]): void {
    this.talk(m, [at | 0x80, ...bytes]);
  }
  change(m: Machine, at: number, mask: number, bits: number): void {
    this.write(m, at, (this.byte(m, at) & ~mask) | (bits & mask));
  }
}

class Fifty extends Chip {
  /** The faults for which the program gets no number. */
  mask = 7;
  bits(m: Machine): number {
    // This library begins by itself.
    if (!this.begun) this.open(m);
    return this.talk(m, [255, 255, 255, 255]).reduce((sum, b) => (sum << 8) | b, 0);
  }
  celsius(m: Machine): number {
    const bits = this.bits(m);
    return bits & this.mask ? NaN : (bits >> 18) / 4;
  }
}

export const MAX31855: Library = {
  constants: { MAX31855_FAULT_NONE: 0, MAX31855_FAULT_OPEN: 1, MAX31855_FAULT_SHORT_GND: 2, MAX31855_FAULT_SHORT_VCC: 4, MAX31855_FAULT_ALL: 7 },
  classes: {
    Adafruit_MAX31855: {
      make: {
        '(int8_t clock, int8_t select, int8_t data)': (_m: Machine, clock: number, select: number, back: number) => new Fifty({ clock, select, back }),
        '(int8_t select)': (_m: Machine, select: number) => new Fifty({ select, spi: SPI_OBJECT }),
        '(int8_t select, SPIClass* spi)': (_m: Machine, select: number, spi: unknown) => new Fifty({ select, spi: spiOf(spi) }),
      },
      methods: {
        'bool begin()': (m: Machine, d: Fifty) => (d.open(m), 1),
        'double readInternal()': (m: Machine, d: Fifty) => ((d.bits(m) << 16) >> 20) / 16,
        'double readCelsius()': (m: Machine, d: Fifty) => d.celsius(m),
        'double readFahrenheit()': (m: Machine, d: Fifty) => fahrenheit(d.celsius(m)),
        'uint8_t readError()': (m: Machine, d: Fifty) => d.bits(m) & 7,
        'void setFaultChecks(uint8_t faults)': (_m: Machine, d: Fifty, faults: number) => void (d.mask = faults & 7),
      },
    },
  },
  needs: ['SPI.h'],
};

/** The SPI object that a program hands over as `&SPI`. */
function spiOf(pointer: unknown): Spi {
  const { at, i } = pointer as { at?: ArrayLike<unknown>; i?: number };
  return (at ? at[i ?? 0] : pointer) as Spi;
}
const PINS = '(int8_t select, int8_t mosi, int8_t miso, int8_t clock)';
/** The three ways to name the pins that the next two libraries know. */
const ways = <T extends Chip>(Kind: new (way: Way) => T): Functions => ({
  '(int8_t select)': (_m: Machine, select: number) => new Kind({ select, spi: SPI_OBJECT }),
  '(int8_t select, SPIClass* spi)': (_m: Machine, select: number, spi: unknown) => new Kind({ select, spi: spiOf(spi) }),
  [PINS]: (_m: Machine, select: number, out: number, back: number, clock: number) => new Kind({ select, out, back, clock }),
});

const [ONCE, ALWAYS] = [0, 2];

class Any extends Chip {
  mode = ONCE;
  begin(m: Machine): number {
    this.open(m);
    this.write(m, 2, 0);
    this.write(m, 0, 0x10);
    this.write(m, 9, 0);
    this.type(m, 3);
    this.choose(m, ONCE);
    return 1;
  }
  type(m: Machine, type: number): void {
    this.change(m, 1, 0x0f, type);
  }
  choose(m: Machine, mode: number): void {
    this.mode = mode;
    // Whoever measures all the time asks for no single measurement.
    this.change(m, 0, 0xc0, mode === ALWAYS ? 0x80 : 0);
  }
  ask(m: Machine): void {
    this.change(m, 0, 0xc0, 0x40);
  }
  done(m: Machine): boolean {
    return !(this.byte(m, 0) & 0x40);
  }
  /** Measures first if the mode wants it, and waits up to a quarter of a second. */
  give(m: Machine, value: () => number): number {
    if (this.mode !== ONCE || !this.begun) return value();
    this.ask(m);
    return until(m, 250e3, 10e3, () => (this.done(m) ? value() : undefined), NaN) as number;
  }
}

const sixteenth = (m: Machine, d: Any, at: number, degrees: number): void => {
  const n = Math.max(-32768, Math.min(32767, Math.trunc(degrees * 16)));
  d.write(m, at, (n >> 8) & 255);
  d.write(m, at + 1, n & 255);
};

export const MAX31856: Library = {
  code: `
${enumOf('max31856_noise_filter_t', 'MAX31856_NOISE_FILTER_50HZ MAX31856_NOISE_FILTER_60HZ')}
${enumOf('max31856_conversion_mode_t', 'MAX31856_ONESHOT MAX31856_ONESHOT_NOWAIT MAX31856_CONTINUOUS')}
typedef enum { MAX31856_TCTYPE_B, MAX31856_TCTYPE_E, MAX31856_TCTYPE_J, MAX31856_TCTYPE_K, MAX31856_TCTYPE_N, MAX31856_TCTYPE_R, MAX31856_TCTYPE_S, MAX31856_TCTYPE_T, MAX31856_VMODE_G8 = 8, MAX31856_VMODE_G32 = 12 } max31856_thermocoupletype_t;`,
  constants: { MAX31856_FAULT_CJRANGE: 0x80, MAX31856_FAULT_TCRANGE: 0x40, MAX31856_FAULT_CJHIGH: 0x20, MAX31856_FAULT_CJLOW: 0x10, MAX31856_FAULT_TCHIGH: 8, MAX31856_FAULT_TCLOW: 4, MAX31856_FAULT_OVUV: 2, MAX31856_FAULT_OPEN: 1 },
  classes: {
    Adafruit_MAX31856: {
      make: ways(Any),
      methods: {
        'bool begin()': (m: Machine, d: Any) => d.begin(m),
        'void setConversionMode(max31856_conversion_mode_t mode)': (m: Machine, d: Any, mode: number) => d.choose(m, mode),
        'max31856_conversion_mode_t getConversionMode()': (_m: Machine, d: Any) => d.mode,
        'void setThermocoupleType(max31856_thermocoupletype_t type)': (m: Machine, d: Any, type: number) => d.type(m, type),
        'max31856_thermocoupletype_t getThermocoupleType()': (m: Machine, d: Any) => d.byte(m, 1) & 15,
        'uint8_t readFault()': (m: Machine, d: Any) => d.byte(m, 15),
        'void triggerOneShot()': (m: Machine, d: Any) => {
          if (d.mode !== ALWAYS) d.ask(m);
        },
        'bool conversionComplete()': (m: Machine, d: Any) => Number(d.mode === ALWAYS || d.done(m)),
        // Starts no measurement, so before the first one it is 0.
        'float readCJTemperature()': (m: Machine, d: Any) => signedOf(d.read(m, 10, 2)) / 256,
        'float readThermocoupleTemperature()': (m: Machine, d: Any) =>
          d.give(m, () => {
            const [a, b, c] = d.read(m, 12, 3) as [number, number, number];
            // 19 bits with a sign, 1/128 of a degree each.
            return (((a << 24) | (b << 16) | (c << 8)) >> 13) / 128;
          }),
        'void setTempFaultThreshholds(float low, float high)': (m: Machine, d: Any, low: number, high: number) => {
          sixteenth(m, d, 5, high);
          sixteenth(m, d, 7, low);
        },
        'void setColdJunctionFaultThreshholds(int8_t low, int8_t high)': (m: Machine, d: Any, low: number, high: number) => {
          d.write(m, 4, low & 255);
          d.write(m, 3, high & 255);
        },
        'void setNoiseFilter(max31856_noise_filter_t filter)': (m: Machine, d: Any, filter: number) => d.change(m, 0, 1, filter === 0 ? 1 : 0),
      },
    },
  },
  needs: ['SPI.h'],
};

/** Degrees out of the resistance of a platinum probe, by the standard IEC 751. `share`: its resistance, 1 at 0 degrees. */
function platinum(share: number): number {
  const [a, b, c] = [3.9083e-3, -5.775e-7, -4.183e-12];
  const warm = (Math.sqrt(a * a - 4 * b * (1 - share)) - a) / (2 * b);
  if (!(warm < 0)) return warm;
  // Below zero the formula has a part that cannot be turned round, so it is found step by step.
  let t = warm;
  for (let i = 0; i < 6; i++) t -= (1 + a * t + b * t * t + c * (t - 100) * t ** 3 - share) / (a + 2 * b * t + c * (4 * t ** 3 - 300 * t * t));
  return t;
}

const [NONE, AUTO, RUN, FINISH] = [0, 1, 2, 3];

class Wires extends Chip {
  begin(m: Machine, three: number): number {
    this.open(m);
    this.change(m, 0, 0x10, three ? 0x10 : 0);
    this.change(m, 0, 0xc0, 0);
    this.write(m, 3, 255, 255, 0, 0);
    this.clear(m);
    return 1;
  }
  clear(m: Machine): void {
    this.change(m, 0, 0x2e, 2);
  }
  /** The bias voltage needs 10 ms, one measurement 65 ms. */
  ratio<T>(m: Machine, then: (count: number) => T): T {
    if (!this.begun) return then(this.read(m, 1)[0]!);
    this.clear(m);
    this.change(m, 0, 0x80, 0x80);
    m.time += 10e3;
    this.change(m, 0, 0x20, 0x20);
    return after(m, 65e3, () => {
      const count = pairOf(this.read(m, 1, 2)) >> 1;
      this.change(m, 0, 0x80, 0);
      return then(count);
    }) as T;
  }
  fault(m: Machine, how: number): number {
    const kept = this.begun && how !== NONE ? this.byte(m, 0) & 0x11 : 0;
    if (how === AUTO && this.begun) {
      this.write(m, 0, kept | 0x84);
      return after(m, 1000, () => this.byte(m, 7));
    }
    if (how === RUN) this.write(m, 0, kept | 0x88);
    if (how === FINISH) this.write(m, 0, kept | 0x8c);
    return how === RUN || how === FINISH ? 0 : this.byte(m, 7);
  }
}

export const MAX31865: Library = {
  code: `
typedef enum { MAX31865_2WIRE = 0, MAX31865_3WIRE = 1, MAX31865_4WIRE = 0 } max31865_numwires_t;
${enumOf('max31865_fault_cycle_t', 'MAX31865_FAULT_NONE MAX31865_FAULT_AUTO MAX31865_FAULT_MANUAL_RUN MAX31865_FAULT_MANUAL_FINISH')}`,
  constants: { MAX31865_FAULT_HIGHTHRESH: 0x80, MAX31865_FAULT_LOWTHRESH: 0x40, MAX31865_FAULT_REFINLOW: 0x20, MAX31865_FAULT_REFINHIGH: 0x10, MAX31865_FAULT_RTDINLOW: 8, MAX31865_FAULT_OVUV: 4 },
  classes: {
    Adafruit_MAX31865: {
      make: ways(Wires),
      methods: {
        'bool begin(max31865_numwires_t wires = 0)': (m: Machine, d: Wires, wires: number) => d.begin(m, wires),
        'uint8_t readFault(max31865_fault_cycle_t cycle = 1)': (m: Machine, d: Wires, how: number) => d.fault(m, how),
        'void clearFault()': (m: Machine, d: Wires) => d.clear(m),
        'uint16_t readRTD()': (m: Machine, d: Wires) => d.ratio(m, (n) => n),
        'void setThresholds(uint16_t lower, uint16_t upper)': (m: Machine, d: Wires, low: number, high: number) => d.write(m, 3, high >> 8, high & 255, low >> 8, low & 255),
        'uint16_t getLowerThreshold()': (m: Machine, d: Wires) => pairOf(d.read(m, 5, 2)),
        'uint16_t getUpperThreshold()': (m: Machine, d: Wires) => pairOf(d.read(m, 3, 2)),
        'void setWires(max31865_numwires_t wires)': (m: Machine, d: Wires, wires: number) => d.change(m, 0, 0x10, wires ? 0x10 : 0),
        'void autoConvert(bool on)': (m: Machine, d: Wires, on: number) => d.change(m, 0, 0x40, on ? 0x40 : 0),
        'void enable50Hz(bool on)': (m: Machine, d: Wires, on: number) => d.change(m, 0, 1, on ? 1 : 0),
        'void enableBias(bool on)': (m: Machine, d: Wires, on: number) => d.change(m, 0, 0x80, on ? 0x80 : 0),
        'float temperature(float nominal, float reference)': (m: Machine, d: Wires, nominal: number, reference: number) =>
          d.ratio(m, (n) => {
            takes(m, 200);
            return platinum(((n / 32768) * reference) / nominal);
          }),
        'float calculateTemperature(uint16_t count, float nominal, float reference)': (m: Machine, _d: Wires, n: number, nominal: number, reference: number) => {
          takes(m, 200);
          return platinum(((n / 32768) * reference) / nominal);
        },
      },
    },
  },
  needs: ['SPI.h'],
};
