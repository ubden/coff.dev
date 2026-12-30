import { data, field, int, kind, register, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { Class, hinted, Instance, TYPE_ERROR, VALUE_ERROR, type Value } from '../value.ts';
import { given } from './board.ts';
import { i2cOf, type I2c } from './i2c.ts';
import { pinOf, type Pin } from './pins.ts';

/** Displays for text with an HD44780: lcd_api, pico_i2c_lcd and the modules with the same class for other boards. */

/** Pins of the small board on the back of a display with I2C. The four data wires are the upper four. */
const [LETTER, ENABLE, LIGHT] = [1, 4, 8];

/** Signs that the display knows by another number than MicroPython. */
const CODES: Record<string, number> = { '°': 0xdf, ö: 0xef, ü: 0xf5, ñ: 0xee, ä: 0xe1, µ: 0xe4, π: 0xf7, Ω: 0xf4, '÷': 0xfd, '→': 0x7e, '←': 0x7f };

abstract class Lcd extends Instance {
  readonly rows: number;
  readonly columns: number;
  x = 0;
  y = 0;
  light = true;
  /** The end of a line was reached, so a \n right after it does not count again. */
  private turned = false;
  constructor(cls: Class, rows: number, columns: number) {
    super(cls);
    if (rows > 4 || columns > 40 || rows < 1 || columns < 1) hinted(VALUE_ERROR, `Önce satır, sonra sütun yazılır: 2, 16. Burada ${rows} satır ve ${columns} sütun yazıyor.`, `First the rows, then the columns: 2, 16. Here it says ${rows} rows and ${columns} columns.`, '');
    this.rows = rows;
    this.columns = columns;
  }
  /** Four bits on the data wires, then a pulse on the enable pin. */
  abstract half(m: Runner, bits: number, letter: boolean): void;
  abstract shine(m: Runner, on: boolean): void;

  send(m: Runner, byte: number, letter: boolean): void {
    this.half(m, byte >> 4, letter);
    this.half(m, byte & 15, letter);
  }
  order(m: Runner, byte: number): void {
    this.send(m, byte, false);
    // Clearing and going home take the chip much longer.
    m.pause(byte <= 3 ? 5000 : 40);
  }
  start(m: Runner): void {
    m.pause(20_000);
    for (const pause of [5000, 1000, 1000]) {
      this.half(m, 3, false);
      m.pause(pause);
    }
    this.half(m, 2, false);
    m.pause(1000);
    this.order(m, this.rows > 1 ? 0x28 : 0x20);
    this.order(m, 0x08);
    this.clear(m);
    this.order(m, 0x06);
    this.order(m, 0x0c);
  }
  clear(m: Runner): void {
    this.order(m, 1);
    this.order(m, 2);
    this.x = this.y = 0;
  }
  move(m: Runner, x: number, y: number): void {
    if (y >= this.rows) m.world.note('lcd row', `Bu ekranda ${this.rows} satır var ve saymak 0'dan başlar: move_to(${x}, ${y}) yanlış satıra yazar.`, `This display has ${this.rows} rows and counting starts at 0: move_to(${x}, ${y}) writes to the wrong row.`);
    this.x = x;
    this.y = y;
    this.order(m, 0x80 | ((x & 0x3f) + (y & 1 ? 0x40 : 0) + (y & 2 ? this.columns : 0)));
  }
  put(m: Runner, code: number): void {
    if (code === 10) {
      if (this.turned) this.turned = false;
      else this.x = this.columns;
    } else {
      this.send(m, code & 255, true);
      this.turned = false;
      this.x++;
    }
    if (this.x >= this.columns) {
      this.x = 0;
      this.y++;
      this.turned = code !== 10;
    }
    if (this.y >= this.rows) this.y = 0;
    this.order(m, 0x80 | ((this.x & 0x3f) + (this.y & 1 ? 0x40 : 0) + (this.y & 2 ? this.columns : 0)));
  }
  text(m: Runner, v: Value): void {
    if (typeof v !== 'string') return void hinted(TYPE_ERROR, 'putstr(...) bir metin yazar. Sayıyı önce str(...) ile metne çevir: putstr(str(sayi))', 'putstr(...) writes a text. Turn a number into one with str(...) first: putstr(str(number))', "object isn't iterable");
    this.advise(m, v);
    for (const c of v) this.put(m, c.codePointAt(0)!);
  }
  private advise(m: Runner, text: string): void {
    const signs = [...new Set(text.match(/[^\x00-\x7f]/gu))];
    const missing = signs.filter((s) => CODES[s] === undefined);
    const known = signs.filter((s) => CODES[s] !== undefined);
    if (missing.length) m.world.note('lcd letters', `Ekranda ${missing.join(' ')} yok, onun yerine yanlış işaretler çıkar. Türkçe harflerden yalnız küçük ö ve ü vardır. Benzer bir harf yaz ya da custom_char ile kendin çiz.`, `The display has no ${missing.join(' ')} and shows wrong signs instead. Write a similar letter, or draw your own one with custom_char.`);
    if (known.length) {
      const list = known.map((s) => `${s}: lcd.putchar(chr(${CODES[s]}))`).join(', ');
      m.world.note('lcd codes', `Ekranda bu işaretlerin başka numarası var, metnin içinde yanlış çıkarlar. Şöyle yaz: ${list}`, `On the display these signs have another number, inside a text they come out wrong. Write this: ${list}`);
    }
  }
}

const orders = (table: Record<string, number>): Table => Object.fromEntries(Object.entries(table).map(([name, byte]) => [name, (m: Runner, d: Lcd) => d.order(m, byte)]));
const methods: Table = {
  num_lines: field((_, d: Lcd) => d.rows),
  num_columns: field((_, d: Lcd) => d.columns),
  cursor_x: field((_, d: Lcd) => d.x, (_, d: Lcd, v) => (d.x = int(v))),
  cursor_y: field((_, d: Lcd) => d.y, (_, d: Lcd, v) => (d.y = int(v))),
  backlight: field((_, d: Lcd) => d.light, (m, d: Lcd, v) => (d.light = m.truth(v))),
  'clear()': (m: Runner, d: Lcd) => d.clear(m),
  ...orders({ 'show_cursor()': 0x0e, 'hide_cursor()': 0x0c, 'blink_cursor_on()': 0x0f, 'blink_cursor_off()': 0x0e, 'display_on()': 0x0c, 'display_off()': 0x08 }),
  'backlight_on()': (m: Runner, d: Lcd) => d.shine(m, true),
  'backlight_off()': (m: Runner, d: Lcd) => d.shine(m, false),
  'move_to(cursor_x, cursor_y)': (m: Runner, d: Lcd, x: Value, y: Value) => d.move(m, int(x), int(y)),
  'putchar(char)': (m: Runner, d: Lcd, c: Value) => d.put(m, typeof c === 'string' ? (c.codePointAt(0) ?? 32) : int(c)),
  'putstr(string)': (m: Runner, d: Lcd, v: Value) => d.text(m, v),
  'custom_char(location, charmap)': (m: Runner, d: Lcd, place: Value, dots: Value) => {
    const rows = m.items(dots)?.map(int) ?? Array.from(data(dots));
    if (rows.length !== 8) m.world.note('lcd shape', `Kendi harfin için 8 satır gerekir, listede ${rows.length} sayı var.`, `An own letter needs 8 rows, the list has ${rows.length} numbers.`);
    d.order(m, 0x40 | ((int(place) & 7) << 3));
    for (let i = 0; i < 8; i++) {
      d.send(m, rows[i] ?? 0, true);
      m.pause(40);
    }
    d.move(m, d.x, d.y);
  },
  'hal_write_command(cmd)': (m: Runner, d: Lcd, v: Value) => d.order(m, int(v) & 255),
  'hal_write_data(data)': (m: Runner, d: Lcd, v: Value) => d.send(m, int(v) & 255, true),
  'hal_backlight_on()': (m: Runner, d: Lcd) => d.shine(m, true),
  'hal_backlight_off()': (m: Runner, d: Lcd) => d.shine(m, false),
};
const LCD_API = kind('LcdApi', undefined, methods);

class I2cLcd extends Lcd {
  readonly i2c: I2c;
  readonly address: number;
  constructor(cls: Class, i2c: I2c, address: number, rows: number, columns: number) {
    super(cls, rows, columns);
    this.i2c = i2c;
    this.address = address;
  }
  half(m: Runner, bits: number, letter: boolean): void {
    const pins = (bits << 4) | (this.light ? LIGHT : 0) | (letter ? LETTER : 0);
    this.i2c.send(m, this.address, [pins | ENABLE]);
    this.i2c.send(m, this.address, [pins]);
  }
  shine(m: Runner, on: boolean): void {
    this.light = on;
    this.i2c.send(m, this.address, [on ? LIGHT : 0]);
  }
}
const I2C_LCD = kind(
  'I2cLcd(i2c, i2c_addr, num_lines, num_columns)',
  (m: Runner, cls: Class, i2c: Value, address: Value, rows: Value, columns: Value) => {
    const d = new I2cLcd(cls, i2cOf(i2c, 'I2C(0, sda=Pin(4), scl=Pin(5))'), int(address), int(rows), int(columns));
    d.i2c.send(m, d.address, [0]);
    d.start(m);
    d.shine(m, true);
    return d;
  },
  {},
  LCD_API,
);

class GpioLcd extends Lcd {
  readonly rs: Pin;
  readonly enable: Pin;
  readonly wires: readonly Pin[];
  readonly lamp: Pin | undefined;
  constructor(cls: Class, rs: Pin, enable: Pin, wires: readonly Pin[], lamp: Pin | undefined, rows: number, columns: number) {
    super(cls, rows, columns);
    this.rs = rs;
    this.enable = enable;
    this.wires = wires;
    this.lamp = lamp;
  }
  half(m: Runner, bits: number, letter: boolean): void {
    this.rs.set(m, letter);
    this.wires.forEach((p, i) => p.set(m, ((bits >> i) & 1) === 1));
    this.enable.set(m, true);
    m.pause(1);
    this.enable.set(m, false);
    m.pause(100);
  }
  shine(m: Runner, on: boolean): void {
    this.light = on;
    this.lamp?.set(m, on);
  }
}
const GPIO_LCD = kind(
  'GpioLcd(rs_pin, enable_pin, d0_pin=None, d1_pin=None, d2_pin=None, d3_pin=None, d4_pin=None, d5_pin=None, d6_pin=None, d7_pin=None, rw_pin=None, backlight_pin=None, num_lines=2, num_columns=16)',
  (m: Runner, cls: Class, rs: Value, enable: Value, ...v: Value[]) => {
    const out = (p: Value): Pin => {
      const pin = pinOf(m, p);
      Object.assign(pin, { way: 'OUT', alt: '', out: 0 });
      pin.show(m);
      return pin;
    };
    const [low, high] = [v.slice(0, 4), v.slice(4, 8)];
    // With four wires some programs name D0 to D3, others D4 to D7.
    const wires = high.every(given) ? high : low;
    if (!wires.every(given)) hinted(VALUE_ERROR, 'Dört veri pini gerekir: d4_pin, d5_pin, d6_pin ve d7_pin.', 'Four data pins are needed: d4_pin, d5_pin, d6_pin and d7_pin.', '');
    if (given(v[8]!)) out(v[8]!);
    const d = new GpioLcd(cls, out(rs), out(enable), wires.map(out), given(v[9]!) ? out(v[9]!) : undefined, int(v[10]!), int(v[11]!));
    d.start(m);
    d.shine(m, true);
    return d;
  },
  {},
  LCD_API,
);

register('lcd_api', { LcdApi: LCD_API });
register('pico_i2c_lcd machine_i2c_lcd esp32_i2c_lcd esp8266_i2c_lcd i2c_lcd', { I2cLcd: I2C_LCD, LcdApi: LCD_API, DEFAULT_I2C_ADDR: 0x27 });
register('gpio_lcd esp32_gpio_lcd esp8266_gpio_lcd', { GpioLcd: GPIO_LCD, LcdApi: LCD_API });
