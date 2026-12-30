import { show, takes } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { isNum, type Type } from '../types.ts';
import { drawing, Gfx } from './gfx.ts';
import { Draft, drafts } from './glow-draft.ts';
import { bars14, bars7 } from './glow-letters.ts';
import { theWire, TwoWire } from './wire.ts';

/** The way to the chip HT16K33 on the back of a display, and the picture that waits to be sent. */
class Sender {
  readonly picture = new Array<number>(8).fill(0);
  readonly draft = new Draft('matrix.writeDisplay()');
  private wire: TwoWire | undefined;
  private address = 0x70;
  private begun = false;

  begin(m: Machine, address: number, wire: TwoWire = theWire(m)): number {
    Object.assign(this, { wire, address, begun: true });
    if (!wire.of(m).begun) wire.begin(m);
    if (wire.send(m, address, [])) {
      // Asking for something real makes the desk say why nobody answers.
      wire.send(m, address, [0]);
      return 0;
    }
    this.order(m, 0x21);
    this.picture.fill(0);
    this.send(m);
    this.order(m, 0x81);
    this.order(m, 0xef);
    return 1;
  }

  order(m: Machine, byte: number): void {
    if (this.ready(m)) this.wire!.send(m, this.address, [byte]);
  }
  send(m: Machine, first = 0, last = 7): void {
    if (this.ready(m)) this.wire!.send(m, this.address, [first * 2, ...this.picture.slice(first, last + 1).flatMap((w) => [w & 255, (w >> 8) & 255])]);
  }
  private ready(m: Machine): boolean {
    if (!this.begun) m.world.note('backpack begin', 'Ekran çalışmıyor, çünkü setup içinde ….begin(0x70) yok.', 'The display does not work because ….begin(0x70) is missing in setup.');
    return this.begun;
  }
}

interface Shown {
  readonly to: Sender;
}
const common: Functions = {
  'bool begin(uint8_t address = 112)': (m: Machine, s: Shown, a: number) => s.to.begin(m, a),
  'bool begin(uint8_t address, TwoWire wire)': (m: Machine, s: Shown, a: number, wire: TwoWire) => s.to.begin(m, a, wire),
  'void setDisplayState(bool on)': (m: Machine, s: Shown, on: number) => s.to.order(m, 0x80 | (on ? 1 : 0)),
  'void setBrightness(uint8_t brightness)': (m: Machine, s: Shown, b: number) => s.to.order(m, 0xe0 | Math.min(15, b)),
  'void blinkRate(uint8_t rate)': (m: Machine, s: Shown, r: number) => s.to.order(m, 0x81 | ((r > 3 ? 0 : r) << 1)),
  'void writeDisplay()': (m: Machine, s: Shown) => (s.to.draft.done(), s.to.send(m)),
  'void clear()': (m: Machine, s: Shown) => {
    s.to.picture.fill(0);
    takes(m, 4, 0.2);
  },
};
/** Programs also set the eight numbers themselves: `matrix.displaybuffer[0] = 0xFF;`. */
const fields = { 'uint16_t* displaybuffer': (s: Shown) => new Ref(s.to.picture, 0) };

/** A field of lights that takes lines, circles and letters. */
class Dots extends Gfx implements Shown {
  readonly to = new Sender();
  private readonly place: (x: number, y: number) => [turn: number, row: number];
  constructor(wide: number, tall: number, place: (x: number, y: number) => [turn: number, row: number]) {
    super(wide, tall);
    this.place = place;
  }
  protected dot(x: number, y: number, color: number): void {
    this.set(...this.place(x, y), !!color);
  }
  protected set(turn: number, row: number, on: boolean): void {
    if (on) this.to.picture[turn]! |= 1 << row;
    else this.to.picture[turn]! &= ~(1 << row);
  }
}
/** Two small matrices on the board for the Feather. Lying down it turns to the other side than all other displays. */
class Lying extends Dots {
  constructor() {
    super(8, 16, (x, y) => [(15 - y) % 8, 7 - x + (y < 8 ? 8 : 0)]);
  }
  protected override dot(x: number, y: number, color: number): void {
    if (this.rotation & 1) super.dot(7 - x, 15 - y, color);
    else super.dot(x, y, color);
  }
}
const [RED, YELLOW, GREEN] = [1, 2, 3];
/** Two lights in each place: green on the first eight rows, red on the others. */
class TwoColors extends Dots {
  constructor() {
    super(8, 8, (x, y) => [y, x]);
  }
  protected override dot(x: number, y: number, color: number): void {
    if (color > GREEN) return;
    this.set(y, x, color === GREEN || color === YELLOW);
    this.set(y, x + 8, color === RED || color === YELLOW);
  }
}
const dots = (make: () => Dots) => ({ make: { '()': make }, methods: { ...drafts((d: Dots) => d.to.draft, drawing), ...common }, fields });

/** Four digits. Place 2 between them is the colon. */
class Seven implements Shown {
  readonly to = new Sender();
  private position = 0;

  raw(place: number, bits: number): void {
    if (place < 5) this.to.picture[place] = bits & 255;
  }
  sign(place: number, code: number, dot: boolean): void {
    // The point is a light of its own, so in a text it takes a whole place.
    this.raw(place, (code === 46 ? 128 : bars7(code)) | (dot ? 128 : 0));
  }
  digit(place: number, value: number, dot: boolean): void {
    if (value < 16) this.sign(place, '0123456789aBCdEF'.charCodeAt(value), dot);
  }
  letter(code: number): number {
    if (code === 10 || code === 13) this.position = 0;
    const known = code >= 32 && code <= 127;
    if (known) this.sign(this.position, code, false);
    this.position += this.position === 1 ? 2 : 1;
    return known ? 1 : 0;
  }
  text(bytes: string): number {
    for (const c of bytes) this.letter(c.charCodeAt(0));
    // What comes after the text goes dark.
    for (let p = this.position; p < 5; p++) this.raw(p, 0);
    return bytes.length;
  }
  home(): void {
    this.position = 0;
  }
  error(): void {
    [0x40, 0x40, 0, 0x40, 0x40].forEach((bits, p) => this.raw(p, bits));
  }

  /** A number at the right edge. When there is no room for all places after the point, fewer are shown. */
  number(value: number, behind: number, base: number): void {
    const minus = value < 0;
    const most = base ** (minus ? 3 : 4);
    const whole = () => Math.floor(Math.abs(value) * base ** behind + 0.5);
    while (behind >= 0 && whole() >= most) behind--;
    if (behind < 0 || !Number.isFinite(value)) return this.error();
    this.to.picture.fill(0, 0, 5);
    const places = [4, 3, 1, 0];
    let rest = whole();
    let i = 0;
    do {
      this.digit(places[i]!, rest % base, behind > 0 && i === behind);
      rest = Math.floor(rest / base);
      i++;
    } while (rest || i <= behind);
    if (minus) this.raw(places[i]!, 0x40);
  }

  /** `extra`: the base of a whole number, or how many places after the point. */
  print(m: Machine, v: unknown, type: Type, extra?: number): void {
    takes(m, 60, 2);
    if (!isNum(type)) return void this.text(show(m, v, type));
    if (type.float) return this.number(v as number, extra ?? 2, 10);
    // A char is a sign. A byte without a base goes out as its raw bars.
    if (type.size === 1 && extra === undefined) return void this.letter((v as number) & 255);
    if (extra === 0) return void this.letter((v as number) & 255);
    this.number(v as number, 0, extra ?? 10);
  }
}

class Fourteen implements Shown {
  readonly to = new Sender();
  raw(place: number, bits: number): void {
    if (place < 8) this.to.picture[place] = bits & 0xffff;
  }
}

/** 24 bars that can be red, green or both. */
class Bars implements Shown {
  readonly to = new Sender();
  set(bar: number, color: number): void {
    if (bar > 23) return;
    const turn = Math.floor((bar % 12) / 4);
    const row = (bar % 4) + (bar < 12 ? 0 : 4);
    const bits = (color === RED || color === YELLOW ? 1 << row : 0) | (color === GREEN || color === YELLOW ? 256 << row : 0);
    this.to.picture[turn] = (this.to.picture[turn]! & ~(0x101 << row)) | bits;
  }
}

export const LED_BACKPACK: Library = {
  classes: {
    Adafruit_LEDBackpack: { make: { '()': () => ({ to: new Sender() }) }, methods: common, fields },
    Adafruit_7segment: {
      make: { '()': () => new Seven() },
      methods: {
        ...common,
        ...drafts((s: Seven) => s.to.draft, {
          'void print(any value)': (m: Machine, s: Seven, v: unknown, t: Type) => s.print(m, v, t),
          'void print(any value, int base)': (m: Machine, s: Seven, v: unknown, t: Type, base: number) => s.print(m, v, t, base),
          'void println()': (_m: Machine, s: Seven) => s.home(),
          'void println(any value)': (m: Machine, s: Seven, v: unknown, t: Type) => (s.print(m, v, t), s.home()),
          'void println(any value, int base)': (m: Machine, s: Seven, v: unknown, t: Type, base: number) => (s.print(m, v, t, base), s.home()),
          'size_t write(char sign)': (_m: Machine, s: Seven, c: number) => s.letter(c & 255),
          'size_t write(text words, size_t count)': (_m: Machine, s: Seven, words: string, n: number) => s.text(words.slice(0, n)),
          'void writeDigitRaw(uint8_t place, uint8_t bits)': (_m: Machine, s: Seven, p: number, bits: number) => s.raw(p, bits),
          'void writeDigitNum(uint8_t place, uint8_t digit, bool dot = false)': (_m: Machine, s: Seven, p: number, n: number, dot: number) => p < 5 && s.digit(p, n, !!dot),
          'void writeDigitAscii(uint8_t place, uint8_t sign, bool dot = false)': (_m: Machine, s: Seven, p: number, c: number, dot: number) => s.sign(p, c, !!dot),
          'void drawColon(bool on)': (_m: Machine, s: Seven, on: number) => s.raw(2, on ? 2 : 0),
          'void printNumber(long value, uint8_t base = 2)': (_m: Machine, s: Seven, v: number, base: number) => s.number(v, 0, base),
          'void printFloat(double value, uint8_t places = 2, uint8_t base = 10)': (_m: Machine, s: Seven, v: number, places: number, base: number) => s.number(v, places, base),
          'void printError()': (_m: Machine, s: Seven) => s.error(),
        }),
        'void writeColon()': (m: Machine, s: Seven) => (s.to.draft.done(), s.to.send(m, 2, 2)),
      },
      fields,
    },
    Adafruit_AlphaNum4: {
      make: { '()': () => new Fourteen() },
      methods: {
        ...common,
        'void writeDigitRaw(uint8_t place, uint16_t bits)': (_m: Machine, s: Fourteen, p: number, bits: number) => s.raw(p, bits),
        'void writeDigitAscii(uint8_t place, uint8_t sign, bool dot = false)': (_m: Machine, s: Fourteen, p: number, c: number, dot: number) => s.raw(p, (c === 46 ? 0x4000 : bars14(c)) | (dot ? 0x4000 : 0)),
      },
      fields,
    },
    // The first column of these matrices hangs on the last row of the chip.
    Adafruit_8x8matrix: dots(() => new Dots(8, 8, (x, y) => [y, (x + 7) % 8])),
    Adafruit_BicolorMatrix: dots(() => new TwoColors()),
    Adafruit_8x16matrix: dots(() => new Dots(8, 16, (x, y) => [7 - x, y])),
    Adafruit_8x16minimatrix: dots(() => new Lying()),
    Adafruit_24bargraph: { make: { '()': () => new Bars() }, methods: { ...common, 'void setBar(uint8_t bar, uint8_t color)': (_m: Machine, s: Bars, bar: number, color: number) => s.set(bar, color) }, fields },
  },
  constants: {
    LED_ON: 1, LED_OFF: 0, LED_RED: RED, LED_YELLOW: YELLOW, LED_GREEN: GREEN, RAW_BITS: 0, SEVENSEG_DIGITS: 5,
    HT16K33_BLINK_CMD: 0x80, HT16K33_BLINK_DISPLAYON: 1, HT16K33_BLINK_OFF: 0, HT16K33_BLINK_2HZ: 1, HT16K33_BLINK_1HZ: 2, HT16K33_BLINK_HALFHZ: 3, HT16K33_CMD_BRIGHTNESS: 0xe0,
    ...Object.fromEntries('A B C D E F G1 G2 H J K L M N DP'.split(' ').map((bar, i) => [`ALPHANUM_SEG_${bar}`, 1 << i])),
  },
  needs: ['Adafruit_GFX.h', 'Wire.h'],
};
