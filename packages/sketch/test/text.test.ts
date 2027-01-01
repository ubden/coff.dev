import { describe, expect, it } from 'vitest';
import { Controller } from '../src/devices/text-controller.ts';
import { LETTERS } from '../src/devices/text-letters.ts';
import { FONTS } from '../src/libraries/text-fonts.ts';
import { Trial } from './show.ts';

type Parts = ConstructorParameters<typeof Trial>[0];

/** The glass of a text display: a sign for each dot, # where light comes through. */
function glass(t: Trial, x = 0, y = 0, w = Infinity, h = Infinity): string[] {
  const p = t.screen('d')!;
  const bright = Array.from({ length: p.width * p.height }, (_, i) => p.pixels[i * 4]! + p.pixels[i * 4 + 1]! + p.pixels[i * 4 + 2]!);
  const middle = (Math.min(...bright) + Math.max(...bright)) / 2;
  const plain = Math.max(...bright) - Math.min(...bright) < 30;
  return Array.from({ length: Math.min(h, p.height - y) }, (_, j) => Array.from({ length: Math.min(w, p.width - x) }, (_, i) => (!plain && bright[(y + j) * p.width + x + i]! > middle ? '#' : '.')).join(''));
}
/** The lines of a text display. A character that is not in the table of the chip becomes "?", a full box "█". */
function lines(t: Trial): string[] {
  const dots = glass(t);
  return Array.from({ length: (dots.length + 1) / 9 }, (_, row) =>
    Array.from({ length: (dots[0]!.length + 1) / 6 }, (_, column) => {
      const rows = Array.from({ length: 8 }, (_, y) => parseInt(dots[row * 9 + y]!.slice(column * 6, column * 6 + 5).replace(/\./g, '0').replace(/#/g, '1'), 2));
      const is = (code: number) => rows.every((dots, y) => dots === LETTERS[code * 8 + y]);
      if (is(32)) return ' ';
      const code = Array.from({ length: 95 }, (_, i) => i + 33).find(is);
      return code ? String.fromCharCode(code) : is(255) ? '█' : is(0xdf) ? '°' : '?';
    }).join(''),
  );
}
const ground = (t: Trial): number[] => [...t.screen('d')!.pixels.slice((8 * t.screen('d')!.width) * 4, (8 * t.screen('d')!.width) * 4 + 3)];

const parallel = ['u:5V d:VDD', 'u:GND1 d:VSS', 'u:5V p:1', 'u:GND1 p:3', 'p:2 d:V0', 'd:RW u:GND1', 'u:D12 d:RS', 'u:D11 d:E', 'u:D5 d:D4', 'u:D4 d:D5', 'u:D3 d:D6', 'u:D2 d:D7', 'u:5V r:1', 'r:2 d:A', 'd:K u:GND1'];
const parts: Parts = { u: 'arduino/uno-r3', d: 'generic/lcd1602-parallel', p: 'generic/potentiometer', r: ['generic/resistor', { ohms: 220 }] };
const without = (...starts: string[]) => parallel.filter((w) => !starts.some((s) => w.includes(s)));
/** The usual circuit with the knob at the right place. */
const lcd = (body: string, wires = parallel, head = 'LiquidCrystal lcd(12, 11, 5, 4, 3, 2);') => new Trial(parts, wires, `#include <LiquidCrystal.h>\n${head}\n${body}`).hold('p', { turned: 0.9 });

describe('LCD 16x2 with sixteen pins', () => {
  it('can be read by a program that moves the pins itself', () => {
    const wires = [...parallel.filter((w) => !w.includes('d:RW')), 'u:D10 d:RW'];
    const t = lcd(`
int half() { digitalWrite(11, HIGH); delayMicroseconds(2); int v = 0; for (int i = 0; i < 4; i++) v |= digitalRead(5 - i) << i; digitalWrite(11, LOW); delayMicroseconds(2); return v; }
void setup() {
  Serial.begin(9600);
  pinMode(10, OUTPUT); digitalWrite(10, LOW);
  lcd.begin(16, 2); lcd.print("OK"); lcd.setCursor(1, 0);
  for (int p = 2; p <= 5; p++) pinMode(p, INPUT);
  digitalWrite(12, HIGH); digitalWrite(10, HIGH);
  int high = half(); Serial.println((char)(high << 4 | half()));
}
void loop() {}`, wires).run(0.3);
    expect(t.text).toBe('K');
  });

  it('runs the first example of the library', () => {
    const t = lcd(`
void setup() {
  lcd.begin(16, 2);
  lcd.print("hello, world!");
}
void loop() {
  lcd.setCursor(0, 1);
  lcd.print(millis() / 1000);
}`).run(2.5);
    expect(lines(t)).toEqual(['hello, world!   ', '2               ']);
    expect(glass(t, 0, 0, 29, 8)).toEqual([
      '#............##....##........',
      '#.............#.....#........',
      '#.##...###....#.....#....###.',
      '##..#.#...#...#.....#...#...#',
      '#...#.#####...#.....#...#...#',
      '#...#.#.......#.....#...#...#',
      '#...#..###...###...###...###.',
      '.............................',
    ]);
    expect(t.notes).toEqual([]);
  });

  it('shows boxes in the upper row until the program starts it', () => {
    const t = lcd('void setup() { delay(500); lcd.begin(16, 2); }\nvoid loop() {}').run(0.2);
    expect(lines(t)).toEqual(['█'.repeat(16), ' '.repeat(16)]);
    expect(lines(t.run(0.5))).toEqual([' '.repeat(16), ' '.repeat(16)]);
  });

  it('draws own letters', () => {
    const t = lcd(`
byte heart[8] = {0b00000, 0b01010, 0b11111, 0b11111, 0b01110, 0b00100, 0b00000, 0b00000};
const PROGMEM byte bell[] = {0x04, 0x0E, 0x0E, 0x0E, 0x1F, 0x00, 0x04, 0x00};
void setup() {
  lcd.begin(16, 2);
  lcd.createChar(0, heart);
  lcd.createChar(7, bell);
  lcd.setCursor(1, 1);
  lcd.write(byte(0));
  lcd.write((byte)7);
  lcd.write(223);
}
void loop() {}`).run(0.3);
    expect(glass(t, 6, 9, 17, 8)).toEqual(['........#...###..', '.#.#...###..#.#..', '#####..###..###..', '#####..###.......', '.###..#####......', '..#..............', '........#........', '.................']);
    expect(t.notes).toEqual([]);
  });

  it('takes own letters before it is started, and says when it is never started', () => {
    const early = lcd('byte bar[8] = {31, 31, 31, 31, 31, 31, 31, 31};\nvoid setup() { lcd.createChar(1, bar); lcd.begin(16, 2); lcd.print("ok"); }\nvoid loop() {}').run(0.3);
    expect([lines(early)[0]!.trim(), early.notes]).toEqual(['ok', []]);
    const never = lcd('void setup() { lcd.print("ok"); }\nvoid loop() {}').run(0.3);
    expect(never.notes).toEqual([expect.stringContaining('lcd.begin(16, 2)')]);
  });

  it('moves, hides and writes backwards', () => {
    const t = lcd(`
void setup() {
  lcd.begin(16, 2);
  lcd.print("abc");
  lcd.setCursor(15, 1); lcd.rightToLeft(); lcd.print("123"); lcd.leftToRight();
  delay(100);
  for (int i = 0; i < 2; i++) lcd.scrollDisplayRight();
  delay(100);
  lcd.home(); lcd.noDisplay();
  delay(100);
  lcd.display(); lcd.clear(); lcd.setCursor(16, 0); lcd.autoscroll(); lcd.print("xyz"); lcd.noAutoscroll();
}
void loop() {}`);
    expect(lines(t.run(0.15))).toEqual(['abc             ', '             321']);
    expect(lines(t.run(0.1))).toEqual(['  abc           ', '               3']);
    expect(lines(t.run(0.1))).toEqual([' '.repeat(16), ' '.repeat(16)]);
    expect(lines(t.run(0.1))).toEqual(['             xyz', ' '.repeat(16)]);
  });

  it('shows where the next letter goes', () => {
    const t = lcd('void setup() { lcd.begin(16, 2); lcd.print("A"); lcd.cursor(); delay(300); lcd.noCursor(); lcd.blink(); }\nvoid loop() {}').run(0.2);
    expect(glass(t, 6, 0, 5, 8)).toEqual([...Array<string>(7).fill('.....'), '#####']);
    const seen = Array.from({ length: 20 }, () => glass(t.run(0.1), 6, 0, 5, 8).join(''));
    expect(seen.filter((s) => s === '#'.repeat(40)).length).toBeGreaterThan(5);
    expect(seen.filter((s) => s === '.'.repeat(40)).length).toBeGreaterThan(5);
  });

  it('works with eight wires, with a wire for RW, and with a longer list of pins', () => {
    const all = [...without('d:RW'), 'u:D10 d:RW', 'u:D9 d:D0', 'u:D8 d:D1', 'u:D7 d:D2', 'u:D6 d:D3'];
    const program = 'void setup() { lcd.begin(16, 2); lcd.print("all pins"); lcd.setCursor(4, 1); lcd.print(3.14159, 3); }\nvoid loop() {}';
    for (const [wires, head] of [
      [all, 'LiquidCrystal lcd(12, 10, 11, 9, 8, 7, 6, 5, 4, 3, 2);'],
      [[...without('d:RW'), 'u:D10 d:RW'], 'const int rs = 12, rw = 10, en = 11;\nLiquidCrystal lcd(rs, rw, en, 5, 4, 3, 2);'],
      [[...all.filter((w) => w !== 'u:D10 d:RW'), 'd:RW u:GND1'], 'LiquidCrystal lcd(12, 11, 9, 8, 7, 6, 5, 4, 3, 2);'],
    ] as const) {
      const t = lcd(program, [...wires], head).run(0.3);
      expect(lines(t)).toEqual(['all pins        ', '    3.142       ']);
      expect(t.notes).toEqual([]);
    }
  });

  it('answers when it is asked, also in two halves', () => {
    const chip = new Controller();
    chip.start();
    for (const order of [0x38, 0x0c, 0x01, 0x06, 0xc5]) chip.take(false, order);
    chip.take(true, 0x4b);
    // The place behind the K, then the K itself.
    expect(chip.give(false)).toBe(0x46);
    chip.take(false, 0xc5);
    expect(chip.give(true)).toBe(0x4b);
    chip.take(false, 0x20);
    chip.take(false, 0x20);
    chip.take(false, 0x80);
    chip.take(false, 0xc0);
    chip.take(false, 0x50);
    expect([chip.give(true), chip.give(true)]).toEqual([0x40, 0xb0]);
  });

  it('needs the right voltage at V0', () => {
    const program = 'void setup() { lcd.begin(16, 2); lcd.print("Hi"); }\nvoid loop() {}';
    const t = lcd(program).hold('p', { turned: 0.5 }).run(0.3);
    expect(new Set(glass(t))).toEqual(new Set(['.'.repeat(95)]));
    expect(t.notes).toEqual(['The text cannot be seen because there are 2.5 V at V0 of the display. Turn the potentiometer until about 0.5 V are left there.']);
    // A turn is enough, the text is there.
    expect(lines(t.hold('p', { turned: 0.85 }).run(0.1))[0]).toBe('Hi              ');
    const open = lcd(program, without('d:V0')).run(0.3);
    expect(open.notes).toEqual(['The text cannot be seen because V0 of the display is open. Connect it to the middle leg of a 10 kΩ potentiometer; the two other legs go to 5 V and GND.']);
    // Without any voltage at V0 there are pale boxes behind the letters.
    const low = lcd(program).hold('p', { turned: 1 }).run(0.3);
    const pale = low.screen('d')!;
    const at = (x: number, y: number) => pale.pixels[(y * pale.width + x) * 4]!;
    expect(at(40, 3)).toBeGreaterThan(ground(low)[0]! + 5);
    expect(at(40, 3)).toBeLessThan(at(0, 0) - 50);
  });

  it('is dark without its light', () => {
    const program = 'void setup() { lcd.begin(16, 2); lcd.print("Hi"); }\nvoid loop() {}';
    const [bright, dark] = [lcd(program).run(0.3), lcd(program, without('d:K')).run(0.3)];
    expect(ground(bright)[2]).toBeGreaterThan(ground(dark)[2]! * 2);
    expect(lines(dark)[0]).toBe('Hi              ');
    expect(dark.notes).toEqual(['The light behind the display is not connected, so the text is hard to read. Connect A to 5 V through a 220 Ω resistor and K to GND.']);
    // The usual way to make it less bright.
    const half = lcd('void setup() { pinMode(9, OUTPUT); analogWrite(9, 64); lcd.begin(16, 2); lcd.print("Hi"); }\nvoid loop() {}', [...without('r:1'), 'u:D9 r:1']).run(0.5);
    expect(ground(half)[2]).toBeGreaterThan(ground(dark)[2]!);
    expect(ground(half)[2]).toBeLessThan(ground(bright)[2]!);
  });

  it('says which wire is wrong', () => {
    const program = 'void setup() { lcd.begin(16, 2); lcd.print("Hi"); }\nvoid loop() {}';
    expect(lcd(program, [...without('d:D4', 'd:D5'), 'u:D5 d:D5', 'u:D4 d:D4']).run(0.3).notes).toEqual(['The pin D4 of the display is connected to D4, but the program names D5 for it. The order of the pins is LiquidCrystal lcd(RS, E, D4, D5, D6, D7);']);
    expect(lcd(program, without('d:E')).run(0.3).notes[0]).toBe('The pin E of the display is not connected, but the program names D11 for it. The order of the pins is LiquidCrystal lcd(RS, E, D4, D5, D6, D7);');
    expect(lcd(program, without('d:RW')).run(0.3).notes[0]).toBe('Connect RW of the display to GND. While it is open the display does not listen.');
    expect(lcd(program, without('d:VSS')).run(0.3).notes[0]).toContain('There is no display with power on the pins that the program names.');
  });

  it('knows what beginners write', () => {
    const line = (body: string) => lcd(`void setup() { lcd.begin(16, 2); ${body} }\nvoid loop() {}`).run(0.3);
    const turkish = line('lcd.print("Işık çok 24°C ö");');
    expect(turkish.notes[0]).toBe('The display has no ş ı ç and shows wrong signs instead. Write a similar letter, or draw your own one with lcd.createChar.');
    expect(turkish.notes[1]).toBe('On the display these signs have another number, inside a text they come out wrong. Write this: °: lcd.write(223); ö: lcd.write(239);');
    expect(line('lcd.println("one");').notes[0]).toContain('println and \\n do not go to the next line');
    expect(line('lcd.setCursor(0, 2); lcd.print("x");').notes[0]).toBe('lcd.setCursor(0, 2): this display has no row 2. First comes the column, then the row, and both begin at 0: with 2 rows the last one is 1.');
    expect(line('byte b[8] = {1,2,3,4,5,6,7,8}; lcd.createChar(1, b); lcd.print("x");').notes[0]).toContain('After createChar the display does not know where to write');
    expect(lcd('void setup() { lcd.print("x"); }\nvoid loop() {}').run(0.3).notes[0]).toContain('lcd.begin(16, 2); is missing');
    expect(lcd('void setup() { lcd.begin(20, 4); lcd.print("x"); }\nvoid loop() {}').run(0.3).notes[0]).toContain('has 20 columns and 4 rows, but the one that is connected has 16 columns and 2 rows');
  });

  it('writes a time on an ESP32 as the serial line does', () => {
    const t = new Trial({ u: 'espressif/esp32-devkitc-v4', d: 'generic/lcd1602-i2c' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:GPIO21 d:SDA', 'u:GPIO22 d:SCL'], `
#include <LiquidCrystal_I2C.h>
#include <time.h>
LiquidCrystal_I2C lcd(0x27, 16, 2);
void setup() { struct tm now = {0, 5, 7}; lcd.init(); lcd.backlight(); lcd.print(&now, "%H:%M"); }
void loop() {}`).run(2);
    expect(lines(t)[0]).toBe('07:05           ');
  });

  it('works on an ESP32 and takes little computing', () => {
    const wires = ['u:5V d:VDD', 'u:GND1 d:VSS', 'u:5V p:1', 'u:GND1 p:3', 'p:2 d:V0', 'd:RW u:GND1', 'u:GPIO19 d:RS', 'u:GPIO23 d:E', 'u:GPIO18 d:D4', 'u:GPIO17 d:D5', 'u:GPIO16 d:D6', 'u:GPIO15 d:D7', 'u:5V r:1', 'r:2 d:A', 'd:K u:GND1'];
    const t = new Trial({ ...parts, u: 'espressif/esp32-devkitc-v4' }, wires, `
#include <LiquidCrystal.h>
LiquidCrystal lcd(19, 23, 18, 17, 16, 15);
unsigned long took;
void setup() {
  Serial.begin(115200);
  lcd.begin(16, 2);
  for (int i = 0; i < 30; i++) {
    took = micros();
    lcd.setCursor(0, 0); lcd.printf("Temp:  %5.1f C  ", 20 + i / 10.0);
    lcd.setCursor(0, 1); lcd.print("Nem:   % 45     ");
    took = micros() - took;
  }
  Serial.println(took);
}
void loop() {}`).hold('p', { turned: 0.9 });
    const start = performance.now();
    t.run(0.6);
    expect(lines(t)).toEqual(['Temp:   22.9 C  ', 'Nem:   % 45     ']);
    // 34 bytes in two halves with a tenth of a millisecond each.
    expect(Number(t.text)).toBeGreaterThan(6800);
    expect(Number(t.text)).toBeLessThan(8500);
    // Loose on purpose: other tests run at the same time. Alone it needs about 4 ms for the two lines.
    expect((performance.now() - start) / 30).toBeLessThan(40);
  });
});

const four = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:A4 d:SDA', 'u:A5 d:SCL'];
const i2c = (body: string, { item = 'generic/lcd1602-i2c', size = '16, 2', address = '0x27', wires = four } = {}) => new Trial({ u: 'arduino/uno-r3', d: item }, wires, `#include <Wire.h>\n#include <LiquidCrystal_I2C.h>\nLiquidCrystal_I2C lcd(${address}, ${size});\n${body}`);

describe('LCD with an I2C board', () => {
  it('shows a counter', () => {
    const t = i2c(`
int n = 0;
void setup() {
  Serial.begin(9600);
  lcd.init();
  lcd.backlight();
  Serial.println(millis());
  lcd.setCursor(3, 0);
  lcd.print(F("Sayac"));
}
void loop() {
  lcd.setCursor(0, 1);
  lcd.print("n = "); lcd.print(n++);
  delay(500);
}`).run(2.4);
    expect(lines(t)).toEqual(['   Sayac        ', 'n = 2           ']);
    // The library waits a whole second at the start.
    expect(Number(t.text)).toBeGreaterThan(1000);
    expect(Number(t.text)).toBeLessThan(1150);
    expect(t.notes).toEqual([]);
  });

  it('fills four rows in the order of the chip', () => {
    const t = i2c(`
void setup() {
  lcd.begin();
  lcd.backlight();
  for (int row = 0; row < 4; row++) { lcd.setCursor(row, row); lcd.print("Row "); lcd.print(row); }
  delay(200);
  lcd.clear();
  lcd.print("12345678901234567890this comes in row three");
}
void loop() {}`, { item: 'generic/lcd2004-i2c', size: '20, 4' }).run(1.2);
    expect(lines(t)).toEqual(['Row 0               ', ' Row 1              ', '  Row 2             ', '   Row 3            ']);
    expect(lines(t.run(0.3))).toEqual(['12345678901234567890', 'ree                 ', 'this comes in row th', ' '.repeat(20)]);
    expect(t.notes).toEqual([]);
  });

  it('turns its light on and off', () => {
    const t = i2c('void setup() { lcd.init(); lcd.backlight(); lcd.print("x"); delay(100); lcd.noBacklight(); delay(100); lcd.setBacklight(1); }\nvoid loop() {}');
    const light = [1.12, 0.1, 0.1].map((s) => ground(t.run(s))[2]!);
    expect(light[0]).toBe(light[2]);
    expect(light[1]).toBeLessThan(light[0]! / 2);
  });

  it('listens to a program that uses only Wire', () => {
    const t = new Trial({ u: 'arduino/uno-r3', d: 'generic/lcd1602-i2c' }, four, `
#include <Wire.h>
void out(byte b) { Wire.beginTransmission(0x27); Wire.write(b); Wire.endTransmission(); }
void half(byte b) { out(b | 0x08); out(b | 0x0C); out(b | 0x08); }
void send(byte b, byte rs) { half((b & 0xF0) | rs); half((b << 4) | rs); delay(2); }
void setup() {
  Serial.begin(9600);
  Wire.begin(); delay(50);
  half(0x30); delay(5); half(0x30); half(0x30); half(0x20);
  send(0x28, 0); send(0x0C, 0); send(1, 0); send(6, 0);
  for (const char *p = "raw"; *p; p++) send(*p, 1);
  Wire.requestFrom(0x27, 1);
  Serial.println(Wire.read(), HEX);
}
void loop() {}`).run(0.4);
    expect(lines(t)[0]).toBe('raw             ');
    expect(t.text).toBe('79');
  });

  it('works on an ESP32 with other pins for Wire', () => {
    const t = new Trial({ u: 'espressif/esp32-devkitc-v4', d: 'generic/lcd1602-i2c' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:GPIO25 d:SDA', 'u:GPIO26 d:SCL'], `
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
LiquidCrystal_I2C lcd(0x27, 16, 2);
void setup() { Wire.begin(25, 26); lcd.init(); lcd.backlight(); lcd.printf("%02d:%02d", 7, 5); }
void loop() {}`).run(1.3);
    expect(lines(t)[0]).toBe('07:05           ');
    expect(t.notes).toEqual([]);
  });

  it('says what is wrong', () => {
    const program = 'void setup() { lcd.init(); lcd.backlight(); lcd.print("x"); }\nvoid loop() {}';
    expect(i2c(program, { address: '0x3F' }).run(1.3).notes[0]).toContain('Nobody answers at 0x3F. On these wires there are: 0x27 (LCD 16x2)');
    expect(i2c(program, { size: '20, 4' }).run(1.3).notes[0]).toContain('has 20 columns and 4 rows, but the one that is connected has 16 columns and 2 rows');
    expect(i2c('void setup() { lcd.init(); lcd.print("x"); }\nvoid loop() {}').run(1.3).notes).toEqual(['The light of the display is off, so the text is hard to read. Write lcd.backlight(); behind lcd.init(); in setup.']);
    expect(i2c('void setup() { lcd.print("x"); }\nvoid loop() {}').run(0.3).notes[0]).toContain('lcd.init(); is missing');
  });
});

const oled = (name: string, body: string, setup = '', item = name.includes('SH1106') ? 'generic/sh1106-128x64-i2c' : 'generic/ssd1306-128x64-i2c') =>
  new Trial({ u: 'arduino/uno-r3', d: item }, four, `
#include <Arduino.h>
#include <U8g2lib.h>
#include <Wire.h>
${name} u8g2(U8G2_R0, /* reset=*/ U8X8_PIN_NONE);
void draw() { ${body} }
void setup() { Serial.begin(9600); u8g2.begin(); ${setup} }
void loop() { ${name.includes('_F_') ? 'u8g2.clearBuffer(); draw(); u8g2.sendBuffer();' : 'u8g2.firstPage(); do { draw(); } while (u8g2.nextPage());'} delay(1000); }`);
const LOOK = 'The fonts of U8g2 are not drawn with their own shapes here. The letters come from a plain font of the same height; on the real display their shape and width are a little different.';
const FULL = 'U8G2_SSD1306_128X64_NONAME_F_HW_I2C';

describe('U8g2', () => {
  it('draws the same in one piece and in rows, on both displays', () => {
    const body = `
u8g2.setFontDirection(0);
u8g2.setFont(u8g2_font_ncenB08_tr); u8g2.drawStr(0, 10, "Hello World!");
u8g2.drawFrame(0, 14, 30, 12); u8g2.drawRBox(34, 14, 30, 12, 3); u8g2.drawRFrame(66, 14, 10, 12, 3);
u8g2.drawDisc(86, 20, 5); u8g2.drawCircle(100, 20, 6, U8G2_DRAW_UPPER_RIGHT | U8G2_DRAW_LOWER_LEFT); u8g2.drawTriangle(110, 26, 124, 26, 117, 14);
u8g2.setFont(u8g2_font_logisoso24_tn); u8g2.setCursor(0, 60); u8g2.print(23.5, 1);
u8g2.setFontDirection(1); u8g2.setFont(u8g2_font_6x10_tf); u8g2.drawStr(118, 30, "side");`;
    const pictures = [FULL, 'U8G2_SSD1306_128X64_NONAME_1_HW_I2C', 'U8G2_SH1106_128X64_NONAME_F_HW_I2C', 'U8G2_SH1106_128X64_NONAME_1_HW_I2C'].map((name) => {
      const t = oled(name, body).run(0.8);
      expect(t.notes).toEqual([LOOK]);
      return t.dots('d');
    });
    for (const p of pictures) expect(p).toEqual(pictures[0]);
    // The H stands on y = 10: its lowest dots are in row 9, its highest in row 2.
    expect(pictures[0]!.slice(1, 11).map((row) => row.slice(0, 7))).toEqual(['.......', '#....#.', '#....#.', '#....#.', '#....#.', '######.', '#....#.', '#....#.', '#....#.', '.......']);
    // Two of four quarters, and the full triangle.
    expect(pictures[0]!.slice(14, 27).map((row) => row.slice(94, 107))).toEqual(['......###....', '.........#...', '..........#..', '...........#.', '............#', '............#', '#...........#', '#............', '#............', '.#...........', '..#..........', '...#.........', '....###......']);
  });

  it('sends as fast as the wires allow', () => {
    const t = oled(FULL, '', 'unsigned long a = micros(); u8g2.sendBuffer(); Serial.println((micros() - a) / 1000); Serial.println(millis() >= 300);').run(0.6);
    const [took, late] = t.text.split('\n').map(Number);
    // 1024 bytes with nine beats each at 400 kHz, and the orders between them.
    expect(took).toBeGreaterThan(23);
    expect(took).toBeLessThan(35);
    expect(late).toBe(1);
  });

  it('measures texts and puts them where the program wants', () => {
    const t = oled(FULL, '', `
u8g2.setFont(u8g2_font_6x12_tf);
Serial.println(u8g2.getStrWidth("12345"));
Serial.println(u8g2.getAscent()); Serial.println(u8g2.getMaxCharHeight()); Serial.println(u8g2.getMaxCharWidth());
Serial.println(u8g2.getDisplayWidth()); Serial.println(u8g2.getDisplayHeight());
u8g2.setFontPosTop(); u8g2.drawStr(0, 0, "E"); u8g2.setFontPosBaseline(); u8g2.drawStr(10, 64, "E");
u8g2.setFontMode(0); u8g2.drawBox(20, 20, 20, 20); u8g2.setDrawColor(0); u8g2.drawStr(24, 34, "E"); u8g2.setDrawColor(2); u8g2.drawBox(30, 0, 4, 40); u8g2.sendBuffer(); while (true) delay(10);`).run(0.6);
    expect(t.text.split('\n').map(Number)).toEqual([30, 7, 9, 6, 128, 64]);
    const E = ['#####', '#....', '#....', '####.', '#....', '#....', '#####'];
    expect(t.dots('d', 0, 0, 5, 9)).toEqual(['.....', ...E, '.....']);
    expect(t.dots('d', 10, 56, 5, 8)).toEqual(['.....', ...E]);
    expect(t.dots('d', 24, 27, 5, 7)).toEqual(E.map((row) => row.replace(/[#.]/g, (c) => (c === '#' ? '.' : '#'))));
    expect(t.dots('d', 29, 19, 6, 2)).toEqual(['.####.', '#....#']);
  });

  it('draws pictures, turned displays and other directions', () => {
    const t = new Trial({ u: 'espressif/esp32-devkitc-v4', d: 'generic/ssd1306-128x64-i2c' }, ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO21 d:SDA', 'u:GPIO22 d:SCL'], `
#include <U8g2lib.h>
#include <Wire.h>
U8G2_SSD1306_128X64_NONAME_F_HW_I2C u8g2(U8G2_R2, U8X8_PIN_NONE, /* clock=*/ 22, /* data=*/ 21);
static const unsigned char arrow_bits[] = { 0x01, 0x00, 0x03, 0x02 };
void setup() {
  u8g2.begin();
  u8g2.setContrast(200);
  u8g2.drawXBMP(0, 0, 10, 2, arrow_bits);
  u8g2.drawPixel(127, 63); u8g2.drawHLine(0, 10, 3); u8g2.drawVLine(0, 10, 3); u8g2.drawLine(5, 10, 8, 13);
  u8g2.sendBuffer();
}
void loop() {}`).run(0.6);
    // Everything stands on its head.
    expect(t.dots('d', 0, 0, 2, 2)).toEqual(['#.', '..']);
    expect(t.dots('d', 118, 62, 10, 2)).toEqual(['#.......##', '.........#']);
    expect(t.dots('d', 119, 50, 9, 4)).toEqual(['#........', '.#......#', '..#.....#', '...#..###']);
    expect(t.notes).toEqual([]);
  });

  it('writes Turkish letters when the program asks for them', () => {
    const right = oled(FULL, 'u8g2.drawUTF8(0, 10, "ğüşıöç"); u8g2.setCursor(0, 30); u8g2.print("Isı 21°C");', 'u8g2.setFont(u8g2_font_7x13_te); u8g2.enableUTF8Print();').run(0.6);
    expect(right.notes).toEqual([LOOK]);
    expect(right.dots('d', 14, 0, 6, 12).join('')).toContain('#');
    const plain = oled(FULL, 'u8g2.drawStr(0, 10, "ışık");', 'u8g2.setFont(u8g2_font_7x13_te);').run(0.6);
    expect(plain.notes[1]).toBe('Signs such as ş, é or ° need u8g2.enableUTF8Print(); before print, and u8g2.drawUTF8(…) in place of drawStr.');
    const poor = oled(FULL, 'u8g2.drawUTF8(0, 10, "24°");', 'u8g2.setFont(u8g2_font_ncenB14_tr);').run(0.6);
    expect(poor.notes[1]).toBe('The font u8g2_font_ncenB14_tr has no °, so nothing is drawn there. The font u8g2_font_ncenB14_tf has.');
  });

  it('works with wires that the library moves itself, only slower', () => {
    const t = new Trial({ u: 'arduino/nano', d: 'generic/ssd1306-128x64-i2c' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D6 d:SDA', 'u:D7 d:SCL'], `
#include <U8g2lib.h>
U8G2_SSD1306_128X64_NONAME_F_SW_I2C u8g2(U8G2_R0, /* clock=*/ 7, /* data=*/ 6, /* reset=*/ U8X8_PIN_NONE);
void setup() { Serial.begin(9600); u8g2.begin(); u8g2.setColorIndex(1); u8g2.drawFrame(0, 0, u8g2.getWidth(), u8g2.getHeight()); unsigned long a = millis(); u8g2.sendBuffer(); Serial.print(millis() - a); }
void loop() {}`).run(1);
    expect(t.dots('d', 0, 0, 4, 2)).toEqual(['####', '#...']);
    expect(Number(t.text)).toBeGreaterThan(200);
    expect(t.notes).toEqual([]);
  });

  it('draws the weather, and a box for pictures it does not have', () => {
    const body = 'u8g2.setFont(u8g2_font_open_iconic_weather_4x_t); u8g2.drawGlyph(0, 32, 69); u8g2.setFont(u8g2_font_unifont_t_symbols); u8g2.drawGlyph(40, 20, 0x2665); u8g2.drawStr(80, 20, "24");';
    const known = oled(FULL, body).run(0.6);
    // The disc of the sun is full in the middle, and four rays go to the corners.
    expect(known.dots('d', 0, 0, 32, 32).filter((_, i) => i % 4 === 0).map((row) => row.replace(/(.)\1{3}/g, '$1'))).toEqual(['#..##..#', '.#....#.', '..####..', '#.####.#', '#.####.#', '..####..', '.#....#.', '#..##..#']);
    expect(known.dots('d', 80, 8, 16, 12).join('')).toContain('#');
    expect(known.notes).toEqual([]);
    const other = oled(FULL, 'u8g2.setFont(u8g2_font_unifont_t_symbols); u8g2.drawGlyph(0, 20, 0x2603);').run(0.6);
    expect(other.notes).toEqual([expect.stringContaining('an empty box stands in their place')]);
    expect(other.dots('d').join('')).toContain('#');
  });

  it('says what is missing', () => {
    expect(oled(FULL, 'u8g2.drawStr(0, 10, "x");').run(0.6).notes[0]).toContain('There is no text because no font was chosen.');
    expect(oled(FULL, 'u8g2.drawStr(0, 0, "x");', 'u8g2.setFont(u8g2_font_6x10_tf);').run(0.6).notes[1]).toBe('The text is above the display: y is the lower edge of the letters. For the top row write 7 for y, or use u8g2.setFontPosTop();.');
    expect(oled(FULL, 'u8g2.setCursor(0, 10); u8g2.println("x");', 'u8g2.setFont(u8g2_font_6x10_tf);').run(0.6).notes[0]).toContain('println does not go to the next line');
    expect(oled('U8G2_SSD1306_128X64_NONAME_1_HW_I2C', '', 'u8g2.clearBuffer(); u8g2.drawBox(0, 0, 9, 9); u8g2.sendBuffer();').run(0.6).notes[0]).toContain('remembers only 8 rows of the picture');
    const never = new Trial({ u: 'arduino/uno-r3', d: 'generic/ssd1306-128x64-i2c' }, four, `#include <U8g2lib.h>\n${FULL} u8g2(U8G2_R0);\nvoid setup() { u8g2.drawBox(0, 0, 9, 9); u8g2.sendBuffer(); }\nvoid loop() {}`).run(0.3);
    expect(never.notes).toEqual(['The display does not work because u8g2.begin(); is missing in setup.']);
  });

  it('takes a picture that stays in the program memory', () => {
    const drawn = (list: string) => oled(`${list}\n${FULL}`, 'u8g2.drawXBMP(0, 0, 8, 2, dot);').run(0.6).dots('d', 0, 0, 8, 2);
    expect(drawn('static const unsigned char dot[] U8X8_PROGMEM = { 0x81, 0x18 };')).toEqual(['#......#', '...##...']);
    expect(drawn('const uint8_t dot[] PROGMEM = { 0x81, 0x18 };')).toEqual(['#......#', '...##...']);
  });

  it('knows the names of the usual fonts', () => {
    for (const name of ['ncenB08_tr', 'ncenB14_tr', 'helvB10_tf', '6x10_tf', '5x7_tr', '7x14B_tf', 'logisoso32_tn', 'profont12_mr', 'courB24_tn', 'unifont_te', 'inb30_mn', 'fub42_tn', 'tom_thumb_4x6_mf', 'luBS14_te', '10x20_mf']) expect(FONTS.has(`u8g2_font_${name}`), name).toBe(true);
    expect(FONTS.get('u8g2_font_logisoso32_tn')?.tall).toBe(32);
  });
});
