import { takes } from '../core.ts';
import type { LibClass, Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { BusLink } from './bus-link.ts';
import { outputs, shift, type Spi, SPI_OBJECT } from './spi.ts';
import type { TwoWire } from './wire.ts';

/** A number with 12 bits. A larger one starts again from zero in the real library too, which nobody expects. */
function twelve(m: Machine, value: number, name: string): number {
  if (value > 4095) m.world.note('dac 4095', `${name} en çok 4095 alır, daha büyük sayılar yeniden sıfırdan başlar. 0 ile 4095 arasında bir sayı ver.`, `${name} takes 4095 at most, larger numbers start again from zero. Give a number between 0 and 4095.`);
  return value & 0xfff;
}

class Volt extends BusLink {
  /** Sends a value at the speed that the library chooses, and goes back to the usual one. */
  put(m: Machine, value: number, keep: boolean, hertz: number): number {
    const wires = this.wires(m).of(m);
    wires.hertz = Math.max(1000, hertz);
    const answer = this.send(m, keep ? 0x60 : 0x40, value >> 4, (value & 15) << 4);
    wires.hertz = 100_000;
    if (keep && !answer) {
      this.kept += 1;
      if (this.kept > 100) m.world.note('dac wear', 'setVoltage(…, true) değeri her seferinde kalıcı belleğe de yazar. Bu bellek sık yazınca aşınır ve her yazma 25 ms sürer: döngüde false yaz.', 'setVoltage(…, true) also writes the value into the lasting memory each time. This memory wears out and each writing takes 25 ms: use false in a loop.');
    }
    return Number(!answer);
  }
  private kept = 0;
}

/** Belongs to the header Adafruit_MCP4725.h. */
export const MCP4725: Library = {
  classes: {
    Adafruit_MCP4725: {
      make: { '()': () => new Volt('MCP4725', 0x62, 'begin(0x62);') },
      methods: {
        'bool begin(uint8_t address = 0x62)': (m: Machine, d: Volt, address: number) => Number(d.begin(m, address)),
        'bool begin(uint8_t address, TwoWire wire)': (m: Machine, d: Volt, address: number, wire: TwoWire) => Number(d.begin(m, address, wire)),
        'bool setVoltage(uint16_t value, bool keep, uint32_t hertz = 400000)': (m: Machine, d: Volt, value: number, keep: number, hertz: number) => d.put(m, twelve(m, value, 'setVoltage'), !!keep, hertz),
      },
    },
  },
  constants: { MCP4725_I2CADDR_DEFAULT: 0x62, MCP4725_CMD_WRITEDAC: 0x40, MCP4725_CMD_WRITEDACEEPROM: 0x60 },
  needs: ['Wire.h'],
};

const channelOf = (m: Machine, d: BusLink, channel: number, from: number): number => {
  const all = d.ask(m, 24);
  return ((all[6 * (channel & 3) + from]! & 15) << 8) | all[6 * (channel & 3) + from + 1]!;
};
/** Belongs to the header Adafruit_MCP4728.h. */
export const MCP4728: Library = {
  classes: {
    Adafruit_MCP4728: {
      make: { '()': () => new BusLink('MCP4728', 0x60) },
      methods: {
        'bool begin(uint8_t address = 0x60)': (m: Machine, d: BusLink, address: number) => Number(d.begin(m, address)),
        'bool begin(uint8_t address, TwoWire wire)': (m: Machine, d: BusLink, address: number, wire: TwoWire) => Number(d.begin(m, address, wire)),
        'bool setChannelValue(int channel, uint16_t value, int reference = 0, int gain = 0, int rest = 0, bool wait = false)': (m: Machine, d: BusLink, ...v: number[]) => {
          const [channel, value, reference, gain, rest, wait] = v as [number, number, number, number, number, number];
          const word = twelve(m, value, 'setChannelValue') | (reference << 15) | (rest << 13) | (gain << 12);
          return Number(!d.send(m, 0x40 | (channel << 1) | wait, (word >> 8) & 255, word & 255));
        },
        'bool fastWrite(uint16_t a, uint16_t b, uint16_t c, uint16_t d)': (m: Machine, d: BusLink, ...values: number[]) => Number(!d.send(m, ...values.flatMap((v) => [twelve(m, v, 'fastWrite') >> 8, v & 255]))),
        'bool saveToEEPROM()': (m: Machine, d: BusLink) => {
          const all = d.ask(m, 24);
          return Number(!d.lost && !d.send(m, 0x50, ...[0, 6, 12, 18].flatMap((at) => all.slice(at + 1, at + 3))));
        },
        'uint16_t getChannelValue(int channel)': (m: Machine, d: BusLink, channel: number) => channelOf(m, d, channel, 1),
        'uint16_t getEEPROMValue(int channel)': (m: Machine, d: BusLink, channel: number) => channelOf(m, d, channel, 4),
      },
    },
  },
  code: `enum MCP4728_pd_mode_t { MCP4728_PD_MODE_NORMAL, MCP4728_PD_MODE_GND_1K, MCP4728_PD_MODE_GND_100K, MCP4728_PD_MODE_GND_500K };
enum MCP4728_gain_t { MCP4728_GAIN_1X, MCP4728_GAIN_2X };
enum MCP4728_vref_t { MCP4728_VREF_VDD, MCP4728_VREF_INTERNAL };
enum MCP4728_channel_t { MCP4728_CHANNEL_A, MCP4728_CHANNEL_B, MCP4728_CHANNEL_C, MCP4728_CHANNEL_D };`,
  constants: { MCP4728_I2CADDR_DEFAULT: 0x60 },
  needs: ['Wire.h'],
};

class Small extends BusLink {
  private value = 0;
  private on = false;
  private get head(): number {
    return this.on ? 0x40 : 0;
  }
  enable(m: Machine, on: boolean): void {
    this.on = on;
    this.send(m, this.head, this.value);
  }
  /** The first byte that comes back is the result from the time before, so the second one counts. */
  measure(m: Machine, input: number): number {
    if (input > 3) m.world.note('pcf8591 input', `PCF8591'de ${input} numaralı giriş yok: 0, 1, 2 ya da 3 yaz.`, `The PCF8591 has no input ${input}: write 0, 1, 2 or 3.`);
    this.send(m, this.head | (input & 3), this.value);
    return this.ask(m, 2)[1]!;
  }
  give(m: Machine, value: number): void {
    this.value = value;
    this.send(m, 0x40, value);
  }
}
/** Belongs to the header Adafruit_PCF8591.h. */
export const PCF8591: Library = {
  classes: {
    Adafruit_PCF8591: {
      make: { '()': () => new Small('PCF8591', 0x48) },
      methods: {
        'bool begin(uint8_t address = 0x48)': (m: Machine, d: Small, address: number) => Number(d.begin(m, address)),
        'bool begin(uint8_t address, TwoWire wire)': (m: Machine, d: Small, address: number, wire: TwoWire) => Number(d.begin(m, address, wire)),
        'void enableDAC(bool on)': (m: Machine, d: Small, on: number) => d.enable(m, !!on),
        'uint8_t analogRead(uint8_t input)': (m: Machine, d: Small, input: number) => d.measure(m, input),
        'void analogWrite(uint8_t value)': (m: Machine, d: Small, value: number) => d.give(m, value),
      },
    },
  },
  constants: { PCF8591_DEFAULT_ADDR: 0x48, PCF8591_ENABLE_DAC: 0x40 },
  needs: ['Wire.h'],
};

/** The bits that order a measurement from the converters MCP3004 to MCP3208, and how the answer lies in three bytes. */
const order = (single: number, input: number): number[] => [0x04 | (single << 1) | (input >> 2), (input & 3) << 6, 0];
/** The same for the small ones with two inputs, which have an order of their own: for the MCP3002 two bytes, for the MCP3202 three. */
const small = (bits: number, single: number, input: number): number[] => (bits === 10 ? [0x48 | (single << 5) | (input << 4), 0] : [1, 0x20 | (single << 7) | (input << 6), 0]);

/** A converter of the header Mcp320x.h. The select pin and SPI belong to the program. */
interface Plain {
  millivolts: number;
  select: number;
  spi: Spi;
  two?: boolean;
}
const measure = (m: Machine, d: Plain, channel: number): number => {
  const [, high, low] = d.spi.swap(m, d.two ? small(12, channel >> 1, channel & 1) : order(channel >> 3, channel & 7), d.select) as [number, number, number];
  return ((high & 15) << 8) | low;
};
/** Measures so often and says how many times it does so in a second. */
const many = (m: Machine, d: Plain, channel: number, count: number, hertz = 0, list?: Ref): number => {
  const start = m.time;
  for (let i = 0; i < count; i++) {
    if (hertz) m.time = Math.max(m.time, start + (i * 1e6) / hertz);
    const value = measure(m, d, channel);
    if (list) list.at[list.i + i] = value;
  }
  return Math.round((count * 1e6) / Math.max(1, m.time - start));
};
const plain = (two = false): LibClass => ({
  make: {
    '(uint16_t millivolts, uint8_t select)': (_m: Machine, millivolts: number, select: number): Plain => ({ millivolts, select, spi: SPI_OBJECT, two }),
    '(uint16_t millivolts, uint8_t select, SPIClass* spi)': (_m: Machine, millivolts: number, select: number, spi: Ref): Plain => ({ millivolts, select, spi: spi.at[spi.i] as Spi, two }),
  },
  methods: {
    'uint16_t read(int channel)': measure,
    // A whole list at once, of whatever numbers the program keeps, if wanted so many times in a second.
    ...Object.fromEntries(
      ['uint16_t', 'uint32_t', 'int16_t', 'int32_t', 'float'].flatMap((type) => [
        [`void read(int channel, ${type}* list)`, (m: Machine, d: Plain, channel: number, list: Ref) => void many(m, d, channel, list.at.length - list.i, 0, list)],
        [`void read(int channel, ${type}* list, uint32_t hertz)`, (m: Machine, d: Plain, channel: number, list: Ref, hertz: number) => void many(m, d, channel, list.at.length - list.i, hertz, list)],
        [`void readn(int channel, ${type}* list, uint16_t count)`, (m: Machine, d: Plain, channel: number, list: Ref, count: number) => void many(m, d, channel, count, 0, list)],
        [`void readn(int channel, ${type}* list, uint16_t count, uint32_t hertz)`, (m: Machine, d: Plain, channel: number, list: Ref, count: number, hertz: number) => void many(m, d, channel, count, hertz, list)],
      ]),
    ),
    'void calibrate(int channel)': (m: Machine, d: Plain, channel: number) => void many(m, d, channel, 64),
    'uint32_t testSplSpeed(int channel, uint16_t count = 64, uint32_t hertz = 0)': (m: Machine, d: Plain, channel: number, count: number, hertz: number) => many(m, d, channel, count, hertz),
    'uint16_t toAnalog(uint16_t raw)': (m: Machine, d: Plain, raw: number) => (takes(m, 40), Math.floor((raw * d.millivolts) / 4095)),
    'uint16_t toDigital(uint16_t millivolts)': (m: Machine, d: Plain, v: number) => (takes(m, 40), Math.floor((v * 4095) / d.millivolts)),
    'uint16_t getVref()': (_m: Machine, d: Plain) => d.millivolts,
    'uint16_t getAnalogRes()': (_m: Machine, d: Plain) => Math.floor((d.millivolts * 1000) / 4095),
  },
});
const CHANNELS = [...Array.from({ length: 8 }, (_, i) => [`SINGLE_${i}`, 8 + i] as const), ...Array.from({ length: 4 }, (_, i) => [[`DIFF_${i}PN`, 2 * i] as const, [`DIFF_${i}NP`, 2 * i + 1] as const]).flat()];
/** Belongs to the header Mcp320x.h. */
export const MCP320X: Library = {
  classes: { MCP3202: plain(true), MCP3204: plain(), MCP3208: plain() },
  constants: Object.fromEntries([
    ...['MCP3204', 'MCP3208'].flatMap((chip) => CHANNELS.map(([name, number]) => [`${chip}::Channel::${name}`, number] as const)),
    ...['DIFF_0PN', 'DIFF_0NP', 'SINGLE_0', 'SINGLE_1'].map((name, i) => [`MCP3202::Channel::${name}`, i] as const),
  ]),
  needs: ['SPI.h'],
};

/** A converter of the header MCP_ADC.h, over SPI or over any three pins. */
class Adc {
  readonly name: string;
  readonly inputs: number;
  readonly bits: number;
  readonly pins: { in: number; out: number; clock: number } | undefined;
  private readonly spi: Spi;
  private select = -1;
  hertz = 1e6;
  count = 0;
  constructor(name: string, inputs: number, bits: number, pins?: { in: number; out: number; clock: number }, spi = SPI_OBJECT) {
    this.spi = spi;
    this.name = name;
    this.inputs = inputs;
    this.bits = bits;
    this.pins = pins;
  }
  begin(m: Machine, select: number): void {
    this.select = select;
    outputs(m, select, this.pins?.clock, this.pins?.out);
    if (!this.pins && !this.spi.of(m).begun) this.spi.begin(m);
  }
  read(m: Machine, input: number, single: number): number {
    if (this.select < 0) {
      m.world.note(`first ${this.name}`, `Program ${this.name} ile konuşamıyor, çünkü setup içinde ….begin(CS pini); yok.`, `The program cannot talk to the ${this.name} because ….begin(CS pin); is missing in setup.`);
      return 0;
    }
    if (input >= this.inputs) return 0;
    this.count++;
    const two = this.inputs === 2;
    const bytes = two ? small(this.bits, single, input) : order(single, input);
    const { pins, select } = this;
    if (!pins) this.spi.speed(m, this.hertz);
    const got = pins ? shift(m, { ...pins, select }, bytes, 1e5) : this.spi.swap(m, bytes, select);
    const number = (got.at(-2)! << 8) | got.at(-1)!;
    // With more than two inputs the number with 10 bits lies two bits further to the front, for the same order.
    return two ? number & (2 ** this.bits - 1) : (number & 0xfff) >> (12 - this.bits);
  }
}
const adc = (name: string, inputs: number, bits: number): LibClass => ({
  make: {
    '()': () => new Adc(name, inputs, bits),
    '(SPIClass* spi)': (_m: Machine, spi: Ref) => new Adc(name, inputs, bits, undefined, spi.at[spi.i] as Spi),
    '(uint8_t dataIn, uint8_t dataOut, uint8_t clock)': (_m: Machine, dataIn: number, dataOut: number, clock: number) => new Adc(name, inputs, bits, { in: dataIn, out: dataOut, clock }),
  },
  methods: {
    'void begin(uint8_t select)': (m: Machine, d: Adc, select: number) => d.begin(m, select),
    'uint8_t channels()': (_m: Machine, d: Adc) => d.inputs,
    'int16_t maxValue()': (_m: Machine, d: Adc) => 2 ** d.bits - 1,
    ...Object.fromEntries(['read', 'analogRead'].map((word) => [`int16_t ${word}(uint8_t channel)`, (m: Machine, d: Adc, input: number) => d.read(m, input, 1)])),
    'void readMultiple(uint8_t* channels, uint8_t count, int16_t* values)': (m: Machine, d: Adc, channels: Ref, count: number, values: Ref) => {
      for (let i = 0; i < count; i++) values.at[values.i + i] = d.read(m, channels.at[channels.i + i] as number, 1);
    },
    'int16_t differentialRead(uint8_t channel)': (m: Machine, d: Adc, input: number) => d.read(m, input, 0),
    // Asks both ways round, because the chip itself knows no numbers below zero.
    'int16_t deltaRead(uint8_t channel)': (m: Machine, d: Adc, input: number) => d.read(m, input, 0) || -d.read(m, input ^ 1, 0),
    'void setSPIspeed(uint32_t hertz)': (_m: Machine, d: Adc, hertz: number) => void (d.hertz = hertz),
    'uint32_t getSPIspeed()': (_m: Machine, d: Adc) => d.hertz,
    'bool usesHWSPI()': (_m: Machine, d: Adc) => Number(!d.pins),
    'uint32_t count()': (_m: Machine, d: Adc) => d.count,
  },
});
/** Belongs to the header MCP_ADC.h. */
export const MCP_ADC: Library = {
  classes: { MCP3002: adc('MCP3002', 2, 10), MCP3202: adc('MCP3202', 2, 12), MCP3004: adc('MCP3004', 4, 10), MCP3008: adc('MCP3008', 8, 10), MCP3204: adc('MCP3204', 4, 12), MCP3208: adc('MCP3208', 8, 12) },
  code: 'const char MCP_ADC_LIB_VERSION[] = "0.5.3";',
  needs: ['SPI.h'],
};
