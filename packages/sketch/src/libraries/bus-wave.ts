import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { outputs, shift, SPI_OBJECT } from './spi.ts';

const CLOCK = 25e6;
/** Bits of the setting word, see the data sheet: two halves of a frequency at once, other register, reset, sleep, square, triangle. */
const WHOLE = 0x2000;
const OTHER_FREQUENCY = 0x0800;
const OTHER_PHASE = 0x0400;
const RESET = 0x0100;
const SHAPES = [RESET | 0x00c0, 0, 0x0028, 0x0020, 0x0002];

/** The wave maker over the SPI pins of the board, or over any three pins. */
class Waves {
  private readonly lines: { clock: number; out: number } | undefined;
  private readonly select: number;
  private begun = false;
  shape = 1;
  frequency = 0;
  phase = 0;
  readonly hertz = [0, 0];
  readonly tenths = [0, 0];

  constructor(select: number, lines?: { clock: number; out: number }) {
    this.select = select;
    this.lines = lines;
  }

  send(m: Machine, ...words: number[]): void {
    if (!this.begun) return m.world.note('ad9833 begin', 'AD9833 çalışmıyor, çünkü setup içinde ….begin(); yok.', 'The AD9833 does not work because ….begin(); is missing in setup.');
    for (const word of words) {
      const bytes = [word >> 8, word & 255];
      if (this.lines) shift(m, { ...this.lines, select: this.select }, bytes, 500_000);
      else SPI_OBJECT.swap(m, bytes, this.select);
    }
  }
  private get word(): number {
    return WHOLE | SHAPES[this.shape]! | (this.frequency ? OTHER_FREQUENCY : 0) | (this.phase ? OTHER_PHASE : 0);
  }
  settings = (m: Machine): number => (this.send(m, this.word), 1);

  begin(m: Machine): void {
    this.begun = true;
    outputs(m, this.select, this.lines?.clock, this.lines?.out);
    if (!this.lines) SPI_OBJECT.begin(m);
    this.shape = 1;
    this.frequency = this.phase = 0;
    this.send(m, WHOLE | RESET);
    for (const channel of [0, 1]) {
      this.tune(m, channel, 1000);
      this.turn(m, channel, 0);
    }
    this.settings(m);
  }
  reset(m: Machine, hold: boolean): void {
    this.send(m, this.word | RESET);
    if (!hold) this.settings(m);
  }
  tune(m: Machine, channel: number, hertz: number): number {
    if (hertz > CLOCK / 2) m.world.note('ad9833 fast', 'AD9833 en çok 12,5 MHz verebilir. Daha küçük bir frekans yaz.', 'The AD9833 can give 12.5 MHz at most. Write a smaller frequency.');
    this.hertz[channel] = hertz;
    const steps = Math.round((hertz * 2 ** 28) / CLOCK) % 2 ** 28;
    const place = channel ? 0x8000 : 0x4000;
    this.send(m, this.word, place | (steps & 0x3fff), place | Math.floor(steps / 0x4000));
    return 1;
  }
  /** The phase comes in tenths of a degree. */
  turn(m: Machine, channel: number, tenths: number): number {
    this.tenths[channel] = tenths;
    this.send(m, (channel ? 0xe000 : 0xc000) | (Math.round((tenths * 4096) / 3600) & 0xfff));
    return 1;
  }
}

/** Belongs to the header MD_AD9833.h. */
export const MD_AD9833: Library = {
  classes: {
    MD_AD9833: {
      make: {
        '(uint8_t data, uint8_t clock, uint8_t select)': (_m: Machine, out: number, clock: number, select: number) => new Waves(select, { clock, out }),
        '(uint8_t select)': (_m: Machine, select: number) => new Waves(select),
      },
      methods: {
        'void begin()': (m: Machine, d: Waves) => d.begin(m),
        'void reset(bool hold = false)': (m: Machine, d: Waves, hold: number) => d.reset(m, !!hold),
        'mode_t getMode()': (_m: Machine, d: Waves) => d.shape,
        'bool setMode(mode_t mode)': (m: Machine, d: Waves, shape: number) => (SHAPES[shape] === undefined ? 0 : ((d.shape = shape), d.settings(m))),
        'channel_t getActiveFrequency()': (_m: Machine, d: Waves) => d.frequency,
        'bool setActiveFrequency(channel_t channel)': (m: Machine, d: Waves, channel: number) => ((d.frequency = channel & 1), d.settings(m)),
        'float getFrequency(channel_t channel)': (_m: Machine, d: Waves, channel: number) => Math.fround(d.hertz[channel & 1]!),
        'bool setFrequency(channel_t channel, float hertz)': (m: Machine, d: Waves, channel: number, hertz: number) => d.tune(m, channel & 1, hertz),
        'channel_t getActivePhase()': (_m: Machine, d: Waves) => d.phase,
        'bool setActivePhase(channel_t channel)': (m: Machine, d: Waves, channel: number) => ((d.phase = channel & 1), d.settings(m)),
        'uint16_t getPhase(channel_t channel)': (_m: Machine, d: Waves, channel: number) => d.tenths[channel & 1]!,
        'bool setPhase(channel_t channel, uint16_t tenths)': (m: Machine, d: Waves, channel: number, tenths: number) => d.turn(m, channel & 1, tenths),
      },
    },
  },
  code: 'enum channel_t { MD_CHANNEL_ };\nenum mode_t { MD_MODE_ };',
  constants: Object.fromEntries([...['CHAN_0', 'CHAN_1'].map((name, i) => ['channel_t', name, i] as const), ...['OFF', 'SINE', 'SQUARE1', 'SQUARE2', 'TRIANGLE'].map((name, i) => ['mode_t', `MODE_${name}`, i] as const)].map(([type, name, i]) => [`MD_AD9833::${name}`, [type, i] as [string, number]])),
  needs: ['SPI.h'],
};
