import { memory, takes } from '../core.ts';
import { Ads1115 } from '../devices/bus-volts.ts';
import { Ina219 } from '../devices/measure-volts.ts';
import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { Link, signedOf, until } from './measure-link.ts';
import { outputs, shift, type Spi, SPI_OBJECT } from './spi.ts';
import { background, forget, hush, signal } from './tools-help.ts';
import type { TwoWire } from './wire.ts';

/** The part of this kind on the wires of a library, if there is one. */
function partOf<T>(m: Machine, link: Link, kind: abstract new (...values: never[]) => T): T | undefined {
  const { sda } = link.wires(m).of(m);
  return sda === undefined ? undefined : (m.world.bus.at(sda).find((c) => c.device instanceof kind)?.device as T | undefined);
}

/** Volts at the end of the range, for the settings of the gain. */
const SPANS = [6.144, 4.096, 2.048, 1.024, 0.512, 0.256];
/** Measurements in a second, of the ADS1115 and of the ADS1015. */
const RATES = [[8, 16, 32, 64, 128, 250, 475, 860], [128, 250, 490, 920, 1600, 2400, 3300, 3300]];

/** The ADS1115 with 16 bits, or its small brother with 12. */
class Volts extends Link {
  gain = 0;
  rate: number;
  /** The small one has empty bits at the end. */
  readonly shift: number;
  private teller: number | undefined;
  constructor(shift: number, rate: number) {
    super(0x48);
    this.shift = shift;
    this.rate = rate;
  }

  start(m: Machine, address: number, wire?: TwoWire): number {
    const here = this.begin(m, address, wire);
    if (here && this.shift && partOf(m, this, Ads1115)) m.world.note('ads1015', 'Devrede ADS1115 var, program ise Adafruit_ADS1015 kullanıyor. Sayılar 16 kat küçük çıkar: Adafruit_ADS1115 yaz.', 'The circuit has an ADS1115 but the program uses Adafruit_ADS1015. The numbers come out 16 times too small: write Adafruit_ADS1115.');
    return Number(here);
  }

  /** Starts to measure. `way`: which pins, as it stands in the settings of the chip. */
  measure(m: Machine, way: number, on: boolean): void {
    this.begins(m, way | (on ? 0 : 0x100));
    // The alarm pin tells when a result is ready.
    this.write(m, 3, 0x80, 0);
    this.write(m, 2, 0, 0);
    this.tell(m, on, () => true);
  }
  /** Measures on and on. The alarm pin tells when a result is above the limit. */
  guard(m: Machine, input: number, limit: number): void {
    this.write(m, 3, (limit >> 8) & 255, limit & 255);
    this.begins(m, 0x4000 + 0x1000 * input);
    let told = false;
    this.tell(m, true, () => {
      // Once it has given alarm, the pin stays as it is until the program fetches the result.
      const above = !told && (partOf(m, this, Ads1115)?.result ?? 0) >= limit;
      told ||= above;
      return above;
    });
    this.heard = () => (told = false);
  }
  private heard = (): unknown => undefined;
  /** Calls what the program has attached to the alarm pin, after every measurement for which `when` says so. */
  private tell(m: Machine, on: boolean, when: () => boolean): void {
    this.heard = () => undefined;
    forget(m, this.teller);
    this.teller = undefined;
    if (this.lost || !this.begun) return;
    // Looking all the time makes the program slower to compute, so not for a single result that nobody waits for.
    if (!on && ![...memory(m).interrupts.keys()].some((pin) => pin >= 0)) return;
    const period = 1e6 / RATES[this.shift ? 1 : 0]![this.rate >> 5]!;
    let due = m.time + period;
    hush(m, Ads1115, 'ALRT');
    const place = (this.teller = background(m, () => {
      hush(m, Ads1115, 'ALRT');
      if (m.time < due) return;
      due += Math.ceil((m.time - due + 1) / period) * period;
      if (when()) signal(m, Ads1115, 'ALRT');
      if (!on) forget(m, place);
    }));
  }

  private begins(m: Machine, way: number): void {
    const setting = 0x8003 | way | this.gain | this.rate;
    this.write(m, 1, setting >> 8, setting & 255);
    const input = ((way >> 12) & 7) - 4;
    const chip = input >= 0 ? partOf(m, this, Ads1115) : undefined;
    if (chip?.open(input)) m.world.note(`ads ${input}`, `ADS1115 modülünün A${input} girişine bir şey bağlı değil. Boş bir girişin sayısı bir şey anlatmaz.`, `Nothing is connected to A${input} of the ADS1115. The number of an open input means nothing.`);
  }
  done(m: Machine): boolean {
    return (this.byte(m, 1) & 0x80) !== 0;
  }
  last(m: Machine): number {
    this.heard();
    return signedOf(this.read(m, 0, 2)) >> this.shift;
  }
  /** Measures once and waits for it. */
  once(m: Machine, way: number): unknown {
    this.measure(m, way, false);
    m.wait = undefined;
    if (this.lost || !this.begun) return 0;
    // The program asks again and again. Each look here stands for several of them.
    return until(m, 1e6, 200, () => (this.done(m) ? this.last(m) : undefined), 0);
  }
  get span(): number {
    return SPANS[this.gain >> 9] ?? 0.256;
  }
}

const difference = (way: number) => (m: Machine, d: Volts) => d.once(m, way);
const converter = (shift: number, usual: number) => ({
  make: { '()': () => new Volts(shift, usual) },
  methods: {
    'bool begin(uint8_t address = 72)': (m: Machine, d: Volts, address: number) => d.start(m, address),
    'bool begin(uint8_t address, TwoWire wire)': (m: Machine, d: Volts, address: number, wire: TwoWire) => d.start(m, address, wire),
    'int16_t readADC_SingleEnded(uint8_t channel)': (m: Machine, d: Volts, input: number) => {
      if (input <= 3) return d.once(m, 0x4000 + 0x1000 * input);
      m.world.note('ads channel', `ADS1115'te ${input} numaralı giriş yok: 0, 1, 2 ya da 3 yaz.`, `The ADS1115 has no input ${input}: write 0, 1, 2 or 3.`);
      return 0;
    },
    'int16_t readADC_Differential_0_1()': difference(0),
    'int16_t readADC_Differential_0_3()': difference(0x1000),
    'int16_t readADC_Differential_1_3()': difference(0x2000),
    'int16_t readADC_Differential_2_3()': difference(0x3000),
    'void startADCReading(uint16_t way, bool continuous)': (m: Machine, d: Volts, way: number, on: number) => d.measure(m, way & 0x7000, !!on),
    'void startComparator_SingleEnded(uint8_t channel, int16_t threshold)': (m: Machine, d: Volts, input: number, limit: number) => {
      if (input <= 3) d.guard(m, input, limit << d.shift);
    },
    'bool conversionComplete()': (m: Machine, d: Volts) => Number(d.done(m)),
    'int16_t getLastConversionResults()': (m: Machine, d: Volts) => d.last(m),
    'float computeVolts(int16_t counts)': (m: Machine, d: Volts, counts: number) => (takes(m, 25), Math.fround(counts * (d.span / (32768 >> d.shift)))),
    'float getFsRange()': (_m: Machine, d: Volts) => Math.fround(d.span),
    'void setGain(adsGain_t gain)': (_m: Machine, d: Volts, gain: number) => void (d.gain = gain),
    'adsGain_t getGain()': (_m: Machine, d: Volts) => d.gain,
    'void setDataRate(uint16_t rate)': (_m: Machine, d: Volts, rate: number) => void (d.rate = rate & 0xe0),
    'uint16_t getDataRate()': (_m: Machine, d: Volts) => d.rate,
  },
});

const rates = (chip: string, list: number[]) => Object.fromEntries(list.map((n, i) => [`RATE_${chip}_${n}SPS`, Math.min(i, list.indexOf(n)) * 0x20]));
const WAYS = ['DIFF_0_1', 'DIFF_0_3', 'DIFF_1_3', 'DIFF_2_3', 'SINGLE_0', 'SINGLE_1', 'SINGLE_2', 'SINGLE_3'];

export const ADS1X15: Library = {
  code: 'typedef enum { GAIN_TWOTHIRDS = 0x0000, GAIN_ONE = 0x0200, GAIN_TWO = 0x0400, GAIN_FOUR = 0x0600, GAIN_EIGHT = 0x0800, GAIN_SIXTEEN = 0x0A00 } adsGain_t;\nconst uint16_t MUX_BY_CHANNEL[] = { 0x4000, 0x5000, 0x6000, 0x7000 };',
  classes: { Adafruit_ADS1115: converter(0, 0x80), Adafruit_ADS1015: converter(4, 0x80) },
  constants: {
    ADS1X15_ADDRESS: 0x48,
    ...rates('ADS1115', RATES[0]!),
    ...rates('ADS1015', RATES[1]!),
    ...Object.fromEntries(WAYS.map((way, i) => [`ADS1X15_REG_CONFIG_MUX_${way}`, i * 0x1000])),
  },
  needs: ['Wire.h'],
};

/** The three ready-made settings of the library: what goes into the chip and what one count is worth then. */
const SCALES = {
  '32V_2A': { setting: 0x399f, scale: 4096, perMilliamp: 10, milliwatts: 2 },
  '32V_1A': { setting: 0x399f, scale: 10240, perMilliamp: 25, milliwatts: 0.8 },
  '16V_400mA': { setting: 0x019f, scale: 8192, perMilliamp: 20, milliwatts: 1 },
};
type Scale = keyof typeof SCALES;

class Current extends Link {
  values: (typeof SCALES)[Scale] = SCALES['32V_2A'];
  set(m: Machine, scale: Scale): void {
    const { setting, scale: size } = (this.values = SCALES[scale]);
    this.write(m, 5, size >> 8, size & 255);
    this.write(m, 0, setting >> 8, setting & 255);
  }
  /** Current and power come out only when the chip knows its scale. */
  scaled(m: Machine, at: number): number {
    const { scale } = this.values;
    this.write(m, 5, scale >> 8, scale & 255);
    return this.word(m, at);
  }
  word(m: Machine, at: number): number {
    return signedOf(this.read(m, at, 2));
  }
}

export const INA219: Library = {
  classes: {
    Adafruit_INA219: {
      make: { '(uint8_t address = 64)': (_m: Machine, address: number) => new Current(address) },
      methods: {
        'bool begin()': (m: Machine, d: Current) => startCurrent(m, d),
        'bool begin(TwoWire wire)': (m: Machine, d: Current, wire: TwoWire) => startCurrent(m, d, wire),
        ...Object.fromEntries((Object.keys(SCALES) as Scale[]).map((scale) => [`void setCalibration_${scale}()`, (m: Machine, d: Current) => d.set(m, scale)])),
        'float getBusVoltage_V()': (m: Machine, d: Current) => (takes(m, 20), Math.fround(((d.word(m, 2) & 0xffff) >> 3) * 0.004)),
        'float getShuntVoltage_mV()': (m: Machine, d: Current) => (takes(m, 20), Math.fround(d.word(m, 1) * 0.01)),
        'float getCurrent_mA()': (m: Machine, d: Current) => (takes(m, 40), Math.fround(d.scaled(m, 4) / d.values.perMilliamp)),
        'float getPower_mW()': (m: Machine, d: Current) => (takes(m, 40), Math.fround(d.scaled(m, 3) * d.values.milliwatts)),
        'void powerSave(bool on)': (m: Machine, d: Current, on: number) => {
          const setting = (d.word(m, 0) & 0xfff8) | (on ? 0 : 7);
          d.write(m, 0, setting >> 8, setting & 255);
        },
        'bool success()': (_m: Machine, d: Current) => Number(!d.lost),
      },
    },
  },
  constants: { INA219_ADDRESS: 0x40 },
  needs: ['Wire.h'],
};

function startCurrent(m: Machine, d: Current, wire?: TwoWire): number {
  if (!d.begin(m, d.address, wire)) return 0;
  d.set(m, '32V_2A');
  if (partOf(m, d, Ina219)?.open) m.world.note('ina219 open', 'INA219 sensörünün VIN+ ve VIN- uçlarından akım geçmiyor: ölçülecek akım VIN+ ucundan girip VIN- ucundan çıkmalı.', 'No current can flow through VIN+ and VIN- of the INA219: the current to measure has to go in at VIN+ and out at VIN-.');
  return 1;
}

/** Bits per second that the library uses. The chip takes them at 3.3 V as well. */
const HERTZ = 1e6;

/** The MCP3008 over the SPI pins of the board, or over any four pins. */
class Inputs {
  private spi: Spi | undefined;
  private lines: { clock: number; out: number; in: number; select: number } | undefined;
  private select = -1;

  begin(m: Machine, select: number, spi: Spi): number {
    Object.assign(this, { select: select < 0 ? (spi.of(m).pins.ss ?? -1) : select, spi, lines: undefined });
    outputs(m, this.select);
    spi.begin(m);
    return 1;
  }
  beginSoft(m: Machine, clock: number, out: number, back: number, select: number): number {
    Object.assign(this, { select, lines: { clock, out, in: back, select } });
    outputs(m, select, clock, out);
    return 1;
  }
  /** `single`: against ground. Otherwise against the neighbour. */
  read(m: Machine, way: number, single: boolean): number {
    if (way > 7) return -1;
    if (!this.spi && !this.lines) {
      m.world.note('mcp3008 begin', 'MCP3008 okunamıyor, çünkü setup içinde ….begin(CS pini) yok.', 'The MCP3008 cannot be read because ….begin(CS pin) is missing in setup.');
      return 0;
    }
    const order = [1, ((single ? 8 : 0) | way) << 4, 0];
    if (this.spi) this.spi.speed(m, HERTZ);
    const back = this.lines ? shift(m, this.lines, order, HERTZ / 10) : this.spi!.swap(m, order, this.select);
    return ((back[1]! & 3) << 8) | back[2]!;
  }
}

/** Belongs to the header Adafruit_MCP3008.h. */
export const MCP3008: Library = {
  classes: {
    Adafruit_MCP3008: {
      make: { '()': () => new Inputs() },
      methods: {
        'bool begin(uint8_t select)': (m: Machine, d: Inputs, select: number) => d.begin(m, select, SPI_OBJECT),
        'bool begin()': (m: Machine, d: Inputs) => d.begin(m, -1, SPI_OBJECT),
        'bool begin(uint8_t select, SPIClass* spi)': (m: Machine, d: Inputs, select: number, spi: { at: unknown[]; i: number }) => d.begin(m, select, spi.at[spi.i] as Spi),
        'bool begin(uint8_t clock, uint8_t mosi, uint8_t miso, uint8_t select)': (m: Machine, d: Inputs, clock: number, out: number, back: number, select: number) => d.beginSoft(m, clock, out, back, select),
        'int readADC(uint8_t channel)': (m: Machine, d: Inputs, channel: number) => d.read(m, channel, true),
        'int readADCDifference(uint8_t pair)': (m: Machine, d: Inputs, pair: number) => d.read(m, pair, false),
      },
    },
  },
  needs: ['SPI.h'],
};
