import { listed, mode, takes, write } from '../core.ts';
import { Tm1637 } from '../devices/lights.ts';
import type { Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { explain, partsAt, type Asked } from './lights-find.ts';

/** Bars of the digits 0 to 9 and the letters A to F. Bit 0 is the bar on top, then clockwise, bit 6 is the one in the middle. */
const DIGITS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71];
const MINUS = 0x40;

/** Four digits with a TM1637. The library moves both wires itself and waits after each step. */
class Digits {
  private readonly clock: number;
  private readonly data: number;
  private readonly wait: number;
  /** Goes out behind the digits: 8 is on, the lower bits are the brightness. */
  private level: number | undefined;

  constructor(m: Machine, clock: number, data: number, wait: number) {
    this.clock = clock;
    this.data = data;
    this.wait = wait;
    for (const n of [clock, data]) mode(m, n, 'in');
  }

  bright(level: number, on: number): void {
    this.level = (level & 7) | (on ? 8 : 0);
  }

  show(m: Machine, bars: number[], place: number): void {
    const asked: Asked<Tm1637>[] = [[this.clock, (d) => d.clock], [this.data, (d) => d.data]];
    const messages = [[0x40], [0xc0 | (place & 3), ...bars], [0x80 | (this.level ?? 0)]];
    const parts = partsAt(m, Tm1637, ...asked);
    for (const d of parts) for (const bytes of messages) d.receive(bytes);
    // Three waits for each bit and four for the answer of the chip, and around each message four more.
    const bytes = bars.length + 3;
    m.time += (bytes * 28 + messages.length * 4) * this.wait;
    takes(m, bytes * 110, bytes * 4);
    if (!parts.length) explain(m, Tm1637, 'TM1637', ['CLK', 'DIO'], ...asked);
    else if (this.level === undefined && bars.some((b) => b)) m.world.note('tm1637 level', 'Ekran karanlık, çünkü programda setBrightness yok. setup içine display.setBrightness(5); ekle.', 'The display stays dark because setBrightness is missing. Add display.setBrightness(5); to setup.');
  }

  /** `dots`: the highest bit is for the first digit that is shown. */
  number(m: Machine, value: number, base: number, dots: number, zeros: number, length: number, place: number): void {
    const minus = value < 0;
    const all = [...Math.abs(value).toString(base)].map((c) => DIGITS[Number.parseInt(c, 16)]!);
    // The library puts the minus right before the number and the zeros left of it: 00-5.
    if (minus) all.unshift(MINUS);
    // Only the end of a number that is too long is seen.
    const bars = Array.from({ length }, (_, i) => (all[all.length - length + i] ?? (zeros ? DIGITS[0]! : 0)) | ((dots << i) & 0x80));
    this.show(m, bars, place);
  }
}

const encode = (digit: number): number => DIGITS[digit & 15]!;

export const TM1637: Library = {
  functions: { 'uint8_t TM1637Display::encodeDigit(uint8_t digit)': (_m: Machine, digit: number) => encode(digit) },
  classes: {
    TM1637Display: {
      make: { '(uint8_t clock, uint8_t data, unsigned int wait = 100)': (m: Machine, clock: number, data: number, wait: number) => new Digits(m, clock, data, wait) },
      methods: {
        'void setBrightness(uint8_t level, bool on = true)': (_m: Machine, d: Digits, level: number, on: number) => d.bright(level, on),
        'void setSegments(const uint8_t* segments, uint8_t length = 4, uint8_t place = 0)': (m: Machine, d: Digits, r: Ref, length: number, place: number) => d.show(m, listed(r, length), place),
        'void clear()': (m: Machine, d: Digits) => d.show(m, [0, 0, 0, 0], 0),
        'void showNumberDec(int number, bool zeros = false, uint8_t length = 4, uint8_t place = 0)': (m: Machine, d: Digits, v: number, zeros: number, length: number, place: number) => d.number(m, v, 10, 0, zeros, length, place),
        'void showNumberDecEx(int number, uint8_t dots = 0, bool zeros = false, uint8_t length = 4, uint8_t place = 0)': (m: Machine, d: Digits, v: number, dots: number, zeros: number, length: number, place: number) => d.number(m, v, 10, dots, zeros, length, place),
        'void showNumberHexEx(uint16_t number, uint8_t dots = 0, bool zeros = false, uint8_t length = 4, uint8_t place = 0)': (m: Machine, d: Digits, v: number, dots: number, zeros: number, length: number, place: number) => d.number(m, v, 16, dots, zeros, length, place),
        'uint8_t encodeDigit(uint8_t digit)': (_m: Machine, _d: Digits, digit: number) => encode(digit),
      },
    },
  },
  constants: { SEG_A: 1, SEG_B: 2, SEG_C: 4, SEG_D: 8, SEG_E: 16, SEG_F: 32, SEG_G: 64, SEG_DP: 128, DEFAULT_BIT_DELAY: 100 },
};

/** The bars in the order of the MAX7219: bit 6 is the one on top, bit 0 the one in the middle. */
const turned = (bars: number): number => Array.from({ length: 7 }, (_, i) => ((bars >> i) & 1) << (6 - i)).reduce((a, b) => a | b, bars & 0x80);
const LETTERS: Record<string, number> = { '-': 0x01, _: 0x08, '.': 0x80, H: 0x37, L: 0x0e, P: 0x67 };

/** Eight times eight lights with a MAX7219, up to eight of them in a row. */
class Matrix {
  readonly count: number;
  private readonly data: number;
  private readonly clock: number;
  private readonly select: number;
  /** What each row shows, eight for each chip. */
  private readonly rows: number[];
  /** Chips that were switched on at least once. */
  private readonly woken = new Set<number>();

  constructor(m: Machine, data: number, clock: number, select: number, count: number) {
    this.data = data;
    this.clock = clock;
    this.select = select;
    this.count = count <= 0 || count > 8 ? 8 : count;
    this.rows = new Array<number>(this.count * 8).fill(0);
    for (const n of [data, clock, select]) mode(m, n, 'out');
    write(m, select, 1);
    for (let i = 0; i < this.count; i++) {
      this.send(m, i, 15, 0);
      this.send(m, i, 11, 7);
      this.send(m, i, 9, 0);
      this.clear(m, i);
      this.send(m, i, 12, 0);
    }
  }

  private has(m: Machine, which: number): boolean {
    if (which >= 0 && which < this.count) return true;
    m.world.note(`max7219 ${which}`, `${which} numaralı matris yok: LedControl ${this.count} matris ile kuruldu ve saymak 0'dan başlar.`, `There is no display ${which}: LedControl was made for ${this.count}, and counting starts at 0.`);
    return false;
  }

  /** Two bytes for one chip. The others in the row get zeros, which they ignore. */
  private send(m: Machine, which: number, place: number, value: number): void {
    const bytes = new Array<number>(this.count * 2).fill(0);
    const at = (this.count - 1 - which) * 2;
    bytes[at] = place;
    bytes[at + 1] = value;
    m.world.bus.swap({ clock: this.clock, out: this.data, select: this.select }, bytes);
    // It moves the wires with shiftOut: 24 steps for each byte.
    takes(m, 12 + bytes.length * 95, 1 + bytes.length * 4);
  }

  order(m: Machine, which: number, place: number, value: number, most: number): void {
    if (!this.has(m, which) || value < 0 || value > most) return;
    if (place === 12 && value) this.woken.add(which);
    this.send(m, which, place, value);
  }

  clear(m: Machine, which: number): void {
    if (this.has(m, which)) for (let y = 0; y < 8; y++) this.row(m, which, y, 0);
  }

  row(m: Machine, which: number, y: number, value: number): void {
    if (!this.has(m, which) || y < 0 || y > 7) return;
    this.rows[which * 8 + y] = value;
    this.send(m, which, y + 1, value);
    // Some programs draw first and switch on afterwards, but not for that long.
    if (value && !this.woken.has(which) && m.time > 5e5) m.world.note('max7219 sleeps', `Matris karanlık, çünkü çip uyuyor. setup içine shutdown(${which}, false); ekle.`, `The display stays dark because its chip sleeps. Add shutdown(${which}, false); to setup.`);
  }

  led(m: Machine, which: number, y: number, x: number, on: number): void {
    if (!this.has(m, which) || y < 0 || y > 7 || x < 0 || x > 7) return;
    const before = this.rows[which * 8 + y]!;
    const bit = 0x80 >> x;
    this.row(m, which, y, on ? before | bit : before & ~bit);
  }

  letter(c: string): number {
    const big = c.toUpperCase();
    return LETTERS[big] ?? (/[0-9A-F]/.test(big) ? turned(DIGITS[Number.parseInt(big, 16)]!) : 0);
  }
}

export const LED_CONTROL: Library = {
  classes: {
    LedControl: {
      make: { '(int data, int clock, int select, int count = 1)': (m: Machine, data: number, clock: number, select: number, count: number) => new Matrix(m, data, clock, select, count) },
      methods: {
        'int getDeviceCount()': (_m: Machine, d: Matrix) => d.count,
        'void shutdown(int which, bool sleeps)': (m: Machine, d: Matrix, which: number, sleeps: number) => d.order(m, which, 12, sleeps ? 0 : 1, 1),
        'void setScanLimit(int which, int limit)': (m: Machine, d: Matrix, which: number, limit: number) => d.order(m, which, 11, limit, 7),
        'void setIntensity(int which, int level)': (m: Machine, d: Matrix, which: number, level: number) => d.order(m, which, 10, level, 15),
        'void clearDisplay(int which)': (m: Machine, d: Matrix, which: number) => d.clear(m, which),
        'void setLed(int which, int row, int column, bool on)': (m: Machine, d: Matrix, which: number, y: number, x: number, on: number) => d.led(m, which, y, x, on),
        'void setRow(int which, int row, uint8_t value)': (m: Machine, d: Matrix, which: number, y: number, value: number) => d.row(m, which, y, value),
        'void setColumn(int which, int column, uint8_t value)': (m: Machine, d: Matrix, which: number, x: number, value: number) => {
          for (let y = 0; y < 8; y++) d.led(m, which, y, x, (value >> (7 - y)) & 1);
        },
        'void setDigit(int which, int digit, uint8_t value, bool point)': (m: Machine, d: Matrix, which: number, digit: number, value: number, point: number) => {
          if (value < 16) d.row(m, which, digit, d.letter(value.toString(16)) | (point ? 0x80 : 0));
        },
        'void setChar(int which, int digit, char value, bool point)': (m: Machine, d: Matrix, which: number, digit: number, value: number, point: number) => d.row(m, which, digit, d.letter(String.fromCharCode(value & 255)) | (point ? 0x80 : 0)),
      },
    },
  },
};
