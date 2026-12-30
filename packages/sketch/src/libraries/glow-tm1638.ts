import { charsText } from '../compile.ts';
import { listed, mode, takes, write } from '../core.ts';
import { Tm1638 } from '../devices/glow-tm1638.ts';
import type { Functions, Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { bars7 } from './glow-letters.ts';
import { explain, partsAt, type Asked } from './lights-find.ts';

const POINT = 0x80;
const HEX = '0123456789AbCdEF';

/** The three wires to a TM1638. */
class Panel {
  protected readonly strobe: number;
  protected readonly clock: number;
  protected readonly data: number;
  begun = false;

  constructor(strobe: number, clock: number, data: number) {
    this.strobe = strobe;
    this.clock = clock;
    this.data = data;
  }

  private get asked(): Asked<Tm1638>[] {
    return [[this.strobe, (d) => d.select], [this.clock, (d) => d.clock], [this.data, (d) => d.data]];
  }

  open(m: Machine): void {
    for (const n of [this.strobe, this.clock, this.data]) mode(m, n, 'out');
    write(m, this.strobe, 1);
    this.begun = true;
  }

  /** Messages, each one between a fall and a rise of the strobe wire. */
  send(m: Machine, ...messages: number[][]): void {
    if (!this.begun) return m.world.note('tm1638 begin', 'Panel karanlık, çünkü setup içinde displayBegin() yok.', 'The panel stays dark because displayBegin() is missing in setup.');
    const parts = partsAt(m, Tm1638, ...this.asked);
    for (const d of parts) for (const bytes of messages) d.receive(bytes);
    // The library moves the wires with shiftOut.
    const count = messages.reduce((n, b) => n + b.length, 0);
    takes(m, count * 95 + messages.length * 8, count * 20);
    if (!parts.length) explain(m, Tm1638, 'TM1638', ['STB', 'CLK', 'DIO'], ...this.asked);
  }

  bars(m: Machine, place: number, value: number): void {
    this.send(m, [0x44], [0xc0 | ((place << 1) & 15), value]);
  }
  light(m: Machine, place: number, value: number): void {
    this.send(m, [0x44], [0xc0 | (((place << 1) + 1) & 15), value]);
  }
  clear(m: Machine): void {
    this.send(m, [0x40], [0xc0, ...new Array<number>(16).fill(0)]);
  }

  /** The keys as bits, bit 0 for the first one on the left. */
  keys(m: Machine): number {
    this.send(m, [0x42]);
    if (!this.begun) return 0;
    takes(m, 420, 80);
    // Without a chip nothing pulls the wire down, so every key looks pressed or none.
    return partsAt(m, Tm1638, ...this.asked)[0]?.keys().reduce((sum, b, i) => sum | (b << i), 0) ?? 0;
  }

  /** A text from the place on. A point belongs to the sign before it. */
  text(m: Machine, text: string, place = 0, dots = 0, joins = true): number {
    let at = place;
    for (let i = 0; i < text.length && at < 8; i++, at++) {
      const point = joins && text[i + 1] === '.' && text[i] !== '.';
      this.bars(m, at, (text[i] === '.' && joins ? POINT : bars7(text.charCodeAt(i))) | (point || (dots >> (7 - at)) & 1 ? POINT : 0));
      if (point) i++;
    }
    return at;
  }
}

/** Numbers as text with eight places, or half of that. */
const inPlaces = (value: number, wide: number, zeros: boolean, left: boolean): string => {
  const text = String(value);
  return zeros ? text.padStart(wide, '0') : left ? text.padEnd(wide) : text.padStart(wide);
};

class Plus extends Panel {
  readonly fast: boolean;
  constructor(strobe: number, clock: number, data: number, fast: boolean) {
    super(strobe, clock, data);
    this.fast = fast;
  }
  start(m: Machine): void {
    this.open(m);
    this.send(m, [0x8f], [0x88 | 2]);
    this.clear(m);
    if (m.world.chip.kind !== 'avr' && !this.fast) m.world.note('tm1638 fast', 'Bu kart TM1638 çipi için fazla hızlı, gerçek panelde karışık şeyler görünebilir. TM1638plus satırında son değeri true yap.', 'This board is too fast for the TM1638, a real panel may show odd things. Set the last value of the TM1638plus line to true.');
  }
}

export const TM1638PLUS: Library = {
  code: 'enum AlignTextType_e { TMAlignTextRight = 1, TMAlignTextLeft = 2 };\nenum DecimalPoint_e { DecPointOff = 0, DecPointOn = 1 };',
  classes: {
    TM1638plus: {
      make: { '(uint8_t strobe, uint8_t clock, uint8_t data, bool fast)': (_m: Machine, strobe: number, clock: number, data: number, fast: number) => new Plus(strobe, clock, data, !!fast) },
      methods: {
        'void displayBegin()': (m: Machine, d: Plus) => d.start(m),
        'void reset()': (m: Machine, d: Plus) => d.clear(m),
        'void brightness(uint8_t level)': (m: Machine, d: Plus, level: number) => d.send(m, [0x88 | (level & 7)]),
        'uint8_t readButtons()': (m: Machine, d: Plus) => d.keys(m),
        'void setLED(uint8_t position, uint8_t value)': (m: Machine, d: Plus, place: number, value: number) => d.light(m, place, value),
        // The upper byte is for the red lights. The green ones are not on this module.
        'void setLEDs(uint16_t lights)': (m: Machine, d: Plus, lights: number) => {
          for (let i = 0; i < 8; i++) d.light(m, i, ((lights >> i) & 1) * 2 + ((lights >> (i + 8)) & 1));
        },
        'void displayText(const char* text)': (m: Machine, d: Plus, text: unknown) => void d.text(m, charsText(m, text)),
        'void displayASCII(uint8_t position, uint8_t sign, DecimalPoint_e point)': (m: Machine, d: Plus, place: number, sign: number, point: number) => d.bars(m, place, bars7(sign) | (point ? POINT : 0)),
        'void displayHex(uint8_t position, uint8_t value)': (m: Machine, d: Plus, place: number, value: number) => d.bars(m, place, bars7(HEX.charCodeAt(value & 15))),
        'void display7Seg(uint8_t position, uint8_t bars)': (m: Machine, d: Plus, place: number, bars: number) => d.bars(m, place, bars),
        'void displayIntNum(unsigned long number, bool zeros = true, AlignTextType_e align = 2)': (m: Machine, d: Plus, value: number, zeros: number, align: number) => void d.text(m, inPlaces(value, 8, !!zeros, align === 2)),
        'void DisplayDecNumNibble(uint16_t left, uint16_t right, bool zeros = true, AlignTextType_e align = 2)': (m: Machine, d: Plus, a: number, b: number, zeros: number, align: number) => void d.text(m, [a, b].map((v) => inPlaces(v, 4, !!zeros, align === 2).slice(0, 4)).join('')),
        'uint8_t getHFIN_DELAY()': () => 1,
        'void setHFIN_DELAY(uint8_t us)': () => {},
        'uint8_t getHFOUT_DELAY()': () => 1,
        'void setHFOUT_DELAY(uint8_t us)': () => {},
      },
      // The two names belong to the class: `tm.displayASCII(0, '2', tm.DecPointOn);`
      fields: { 'DecimalPoint_e DecPointOff': () => 0, 'DecimalPoint_e DecPointOn': () => 1 },
    },
  },
};

/** The older library. It counts the points from the right in numbers and from the left in texts. */
class Old extends Panel {
  constructor(m: Machine, data: number, clock: number, strobe: number, on: number, level: number) {
    super(strobe, clock, data);
    this.open(m);
    this.setup(m, on, level);
    this.clear(m);
  }
  setup(m: Machine, on: number, level: number): void {
    this.send(m, [0x80 | (on ? 8 : 0) | Math.min(7, level)]);
  }
  digit(m: Machine, digit: number, place: number, dot: number, font?: Ref): void {
    this.bars(m, place, (font ? listed(font, 16)[digit & 15]! : bars7(HEX.charCodeAt(digit & 15))) | (dot ? POINT : 0));
  }
  number(m: Machine, value: number, dots: number, zeros: number, from = 0, base = 10): void {
    if (base === 10 && value >= 10 ** (8 - from)) return this.error(m);
    for (let i = 0; i < 8 - from; i++) {
      const dot = (dots >> i) & 1;
      if (value || zeros) this.digit(m, value % base, 7 - i, dot);
      else this.bars(m, 7 - i, dot ? POINT : 0);
      value = Math.floor(value / base);
    }
  }
  error(m: Machine): void {
    this.text(m, 'Error   ', 0, 0, false);
  }
}

const old: Functions = {
  'void setupDisplay(bool on, uint8_t level)': (m: Machine, d: Old, on: number, level: number) => d.setup(m, on, level),
  'void setDisplayDigit(uint8_t digit, uint8_t position, bool dot)': (m: Machine, d: Old, digit: number, place: number, dot: number) => d.digit(m, digit, place, dot),
  'void setDisplayDigit(uint8_t digit, uint8_t position, bool dot, const uint8_t* font)': (m: Machine, d: Old, digit: number, place: number, dot: number, font: Ref) => d.digit(m, digit, place, dot, font),
  'void clearDisplayDigit(uint8_t position, bool dot)': (m: Machine, d: Old, place: number, dot: number) => d.bars(m, place, dot ? POINT : 0),
  'void setDisplay(const uint8_t* bars, unsigned int count = 8)': (m: Machine, d: Old, bars: Ref, count: number) => listed(bars, count).forEach((b, i) => d.bars(m, i, b)),
  'void clearDisplay()': (m: Machine, d: Old) => {
    for (let i = 0; i < 8; i++) d.bars(m, i, 0);
  },
  'void setDisplayToError()': (m: Machine, d: Old) => d.error(m),
  'void setDisplayToString(const char* text, unsigned int dots = 0, uint8_t position = 0)': (m: Machine, d: Old, text: unknown, dots: number, place: number) => void d.text(m, charsText(m, text), place, dots, false),
  'void setDisplayToString(String text, unsigned int dots = 0, uint8_t position = 0)': (m: Machine, d: Old, text: string, dots: number, place: number) => void d.text(m, text, place, dots, false),
  'void setDisplayToDecNumber(unsigned long number, uint8_t dots, bool zeros = true)': (m: Machine, d: Old, value: number, dots: number, zeros: number) => d.number(m, value, dots, zeros),
  'void setDisplayToHexNumber(unsigned long number, uint8_t dots, bool zeros = true)': (m: Machine, d: Old, value: number, dots: number, zeros: number) => d.number(m, value, dots, zeros, 0, 16),
  'void setDisplayToSignedDecNumber(long number, uint8_t dots, bool zeros = true)': (m: Machine, d: Old, value: number, dots: number, zeros: number) => {
    if (value >= 0) return d.number(m, value, dots, zeros);
    if (-value > 9999999) return d.error(m);
    d.bars(m, 0, bars7(45));
    d.number(m, -value, dots, zeros, 1);
  },
  'void setDisplayToBinNumber(uint8_t number, uint8_t dots)': (m: Machine, d: Old, value: number, dots: number) => {
    for (let i = 0; i < 8; i++) d.digit(m, (value >> i) & 1, 7 - i, (dots >> i) & 1);
  },
  'void setLED(uint8_t color, uint8_t position)': (m: Machine, d: Old, color: number, place: number) => d.light(m, place, color),
  'void setLEDs(unsigned int lights)': (m: Machine, d: Old, lights: number) => {
    for (let i = 0; i < 8; i++) d.light(m, i, ((lights >> i) & 1) + ((lights >> (i + 8)) & 1) * 2);
  },
  'uint8_t getButtons()': (m: Machine, d: Old) => d.keys(m),
};

export const TM1638: Library = {
  classes: {
    TM1638: {
      make: { '(uint8_t data, uint8_t clock, uint8_t strobe, bool on = true, uint8_t level = 7)': (m: Machine, data: number, clock: number, strobe: number, on: number, level: number) => new Old(m, data, clock, strobe, on, level) },
      methods: old,
    },
  },
  constants: { TM1638_COLOR_NONE: 0, TM1638_COLOR_RED: 1, TM1638_COLOR_GREEN: 2 },
};
