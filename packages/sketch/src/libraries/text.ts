import { after, listed, mode, printing, takes, write } from '../core.ts';
import { OwnChip } from '../devices/own.ts';
import { Pcf8574 } from '../devices/store-pins.ts';
import { Hd44780, TextDisplay } from '../devices/text.ts';
import { fromBytes } from '../lex.ts';
import type { Functions, Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { U8G2 } from './text-u8g2.ts';
import { theWire } from './wire.ts';

/** Signs that the display has under another number than the keyboard. */
const CODES: Record<string, number> = { '°': 223, ä: 225, ß: 226, µ: 228, μ: 228, ñ: 238, ö: 239, Ω: 244, ü: 245, '÷': 253, '¥': 92, '→': 126, '←': 127, '█': 255 };

/** What the two libraries for text displays share: which byte means what. How the bytes get there differs. */
abstract class Lcd {
  columns = 16;
  rows = 1;
  offsets = [0, 0x40, 16, 0x50];
  /** Lower bits of the commands for on and off, and for the direction. */
  private shows = 4;
  private way = 2;
  /** The next bytes would become dots of an own letter, because the place on the display was not set again. */
  private shaping = false;
  private told = false;

  /** One byte. `letter`: it is one, otherwise a command. */
  protected abstract send(m: Machine, byte: number, letter: boolean): void;
  /** False: the program has not started the display. */
  protected abstract ready(m: Machine): boolean;
  /** Looks at the display before the first letter. */
  protected abstract look(m: Machine): void;

  order(m: Machine, byte: number, wait = 0): void {
    if (!this.ready(m)) return;
    takes(m, 1);
    this.send(m, byte & 255, false);
    m.time += wait;
  }

  size(m: Machine, columns: number, rows: number): void {
    [this.columns, this.rows] = [columns, Math.max(1, rows)];
    this.offsets = [0, 0x40, columns, 0x40 + columns];
    takes(m, 5);
  }

  /** The commands behind the start sequence. */
  protected prepare(m: Machine, setting: number): void {
    [this.shows, this.way, this.shaping] = [4, 2, false];
    this.order(m, setting | (this.rows > 1 ? 8 : 0));
    this.order(m, 8 | this.shows);
    this.clear(m);
    this.order(m, 4 | this.way);
  }

  clear(m: Machine): void {
    this.shaping = false;
    this.order(m, 1, 2000);
  }
  home(m: Machine): void {
    this.shaping = false;
    this.order(m, 2, 2000);
  }

  go(m: Machine, column: number, row: number): void {
    if (row >= this.rows) {
      m.world.note('lcd row', `lcd.setCursor(${column}, ${row}): bu ekranda ${row}. satır yok. Önce sütun, sonra satır yazılır ve ikisi de 0'dan başlar: ${this.rows} satırlı ekranda son satır ${this.rows - 1}.`, `lcd.setCursor(${column}, ${row}): this display has no row ${row}. First comes the column, then the row, and both begin at 0: with ${this.rows} rows the last one is ${this.rows - 1}.`);
      row = this.rows - 1;
    }
    this.shaping = false;
    this.order(m, 0x80 | (column + this.offsets[Math.min(3, row)]!));
  }

  /** Switches the text (4), the line under the cursor (2) or the blinking box (1). */
  show(m: Machine, bit: number, on: boolean): void {
    this.shows = on ? this.shows | bit : this.shows & ~bit;
    this.order(m, 8 | this.shows);
  }
  /** Direction of writing (2) and whether the text moves instead of the cursor (1). */
  turn(m: Machine, bit: number, on: boolean): void {
    this.way = on ? this.way | bit : this.way & ~bit;
    this.order(m, 4 | this.way);
  }

  shape(m: Machine, place: number, dots: Ref): void {
    const rows = listed(dots, 8);
    if (rows.length < 8) m.world.note('lcd shape', `Kendi harfin için 8 satır gerekir, listede ${rows.length} sayı var.`, `An own letter needs 8 rows, the list has ${rows.length} numbers.`);
    this.order(m, 0x40 | ((place & 7) << 3));
    for (const row of rows) this.send(m, row, true);
    this.shaping = true;
  }

  print(m: Machine, bytes: string): number {
    if (!this.ready(m)) return bytes.length;
    if (!this.told) this.look(m);
    this.told = true;
    if (this.shaping) m.world.note('lcd shaping', 'createChar satırından sonra ekran nereye yazacağını bilmiyor: yazmadan önce lcd.setCursor(0, 0); ya da lcd.clear(); yaz.', 'After createChar the display does not know where to write: call lcd.setCursor(0, 0); or lcd.clear(); before you print.');
    this.advise(m, bytes);
    for (let i = 0; i < bytes.length; i++) {
      takes(m, 1);
      this.send(m, bytes.charCodeAt(i) & 255, true);
    }
    return bytes.length;
  }

  /** Letters that come out wrong on every real display of this kind. */
  private advise(m: Machine, bytes: string): void {
    if (/\n/.test(bytes)) m.world.note('lcd line', 'Bu ekran println ve \\n ile alt satıra geçmez, onun yerine iki garip işaret çizer. lcd.print(…) yaz, alt satır için lcd.setCursor(0, 1); kullan.', 'println and \\n do not go to the next line on this display, it draws two strange signs instead. Write lcd.print(…), and lcd.setCursor(0, 1); for the next line.');
    if (!/[\xc2-\xf4][\x80-\xbf]/.test(bytes)) return;
    const signs = [...new Set(fromBytes(bytes).match(/[^\x00-\x7f\ufffd]/gu))];
    const known = signs.filter((s) => CODES[s] !== undefined);
    const missing = signs.filter((s) => CODES[s] === undefined);
    if (missing.length) m.world.note('lcd letters', `Ekranda ${missing.join(' ')} yok, onun yerine yanlış işaretler çıkar. Türkçe harflerden yalnız küçük ö ve ü vardır. Benzer bir harf yaz ya da lcd.createChar ile kendin çiz.`, `The display has no ${missing.join(' ')} and shows wrong signs instead. Write a similar letter, or draw your own one with lcd.createChar.`);
    if (known.length) {
      const list = known.map((s) => `${s}: lcd.write(${CODES[s]});`).join(' ');
      m.world.note('lcd codes', `Ekranda bu işaretlerin başka numarası var, metnin içinde yanlış çıkarlar. Şöyle yaz: ${list}`, `On the display these signs have another number, inside a text they come out wrong. Write this: ${list}`);
    }
  }

  /** The program names another size than the display has. */
  protected fits(m: Machine, { columns, rows }: TextDisplay): void {
    if (columns !== this.columns || rows !== this.rows) m.world.note('lcd size', `Programda ekran ${this.columns} sütun ve ${this.rows} satır yazıyor, bağlı olan ekran ise ${columns} sütun ve ${rows} satır.`, `The program says that the display has ${this.columns} columns and ${this.rows} rows, but the one that is connected has ${columns} columns and ${rows} rows.`);
  }
}

/** The display with sixteen pins. */
class Pins extends Lcd {
  private readonly select: number;
  private readonly direction: number;
  private readonly enable: number;
  private readonly data: number[];
  private begun = false;
  private asked = false;

  /** `write`: the pin for RW, -1 when it is connected to GND. */
  constructor(select: number, write: number, enable: number, data: number[]) {
    super();
    [this.select, this.direction, this.enable, this.data] = [select, write, enable, data];
  }

  /** Puts bits on the data pins, the lowest one on the first pin, and tells the display to look. */
  private put(m: Machine, bits: number): void {
    this.data.forEach((n, i) => write(m, n, (bits >> i) & 1));
    write(m, this.enable, 0);
    m.time += 1;
    write(m, this.enable, 1);
    m.time += 1;
    write(m, this.enable, 0);
    // The display needs 37 microseconds for most commands. Slower copies of the chip get some more.
    m.time += 100;
  }

  protected send(m: Machine, byte: number, letter: boolean): void {
    write(m, this.select, letter ? 1 : 0);
    if (this.direction >= 0) write(m, this.direction, 0);
    if (this.data.length === 4) this.put(m, byte >> 4);
    this.put(m, byte);
  }

  /** `asked`: the program calls it. The real library does it once by itself for a display with one row. */
  begin(m: Machine, columns: number, rows: number, asked = true): void {
    [this.begun, this.asked] = [true, asked];
    this.size(m, columns, rows);
    for (const n of [this.select, this.enable, ...(this.direction >= 0 ? [this.direction] : []), ...this.data]) {
      mode(m, n, 'out');
      write(m, n, 0);
    }
    m.time += 50_000;
    this.wires(m);
    // Three times "eight wires": whatever the display was in the middle of, now both sides know where they are.
    const four = this.data.length === 4;
    for (const wait of [4500, four ? 4500 : 150, 150]) {
      this.put(m, four ? 3 : 0x30);
      m.time += wait;
    }
    if (four) this.put(m, 2);
    this.prepare(m, four ? 0x20 : 0x30);
  }

  protected ready(m: Machine): boolean {
    if (!this.begun) this.begin(m, 16, 1, false);
    return true;
  }

  /** The jobs of the pins on the display and the numbers that the program gives them. */
  private jobs(d: Hd44780): [id: string | undefined, pin: number][] {
    const { data } = this;
    return [[d.select, this.select], ...(this.direction >= 0 ? [[d.write, this.direction] as [string | undefined, number]] : []), [d.enable, this.enable], ...data.map((n, i): [string | undefined, number] => [d.data[i + 8 - data.length], n])];
  }

  /** The display on most of these pins. */
  private find(m: Machine): Hd44780 | undefined {
    const { bus } = m.world;
    const count = new Map<Hd44780, number>();
    for (const n of [this.select, this.enable, ...this.data]) for (const { device } of bus.at(n)) if (device instanceof Hd44780) count.set(device, (count.get(device) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
  }

  /** Whether each pin of the display is where the program thinks. */
  private wires(m: Machine): void {
    const { world } = m;
    const { bus, chip } = world;
    const d = this.find(m);
    // A chip of one's own hears everything here, because the pins move as they do on a desk.
    if (!d && bus.at(this.enable).some((c) => c.device instanceof OwnChip)) return;
    if (!d) return world.note('lcd nobody', 'Programda yazan pinlerde elektriği olan bir ekran yok. Ekranın VSS ucu GND, VDD ucu 5 V olmalı; RS, E ve D4 ile D7 arası programda yazan pinlere gider.', 'There is no display with power on the pins that the program names. VSS of the display belongs to GND and VDD to 5 V; RS, E and D4 to D7 go to the pins that the program names.');
    const on = (n: number, id: string) => bus.at(n).some((c) => c.device === d && c.pin === id);
    const name = (n: number) => chip.pins.get(n)?.id ?? String(n);
    for (const [id, n] of this.jobs(d)) {
      if (id === undefined || on(n, id)) continue;
      const at = [...chip.pins.keys()].find((k) => on(k, id));
      const [tr, en] = at === undefined ? ['hiçbir pine bağlı değil', 'is not connected'] : [`${name(at)} pinine bağlı`, `is connected to ${name(at)}`];
      return world.note('lcd wires', `Ekranın ${id} ucu ${tr}, programda ise onun için ${name(n)} pini yazıyor. Pinlerin sırası: LiquidCrystal lcd(RS, E, D4, D5, D6, D7);`, `The pin ${id} of the display ${en}, but the program names ${name(n)} for it. The order of the pins is LiquidCrystal lcd(RS, E, D4, D5, D6, D7);`);
    }
    if (d.write !== undefined && d.way !== 'write') world.note('lcd rw', `Ekranın ${d.write} ucunu GND'ye bağla. ${d.way === 'open' ? 'Boşta' : '1'} olduğu sürece ekran dinlemez.`, `Connect ${d.write} of the display to GND. While it is ${d.way === 'open' ? 'open' : '1'} the display does not listen.`);
  }

  protected look(m: Machine): void {
    const d = this.find(m);
    if (!d) return;
    if (this.asked) this.fits(m, d);
    else m.world.note('lcd begin', 'setup içinde lcd.begin(16, 2); yok. Onsuz ekranın yalnız üst satırı çalışır.', 'lcd.begin(16, 2); is missing in setup. Without it only the upper row of the display works.');
    pale(m, d, 'Potansiyometreyi', 'Turn the potentiometer');
    if (d.lamp === 'open') m.world.note('lcd light', 'Ekranın arka ışığı bağlı değil, bu yüzden yazı zor okunur. A ucunu 220 Ω dirençle 5 V\'a, K ucunu GND\'ye bağla.', 'The light behind the display is not connected, so the text is hard to read. Connect A to 5 V through a 220 Ω resistor and K to GND.');
  }
}

/** Says what to do when the letters are there and nobody can see them. */
function pale(m: Machine, d: Hd44780, screw: string, turn: string): void {
  const { knob, knobVolts: volts } = d;
  if (knob === undefined || d.clear) return;
  m.world.note(
    'lcd contrast',
    volts === undefined
      ? `Yazı görünmüyor, çünkü ekranın ${knob} ucu boşta. 10 kΩ potansiyometrenin orta bacağına bağla; öteki iki bacağı 5 V ve GND'ye gider.`
      : `Yazı görünmüyor, çünkü ekranın ${knob} ucunda ${volts.toFixed(1).replace('.', ',')} V var. ${screw}, orada 0,5 V kadar kalana dek çevir.`,
    volts === undefined
      ? `The text cannot be seen because ${knob} of the display is open. Connect it to the middle leg of a 10 kΩ potentiometer; the two other legs go to 5 V and GND.`
      : `The text cannot be seen because there are ${volts.toFixed(1)} V at ${knob} of the display. ${turn} until about 0.5 V are left there.`,
  );
}

/** Bits of the chip on the back, as nearly all of these boards are wired. */
const [LETTER, LOOK, LIGHT] = [1, 4, 8];

/** The display with a PCF8574 on its back: eight pins that are set over I2C. */
class Backpack extends Lcd {
  private readonly address: number;
  private light = 0;
  private begun = false;

  constructor(address: number, columns: number, rows: number) {
    super();
    this.address = address;
    [this.columns, this.rows, this.offsets] = [columns, Math.max(1, rows), [0, 0x40, columns, 0x40 + columns]];
  }

  private pins(m: Machine, bits: number): void {
    theWire(m).send(m, this.address, [bits | this.light]);
  }

  /** Four bits. Each step is a message of its own, which is why this display is slow. */
  private put(m: Machine, bits: number): void {
    this.pins(m, bits);
    this.pins(m, bits | LOOK);
    m.time += 1;
    this.pins(m, bits);
    m.time += 50;
  }

  protected send(m: Machine, byte: number, letter: boolean): void {
    this.put(m, (byte & 0xf0) | (letter ? LETTER : 0));
    this.put(m, ((byte << 4) & 0xf0) | (letter ? LETTER : 0));
  }

  init(m: Machine): number {
    theWire(m).begin(m);
    return this.start(m);
  }

  /** The start needs a little more than a second, as with the real library. The light goes off. */
  private start(m: Machine): number {
    this.light = 0;
    m.time += 50_000;
    this.pins(m, 0);
    return after(m, 1_000_000, () => {
      this.begun = true;
      for (const wait of [4500, 4500, 150]) {
        this.put(m, 0x30);
        m.time += wait;
      }
      this.put(m, 0x20);
      this.prepare(m, 0x20);
      this.home(m);
      return 0;
    });
  }

  begin(m: Machine, columns: number, rows: number): number {
    this.size(m, columns, rows);
    if (theWire(m).of(m).begun) return this.start(m);
    this.ready(m);
    return 0;
  }

  protected ready(m: Machine): boolean {
    if (!this.begun) m.world.note('lcd init', 'Ekran çalışmıyor, çünkü setup içinde lcd.init(); yok.', 'The display does not work because lcd.init(); is missing in setup.');
    return this.begun;
  }

  protected look(m: Machine): void {
    const { sda } = theWire(m).of(m);
    const all = [...new Set(sda === undefined ? [] : m.world.bus.at(sda).flatMap(({ device }) => (device instanceof TextDisplay ? [device] : [])))];
    if (all.length === 1) this.fits(m, all[0]!);
    // A display of its own can hang on the small board. Its enable pin is the third of the chip.
    for (const { device } of sda === undefined ? [] : m.world.bus.at(sda))
      for (const { device: d } of device instanceof Pcf8574 ? device.behind(2) : [])
        if (d instanceof Hd44780) {
          this.fits(m, d);
          pale(m, d, 'Arkasındaki kartın vidasını', 'Turn the screw of the board on its back');
        }
    if (!this.light) m.world.note('lcd backlight', 'Ekranın ışığı kapalı, bu yüzden yazı zor okunur. setup içinde lcd.init(); satırından sonra lcd.backlight(); yaz.', 'The light of the display is off, so the text is hard to read. Write lcd.backlight(); behind lcd.init(); in setup.');
  }

  lamp(m: Machine, on: boolean): void {
    this.light = on ? LIGHT : 0;
    // The real library sends this too when nothing was started, and the note about Wire tells what is missing.
    if (this.ready(m)) this.pins(m, 0);
  }
}

const shared: Functions = {
  ...printing<Lcd>((m, lcd, bytes) => lcd.print(m, bytes)),
  'void clear()': (m: Machine, lcd: Lcd) => lcd.clear(m),
  'void home()': (m: Machine, lcd: Lcd) => lcd.home(m),
  'void setCursor(uint8_t column, uint8_t row)': (m: Machine, lcd: Lcd, column: number, row: number) => lcd.go(m, column, row),
  'void display()': (m: Machine, lcd: Lcd) => lcd.show(m, 4, true),
  'void noDisplay()': (m: Machine, lcd: Lcd) => lcd.show(m, 4, false),
  'void cursor()': (m: Machine, lcd: Lcd) => lcd.show(m, 2, true),
  'void noCursor()': (m: Machine, lcd: Lcd) => lcd.show(m, 2, false),
  'void blink()': (m: Machine, lcd: Lcd) => lcd.show(m, 1, true),
  'void noBlink()': (m: Machine, lcd: Lcd) => lcd.show(m, 1, false),
  'void scrollDisplayLeft()': (m: Machine, lcd: Lcd) => lcd.order(m, 0x18),
  'void scrollDisplayRight()': (m: Machine, lcd: Lcd) => lcd.order(m, 0x1c),
  'void leftToRight()': (m: Machine, lcd: Lcd) => lcd.turn(m, 2, true),
  'void rightToLeft()': (m: Machine, lcd: Lcd) => lcd.turn(m, 2, false),
  'void autoscroll()': (m: Machine, lcd: Lcd) => lcd.turn(m, 1, true),
  'void noAutoscroll()': (m: Machine, lcd: Lcd) => lcd.turn(m, 1, false),
  // A list in the memory of the program (PROGMEM) is read the same way here.
  'void createChar(uint8_t place, const uint8_t* dots)': (m: Machine, lcd: Lcd, place: number, dots: Ref) => lcd.shape(m, place, dots),
  'void createChar(uint8_t place, const char* dots)': (m: Machine, lcd: Lcd, place: number, dots: Ref) => lcd.shape(m, place, dots),
  'void command(uint8_t value)': (m: Machine, lcd: Lcd, value: number) => lcd.order(m, value),
};

const LIQUID_CRYSTAL: Library = {
  classes: {
    LiquidCrystal: {
      make: {
        '(uint8_t rs, uint8_t enable, uint8_t d4, uint8_t d5, uint8_t d6, uint8_t d7)': (_m: Machine, rs: number, e: number, ...data: number[]) => new Pins(rs, -1, e, data),
        '(uint8_t rs, uint8_t rw, uint8_t enable, uint8_t d4, uint8_t d5, uint8_t d6, uint8_t d7)': (_m: Machine, rs: number, rw: number, e: number, ...data: number[]) => new Pins(rs, rw, e, data),
        '(uint8_t rs, uint8_t enable, uint8_t d0, uint8_t d1, uint8_t d2, uint8_t d3, uint8_t d4, uint8_t d5, uint8_t d6, uint8_t d7)': (_m: Machine, rs: number, e: number, ...data: number[]) => new Pins(rs, -1, e, data),
        '(uint8_t rs, uint8_t rw, uint8_t enable, uint8_t d0, uint8_t d1, uint8_t d2, uint8_t d3, uint8_t d4, uint8_t d5, uint8_t d6, uint8_t d7)': (_m: Machine, rs: number, rw: number, e: number, ...data: number[]) => new Pins(rs, rw, e, data),
      },
      methods: {
        ...shared,
        'void begin(uint8_t columns, uint8_t rows, uint8_t height = 0)': (m: Machine, lcd: Pins, columns: number, rows: number) => lcd.begin(m, columns, rows),
        'void setRowOffsets(int row0, int row1, int row2, int row3)': (_m: Machine, lcd: Lcd, ...offsets: number[]) => void (lcd.offsets = offsets),
      },
    },
  },
  constants: { LCD_5x8DOTS: 0, LCD_5x10DOTS: 4 },
};

const LIQUID_CRYSTAL_I2C: Library = {
  classes: {
    LiquidCrystal_I2C: {
      make: { '(uint8_t address, uint8_t columns, uint8_t rows)': (_m: Machine, address: number, columns: number, rows: number) => new Backpack(address, columns, rows) },
      methods: {
        ...shared,
        'void init()': (m: Machine, lcd: Backpack) => lcd.init(m),
        'void begin()': (m: Machine, lcd: Backpack) => lcd.init(m),
        'void begin(uint8_t columns, uint8_t rows, uint8_t height = 0)': (m: Machine, lcd: Backpack, columns: number, rows: number) => lcd.begin(m, columns, rows),
        'void backlight()': (m: Machine, lcd: Backpack) => lcd.lamp(m, true),
        'void noBacklight()': (m: Machine, lcd: Backpack) => lcd.lamp(m, false),
        'void setBacklight(uint8_t on)': (m: Machine, lcd: Backpack, on: number) => lcd.lamp(m, on > 0),
        'void cursor_on()': (m: Machine, lcd: Lcd) => lcd.show(m, 2, true),
        'void cursor_off()': (m: Machine, lcd: Lcd) => lcd.show(m, 2, false),
        'void blink_on()': (m: Machine, lcd: Lcd) => lcd.show(m, 1, true),
        'void blink_off()': (m: Machine, lcd: Lcd) => lcd.show(m, 1, false),
        'void load_custom_character(uint8_t place, uint8_t* dots)': (m: Machine, lcd: Lcd, place: number, dots: Ref) => lcd.shape(m, place, dots),
        'void printstr(text words)': (m: Machine, lcd: Lcd, words: string) => void lcd.print(m, words),
      },
    },
  },
  constants: { LCD_5x8DOTS: 0, LCD_5x10DOTS: 4, LCD_BACKLIGHT: 8, LCD_NOBACKLIGHT: 0 },
  needs: ['Wire.h'],
};

/** Displays for text: HD44780 with and without its I2C board. U8g2 draws text on displays with dots. */
export const TEXT: Record<string, Library> = { 'LiquidCrystal.h': LIQUID_CRYSTAL, 'LiquidCrystal_I2C.h': LIQUID_CRYSTAL_I2C, 'U8g2lib.h': U8G2 };
