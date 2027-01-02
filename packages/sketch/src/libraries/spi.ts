import { inside, started } from '../avr.ts';
import { turned } from '../avr-spi.ts';
import { listed, memory, mode, takes, write } from '../core.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import type { SpiLines } from '../wiring.ts';

interface State {
  pins: { sck?: number | undefined; miso?: number | undefined; mosi?: number | undefined; ss?: number | undefined };
  hertz: number;
  begun: boolean;
  /** How the clock runs, 0 to 3, and whether the smallest bit goes first. */
  mode: number;
  low: boolean;
  /** The chip moves the select pin itself. */
  hard: boolean;
}
export interface SpiSettings {
  hertz: number;
  mode: number;
  low: boolean;
}

/** One SPI connection of a board. */
export class Spi {
  private readonly states = new WeakMap<Machine, State>();
  /** Which one of the chip it is. Undefined: the one that programs call SPI. */
  private readonly bus: number | undefined;
  /** Pins that the program gave to it when it made it. */
  private readonly own: State['pins'] | undefined;
  constructor(bus?: number, own?: State['pins']) {
    this.bus = bus;
    this.own = own;
  }

  of(m: Machine): State {
    let s = this.states.get(m);
    if (!s) this.states.set(m, (s = { pins: this.usual(m), hertz: m.world.chip.family === 'esp32' ? 1e6 : 4e6, begun: false, mode: 0, low: false, hard: false }));
    return s;
  }
  /** Its pins when the program names none. */
  private usual(m: Machine): State['pins'] {
    const { family, model, lines } = m.world.chip;
    const { sck, miso, mosi, ss } = lines;
    if (this.own) return { ...this.own };
    if (this.bus !== undefined) {
      // SPI.cpp of the core for the ESP32: only one bus has the pins of the board.
      if (model === 'esp32' && this.bus !== VSPI) return { sck: 14, miso: 12, mosi: 13, ss: 15 };
      if (/^esp32-s[23]/.test(model) && this.bus !== FSPI) return {};
      if (family === 'rp2040') {
        const [sck, mosi, miso, ss] = lines.spi1 ?? [];
        return sck === undefined ? {} : { sck, mosi, miso, ss };
      }
    }
    return { sck, miso, mosi, ss };
  }

  begin(m: Machine, pins: State['pins'] = {}): void {
    const s = this.of(m);
    if (this.bus === SECOND && m.world.chip.family !== 'rp2040') return m.stop('Bu kartta SPI1 yok, SPI yaz. ESP32\'de ikinci hat böyle açılır: SPIClass hspi(HSPI);', 'This board has no SPI1, write SPI. On an ESP32 the second bus is opened like this: SPIClass hspi(HSPI);');
    for (const [name, pin] of Object.entries(pins)) if (pin !== undefined && pin >= 0) s.pins[name as keyof State['pins']] = pin;
    takes(m, 10, 30);
    if (s.pins.sck === undefined || s.pins.mosi === undefined) {
      if (m.world.chip.family === 'rp2040') {
        const it = this.bus === SECOND ? 'SPI1' : 'SPI';
        return m.world.note('spi pins', `Bu kartta ${it} hattının kendi pini yok. ${it}.begin() satırından önce pinlerini yaz: ${it}.setSCK(10); ${it}.setTX(11);`, `On this board ${it} has no pins of its own. Name them before ${it}.begin(): ${it}.setSCK(10); ${it}.setTX(11);`);
      }
      return m.world.note('spi pins', 'Bu kartta SPI için pin yazılmalı: SPI.begin(SCK, MISO, MOSI, SS);', 'This board needs the pins for SPI: SPI.begin(SCK, MISO, MOSI, SS);');
    }
    s.begun = true;
    if (s.hard) outputs(m, s.pins.ss);
    for (const n of [s.pins.sck, s.pins.mosi]) if (m.world.chip.pins.has(n)) mode(m, n, 'out');
    // The core for the ATmega also sets the pin SS to 1 and makes it an output, because the chip stops being the master when that pin goes low (SPI.cpp).
    const { ss } = m.world.chip.lines;
    if (m.world.chip.family === 'avr' && ss !== undefined && m.world.chip.pins.has(ss) && memory(m).mode.get(ss) !== 'out') {
      memory(m).high.set(ss, 1);
      mode(m, ss, 'out');
    }
    this.tell(m);
  }
  end(m: Machine): void {
    this.of(m).begun = false;
    const chip = started(m);
    if (chip) chip.write('SPCR', chip.read('SPCR') & ~64);
  }
  /** On the small chips the library works through the registers, and a program may go on with those. */
  private tell(m: Machine): void {
    const s = this.of(m);
    if (s.begun) restsAt(m, s.pins.sck, s.mode);
    const chip = started(m);
    if (chip) for (const [name, v] of Object.entries(this.registers(m))) chip.write(name, name === 'SPCR' ? v | (chip.read(name) & 128) : v);
  }
  registers(m: Machine): Record<'SPCR' | 'SPSR', number> {
    const { begun, hertz, mode, low } = this.of(m);
    const step = Math.max(0, [2, 4, 8, 16, 32, 64, 128].findIndex((n, _, all) => 16e6 / n <= hertz || n === all.at(-1)));
    // SPE and MSTR, then the order, the mode and the speed.
    return { SPSR: step % 2 ? 0 : step < 6 ? 1 : 0, SPCR: begun ? 80 | (low ? 32 : 0) | (mode << 2) | [0, 0, 1, 1, 2, 2, 3][step]! : 0 };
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
      // Without pins the note about them is there already.
      if (s.pins.sck !== undefined) m.world.note('spi begin', 'SPI.begin(); yazılmadığı için SPI çalışmıyor.', 'SPI does not work because SPI.begin(); is missing.');
      return Array.from(bytes, () => 0);
    }
    const lines: SpiLines = { clock: s.pins.sck!, out: s.pins.mosi, in: s.pins.miso, select: select ?? (s.hard ? s.pins.ss : undefined), mode: s.mode };
    // In the modes 0 and 2 the chip of the Pico lets its select pin go up after each byte (SPH = 0 in the manual of the PL022 inside of it).
    if (s.hard && select === undefined && m.world.chip.family === 'rp2040' && !(s.mode & 1)) return Array.from(bytes, (b) => shift(m, lines, [b], s.hertz)[0]!);
    return shift(m, lines, bytes, s.hertz);
  }
  /** The chip moves the select pin from now on, or leaves it to the program again. */
  hold(m: Machine, on: boolean): void {
    const s = this.of(m);
    s.hard = on && s.pins.ss !== undefined;
    if (s.hard && s.begun) outputs(m, s.pins.ss);
  }
  /** The same for the program itself, with the bits in the order that it has chosen. */
  trade(m: Machine, bytes: number[]): number[] {
    const { low } = this.of(m);
    return low ? this.swap(m, bytes.map(turned)).map(turned) : this.swap(m, bytes);
  }
  set(m: Machine, { hertz, mode, low }: SpiSettings): void {
    this.speed(m, hertz);
    Object.assign(this.of(m), { mode, low });
    this.tell(m);
  }
  /** One of these values changes. */
  change(m: Machine, { hertz, ...rest }: Partial<SpiSettings>): void {
    if (hertz !== undefined) this.speed(m, hertz);
    Object.assign(this.of(m), rest);
    this.tell(m);
  }
}

/** In the modes 2 and 3 the clock waits at 1 for the next byte, otherwise at 0. */
export function restsAt(m: Machine, clock: number | undefined, mode: number): void {
  const k = memory(m);
  const high = mode > 1 ? 1 : 0;
  if (clock === undefined || k.mode.get(clock) !== 'out' || (k.high.get(clock) ?? 0) === high || !m.world.bus.wired(clock)) return;
  k.high.set(clock, high);
  m.world.drive(clock, high ? 'high' : 'low');
}

/** Sends bytes over any pins, the way that libraries do which move the pins themselves. */
export function shift(m: Machine, lines: SpiLines, bytes: ArrayLike<number>, hertz: number): number[] {
  let back = m.world.bus.swap(lines, bytes, hertz);
  if (m.world.bus.gates?.(lines.clock)) back = single(m, lines, bytes, hertz, back);
  else m.time += (bytes.length * 8e6) / hertz;
  takes(m, 2 + bytes.length * 0.6, 0.4 + bytes.length * 0.02);
  return back;
}

/** Chips made of gates, such as a shift register, know nothing of bytes. For them the pins move bit by bit, as on a real board. `back`: what the other parts gave. */
function single(m: Machine, { clock, out, in: input, mode = 0 }: SpiLines, bytes: ArrayLike<number>, hertz: number, back: readonly number[]): number[] {
  const { world } = m;
  const half = 5e5 / hertz;
  const put = (pin: number | undefined, one: boolean): void => {
    if (pin !== undefined) world.bus.alone!(() => world.drive(pin, one ? 'high' : 'low', m.time));
  };
  const idle = mode > 1;
  const late = !!(mode & 1);
  put(clock, idle);
  return Array.from(bytes, (byte, i) => {
    let got = back[i] ?? 255;
    for (let bit = 128; bit; bit >>= 1) {
      // With the modes 1 and 3 the first edge puts the bit there and the second one reads it, otherwise it is the other way round.
      if (late) put(clock, !idle);
      put(out, !!(byte & bit));
      m.time += half;
      if (input !== undefined && world.volts(input) !== undefined && !world.level(input)) got &= ~bit;
      put(clock, idle === late);
      m.time += half;
      if (!late) put(clock, idle);
    }
    return got;
  });
}

/** Makes the pins of a library outputs and sets the select pin high. */
export function outputs(m: Machine, select: number | undefined, ...pins: (number | undefined)[]): void {
  for (const n of [select, ...pins]) if (n !== undefined && n >= 0) mode(m, n, 'out');
  if (select !== undefined && select >= 0) write(m, select, 1);
}

/** The object that programs call SPI. */
export const SPI_OBJECT = new Spi();
/** Numbers of the connections of an ESP32. */
const [FSPI, HSPI, VSPI] = [0, 2, 3];
/** The object SPI1, which only the core for the Pico has. */
const SECOND = -1;
/** Says that only the small chips tell a program about each byte in this way. */
const onlyAvr = (m: Machine): void => m.world.note('spi interrupt', 'SPI.attachInterrupt() bu kartta bir şey yapmaz, yalnız ATmega çiplerinde çalışır. Çağrılan kart olmak için Pico\'da SPISlave.h, ESP32\'de driver/spi_slave.h kullan.', 'SPI.attachInterrupt() does nothing on this board, it only works on ATmega chips. For a board that is called, use SPISlave.h on a Pico and driver/spi_slave.h on an ESP32.');
/** Bytes for a list, if the program gave one. */
const into = (to: unknown, bytes: number[]): void => {
  if (to instanceof Ref) bytes.forEach((b, i) => (to.at[to.i + i] = b));
};
/** Sends one list and fills another one. Without the first one zeros go out. */
const both = (m: Machine, s: Spi, from: unknown, to: unknown, n: number): void => into(to, s.trade(m, from instanceof Ref ? listed(from, n) : new Array<number>(n).fill(0)));

/** A number of several bytes. With the smallest bit first its smallest byte goes first as well. */
const wide = (s: Spi, m: Machine, v: number, count: number): number => {
  const bytes = Array.from({ length: count }, (_, i) => (v >>> (8 * (count - 1 - i))) & 255);
  const { low } = s.of(m);
  const back = s.trade(m, low ? bytes.reverse() : bytes);
  return (low ? back.reverse() : back).reduce((sum, b) => sum * 256 + b, 0);
};

export const SPI: Library = {
  classes: {
    SPISettings: { make: { '(uint32_t hertz = 4000000, int order = 1, int mode = 0)': (_m: Machine, hertz: number, order: number, mode: number): SpiSettings => ({ hertz, mode, low: order === 0 }) }, methods: {} },
    SPIClass: {
      // Without a number the ESP32 takes HSPI.
      make: {
        '(int number = 2)': (_m: Machine, number: number) => new Spi(number),
        // The core for the STM32.
        '(int mosi, int miso, int sclk, int ssel = -1)': (_m: Machine, mosi: number, miso: number, sck: number, ss: number) => new Spi(0, { mosi, miso, sck, ...(ss >= 0 && { ss }) }),
      },
      methods: {
        'void begin()': (m: Machine, s: Spi) => s.begin(m),
        // The core for the Pico: the chip moves the select pin itself.
        'void begin(bool hwCS)': (m: Machine, s: Spi, on: number) => (s.hold(m, !!on), s.begin(m)),
        'void setHwCs(bool use)': (m: Machine, s: Spi, on: number) => s.hold(m, !!on),
        'int8_t pinSS()': (m: Machine, s: Spi) => s.of(m).pins.ss ?? -1,
        'void begin(int sck, int miso, int mosi, int ss = -1)': (m: Machine, s: Spi, sck: number, miso: number, mosi: number, ss: number) => s.begin(m, { sck, miso, mosi, ss }),
        'void end()': (m: Machine, s: Spi) => s.end(m),
        // The byte that has come waits in SPDR, for the function behind ISR(SPI_STC_vect).
        'void attachInterrupt()': (m: Machine) => {
          const chip = inside(m);
          if (chip) chip.write('SPCR', chip.read('SPCR') | 128);
          else onlyAvr(m);
        },
        'void detachInterrupt()': (m: Machine) => {
          const chip = inside(m);
          if (chip) chip.write('SPCR', chip.read('SPCR') & 127);
          else onlyAvr(m);
        },
        // Functions for interrupts cannot come in the middle of an exchange here.
        'void usingInterrupt(int number)': () => 0,
        'void notUsingInterrupt(int number)': () => 0,
        'bool setSCK(int pin)': (m: Machine, s: Spi, pin: number) => ((s.of(m).pins.sck = pin), 1),
        'bool setTX(int pin)': (m: Machine, s: Spi, pin: number) => ((s.of(m).pins.mosi = pin), 1),
        'bool setRX(int pin)': (m: Machine, s: Spi, pin: number) => ((s.of(m).pins.miso = pin), 1),
        'bool setMISO(int pin)': (m: Machine, s: Spi, pin: number) => ((s.of(m).pins.miso = pin), 1),
        'bool setMOSI(int pin)': (m: Machine, s: Spi, pin: number) => ((s.of(m).pins.mosi = pin), 1),
        'bool setCS(int pin)': (m: Machine, s: Spi, pin: number) => ((s.of(m).pins.ss = pin), 1),
        'void setSCLK(int pin)': (m: Machine, s: Spi, pin: number) => void (s.of(m).pins.sck = pin),
        'void setSSEL(int pin)': (m: Machine, s: Spi, pin: number) => void (s.of(m).pins.ss = pin),
        'void beginTransaction(SPISettings settings)': (m: Machine, s: Spi, settings: SpiSettings) => s.set(m, settings),
        'void endTransaction()': () => 0,
        'void setFrequency(uint32_t hertz)': (m: Machine, s: Spi, hertz: number) => s.change(m, { hertz }),
        'void setClockDivider(int divider)': (m: Machine, s: Spi, divider: number) => s.change(m, { hertz: 16e6 / Math.max(2, divider) }),
        'void setBitOrder(int order)': (m: Machine, s: Spi, order: number) => s.change(m, { low: order === 0 }),
        'void setDataMode(int mode)': (m: Machine, s: Spi, mode: number) => s.change(m, { mode }),
        'uint8_t transfer(uint8_t value)': (m: Machine, s: Spi, v: number) => s.trade(m, [v])[0]!,
        'uint16_t transfer16(uint16_t value)': (m: Machine, s: Spi, v: number) => wide(s, m, v, 2),
        'uint32_t transfer32(uint32_t value)': (m: Machine, s: Spi, v: number) => wide(s, m, v, 4),
        'void transfer(uint8_t* values, size_t count)': (m: Machine, s: Spi, r: Ref, n: number) => both(m, s, r, r, n),
        'void transfer(const uint8_t* from, uint8_t* to, size_t count)': both,
        'void transferBytes(const uint8_t* from, uint8_t* to, uint32_t count)': both,
        // The boards of Espressif: what comes in meanwhile is thrown away.
        'void write(uint8_t value)': (m: Machine, s: Spi, v: number) => void s.trade(m, [v]),
        'void write16(uint16_t value)': (m: Machine, s: Spi, v: number) => void wide(s, m, v, 2),
        'void write32(uint32_t value)': (m: Machine, s: Spi, v: number) => void wide(s, m, v, 4),
        'void writeBytes(const uint8_t* values, uint32_t count)': (m: Machine, s: Spi, r: Ref, n: number) => void s.trade(m, listed(r, n)),
      },
    },
  },
  objects: { SPI: ['SPIClass', () => SPI_OBJECT], SPI1: ['SPIClass', () => new Spi(SECOND)] },
  constants: { SPI_MODE0: 0, SPI_MODE1: 1, SPI_MODE2: 2, SPI_MODE3: 3, SPI_CLOCK_DIV2: 2, SPI_CLOCK_DIV4: 4, SPI_CLOCK_DIV8: 8, SPI_CLOCK_DIV16: 16, SPI_CLOCK_DIV32: 32, SPI_CLOCK_DIV64: 64, SPI_CLOCK_DIV128: 128, HSPI, VSPI, FSPI },
};
