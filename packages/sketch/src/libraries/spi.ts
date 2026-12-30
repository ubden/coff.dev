import { listed, mode, takes, write } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import type { SpiLines } from '../wiring.ts';

interface State {
  pins: { sck?: number | undefined; miso?: number | undefined; mosi?: number | undefined; ss?: number | undefined };
  hertz: number;
  begun: boolean;
}

/** One SPI connection of a board. */
export class Spi {
  private readonly states = new WeakMap<Machine, State>();

  of(m: Machine): State {
    let s = this.states.get(m);
    if (!s) {
      const { sck, miso, mosi, ss } = m.world.chip.lines;
      this.states.set(m, (s = { pins: { sck, miso, mosi, ss }, hertz: m.world.chip.family === 'esp32' ? 1e6 : 4e6, begun: false }));
    }
    return s;
  }

  begin(m: Machine, pins: State['pins'] = {}): void {
    const s = this.of(m);
    for (const [name, pin] of Object.entries(pins)) if (pin !== undefined && pin >= 0) s.pins[name as keyof State['pins']] = pin;
    takes(m, 10, 30);
    if (s.pins.sck === undefined || s.pins.mosi === undefined) return m.world.note('spi pins', 'Bu kartta SPI için pin yazılmalı: SPI.begin(SCK, MISO, MOSI, SS);', 'This board needs the pins for SPI: SPI.begin(SCK, MISO, MOSI, SS);');
    s.begun = true;
    for (const n of [s.pins.sck, s.pins.mosi]) if (m.world.chip.pins.has(n)) mode(m, n, 'out');
  }

  /** Bits in a second, never more than the board can do. */
  speed(m: Machine, hertz: number): void {
    const { family } = m.world.chip;
    this.of(m).hertz = Math.max(1000, Math.min(hertz, family === 'avr' ? 8e6 : family === 'rp2040' ? 62.5e6 : 80e6));
  }

  /** Sends bytes and gives back what comes in. `select`: the pin that the library holds low meanwhile. */
  swap(m: Machine, bytes: ArrayLike<number>, select?: number): number[] {
    const s = this.of(m);
    if (!s.begun) {
      m.world.note('spi begin', 'SPI.begin(); yazılmadığı için SPI çalışmıyor.', 'SPI does not work because SPI.begin(); is missing.');
      return Array.from(bytes, () => 0);
    }
    return shift(m, { clock: s.pins.sck!, out: s.pins.mosi, in: s.pins.miso, select }, bytes, s.hertz);
  }
}

/** Sends bytes over any pins, the way that libraries do which move the pins themselves. */
export function shift(m: Machine, lines: SpiLines, bytes: ArrayLike<number>, hertz: number): number[] {
  const back = m.world.bus.swap(lines, bytes, hertz);
  m.time += (bytes.length * 8e6) / hertz;
  takes(m, 2 + bytes.length * 0.6, 0.4 + bytes.length * 0.02);
  return back;
}

/** Makes the pins of a library outputs and sets the select pin high. */
export function outputs(m: Machine, select: number | undefined, ...pins: (number | undefined)[]): void {
  for (const n of [select, ...pins]) if (n !== undefined && n >= 0) mode(m, n, 'out');
  if (select !== undefined && select >= 0) write(m, select, 1);
}

/** The object that programs call SPI. */
export const SPI_OBJECT = new Spi();

const wide = (s: Spi, m: Machine, v: number, bytes: number) => s.swap(m, Array.from({ length: bytes }, (_, i) => (v >>> (8 * (bytes - 1 - i))) & 255)).reduce((sum, b) => sum * 256 + b, 0);

export const SPI: Library = {
  classes: {
    SPISettings: { make: { '(uint32_t hertz = 4000000, int order = 1, int mode = 0)': (_m: Machine, hertz: number) => ({ hertz }) }, methods: {} },
    SPIClass: {
      make: { '(uint8_t number = 0)': () => new Spi() },
      methods: {
        'void begin()': (m: Machine, s: Spi) => s.begin(m),
        'void begin(int sck, int miso, int mosi, int ss = -1)': (m: Machine, s: Spi, sck: number, miso: number, mosi: number, ss: number) => s.begin(m, { sck, miso, mosi, ss }),
        'void end()': (m: Machine, s: Spi) => void (s.of(m).begun = false),
        'bool setSCK(int pin)': (m: Machine, s: Spi, pin: number) => ((s.of(m).pins.sck = pin), 1),
        'bool setTX(int pin)': (m: Machine, s: Spi, pin: number) => ((s.of(m).pins.mosi = pin), 1),
        'bool setRX(int pin)': (m: Machine, s: Spi, pin: number) => ((s.of(m).pins.miso = pin), 1),
        'void beginTransaction(SPISettings settings)': (m: Machine, s: Spi, { hertz }: { hertz: number }) => s.speed(m, hertz),
        'void endTransaction()': () => 0,
        'void setFrequency(uint32_t hertz)': (m: Machine, s: Spi, hertz: number) => s.speed(m, hertz),
        'void setClockDivider(int divider)': (m: Machine, s: Spi, divider: number) => s.speed(m, 16e6 / Math.max(2, divider)),
        'void setBitOrder(int order)': () => 0,
        'void setDataMode(int mode)': () => 0,
        'uint8_t transfer(uint8_t value)': (m: Machine, s: Spi, v: number) => s.swap(m, [v])[0]!,
        'uint16_t transfer16(uint16_t value)': (m: Machine, s: Spi, v: number) => wide(s, m, v, 2),
        'uint32_t transfer32(uint32_t value)': (m: Machine, s: Spi, v: number) => wide(s, m, v, 4),
        'void transfer(uint8_t* values, size_t count)': (m: Machine, s: Spi, r: Ref, n: number) => void s.swap(m, listed(r, n)).forEach((b, i) => (r.at[r.i + i] = b)),
      },
    },
  },
  objects: { SPI: ['SPIClass', () => SPI_OBJECT] },
  constants: { SPI_MODE0: 0, SPI_MODE1: 1, SPI_MODE2: 2, SPI_MODE3: 3, SPI_CLOCK_DIV2: 2, SPI_CLOCK_DIV4: 4, SPI_CLOCK_DIV8: 8, SPI_CLOCK_DIV16: 16, SPI_CLOCK_DIV32: 32, SPI_CLOCK_DIV64: 64, SPI_CLOCK_DIV128: 128, HSPI: 2, VSPI: 3, FSPI: 0 },
};
