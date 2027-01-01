import type { Steps } from '../later.ts';
import { computer, data, field, func, int, kind, text, type Table } from '../native.ts';
import { tuples } from '../modules/collections.ts';
import type { Runner } from '../runner.ts';
import { ASSERTION_ERROR, bare, Class, hinted, Instance, isInt, NOT_IMPLEMENTED_ERROR, Property, raise, Tuple, TYPE_ERROR, typeOf, VALUE_ERROR, type Value } from '../value.ts';
import { i2cPort, type I2cPort } from './buses.ts';
import { HEADER, lineAt, type Line } from './pins.ts';

/** RPLCD: displays for text with an HD44780, over I2C or with single wires. After https://rplcd.readthedocs.io. */

/** Signs of the table A00, which nearly every display from a shop has. */
const A00: Record<string, number> = { '°': 0xdf, ö: 0xef, ü: 0xf5, ñ: 0xee, ä: 0xe1, µ: 0xe4, π: 0xf7, Ω: 0xf4, '÷': 0xfd, '→': 0x7e, '←': 0x7f, '¥': 0x5c, '£': 0xed, '¢': 0xec, '∞': 0xf3, '√': 0xe8, Σ: 0xf6, α: 0xe0, β: 0xe2, ε: 0xe3, σ: 0xe5, ρ: 0xe6, θ: 0xf2 };
/** The small board on the back of a display: what its pins do. The four data wires are the upper four. */
const [LETTER, ENABLE, LIGHT] = [1, 4, 8];
const MODES = { hide: 0, line: 2, blink: 1 };

abstract class Lcd extends Instance {
  readonly rows: number;
  readonly cols: number;
  readonly charmap: string;
  readonly breaks: boolean;
  row = 0;
  col = 0;
  on = true;
  cursor: keyof typeof MODES = 'hide';
  right = false;
  shifts = false;
  light = true;
  /** What stands in the memory of the display. The library sends nothing that is there already. */
  content: number[][] = [];
  private broken = false;
  constructor(cls: Class, rows: number, cols: number, charmap: string, breaks: boolean) {
    super(cls);
    if (!['A00', 'A02', 'ST0B'].includes(charmap)) hinted(VALUE_ERROR, 'charmap "A00" ya da "A02" olur.', 'charmap is "A00" or "A02".', `The charmap argument must be either A00 or A02 or ST0B`);
    this.rows = rows;
    this.cols = cols;
    this.charmap = charmap;
    this.breaks = breaks;
    this.empty();
  }
  empty(): void {
    this.content = Array.from({ length: this.rows }, () => new Array<number>(this.cols).fill(0x20));
  }
  /** Four bits on the data wires, then a pulse on the enable pin. */
  abstract half(m: Runner, bits: number, letter: boolean): Steps<void>;
  abstract shine(m: Runner, on: boolean): Steps<void>;
  *send(m: Runner, byte: number, letter: boolean): Steps<void> {
    yield* this.half(m, byte >> 4, letter);
    yield* this.half(m, byte & 15, letter);
  }
  *order(m: Runner, byte: number): Steps<void> {
    yield* this.send(m, byte, false);
    m.pause(byte <= 3 ? 2000 : 50);
  }
  *start(m: Runner): Steps<void> {
    m.pause(50_000);
    for (const us of [4500, 4500, 100]) {
      yield* this.half(m, 3, false);
      m.pause(us);
    }
    yield* this.half(m, 2, false);
    yield* this.order(m, this.rows > 1 ? 0x28 : 0x20);
    yield* this.shown(m);
    yield* this.clear(m);
    yield* this.entry(m);
  }
  *shown(m: Runner): Steps<void> {
    yield* this.order(m, 0x08 | (this.on ? 4 : 0) | MODES[this.cursor]);
  }
  *entry(m: Runner): Steps<void> {
    yield* this.order(m, 0x04 | (this.right ? 0 : 2) | (this.shifts ? 1 : 0));
  }
  *clear(m: Runner): Steps<void> {
    yield* this.order(m, 1);
    this.empty();
    this.row = this.col = 0;
  }
  *move(m: Runner, row: number, col: number): Steps<void> {
    if (row < 0 || row >= this.rows || col < 0 || col >= this.cols) hinted(VALUE_ERROR, `cursor_pos = (satır, sütun) olarak yazılır ve saymak 0'dan başlar. Bu ekranda satır 0 ile ${this.rows - 1}, sütun 0 ile ${this.cols - 1} arasında olur.`, `cursor_pos is (row, column), and counting starts at 0. Here the row is 0 to ${this.rows - 1} and the column 0 to ${this.cols - 1}.`, `Cursor position (${row}, ${col}) invalid on a ${this.rows}x${this.cols} LCD.`);
    this.row = row;
    this.col = col;
    yield* this.order(m, 0x80 | ((row & 1 ? 0x40 : 0) + (row & 2 ? this.cols : 0) + col));
  }
  *write(m: Runner, code: number): Steps<void> {
    const { row, col } = this;
    const same = this.content[row]?.[col] === code;
    if (!same) {
      yield* this.send(m, code, true);
      if (this.content[row] && col < this.cols && col >= 0) this.content[row][col] = code;
    }
    if (this.right) return void (this.col = col > 0 ? col - 1 : col);
    if (!this.breaks || col < this.cols - 1) {
      this.col = col + 1;
      if (same && this.col < this.cols) yield* this.move(m, row, this.col);
      else if (same) this.col = col + 1;
      this.broken = false;
      return;
    }
    yield* this.move(m, row < this.rows - 1 ? row + 1 : 0, 0);
    this.broken = true;
  }
  *string(m: Runner, words: string): Steps<void> {
    this.advise(m, words);
    const codes = [...words].map((c) => (c === '\n' || c === '\r' ? c : this.code(c)));
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i]!;
      if (typeof c === 'number') yield* this.write(m, c);
      // The end of the row has turned the line already.
      else if (this.broken) {
        this.broken = false;
        if ((codes[i + 1] === '\n' || codes[i + 1] === '\r') && codes[i + 1] !== c) i++;
      } else if (c === '\r') yield* this.move(m, this.row, 0);
      else yield* this.move(m, this.row < this.rows - 1 ? this.row + 1 : 0, Math.min(this.col, this.cols - 1));
    }
  }
  private code(sign: string): number {
    const n = sign.codePointAt(0)!;
    if (n < 0x7e && !(this.charmap === 'A00' && n === 0x5c)) return n;
    // A02 has the letters of western Europe at the places of Latin 1, without a few signs such as °.
    return (this.charmap === 'A02' ? (n === 0xb4 ? 0xaf : n > 0xa0 && n < 0x100 && !'¨¬\u00ad¯°¸'.includes(sign) ? n : undefined) : A00[sign]) ?? 0x20;
  }
  private advise(m: Runner, words: string): void {
    // Many programs write chr(223) for the degree sign: that is ß in the table A02, and ° on the glass.
    const signs = [...new Set(words.match(/[^\x00-\x7f]/gu))].filter((s) => s !== 'ß' || m.source.includes(s));
    const known = signs.filter((s) => A00[s] !== undefined);
    const missing = signs.filter((s) => A00[s] === undefined);
    if (missing.length) m.world.note('lcd letters', `Ekranda ${missing.join(' ')} yok, yerine boşluk ya da yanlış bir işaret çıkar. Türkçe harflerden yalnız küçük ö ve ü vardır. Benzer bir harf yaz ya da create_char ile kendin çiz.`, `The display has no ${missing.join(' ')} and shows a space or a wrong sign instead. Write a similar letter, or draw your own one with create_char.`);
    if (known.length && this.charmap !== 'A00') m.world.note('lcd codes', `Ekranda ${known.join(' ')} yanlış çıkar, çünkü ekranın işaret tablosu A00, programınki ${this.charmap}. CharLCD(...) içine charmap="A00" yaz.`, `${known.join(' ')} come out wrong, because the display has the table A00 and the program uses ${this.charmap}. Write charmap="A00" inside of CharLCD(...).`);
  }
}
const words = (v: Value): string => (typeof bare(v) === 'string' ? text(v) : hinted(TYPE_ERROR, 'write_string(...) bir metin yazar. Sayıyı önce str(...) ile metne çevir: lcd.write_string(str(sayi))', 'write_string(...) writes a text. Turn a number into one with str(...) first: lcd.write_string(str(number))', `'${typeOf(v).name}' object is not iterable`));
/** Runs what sends something and gives None. */
const does = (work: (m: Runner, d: Lcd, ...v: Value[]) => Steps<unknown>) =>
  function* (m: Runner, d: Lcd, ...v: Value[]): Steps {
    yield* work(m, d, ...v);
    return null;
  };
/** A value that is read at once, and that sends something to the display when it is set. */
const live = (name: string, read: (d: Lcd) => Value, write: (m: Runner, d: Lcd, v: Value) => Steps<unknown>): Property => new Property(func(`${name}(self)`, (_: Runner, d: Lcd) => read(d)), func(`${name}(self, value)`, does((m, d, v) => write(m, d, v!))));
const oneOf = <T extends string>(v: Value, list: readonly T[], message: string): T => (list.includes(v as T) ? (v as T) : raise(VALUE_ERROR, message));
const methods: Table = {
  __module__: 'RPLCD.lcd',
  'clear()': does((m, d) => d.clear(m)),
  'home()': does(function* (m, d) {
    yield* d.order(m, 2);
    d.row = d.col = 0;
  }),
  'write_string(value)': does((m, d, v) => d.string(m, words(v!))),
  'write(value)': does((m, d, v) => d.write(m, int(v!) & 255)),
  'cr()': does((m, d) => d.move(m, d.row, 0)),
  'lf()': does((m, d) => d.move(m, d.row < d.rows - 1 ? d.row + 1 : 0, d.col)),
  'crlf()': does((m, d) => d.move(m, d.row < d.rows - 1 ? d.row + 1 : 0, 0)),
  'command(value)': does((m, d, v) => d.order(m, int(v!) & 255)),
  'shift_display(amount)': does(function* (m, d, v) {
    for (let n = Math.abs(int(v!)); n > 0; n--) yield* d.order(m, int(v!) > 0 ? 0x1c : 0x18);
  }),
  'create_char(location, bitmap)': does(function* (m, d, place, dots) {
    const n = int(place!);
    if (n < 0 || n > 7) hinted(ASSERTION_ERROR, `Kendi harflerin için 0 ile 7 arasında sekiz yer var, burada ${n} yazıyor.`, `There are eight places for your own letters, 0 to 7. Here it is ${n}.`, 'Only locations 0-7 are valid.');
    const rows = (m.items(dots!) as Value[] | undefined)?.map(int) ?? Array.from(data(dots!));
    if (rows.length !== 8) hinted(ASSERTION_ERROR, `Kendi harfin 8 satırdır, listede ${rows.length} sayı var.`, `An own letter has 8 rows, the list has ${rows.length} numbers.`, 'Bitmap should have exactly 8 rows.');
    yield* d.order(m, 0x40 | (n << 3));
    for (const r of rows) yield* d.send(m, r, true);
    yield* d.move(m, d.row, Math.min(d.col, d.cols - 1));
  }),
  'close(clear=False)': does(function* (m, d, clear) {
    if (m.truth(clear!)) yield* d.clear(m);
    if (d instanceof GpioLcd) for (const l of d.all) l.free(m);
  }),
};

const SIZE = tuples('LCDConfig', ['rows', 'cols', 'dotsize']);
const LCD = kind('BaseCharLCD', undefined, {
  ...methods,
  lcd: field((_, d: Lcd) => new Tuple([d.rows, d.cols, 8], SIZE)),
  cursor_pos: live('cursor_pos', (d) => new Tuple([d.row, d.col]), function* (m, d, v) {
    const at = m.items(v) as Value[] | undefined;
    if (at?.length !== 2) hinted(VALUE_ERROR, 'cursor_pos iki sayıdır: lcd.cursor_pos = (1, 0) ikinci satırın başı demektir.', 'cursor_pos is two numbers: lcd.cursor_pos = (1, 0) is the start of the second row.', 'Cursor position should be determined by a 2-tuple.');
    yield* d.move(m, int(at![0]!), int(at![1]!));
  }),
  cursor_mode: live('cursor_mode', (d) => d.cursor, function* (m, d, v) {
    d.cursor = oneOf(v, ['hide', 'line', 'blink'], `Invalid cursor mode: ${text(v)}`);
    yield* d.shown(m);
  }),
  display_enabled: live('display_enabled', (d) => d.on, function* (m, d, v) {
    d.on = m.truth(v);
    yield* d.shown(m);
  }),
  text_align_mode: live('text_align_mode', (d) => (d.right ? 'right' : 'left'), function* (m, d, v) {
    d.right = oneOf(v, ['left', 'right'], `Invalid text align mode: ${text(v)}`) === 'right';
    yield* d.entry(m);
  }),
  write_shift_mode: live('write_shift_mode', (d) => (d.shifts ? 'display' : 'cursor'), function* (m, d, v) {
    d.shifts = oneOf(v, ['cursor', 'display'], `Invalid write shift mode: ${text(v)}`) === 'display';
    yield* d.entry(m);
  }),
  backlight_enabled: live('backlight_enabled', (d) => d.light, function* (m, d, v) {
    d.light = m.truth(v);
    yield* d.shine(m, d.light);
  }),
});
const sized = (v: Value, name: string, most: number): number => {
  const n = int(v);
  return n >= 1 && n <= most ? n : hinted(VALUE_ERROR, `${name}=${n} olmaz. 1602 ekran için cols=16, rows=2 yaz, 2004 ekran için cols=20, rows=4.`, `${name}=${n} does not work. Write cols=16, rows=2 for a 1602 display and cols=20, rows=4 for a 2004.`, `Invalid ${name}: ${n}`);
};

class I2cLcd extends Lcd {
  readonly port: I2cPort;
  readonly address: number;
  constructor(cls: Class, port: I2cPort, address: number, ...rest: [rows: number, cols: number, charmap: string, breaks: boolean]) {
    super(cls, ...rest);
    this.port = port;
    this.address = address;
  }
  *half(m: Runner, bits: number, letter: boolean): Steps<void> {
    const pins = (bits << 4) | (this.light ? LIGHT : 0) | (letter ? LETTER : 0);
    for (const [byte, us] of [[pins, 0], [pins | ENABLE, 1], [pins, 100]] as const) {
      yield* this.port.send(m, this.address, [byte]);
      m.pause(us);
    }
  }
  *shine(m: Runner, on: boolean): Steps<void> {
    yield* this.port.send(m, this.address, [on ? LIGHT : 0]);
  }
}
computer('RPLCD', { __version__: '1.4.0' }, `
from contextlib import contextmanager
# Old programs take the class from the package itself. It is the one without I2C.
def CharLCD(*args, **kwargs):
    from RPLCD.gpio import CharLCD
    return CharLCD(*args, **kwargs)
@contextmanager
def cursor(lcd, row, col):
    lcd.cursor_pos = (row, col)
    yield
@contextmanager
def cleared(lcd):
    lcd.clear()
    yield
`);
computer('RPLCD.i2c', {
  CharLCD: kind("CharLCD(i2c_expander, address, expander_params=None, port=1, cols=20, rows=4, dotsize=8, charmap='A02', auto_linebreaks=True, backlight_enabled=True)", function* (m: Runner, cls: Class, chip: Value, address: Value, _params: Value, port: Value, cols: Value, rows: Value, _dots: Value, map: Value, breaks: Value, light: Value): Steps {
    if (chip !== 'PCF8574') {
      const words = typeof chip === 'string' ? chip : '...';
      hinted(NOT_IMPLEMENTED_ERROR, "Coff'ta ekranın arkasındaki çip PCF8574 olur: CharLCD('PCF8574', 0x27, cols=16, rows=2)", "In Coff the chip on the back of the display is a PCF8574: CharLCD('PCF8574', 0x27, cols=16, rows=2)", `I2C expander "${words}" is not supported.`);
    }
    const d = new I2cLcd(cls, i2cPort(m, int(port)), int(address), sized(rows, 'rows', 4), sized(cols, 'cols', 40), text(map), m.truth(breaks));
    d.light = m.truth(light);
    yield* d.start(m);
    return d;
  }, {}, LCD),
});

class GpioLcd extends Lcd {
  readonly rs: Line;
  readonly enable: Line;
  readonly wires: readonly Line[];
  readonly lamp: Line | undefined;
  /** The light is on with a low pin. */
  readonly low: boolean;
  readonly all: readonly Line[];
  constructor(cls: Class, m: Runner, [rs, enable, lamp, rw]: readonly [number, number, number | undefined, number | undefined], wires: readonly number[], low: boolean, ...rest: [rows: number, cols: number, charmap: string, breaks: boolean]) {
    super(cls, ...rest);
    const out = (n: number): Line => {
      const l = lineAt(m, n);
      l.output(m, 0);
      return l;
    };
    this.rs = out(rs);
    this.enable = out(enable);
    this.wires = wires.map(out);
    this.lamp = lamp === undefined ? undefined : out(lamp);
    this.low = low;
    this.all = [this.rs, this.enable, ...this.wires, ...(this.lamp ? [this.lamp] : []), ...(rw === undefined ? [] : [out(rw)])];
  }
  *half(m: Runner, bits: number, letter: boolean): Steps<void> {
    this.rs.set(m, letter ? 1 : 0);
    this.wires.forEach((l, i) => l.set(m, (bits >> i) & 1 ? 1 : 0));
    this.enable.set(m, 0);
    m.pause(51);
    this.enable.set(m, 1);
    m.pause(51);
    this.enable.set(m, 0);
    m.pause(150);
  }
  *shine(m: Runner, on: boolean): Steps<void> {
    if (!this.lamp) hinted(VALUE_ERROR, 'Işığın pini yazılmadı: CharLCD(..., pin_backlight=18)', 'The pin of the light is missing: CharLCD(..., pin_backlight=18)', 'You did not configure a GPIO pin for backlight control!');
    this.lamp!.set(m, on !== this.low ? 1 : 0);
  }
}
/** Numbers of RPi.GPIO. */
const [BOARD, BCM] = [10, 11];
computer('RPLCD.gpio', {
  CharLCD: kind("CharLCD(numbering_mode=None, pin_rs=None, pin_rw=None, pin_e=None, pins_data=None, pin_backlight=None, backlight_mode='active_low', backlight_enabled=True, cols=20, rows=4, dotsize=8, charmap='A02', auto_linebreaks=True, compat_mode=False)", function* (m: Runner, cls: Class, way: Value, rs: Value, rw: Value, e: Value, wires: Value, lamp: Value, how: Value, light: Value, cols: Value, rows: Value, _dots: Value, map: Value, breaks: Value): Steps {
    if (typeof way === 'string') hinted(VALUE_ERROR, `Bu CharLCD tek tek bağlanan pinler içindir. ${way} çipli ekran için ilk satırı şöyle yaz: from RPLCD.i2c import CharLCD`, `This CharLCD is for pins that are wired one by one. For a display with a ${way} write the first line like this: from RPLCD.i2c import CharLCD`, `Invalid GPIO numbering mode: numbering_mode=${way}, must be either GPIO.BOARD or GPIO.BCM.`);
    if (way !== BOARD && way !== BCM) hinted(VALUE_ERROR, 'numbering_mode=GPIO.BCM yaz. BCM ile pinler GPIO numarasıyla, BOARD ile sıradaki yerleriyle sayılır.', 'Write numbering_mode=GPIO.BCM. BCM counts the pins by their GPIO number, BOARD by their place on the header.', `Invalid GPIO numbering mode: numbering_mode=${way === null ? 'None' : isInt(way) ? String(way) : '...'}, must be either GPIO.BOARD or GPIO.BCM.`);
    if (rs === null) raise(VALUE_ERROR, 'pin_rs is not defined.');
    if (e === null) raise(VALUE_ERROR, 'pin_e is not defined.');
    const pin = (v: Value): number => {
      const n = int(v);
      return (way === BCM ? (n >= 0 && n < 28 ? n : undefined) : HEADER.get(n)) ?? hinted(VALUE_ERROR, `${n} numaralı pin bir GPIO değil.`, `Pin ${n} is no GPIO.`, 'The channel sent is invalid on a Raspberry Pi');
    };
    const list = ((wires === null ? [] : m.items(wires)) ?? []) as Value[];
    if (list.length !== 4 && list.length !== 8) hinted(VALUE_ERROR, 'pins_data dört pin ister, sırayla D4, D5, D6 ve D7: pins_data=[25, 24, 23, 18]', 'pins_data wants four pins, D4, D5, D6 and D7 in this order: pins_data=[25, 24, 23, 18]', 'There should be exactly 4 or 8 data pins.');
    const d = new GpioLcd(cls, m, [pin(rs), pin(e), lamp === null ? undefined : pin(lamp), rw === null ? undefined : pin(rw)], list.slice(-4).map(pin), how !== 'active_high', sized(rows, 'rows', 4), sized(cols, 'cols', 40), text(map), m.truth(breaks));
    d.light = m.truth(light);
    if (d.lamp) yield* d.shine(m, d.light);
    yield* d.start(m);
    return d;
  }, {}, LCD),
});
computer('RPLCD.lcd', { BaseCharLCD: LCD });
