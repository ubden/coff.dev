import { takes } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { giveEvent, OneSensor } from './climate-sensor.ts';
import { Link, put, signedOf } from './measure-link.ts';
import { lowOf } from './motion-adxl345.ts';
import type { TwoWire } from './wire.ts';

const DEGREE = Math.PI / 180;
/** Names of the sixteen directions in three letters each, as the library stores them. */
const NAMES = '  NNNE NEENE  EESE SESSE  SSSW SWWSW  WWNW NWNNW';

/** What one has to turn a raw value into a better one: how far its middle is from zero and how much too large it is. */
class Compass extends Link {
  raw = [0, 0, 0];
  shift = [0, 0, 0];
  scale = [1, 1, 1];
  values = [0, 0, 0];
  declination = 0;
  /** The last values of each axis, and how many of them are averaged. */
  past: number[][] = [];
  steps = 0;
  trims = false;
  turn = 0;

  constructor() {
    super(0x0d, 'init');
  }

  look(m: Machine): void {
    const bytes = this.read(m, 0, 6);
    if (this.lost) return;
    const whole = (v: number) => Math.trunc(Math.fround(v));
    this.raw = [0, 2, 4].map((i) => lowOf(bytes, i));
    const now = this.raw.map((v, i) => whole((v - this.shift[i]!) * this.scale[i]!));
    if (!this.steps) return void (this.values = now);
    this.past[this.turn] = now;
    this.turn = (this.turn + 1) % this.steps;
    // Until the row is full the missing values count as zero, so the first results are too small.
    this.values = now.map((_, i) => {
      const row = Array.from({ length: this.steps }, (_, n) => this.past[n]?.[i] ?? 0);
      const all = row.reduce((sum, v) => sum + v, 0);
      return whole(this.trims ? (all - Math.max(...row) - Math.min(...row)) / (this.steps - 2) : all / this.steps);
    });
    takes(m, 60 + (this.trims ? 60 : 0));
  }

  mend(low: readonly number[], high: readonly number[]): void {
    this.shift = low.map((v, i) => Math.trunc((v + high[i]!) / 2));
    const half = low.map((v, i) => Math.trunc((high[i]! - v) / 2));
    const middle = half.reduce((sum, v) => sum + v, 0) / 3;
    this.scale = half.map((v) => Math.fround(middle / v));
  }
}

/** One of the sixteen parts of the circle. North is only the part from 0 to 22 degrees, just as in the library. */
const part = (azimuth: number): number => Math.floor((azimuth < 0 ? azimuth + 360 : azimuth) / 22.5) & 15;
const three = (name: 'shift' | 'scale') => (_m: Machine, d: Compass, ...own: number[]) => void (d[name] = own.map(Math.fround));

export const QMC5883L: Library = {
  classes: {
    QMC5883LCompass: {
      make: { '()': () => new Compass() },
      methods: {
        'void init()': (m: Machine, d: Compass) => {
          d.begin(m, d.address);
          d.write(m, 0x0b, 1);
          d.write(m, 9, 0x1d);
        },
        'void setADDR(byte address)': (_m: Machine, d: Compass, address: number) => void (d.address = address),
        'void setMode(byte mode, byte odr, byte rng, byte osr)': (m: Machine, d: Compass, ...bits: number[]) => void d.write(m, 9, bits.reduce((all, v) => all | v, 0)),
        // The minutes get lost in the library: it divides them as whole numbers.
        'void setMagneticDeclination(int degrees, uint8_t minutes)': (_m: Machine, d: Compass, degrees: number, minutes: number) => void (d.declination = degrees + Math.trunc(minutes / 60)),
        'void setSmoothing(byte steps, bool adv)': (_m: Machine, d: Compass, steps: number, trims: number) => void Object.assign(d, { steps: Math.min(10, steps), trims: !!trims, past: [], turn: 0 }),
        'void setCalibration(int x_min, int x_max, int y_min, int y_max, int z_min, int z_max)': (_m: Machine, d: Compass, a: number, b: number, c: number, e: number, f: number, g: number) => d.mend([a, c, f], [b, e, g]),
        'void setCalibrationOffsets(float x_offset, float y_offset, float z_offset)': three('shift'),
        'void setCalibrationScales(float x_scale, float y_scale, float z_scale)': three('scale'),
        'float getCalibrationOffset(uint8_t index)': (_m: Machine, d: Compass, i: number) => d.shift[i] ?? 0,
        'float getCalibrationScale(uint8_t index)': (_m: Machine, d: Compass, i: number) => d.scale[i] ?? 0,
        'void clearCalibration()': (_m: Machine, d: Compass) => void Object.assign(d, { shift: [0, 0, 0], scale: [1, 1, 1] }),
        // The person has ten seconds to turn the module in every direction.
        'void calibrate()': (m: Machine, d: Compass) => {
          Object.assign(d, { shift: [0, 0, 0], scale: [1, 1, 1] });
          const low = [...d.values];
          const high = [...d.values];
          let done = false;
          const look = (): undefined => {
            if (done) return undefined;
            d.look(m);
            d.values.forEach((v, i) => {
              low[i] = Math.min(low[i]!, v);
              high[i] = Math.max(high[i]!, v);
            });
            if (m.time >= end - 5000) {
              done = true;
              d.mend(low, high);
            }
            return undefined;
          };
          const end = m.time + 10e6;
          m.wait = { until: end, each: 5000, test: look, late: 0 };
        },
        'void setReset()': (m: Machine, d: Compass) => void d.write(m, 0x0a, 0x80),
        'void read()': (m: Machine, d: Compass) => d.look(m),
        'int getX()': (_m: Machine, d: Compass) => d.values[0]!,
        'int getY()': (_m: Machine, d: Compass) => d.values[1]!,
        'int getZ()': (_m: Machine, d: Compass) => d.values[2]!,
        'int getAzimuth()': (m: Machine, d: Compass) => {
          takes(m, 200);
          // West of north it counts backwards: -90 is west.
          return Math.trunc(Math.fround(Math.fround(Math.atan2(d.values[1]!, d.values[0]!) / DEGREE) + d.declination)) % 360;
        },
        'byte getBearing(int azimuth)': (_m: Machine, _d: Compass, azimuth: number) => part(azimuth),
        'void getDirection(char* myArray, int azimuth)': (_m: Machine, _d: Compass, to: Ref, azimuth: number) => {
          for (let i = 0; i < 3; i++) to.at[to.i + i] = NAMES.charCodeAt(3 * part(azimuth) + i);
        },
      },
    },
  },
  needs: ['Wire.h'],
};

/** Steps for one gauss that the library takes for x and y and for z, by the setting of the gain. */
const GAUSS: Record<number, readonly [number, number]> = { 0x20: [1100, 980], 0x40: [855, 760], 0x60: [670, 600], 0x80: [450, 400], 0xa0: [400, 255], 0xc0: [330, 295], 0xe0: [230, 205] };

class Unified extends Link {
  id = -1;
  gain = 0x20;
  constructor() {
    // Without a chip the library takes the silence for numbers.
    super(0x1e, 'begin', 255);
  }
  all(m: Machine): number[] {
    const bytes = this.read(m, 3, 6);
    const [flat, z] = GAUSS[this.gain] ?? [1100, 980];
    takes(m, 50);
    return [signedOf(bytes, 0) / flat, signedOf(bytes, 4) / flat, signedOf(bytes, 2) / z].map((v) => Math.fround(Math.fround(v) * 100));
  }
}

export const ADAFRUIT_HMC5883: Library = {
  code: 'typedef enum { HMC5883_MAGGAIN_1_3 = 0x20, HMC5883_MAGGAIN_1_9 = 0x40, HMC5883_MAGGAIN_2_5 = 0x60, HMC5883_MAGGAIN_4_0 = 0x80, HMC5883_MAGGAIN_4_7 = 0xA0, HMC5883_MAGGAIN_5_6 = 0xC0, HMC5883_MAGGAIN_8_1 = 0xE0 } hmc5883MagGain;',
  classes: {
    Adafruit_HMC5883_Unified: {
      make: { '(int32_t sensorID = -1)': (_m: Machine, id: number) => Object.assign(new Unified(), { id }) },
      methods: {
        // It says yes even if nobody is there.
        'bool begin()': (m: Machine, d: Unified) => {
          d.begin(m, 0x1e);
          d.write(m, 2, 0);
          d.write(m, 1, (d.gain = 0x20));
          return 1;
        },
        'void setMagGain(hmc5883MagGain gain)': (m: Machine, d: Unified, gain: number) => void d.write(m, 1, (d.gain = gain)),
        'bool getEvent(sensors_event_t* event)': (m: Machine, d: Unified, to: Ref) => {
          giveEvent(m, to, 'magnetic', d.all(m), d.id);
          return 1;
        },
        'void getSensor(sensor_t* sensor)': (_m: Machine, d: Unified, to: Ref) => put(to, new OneSensor('HMC5883', 'magnetic', d.id, [-800, 800, 0.2], (m) => d.all(m)[0]!).about),
      },
    },
  },
  constants: { HMC5883_ADDRESS_MAG: 0x1e },
  needs: ['Adafruit_Sensor.h', 'Wire.h'],
};

const [NONE, HMC, QMC] = [0, 1, 2];
/** The library of DFRobot looks itself which of the two chips is there. It keeps the address that the program has given it. */
class Both extends Link {
  kind = NONE;
  declination = 0;
  vector = [0, 0, 0, 0, 0, 0, 0];

  constructor(address: number, wire?: TwoWire) {
    super(address, 'begin', 0, wire);
  }

  find(m: Machine): boolean {
    const own = this.address;
    for (const [kind, at] of [[HMC, 0x1e], [QMC, 0x0d]] as const)
      if (!this.kind && this.wires(m).send(m, at, []) === 0) {
        this.kind = kind;
        if (own !== at) m.world.note('motion compass address', `Pusula 0x${at.toString(16).padStart(2, '0').toUpperCase()} adresinde, program ise 0x${own.toString(16).padStart(2, '0').toUpperCase()} yazmış. Doğrusu: DFRobot_QMC5883 compass(&Wire, ${kind === QMC ? 'QMC5883_ADDRESS' : 'HMC5883L_ADDRESS'});`, `The compass is at 0x${at.toString(16).padStart(2, '0').toUpperCase()}, but the program says 0x${own.toString(16).padStart(2, '0').toUpperCase()}. Write DFRobot_QMC5883 compass(&Wire, ${kind === QMC ? 'QMC5883_ADDRESS' : 'HMC5883L_ADDRESS'});`);
      }
    // Nobody there: the person gets to know why.
    if (!this.kind) this.here(m);
    return this.kind !== NONE;
  }

  look(m: Machine): number[] {
    const places = this.kind === HMC ? [3, 7, 5] : [0, 2, 4];
    const [x, y, z] = places.map((at) => {
      const bytes = this.read(m, at, 2);
      return this.kind === HMC ? signedOf(bytes) : lowOf(bytes);
    }) as [number, number, number];
    const angle = (a: number, b: number) => Math.fround(Math.atan2(a, b) / DEGREE + 180);
    takes(m, 600);
    return (this.vector = [x, y, z, angle(y, x), angle(z, x), angle(z, y), this.vector[6]!]);
  }

  /** Where a setting is: the place and how far it is moved, for each of the two chips. */
  setting(name: 'mode' | 'rate' | 'samples' | 'range'): readonly [at: number, shift: number, mask: number] {
    const real = this.kind === HMC;
    if (name === 'mode') return real ? [2, 0, 3] : [9, 0, 3];
    if (name === 'rate') return real ? [0, 2, 0x1c] : [9, 2, 0x0c];
    if (name === 'samples') return real ? [0, 5, 0x60] : [9, 6, 0xc0];
    // The library writes the range of a QMC5883L to a wrong place, so the chip stays at 8 gauss.
    return real ? [1, 5, 0xff] : [0x0a, 4, 0xff];
  }
  set(m: Machine, name: 'mode' | 'rate' | 'samples' | 'range', value: number): void {
    const [at, shift, mask] = this.setting(name);
    if (!this.kind) return;
    if (name === 'range') this.write(m, at, (value << shift) & 255);
    else this.change(m, at, mask, value << shift);
  }
  get(m: Machine, name: 'mode' | 'rate' | 'samples' | 'range'): number {
    const [at, shift, mask] = this.setting(name);
    return this.kind ? (this.byte(m, at) & mask) >> shift : 0;
  }
}

const setting = (type: string, name: string, what: 'mode' | 'rate' | 'samples' | 'range'): Functions => ({
  [`void set${name}(${type} value)`]: (m: Machine, d: Both, value: number) => d.set(m, what, value),
  [`${type} get${name}()`]: (m: Machine, d: Both) => d.get(m, what),
});

export const DFROBOT_QMC5883: Library = {
  code: `
typedef enum { HMC5883L_SAMPLES_8 = 3, HMC5883L_SAMPLES_4 = 2, HMC5883L_SAMPLES_2 = 1, HMC5883L_SAMPLES_1 = 0, QMC5883_SAMPLES_8 = 3, QMC5883_SAMPLES_4 = 2, QMC5883_SAMPLES_2 = 1, QMC5883_SAMPLES_1 = 0 } eSamples_t;
typedef enum { HMC5883L_DATARATE_75HZ = 6, HMC5883L_DATARATE_30HZ = 5, HMC5883L_DATARATE_15HZ = 4, HMC5883L_DATARATE_7_5HZ = 3, HMC5883L_DATARATE_3HZ = 2, HMC5883L_DATARATE_1_5HZ = 1, HMC5883L_DATARATE_0_75_HZ = 0, QMC5883_DATARATE_10HZ = 0, QMC5883_DATARATE_50HZ = 1, QMC5883_DATARATE_100HZ = 2, QMC5883_DATARATE_200HZ = 3 } eDataRate_t;
typedef enum { HMC5883L_RANGE_8_1GA = 7, HMC5883L_RANGE_5_6GA = 6, HMC5883L_RANGE_4_7GA = 5, HMC5883L_RANGE_4GA = 4, HMC5883L_RANGE_2_5GA = 3, HMC5883L_RANGE_1_9GA = 2, HMC5883L_RANGE_1_3GA = 1, HMC5883L_RANGE_0_88GA = 0, QMC5883_RANGE_2GA = 0, QMC5883_RANGE_8GA = 1 } eRange_t;
typedef enum { HMC5883L_IDLE = 2, HMC5883_SINGLE = 1, HMC5883L_CONTINOUS = 0, QMC5883_SINGLE = 0, QMC5883_CONTINOUS = 1 } eMode_t;
struct sVector_t { int16_t XAxis; int16_t YAxis; int16_t ZAxis; float AngleXY; float AngleXZ; float AngleYZ; float HeadingDegress; };`,
  classes: {
    DFRobot_QMC5883: {
      make: {
        '()': () => new Both(0x0c),
        '(TwoWire* pWire, uint8_t I2C_addr = 12)': (_m: Machine, wire: Ref, address: number) => new Both(address, wire.at[wire.i] as TwoWire),
      },
      methods: {
        'bool begin()': (m: Machine, d: Both) => {
          d.begun = true;
          const wires = d.wires(m);
          if (!wires.of(m).begun) wires.begin(m);
          if (!d.find(m)) return 0;
          if (d.kind === HMC) {
            if (d.read(m, 10, 3).join() !== '72,52,51') return 0;
            for (const [what, value] of [['range', 1], ['mode', 0], ['rate', 4], ['samples', 0]] as const) d.set(m, what, value);
            return 1;
          }
          for (const [at, value] of [[0x0b, 1], [0x20, 0x40], [0x21, 1], [9, 0x1d]] as const) d.write(m, at, value);
          if (d.byte(m, 0x20) !== 0x40) return 0;
          for (const [what, value] of [['range', 1], ['mode', 1], ['rate', 1], ['samples', 3]] as const) d.set(m, what, value);
          return 1;
        },
        'sVector_t readRaw()': (m: Machine, d: Both) => [...d.look(m)],
        ...setting('eRange_t', 'Range', 'range'),
        ...setting('eMode_t', 'MeasurementMode', 'mode'),
        ...setting('eDataRate_t', 'DataRate', 'rate'),
        ...setting('eSamples_t', 'Samples', 'samples'),
        'void setDeclinationAngle(float declinationAngle)': (_m: Machine, d: Both, angle: number) => void (d.declination = angle),
        // The result comes out with the next readRaw().
        'void getHeadingDegrees()': (m: Machine, d: Both) => {
          takes(m, 300);
          const heading = Math.atan2(d.vector[1]!, d.vector[0]!) + d.declination;
          d.vector[6] = Math.fround(((heading + 2 * Math.PI) % (2 * Math.PI)) / DEGREE);
        },
        'int getICType()': (_m: Machine, d: Both) => d.kind,
        'bool isHMC()': (_m: Machine, d: Both) => Number(d.kind === HMC),
        'bool isQMC()': (_m: Machine, d: Both) => Number(d.kind === QMC),
        'bool isVCM()': () => 0,
      },
    },
  },
  constants: { HMC5883L_ADDRESS: 0x1e, QMC5883_ADDRESS: 0x0d, VCM5883L_ADDRESS: 0x0c, IC_NONE: NONE, IC_HMC5883L: HMC, IC_QMC5883: QMC, IC_VCM5883L: 3 },
  needs: ['Wire.h'],
};
