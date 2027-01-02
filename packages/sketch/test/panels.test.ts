import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const [RED, GREEN, BLUE, WHITE, BLACK, YELLOW] = ['ff0000', '00ff00', '0000ff', 'ffffff', '000000', 'ffff00'];
/** The color of a dot, "-" where the glass has none, or nothing while the display is dark. */
const dot = (t: Trial, x: number, y: number): string | undefined => {
  const p = t.screen('d');
  if (!p) return undefined;
  const at = (y * p.width + x) * 4;
  return p.pixels[at + 3] === 0 ? '-' : [...p.pixels.slice(at, at + 3)].map((v) => v.toString(16).padStart(2, '0')).join('');
};
/** The four corners: left and right at the top, left and right at the bottom. */
const corners = (t: Trial): (string | undefined)[] => {
  const { width: w, height: h } = t.screen('d') ?? { width: 1, height: 1 };
  return [dot(t, 0, 0), dot(t, w - 1, 0), dot(t, 0, h - 1), dot(t, w - 1, h - 1)];
};
/** Top, right, bottom and left end of a round glass. */
const ends = (t: Trial): (string | undefined)[] => [dot(t, 120, 1), dot(t, 238, 120), dot(t, 120, 238), dot(t, 1, 120)];

const UNO = 'arduino/uno-r3';
const ESP = 'espressif/esp32-devkitc-v4';

const espWires = ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO18 d:SCL', 'u:GPIO23 d:SDA', 'u:GPIO5 d:CS', 'u:GPIO2 d:DC', 'u:GPIO4 d:RES', 'u:3V3 d:BLK'];
const unoWires = ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:D13 d:SCL', 'u:D11 d:SDA', 'u:D10 d:CS', 'u:D7 d:DC', 'u:D9 d:RES', 'u:3V3 d:BLK'];
const ROUND = 'generic/gc9a01-round-128';

const gc9a01 = (setup: string, { loop = '', wires = unoWires, top = '', make = 'tft(TFT_CS, TFT_DC, TFT_RST)', begin = 'tft.begin();' } = {}) =>
  new Trial({ u: UNO, d: ROUND }, wires, `
#include "SPI.h"
#include "Adafruit_GFX.h"
#include "Adafruit_GC9A01A.h"
#define TFT_DC 7
#define TFT_CS 10
#define TFT_RST 9
Adafruit_GC9A01A ${make};
${top}
void setup() { Serial.begin(9600); ${begin} ${setup} }
void loop() { ${loop} }`);

/** Marks the four directions of the picture as the program sees it. */
const MARKS = 'tft.fillScreen(0); tft.fillRect(110, 0, 20, 6, 0xF800); tft.fillRect(234, 110, 6, 20, 0x07E0); tft.fillRect(110, 234, 20, 6, 0x001F); tft.fillRect(0, 110, 6, 20, 0xFFE0);';

describe('Adafruit_GC9A01A', () => {
  it('draws on the round glass', () => {
    const t = gc9a01(MARKS).run(2);
    expect(ends(t)).toEqual([RED, GREEN, BLUE, YELLOW]);
    expect(corners(t)).toEqual(['-', '-', '-', '-']);
    expect(dot(t, 120, 120)).toBe(BLACK);
    expect(t.notes).toEqual([]);
  });

  it('turns the picture', () => {
    // Direction 1 has its upper edge where the right one of the glass is: turned by a quarter to the right.
    const seen = [0, 1, 2, 3].map((r) => ends(gc9a01(`tft.setRotation(${r}); ${MARKS}`).run(2)));
    expect(seen).toEqual([
      [RED, GREEN, BLUE, YELLOW],
      [YELLOW, RED, GREEN, BLUE],
      [BLUE, YELLOW, RED, GREEN],
      [GREEN, BLUE, YELLOW, RED],
    ]);
  });

  it('writes text and has the names of the colors', () => {
    const t = gc9a01('tft.fillScreen(GC9A01A_NAVY); tft.setCursor(60, 110); tft.setTextColor(GC9A01A_YELLOW); tft.setTextSize(3); tft.print("23.5 C"); Serial.print(tft.width()); Serial.print(tft.color565(255, 0, 0), HEX);').run(2);
    expect(t.text).toBe('240F800');
    expect(dot(t, 120, 60)).toBe('00007b');
    const yellow = Array.from({ length: 24 * 110 }, (_, i) => dot(t, 60 + (i % 110), 110 + Math.floor(i / 110))).filter((c) => c === YELLOW).length;
    expect(yellow).toBeGreaterThan(500);
  });

  it('needs a quarter of a second for a full picture on an Uno', () => {
    const t = gc9a01('unsigned long a = millis(); tft.fillScreen(GC9A01A_RED); Serial.print(millis() - a);').run(2);
    // 115200 bytes at 8 MHz: 115 ms, and the time between the bytes.
    expect(Number(t.text)).toBeGreaterThan(114);
    expect(Number(t.text)).toBeLessThan(300);
  });

  it('works on any pins, only slower', () => {
    const t = gc9a01('tft.fillScreen(GC9A01A_GREEN);', { make: 'tft(TFT_CS, TFT_DC, 11, 13, TFT_RST)' }).run(5);
    expect(dot(t, 120, 120)).toBe(GREEN);
  });

  it('explains what is missing', () => {
    expect(gc9a01('tft.fillScreen(0);', { begin: '' }).run(1).notes.join()).toContain('tft.begin(); is missing');
    // The light of this one is on by itself; ground at BLK puts it out.
    const light = (more: string[]) => gc9a01('tft.fillScreen(0xF800);', { wires: [...unoWires.filter((w) => !w.includes('BLK')), ...more] }).run(2);
    expect(light([]).screen('d')).toBeDefined();
    expect(light(['u:GND2 d:BLK']).screen('d')).toBeUndefined();
    expect(gc9a01('', { wires: unoWires.map((w) => w.replace('u:D7', 'u:D6')) }).run(2).notes.join()).toContain('its DC is connected to D6, but the program uses pin D7');
  });

  it('leaves RES to the module when it is open', () => {
    const t = gc9a01(MARKS, { wires: unoWires.filter((w) => !w.includes('RES')), make: 'tft(TFT_CS, TFT_DC)' }).run(2);
    expect(ends(t)).toEqual([RED, GREEN, BLUE, YELLOW]);
  });
});

describe('GC9A01 with commands of the data sheet', () => {
  const raw = (setup: string) =>
    new Trial({ u: UNO, d: ROUND }, unoWires, `
#include <SPI.h>
void order(byte c) { digitalWrite(7, LOW); digitalWrite(10, LOW); SPI.transfer(c); digitalWrite(10, HIGH); }
void data(byte d) { digitalWrite(7, HIGH); digitalWrite(10, LOW); SPI.transfer(d); digitalWrite(10, HIGH); }
void window(int x0, int y0, int x1, int y1) {
  order(0x2A); data(x0 >> 8); data(x0); data(x1 >> 8); data(x1);
  order(0x2B); data(y0 >> 8); data(y0); data(y1 >> 8); data(y1);
  order(0x2C);
}
void setup() {
  pinMode(7, OUTPUT); pinMode(9, OUTPUT); pinMode(10, OUTPUT);
  SPI.begin();
  digitalWrite(9, HIGH); delay(50); digitalWrite(9, LOW); delay(50); digitalWrite(9, HIGH); delay(120);
  order(0x11); delay(120); order(0x21); order(0x29);
  ${setup}
}
void loop() {}`).run(1);

  it('starts with colors of 18 bits', () => {
    const t = raw('order(0x36); data(0x48); window(120, 100, 121, 100); data(0xFC); data(0); data(0); data(0); data(0); data(0xFC);');
    expect([dot(t, 120, 100), dot(t, 121, 100)]).toEqual([RED, BLUE]);
  });

  it('takes 16 bits after 0x3A, and turns the glass with 0xB6', () => {
    // As TFT_eSPI does it: 0xB6 with the bit for the columns, and 0x36 without the one that turns them.
    const t = raw('order(0xB6); data(0x00); data(0x20); order(0x3A); data(0x05); order(0x36); data(0x08); window(20, 120, 20, 120); data(0x07); data(0xE0);');
    expect(dot(t, 20, 120)).toBe(GREEN);
  });

  it('listens to a program that moves the wires with shiftOut', () => {
    const t = new Trial({ u: 'arduino/nano', d: 'generic/st7735-tft-144' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D3 d:SCK', 'u:D4 d:SDA', 'u:D5 d:CS', 'u:D6 d:A0', 'u:D7 d:RESET', 'u:3V3 d:LED'], `
void send(bool dc, byte b) { digitalWrite(6, dc); digitalWrite(5, LOW); shiftOut(4, 3, MSBFIRST, b); digitalWrite(5, HIGH); }
void setup() {
  for (int p = 3; p <= 7; p++) pinMode(p, OUTPUT);
  digitalWrite(5, HIGH); digitalWrite(7, LOW); delay(20); digitalWrite(7, HIGH); delay(150);
  send(0, 0x11); delay(120); send(0, 0x3A); send(1, 0x05); send(0, 0x36); send(1, 0xC8); send(0, 0x29);
  send(0, 0x2A); send(1, 0); send(1, 2); send(1, 0); send(1, 129);
  send(0, 0x2B); send(1, 0); send(1, 3); send(1, 0); send(1, 130);
  send(0, 0x2C);
  for (int i = 0; i < 256; i++) { uint16_t c = i < 128 ? 0xF800 : 0x001F; send(1, c >> 8); send(1, c & 0xFF); }
}
void loop() {}`).run(1);
    expect([dot(t, 0, 0), dot(t, 127, 0), dot(t, 0, 1), dot(t, 127, 1)]).toEqual([RED, RED, BLUE, BLUE]);
  });
});

const espGfx = (setup: string, { loop = '', part = ROUND, wires = espWires, bus = 'Arduino_DataBus *bus = new Arduino_HWSPI(2 /* DC */, 5 /* CS */);', gfx = 'Arduino_GFX *gfx = new Arduino_GC9A01(bus, 4 /* RST */, 0 /* rotation */, true /* IPS */);', board = ESP } = {}) =>
  new Trial({ u: board, d: part }, wires, `
#include <Arduino_GFX_Library.h>
${bus}
${gfx}
void setup() { Serial.begin(115200); if (!gfx->begin()) Serial.println("gfx->begin() failed!"); ${setup} }
void loop() { ${loop} }`);
const GMARKS = MARKS.replaceAll('tft.', 'gfx->');

describe('Arduino_GFX', () => {
  it('draws on the round display', () => {
    const t = espGfx(GMARKS).run(2);
    expect(ends(t)).toEqual([RED, GREEN, BLUE, YELLOW]);
    expect(t.notes).toEqual([]);
  });

  it('says why black is white when "true" is missing', () => {
    const t = espGfx('gfx->fillScreen(RGB565_BLACK);', { gfx: 'auto *gfx = new Arduino_GC9A01(bus, 4);' }).run(2);
    expect(dot(t, 120, 120)).toBe(WHITE);
    expect(t.notes.join()).toContain('Arduino_GC9A01(bus, RST, 0, true)');
  });

  it('has other ways to the display', () => {
    for (const bus of ['Arduino_DataBus *bus = new Arduino_ESP32SPI(2, 5, 18, 23, GFX_NOT_DEFINED);', 'Arduino_DataBus *bus = new Arduino_SWSPI(2, 5, 18, 23, GFX_NOT_DEFINED);', 'Arduino_ESP32SPI bus(2, 5, 18, 23);'])
      expect(ends(espGfx(GMARKS, { bus, gfx: `auto *gfx = new Arduino_GC9A01(${bus.includes('*') ? 'bus' : '&bus'}, 4, 0, true);` }).run(2))).toEqual([RED, GREEN, BLUE, YELLOW]);
  });

  it('draws rings, ellipses and pictures', () => {
    const t = espGfx(`
      gfx->fillScreen(RGB565_BLACK);
      gfx->fillArc(120, 120, 110, 100, 270, 360, RGB565_RED);
      gfx->fillEllipse(120, 120, 40, 20, RGB565_BLUE);
      static uint16_t two[4] = {0xF800, 0x07E0, 0x001F, 0xFFFF};
      gfx->draw16bitRGBBitmap(60, 60, two, 2, 2);
      static uint8_t three[6] = {255, 0, 0, 0, 0, 255};
      gfx->draw24bitRGBBitmap(70, 60, three, 2, 1);`).run(2);
    expect([dot(t, 194, 45), dot(t, 45, 45), dot(t, 194, 194)]).toEqual([RED, BLACK, BLACK]);
    expect([dot(t, 85, 120), dot(t, 120, 105), dot(t, 85, 105)]).toEqual([BLUE, BLUE, BLACK]);
    expect([dot(t, 60, 60), dot(t, 61, 60), dot(t, 60, 61), dot(t, 61, 61)]).toEqual([RED, GREEN, BLUE, WHITE]);
    expect([dot(t, 70, 60), dot(t, 71, 60)]).toEqual([RED, BLUE]);
  });

  it('has the small helpers that the clock examples use', () => {
    const t = espGfx('gfx->fillScreen(RGB565_BLACK); int16_t a = 200, b = 40; _swap_int16_t(a, b); gfx->fillRect(a, 100, _diff(b, a), 20, _in_range(a, 40, 50) ? RGB565_RED : RGB565_BLUE);').run(1);
    expect([dot(t, 39, 110), dot(t, 40, 110), dot(t, 199, 110), dot(t, 200, 110)]).toEqual([BLACK, RED, RED, BLACK]);
    expect(t.notes).toEqual([]);
  });

  it('keeps a picture in memory until flush', () => {
    const make = (after: string) => espGfx(`gfx->fillScreen(RGB565_RED); ${after}`, { gfx: 'Arduino_GC9A01 output(bus, 4, 0, true);\nArduino_Canvas *gfx = new Arduino_Canvas(240, 200, &output, 0, 20);' }).run(2);
    expect(dot(make(''), 120, 120)).not.toBe(RED);
    const t = make('gfx->flush();');
    expect([dot(t, 120, 21), dot(t, 120, 219)]).toEqual([RED, RED]);
    const big = espGfx('', { gfx: 'Arduino_GC9A01 output(bus, 4, 0, true);\nArduino_Canvas *gfx = new Arduino_Canvas(320, 240, &output);' }).run(2);
    expect(big.text).toBe('gfx->begin() failed!');
    expect(big.notes.join()).toContain('not enough memory');
  });
});

const touchWires = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:GPIO5 d:CS', 'u:GPIO4 d:RESET', 'u:GPIO2 d:DC', 'u:GPIO23 d:MOSI', 'u:GPIO18 d:SCK', 'u:3V3 d:LED', 'u:GPIO18 d:T_CLK', 'u:GPIO15 d:T_CS', 'u:GPIO23 d:T_DIN', 'u:GPIO19 d:T_DO', 'u:GPIO27 d:T_IRQ'];
/** Marks the corners: red, green, blue, yellow, in the order of reading. */
const corner = (d: string) => `${d}fillScreen(0); ${d}fillRect(0, 0, 9, 9, 0xF800); ${d}fillRect(${d}width() - 9, 0, 9, 9, 0x07E0); ${d}fillRect(0, ${d}height() - 9, 9, 9, 0x001F); ${d}fillRect(${d}width() - 9, ${d}height() - 9, 9, 9, 0xFFE0);`;
const TURNED = [
  [RED, GREEN, BLUE, YELLOW],
  [BLUE, RED, YELLOW, GREEN],
  [YELLOW, BLUE, GREEN, RED],
  [GREEN, YELLOW, RED, BLUE],
];

describe('ILI9488', () => {
  const big = (setup: string, more: Parameters<typeof espGfx>[1] = {}) => espGfx(setup, { part: 'generic/ili9488-touch-35', wires: touchWires, gfx: 'Arduino_GFX *gfx = new Arduino_ILI9488_18bit(bus, 4 /* RST */, 0 /* rotation */, false /* IPS */);', ...more });

  it('takes colors of 18 bits', () => {
    for (const [r, want] of TURNED.entries()) {
      const t = big(`gfx->setRotation(${r}); ${corner('gfx->')}`).run(2);
      expect(corners(t)).toEqual(want);
      expect(t.notes).toEqual([]);
    }
  });

  it('shows a mess when a program sends 16 bits', () => {
    const t = big('gfx->fillScreen(RGB565_RED);', { gfx: 'Arduino_GFX *gfx = new Arduino_ILI9488(bus, 4);' }).run(2);
    // Three bytes make a color, but two were meant: F8 00 F8, 00 F8 00, …
    expect(new Set([dot(t, 0, 0), dot(t, 1, 0), dot(t, 2, 0), dot(t, 3, 0)])).toEqual(new Set(['fb00fb', '00fb00']));
    expect(t.notes.join()).toContain('Write Arduino_ILI9488_18bit');
  });

  it('understands the plain bytes: 18 and 3 bits', () => {
    const t = new Trial({ u: ESP, d: 'generic/ili9488-touch-35' }, touchWires, `
#include <SPI.h>
void order(byte c) { digitalWrite(2, LOW); SPI.transfer(c); digitalWrite(2, HIGH); }
void area(int y) { order(0x2A); SPI.transfer16(0); SPI.transfer16(319); order(0x2B); SPI.transfer16(y); SPI.transfer16(y); order(0x2C); }
void setup() {
  pinMode(2, OUTPUT); pinMode(4, OUTPUT); pinMode(5, OUTPUT); digitalWrite(4, LOW); delay(10); digitalWrite(4, HIGH); delay(120);
  SPI.begin(); digitalWrite(5, LOW);
  order(0x11); delay(120); order(0x36); SPI.transfer(0x48); order(0x29);
  area(0); SPI.transfer(0xFC); SPI.transfer(0); SPI.transfer(0); SPI.transfer(0); SPI.transfer(0xFC); SPI.transfer(0);
  order(0x3A); SPI.transfer(0x55);
  area(1); SPI.transfer(0); SPI.transfer(0); SPI.transfer(0xFC);
  order(0x3A); SPI.transfer(0x11);
  area(2); SPI.transfer(0b00100010); SPI.transfer(0b00001111);
}
void loop() {}`).run(1);
    expect([dot(t, 0, 0), dot(t, 1, 0)]).toEqual([RED, GREEN]);
    expect(dot(t, 0, 1)).toBe(BLUE);
    expect([0, 1, 2, 3].map((x) => dot(t, x, 2))).toEqual([RED, GREEN, BLUE, WHITE]);
  });

  it('feels a finger', () => {
    const t = new Trial({ u: ESP, d: 'generic/ili9488-touch-35' }, touchWires, `
#include <SPI.h>
#include <XPT2046_Touchscreen.h>
XPT2046_Touchscreen ts(15, 27);
void setup() { Serial.begin(115200); SPI.begin(18, 19, 23); ts.begin(); ts.setRotation(0); }
void loop() { if (ts.touched()) { TS_Point p = ts.getPoint(); Serial.println(p.z > 400 ? "touch" : "?"); while (1) delay(10); } delay(20); }`).run(0.5);
    expect(t.text).toBe('');
    t.hold('d', { finger: [0.5, 0.5] }).run(0.3);
    expect(t.text).toBe('touch');
  });
});

describe('glass that shows a part of the memory', () => {
  const small = (part: string, init: string, r: number, wires: string[], cls = 'ST7789') =>
    new Trial({ u: ESP, d: part }, wires, `
#include <Adafruit_GFX.h>
#include <Adafruit_${cls}.h>
Adafruit_${cls} tft = Adafruit_${cls}(5, 2, 4);
void setup() { ${init} tft.setRotation(${r}); ${corner('tft.')} }
void loop() {}`).run(3);

  it.each([
    ['generic/st7789-ips-169', '240, 280'],
    ['generic/st7789-ips-19', '170, 320'],
    ['generic/st7789-ips-20', '240, 320'],
  ])('%s with Adafruit_ST7789', (part, size) => {
    // This library counts from the edge without pins.
    for (let r = 0; r < 4; r++) expect(corners(small(part, `tft.init(${size});`, r, espWires))).toEqual(TURNED[(r + 2) % 4]);
  });

  it('1.44 inch with Adafruit_ST7735', () => {
    const wires = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:GPIO5 d:CS', 'u:GPIO4 d:RESET', 'u:GPIO2 d:A0', 'u:GPIO23 d:SDA', 'u:GPIO18 d:SCK', 'u:3V3 d:LED'];
    expect(corners(small('generic/st7735-tft-144', 'tft.initR(INITR_144GREENTAB);', 0, wires, 'ST7735'))).toEqual(TURNED[0]);
    expect(corners(small('generic/st7735-tft-144', 'tft.initR(INITR_144GREENTAB);', 1, wires, 'ST7735'))).toEqual(TURNED[1]);
  });

  it('1.69, 1.9 and 1.44 inch with Arduino_GFX', () => {
    const t = (part: string, gfx: string, r: number, wires = espWires) => corners(espGfx(`gfx->setRotation(${r}); ${corner('gfx->')}`, { part, wires, gfx: `Arduino_GFX *gfx = new ${gfx};` }).run(2));
    const wires = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:GPIO5 d:CS', 'u:GPIO4 d:RESET', 'u:GPIO2 d:A0', 'u:GPIO23 d:SDA', 'u:GPIO18 d:SCK', 'u:3V3 d:LED'];
    for (let r = 0; r < 4; r++) {
      expect(t('generic/st7789-ips-169', 'Arduino_ST7789(bus, 4, 0, true, 240, 280, 0, 20, 0, 20)', r)).toEqual(TURNED[r]);
      expect(t('generic/st7789-ips-19', 'Arduino_ST7789(bus, 4, 0, true, 170, 320, 35, 0, 35, 0)', r)).toEqual(TURNED[r]);
      expect(t('generic/st7735-tft-144', 'Arduino_ST7735(bus, 4, 0, false, 128, 128, 2, 3, 2, 1)', r, wires)).toEqual(TURNED[r]);
    }
  });
});

const adaWires = ['u:3V3 d:VIN', 'u:GND1 d:GND', 'u:GPIO18 d:SCK', 'u:GPIO23 d:MOSI', 'u:GPIO5 d:TFT_CS', 'u:GPIO2 d:DC', 'u:GPIO4 d:RST'];
const dfWires = ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO18 d:SCLK', 'u:GPIO23 d:MOSI', 'u:GPIO5 d:CS', 'u:GPIO2 d:DC', 'u:GPIO4 d:RES'];
const wsWires = ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO18 d:CLK', 'u:GPIO23 d:DIN', 'u:GPIO5 d:CS', 'u:GPIO2 d:DC', 'u:GPIO4 d:RST'];

describe('the modules of the catalogue', () => {
  const draw = (part: string, header: string, make: string, begin: string, wires: string[], r = 0) =>
    new Trial({ u: ESP, d: part }, wires, `#include <Adafruit_GFX.h>\n#include <${header}>\n${make}\nvoid setup() { ${begin} tft.setRotation(${r}); ${corner('tft.')} }\nvoid loop() {}`).run(4);
  const st89 = 'Adafruit_ST7789 tft = Adafruit_ST7789(5, 2, 4);';
  const st35 = 'Adafruit_ST7735 tft = Adafruit_ST7735(5, 2, 4);';

  it.each([
    ['adafruit/st7789-tft-13', 'Adafruit_ST7789.h', st89, 'tft.init(240, 240);', adaWires, 2],
    ['adafruit/st7789-tft-20', 'Adafruit_ST7789.h', st89, 'tft.init(240, 320);', adaWires, 2],
    ['adafruit/st7735-tft-144', 'Adafruit_ST7735.h', st35, 'tft.initR(INITR_144GREENTAB);', adaWires, 0],
    ['adafruit/st7735-tft-096', 'Adafruit_ST7735.h', st35, 'tft.initR(INITR_MINI160x80_PLUGIN);', adaWires, 0],
    ['adafruit/ili9341-tft-28', 'Adafruit_ILI9341.h', 'Adafruit_ILI9341 tft = Adafruit_ILI9341(5, 2, 4);', 'tft.begin();', adaWires, 0],
    ['adafruit/ssd1351-oled-15', 'Adafruit_SSD1351.h', 'Adafruit_SSD1351 tft = Adafruit_SSD1351(128, 128, &SPI, 5, 2, 4);', 'tft.begin();', adaWires, 0],
    ['waveshare/lcd-13-module', 'Adafruit_ST7789.h', st89, 'tft.init(240, 240);', wsWires, 2],
    ['waveshare/lcd-154-module', 'Adafruit_ST7789.h', st89, 'tft.init(240, 240);', wsWires, 2],
    ['waveshare/lcd-2-module', 'Adafruit_ST7789.h', st89, 'tft.init(240, 320);', wsWires, 2],
    ['dfrobot/dfr0649', 'Adafruit_ST7789.h', st89, 'tft.init(240, 240);', dfWires, 2],
    ['dfrobot/dfr0664', 'Adafruit_ST7789.h', st89, 'tft.init(240, 320);', dfWires, 2],
    ['waveshare/oled-rgb-15-module', 'Adafruit_SSD1351.h', 'Adafruit_SSD1351 tft = Adafruit_SSD1351(128, 128, &SPI, 5, 2, 4);', 'tft.begin();', wsWires, 0],
    ['generic/ili9341-touch-24', 'Adafruit_ILI9341.h', 'Adafruit_ILI9341 tft = Adafruit_ILI9341(5, 2, 4);', 'tft.begin();', touchWires, 0],
    ['generic/ili9341-touch-32', 'Adafruit_ILI9341.h', 'Adafruit_ILI9341 tft = Adafruit_ILI9341(5, 2, 4);', 'tft.begin();', touchWires, 0],
  ] as const)('%s', (part, header, make, begin, wires, r) => {
    const t = draw(part, header, make, begin, [...wires], r);
    expect(corners(t)).toEqual(TURNED[0]);
    // The library still asks for the option of the 1.8 inch glass whatever the glass is.
    expect(t.notes).toEqual([]);
  });

  it.each(['adafruit/gc9a01-round-tft-128', 'waveshare/lcd-128-round-module'])('%s', (part) => {
    const t = new Trial({ u: ESP, d: part }, part.startsWith('ada') ? adaWires : wsWires, `#include <Adafruit_GFX.h>\n#include <Adafruit_GC9A01A.h>\nAdafruit_GC9A01A tft(5, 2, 4);\nvoid setup() { tft.begin(); ${MARKS} }\nvoid loop() {}`).run(2);
    expect(ends(t)).toEqual([RED, GREEN, BLUE, YELLOW]);
    expect(t.notes).toEqual([]);
  });
});

describe('SSD1351', () => {
  const OLED = 'waveshare/oled-rgb-15-module';
  const wires = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D13 d:CLK', 'u:D11 d:DIN', 'u:D10 d:CS', 'u:D7 d:DC', 'u:D8 d:RST'];
  const ada = (setup: string, make = 'tft(128, 128, &SPI, 10, 7, 8)', on = wires) =>
    new Trial({ u: UNO, d: OLED }, on, `
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1351.h>
#include <SPI.h>
Adafruit_SSD1351 ${make};
void setup() { Serial.begin(9600); ${setup} }
void loop() {}`);
  /** The commands of the data sheet without any library. */
  const raw = (setup: string) =>
    new Trial({ u: UNO, d: OLED }, wires, `
#include <SPI.h>
void cmd(byte c) { digitalWrite(7, LOW); digitalWrite(10, LOW); SPI.transfer(c); digitalWrite(10, HIGH); digitalWrite(7, HIGH); }
void dat(byte d) { digitalWrite(10, LOW); SPI.transfer(d); digitalWrite(10, HIGH); }
void box(byte a, byte b, byte c, byte d) { cmd(0x15); dat(a); dat(b); cmd(0x75); dat(c); dat(d); cmd(0x5C); }
void setup() {
  pinMode(7, OUTPUT); pinMode(8, OUTPUT); pinMode(10, OUTPUT); SPI.begin(); SPI.beginTransaction(SPISettings(8000000, MSBFIRST, SPI_MODE0));
  digitalWrite(8, LOW); delay(1); digitalWrite(8, HIGH); delay(1);
  ${setup}
}
void loop() {}`);
  const PAINT = 'box(0, 127, 0, 127); digitalWrite(10, LOW); for (unsigned i = 0; i < 16384; i++) { SPI.transfer(@1); SPI.transfer(@2); } digitalWrite(10, HIGH);';
  const fill = (hi: number, lo: number) => PAINT.replace('@1', String(hi)).replace('@2', String(lo));

  it('draws in the four directions', () => {
    for (let r = 0; r < 4; r++) {
      const t = ada(`tft.begin(); tft.setRotation(${r}); ${corner('tft.')}`).run(2);
      expect(corners(t)).toEqual(TURNED[r]);
      expect(t.notes).toEqual([]);
    }
  });

  it('stands at the right place on a glass with 96 lines', () => {
    for (let r = 0; r < 4; r++) {
      const t = new Trial({ u: UNO, d: 'adafruit/ssd1351-oled-127' }, ['u:5V d:VIN', 'u:GND1 d:GND', 'u:D13 d:SCK', 'u:D11 d:MOSI', 'u:D10 d:TFT_CS', 'u:D7 d:DC', 'u:D8 d:RST'], `
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1351.h>
Adafruit_SSD1351 tft(128, 96, &SPI, 10, 7, 8);
void setup() { tft.begin(); tft.setRotation(${r}); ${corner('tft.')} }
void loop() {}`).run(2);
      expect(corners(t), `rotation ${r}`).toEqual(TURNED[r]);
    }
  });

  it('writes, inverts and goes dark', () => {
    const text = 'tft.begin(); tft.fillScreen(0); tft.fillRect(0, 0, 9, 9, 0xF800);';
    expect(dot(ada(text).run(1), 4, 4)).toBe(RED);
    expect(dot(ada(`${text} tft.invertDisplay(true);`).run(1), 4, 4)).toBe('00ffff');
    expect(dot(ada(`${text} tft.enableDisplay(false);`).run(1), 4, 4)).toBeUndefined();
    const slow = ada(text, 'tft(128, 128, 10, 7, 11, 13, 8)').run(3);
    expect(dot(slow, 4, 4)).toBe(RED);
  });

  it('says what is missing', () => {
    expect(ada('tft.fillScreen(0xFFFF);').run(1).notes.join()).toContain('tft.begin()');
    expect(ada('tft.begin(); tft.fillScreen(0xFFFF);', undefined, wires.filter((w) => !w.includes('d:DC'))).run(1).notes.join()).toContain('DC');
  });

  it('follows the commands of the data sheet', () => {
    // After a reset the colors have blue first; bit 2 of the command 0xA0 changes that. The dots stay dark until 0xAF.
    expect(dot(raw(fill(0xf8, 0)).run(1), 5, 5)).toBeUndefined();
    expect(dot(raw(`${fill(0xf8, 0)} cmd(0xAF);`).run(1), 5, 5)).toBe(BLUE);
    expect(dot(raw(`cmd(0xA0); dat(0x64); ${fill(0xf8, 0)} cmd(0xAF);`).run(1), 5, 5)).toBe(RED);
    // A window: columns 10 to 19, lines 30 to 39.
    const t = raw(`cmd(0xA0); dat(0x74); cmd(0xFD); dat(0xB1); cmd(0xA2); dat(0); ${fill(0, 0)} box(10, 19, 30, 39); for (int i = 0; i < 100; i++) { dat(0x07); dat(0xE0); } cmd(0xAF);`).run(1);
    expect([dot(t, 9, 30), dot(t, 10, 30), dot(t, 19, 39), dot(t, 20, 39), dot(t, 10, 40)]).toEqual([BLACK, GREEN, GREEN, BLACK, BLACK]);
  });

  it('begins the picture at line 96 after a reset, moves it with 0xA1', () => {
    const line = `cmd(0xA0); dat(0x74); ${fill(0, 0)} box(0, 127, 0, 0); for (int i = 0; i < 128; i++) { dat(0xFF); dat(0xFF); } cmd(0xAF);`;
    const lit = (t: Trial) => Array.from({ length: 128 }, (_, y) => y).filter((y) => dot(t, 0, y) === WHITE);
    expect(lit(raw(line).run(1))).toEqual([32]);
    // The command 0xA2 is a closed one.
    expect(lit(raw(`${line} cmd(0xA2); dat(0);`).run(1))).toEqual([32]);
    expect(lit(raw(`${line} cmd(0xFD); dat(0xB1); cmd(0xA2); dat(0);`).run(1))).toEqual([0]);
    expect(lit(raw(`${line} cmd(0xFD); dat(0xB1); cmd(0xA2); dat(0); cmd(0xA1); dat(120);`).run(1))).toEqual([8]);
  });

  it('takes less light and stays locked', () => {
    const white = `${fill(0xff, 0xff)} cmd(0xAF);`;
    const half = dot(raw(`${white} cmd(0xC7); dat(7);`).run(1), 5, 5)!;
    expect(parseInt(half.slice(0, 2), 16)).toBeGreaterThan(150);
    expect(parseInt(half.slice(0, 2), 16)).toBeLessThan(220);
    // The strength of one color is a closed command: it needs 0xFD 0xB1 first.
    expect(dot(raw(`${white} cmd(0xC1); dat(0); dat(0x51); dat(0x8A);`).run(1), 5, 5)).toBe(WHITE);
    expect(dot(raw(`${white} cmd(0xFD); dat(0xB1); cmd(0xC1); dat(0); dat(0x51); dat(0x8A);`).run(1), 5, 5)).toBe(YELLOW);
    expect(dot(raw(`${white} cmd(0xFD); dat(0x16); cmd(0xAE);`).run(1), 5, 5)).toBe(WHITE);
    expect(dot(raw(`${white} cmd(0xFD); dat(0x16); cmd(0xFD); dat(0x12); cmd(0xAE);`).run(1), 5, 5)).toBeUndefined();
  });
});

describe('pictures in the program', () => {
  /** A color for each dot that tells where it belongs: the column in red and blue, the row in green. */
  const at = (x: number, y: number) => ((x >> 3) << 11) | ((y >> 2) << 5) | (x & 31);
  const shown = (c: number) => [((c >> 11) * 255) / 31, (((c >> 5) & 63) * 255) / 63, ((c & 31) * 255) / 31].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  const picture = Array.from({ length: 57600 }, (_, i) => `0x${at(i % 240, Math.floor(i / 240)).toString(16)}`).join(',');
  // An arrow in a frame of 16 x 8 dots.
  const arrow = '0xFF, 0xFF, 0x80, 0x01, 0x80, 0x31, 0x9F, 0xFD, 0x9F, 0xFD, 0x80, 0x31, 0x80, 0x01, 0xFF, 0xFF';

  it('fills a round display with a photo', () => {
    const t = new Trial({ u: ESP, d: ROUND }, espWires, `
#include <Adafruit_GFX.h>
#include <Adafruit_GC9A01A.h>
const uint16_t photo[240 * 240] PROGMEM = {${picture}};
Adafruit_GC9A01A tft(5, 2, 4);
void setup() { tft.begin(); tft.drawRGBBitmap(0, 0, photo, 240, 240); }
void loop() {}`).run(1);
    for (const [x, y] of [[120, 0], [0, 120], [239, 120], [57, 201], [120, 239]] as const) {
      const [a, b] = [dot(t, x, y)!, shown(at(x, y))];
      // The last bit of a color may be rounded in another way.
      for (const i of [0, 2, 4]) expect(Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16))).toBeLessThan(6);
    }
    expect(dot(t, 5, 5)).toBe('-');
  });

  it('draws an icon with one bit for each dot, also over the edge', () => {
    const t = new Trial({ u: UNO, d: ROUND }, unoWires, `
#include <Adafruit_GFX.h>
#include <Adafruit_GC9A01A.h>
const unsigned char arrow[] PROGMEM = {${arrow}};
Adafruit_GC9A01A tft(10, 7, 9);
void setup() {
  Serial.begin(9600); tft.begin(); tft.fillScreen(GC9A01A_BLUE);
  tft.drawBitmap(100, 100, arrow, 16, 8, GC9A01A_WHITE);
  tft.drawBitmap(100, 120, arrow, 16, 8, GC9A01A_WHITE, GC9A01A_RED);
  unsigned long t0 = micros(); tft.drawBitmap(230, 116, arrow, 16, 8, GC9A01A_YELLOW); Serial.print(micros() - t0 > 400);
}
void loop() {}`).run(1);
    const line = (x: number, y: number, n: number) => Array.from({ length: n }, (_, i) => ({ [WHITE]: '#', [BLUE]: '.', [RED]: 'r', [YELLOW]: 'y', '-': ' ' })[dot(t, x + i, y)!]).join('');
    // 0xFF 0xFF, 0x80 0x31 and 0x9F 0xFD, bit for bit from the left.
    expect([line(99, 100, 18), line(99, 102, 18), line(99, 103, 18)]).toEqual(['.################.', '.#.........##...#.', '.#..###########.#.']);
    expect(line(99, 122, 18)).toBe('.#rrrrrrrrr##rrr#.');
    expect(line(228, 119, 12)).toBe('..y..yyyyyyy');
    expect(t.text).toBe('1');
  });
});

describe('SSD1680', () => {
  const P154 = 'waveshare/epaper-154-module';
  const wires = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D10 d:CS', 'u:D9 d:DC', 'u:D8 d:RST', 'u:D7 d:BUSY', 'u:D11 d:DIN', 'u:D13 d:CLK'];
  const epd = (part: string, cls: string, setup: string, { on = wires, loop = '', family = 'GxEPD2_BW' } = {}) =>
    new Trial({ u: UNO, d: part }, on, `
#include <${family}.h>
#include <Fonts/FreeMonoBold9pt7b.h>
${family}<${cls}, ${cls}::HEIGHT / 8> display(${cls}(/*CS=*/ 10, /*DC=*/ 9, /*RST=*/ 8, /*BUSY=*/ 7));
void setup() { Serial.begin(9600); ${setup} }
void loop() { ${loop} }`);
  /** First and last column and row that are not white. */
  const extent = (t: Trial) => {
    const p = t.screen('d')!;
    const at = Array.from({ length: p.width * p.height }, (_, i) => i).filter((i) => p.pixels[i * 4 + 3]! > 0);
    const [xs, ys] = [at.map((i) => i % p.width), at.map((i) => Math.floor(i / p.width))];
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  const MARK = 'display.fillScreen(GxEPD_WHITE); display.fillRect(0, 0, 16, 4, GxEPD_BLACK); display.display();';

  it.each([
    ['waveshare/epaper-213-module', 'GxEPD2_213_GDEY0213B74', 250, 122],
    ['waveshare/epaper-29-module', 'GxEPD2_290_T94_V2', 296, 128],
    [P154, 'GxEPD2_154_D67', 200, 200],
  ] as const)('%s turns with setRotation', (part, cls, w, h) => {
    const seen = [0, 1, 2, 3].map((r) => extent(epd(part, cls, `display.init(115200); display.setRotation(${r}); ${MARK}`).run(4)));
    // Seen from the front with the strip of the glass on the left. Rotation 3 is the upright one there.
    expect(seen).toEqual([[w - 4, 0, w - 1, 15], [w - 16, h - 4, w - 1, h - 1], [0, h - 16, 3, h - 1], [0, 0, 15, 3]]);
  });

  it('shows a page of text', () => {
    const t = epd('waveshare/epaper-29-module', 'GxEPD2_290_T94_V2', `
  display.init(115200, true, 2, false);
  display.setRotation(1); display.setFont(&FreeMonoBold9pt7b); display.setTextColor(GxEPD_BLACK); display.setFullWindow();
  display.firstPage();
  do { display.fillScreen(GxEPD_WHITE); display.setCursor(20, 60); display.print("Hello World!"); } while (display.nextPage());
  Serial.print(display.width()); Serial.print("x"); Serial.print(display.height()); Serial.print(" "); Serial.print(millis());
  display.hibernate();`).run(4.5);
    const [size, ms] = t.text.split(' ');
    expect(size).toBe('296x128');
    // The refresh takes three seconds, and the program waits for the busy pin.
    expect(Number(ms)).toBeGreaterThan(3000);
    expect(Number(ms)).toBeLessThan(3700);
    const [x0, y0, x1, y1] = extent(t) as [number, number, number, number];
    expect(x1 - x0).toBeGreaterThan(110);
    expect(y1 - y0).toBeLessThan(16);
    expect(t.notes).toEqual([]);
  });

  it('flickers for a whole refresh and not for a partial one', () => {
    const t = epd('waveshare/epaper-213-module', 'GxEPD2_213_BN', `display.init(115200); display.setRotation(1); display.setTextColor(GxEPD_BLACK); ${MARK}
  display.setPartialWindow(40, 40, 80, 16); display.firstPage(); do { display.setCursor(48, 44); display.print("22.5"); } while (display.nextPage()); Serial.print(millis());`);
    const seen = new Set(Array.from({ length: 16 }, () => t.run(0.2).screen('d')!.pixels[(60 * 250 + 100) * 4 + 3]));
    expect(seen.size).toBe(2);
    t.run(1.2);
    // 3 s and 0.42 s with what is sent before and after.
    expect(Number(t.text)).toBeGreaterThan(3500);
    expect(Number(t.text)).toBeLessThan(4100);
    // The mark of the first picture stays, the number is new: 24 dots wide from column 48 on.
    const p = t.screen('d')!;
    const row = (y: number) => Array.from({ length: 250 }, (_, x) => x).filter((x) => p.pixels[(y * 250 + x) * 4 + 3]! > 0);
    expect(row(121)).toHaveLength(16);
    expect(Math.min(...row(122 - 1 - 44)) >= 250 - 48 - 24).toBe(true);
  });

  it('says what is wrong', () => {
    const run = (part: string, cls: string, on = wires) => epd(part, cls, `display.init(); ${MARK}`, { on }).run(0.4).notes.join();
    expect(run('waveshare/epaper-213-module', 'GxEPD2_290_T94')).toContain('250 x 122 dots, but GxEPD2_290_T94 in the program is for another display. Write GxEPD2_213_GDEY0213B74.');
    expect(run('waveshare/epaper-29-module', 'GxEPD2_154_D67')).toContain('Write GxEPD2_290_T94_V2.');
    expect(run('waveshare/epaper-213-module', 'GxEPD2_213_BN', wires.filter((w) => !w.endsWith(':BUSY')))).toContain('its BUSY is not connected to pin D7');
    expect(run('waveshare/epaper-213-module', 'GxEPD2_213_BN', wires.map((w) => w.replace('D9 d:DC', 'D6 d:DC')))).toContain('connected to D6, but the program uses pin D9');
    expect(epd('waveshare/epaper-213-module', 'GxEPD2_213_BN', MARK).run(0.2).notes.join()).toContain('display.init(); is missing');
  });

  it('follows the commands of the data sheet', () => {
    const raw = (setup: string) =>
      new Trial({ u: UNO, d: 'waveshare/epaper-29-module' }, wires, `
#include <SPI.h>
void cmd(byte c) { digitalWrite(9, LOW); digitalWrite(10, LOW); SPI.transfer(c); digitalWrite(10, HIGH); digitalWrite(9, HIGH); }
void dat(byte d) { digitalWrite(10, LOW); SPI.transfer(d); digitalWrite(10, HIGH); }
void wait() { while (digitalRead(7) == HIGH) delay(1); }
void setup() {
  Serial.begin(9600); pinMode(7, INPUT); pinMode(8, OUTPUT); pinMode(9, OUTPUT); pinMode(10, OUTPUT); SPI.begin();
  digitalWrite(8, LOW); delay(2); digitalWrite(8, HIGH); delay(10); cmd(0x12); wait();
  ${setup}
}
void loop() {}`);
    // Command 0x47 fills the memory by itself; then a window of 3 bytes in 10 lines gets black. Y runs down from line 20 to 11.
    const box = 'cmd(0x47); dat(0xF7); wait(); cmd(0x11); dat(0x01); cmd(0x44); dat(2); dat(4); cmd(0x45); dat(20); dat(0); dat(11); dat(0); cmd(0x4E); dat(2); cmd(0x4F); dat(20); dat(0); cmd(0x24); for (int i = 0; i < 30; i++) dat(0);';
    const show = 'cmd(0x22); dat(0xF7); cmd(0x20); delay(1); Serial.print(digitalRead(7)); wait(); Serial.print(digitalRead(7));';
    const t = raw(`${box} ${show}`).run(3.5);
    expect(t.text).toBe('10');
    expect(extent(t)).toEqual([295 - 20, 16, 295 - 11, 39]);
    // TB turns the lines round, option 0x21 = 8 swaps black and white.
    expect(extent(raw(`cmd(0x01); dat(0x27); dat(1); dat(1); ${box} ${show}`).run(3.5))).toEqual([11, 16, 20, 39]);
    const p = raw(`${box} cmd(0x21); dat(0x08); ${show}`).run(3.5).screen('d')!;
    expect([p.pixels[3], p.pixels[(20 * 296 + 280) * 4 + 3]]).toEqual([255, 0]);
    // In the deep sleep nothing works until the reset pin goes down.
    expect(raw(`cmd(0x10); dat(1); delay(1); Serial.print(digitalRead(7)); ${box.replaceAll('wait();', '')} cmd(0x20); delay(9); digitalWrite(8, LOW); delay(1); digitalWrite(8, HIGH); delay(1); Serial.print(digitalRead(7));`).run(0.5).text).toBe('10');
  });

  it('takes finished pictures, and draws pages with a function', () => {
    const arrow = 'const unsigned char arrow[] PROGMEM = { 0x00, 0xFF, 0x7F, 0xFF, 0x7F, 0xFF, 0x7F, 0xFF, 0x7F, 0xFF, 0x7F, 0xFF, 0x7F, 0xFF, 0x7F, 0xFF };';
    const paper = (setup: string, seconds: number) =>
      new Trial({ u: UNO, d: 'waveshare/epaper-29-module' }, wires, `
#include <GxEPD2_BW.h>
GxEPD2_BW<GxEPD2_290_T94_V2, 32> display(GxEPD2_290_T94_V2(10, 9, 8, 7));
${arrow}
void page(const void *what) { display.fillScreen(GxEPD_WHITE); display.fillRect(0, 0, *(const int *)what, 4, GxEPD_BLACK); }
int wide = 16;
void setup() { Serial.begin(9600); display.init(115200); ${setup} }
void loop() {}`).run(seconds);
    // The picture goes to the memory of the display at once, and to the paper with refresh().
    const image = 'display.clearScreen(); display.writeImage(arrow, 8, 20, 16, 8, false, false, true);';
    expect(extent(paper(image, 4))[0]).toBe(Infinity);
    expect(extent(paper(`${image} display.refresh();`, 8))).toEqual([295 - 27, 8, 295 - 20, 15]);
    expect(extent(paper('display.clearScreen(); display.drawImage(arrow, 8, 20, 16, 8, false, false, true);', 5))).toEqual([295 - 27, 8, 295 - 20, 15]);
    const paged = paper('Serial.print(display.epd2.panel == GxEPD2::GDEM029T94); display.setRotation(3); display.mirror(true); display.drawPaged(page, &wide); Serial.print(millis() / 1000);', 5);
    expect([paged.text, extent(paged), paged.notes]).toEqual(['13', [280, 0, 295, 3], []]);
  });

  it('explains red on a glass without red, and a picture that never comes', () => {
    expect(epd('waveshare/epaper-29-module', 'GxEPD2_290_C90c', 'display.init();', { family: 'GxEPD2_3C' }).run(0.4).notes.join()).toContain('Use the library GxEPD2_BW.h and the class GxEPD2_290_T94_V2.');
    expect(epd('waveshare/epaper-29-module', 'GxEPD2_290_T94_V2', 'display.init(); display.setTextColor(GxEPD_BLACK);', { loop: 'display.setCursor(10, 10); display.print(millis()); delay(500);' }).run(6).notes.join()).toContain('Write display.display(); after the lines that draw.');
  });

  it('works without the SPI part of the board', () => {
    const t = new Trial({ u: UNO, d: 'waveshare/epaper-213-module' }, ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:D3 d:DIN', 'u:D2 d:CLK', 'u:D5 d:CS', 'u:D4 d:DC', 'u:D6 d:RST', 'u:D7 d:BUSY'], `
void send(bool dc, byte b) { digitalWrite(4, dc); digitalWrite(5, LOW); shiftOut(3, 2, MSBFIRST, b); digitalWrite(5, HIGH); }
void setup() {
  for (int p = 2; p < 7; p++) pinMode(p, OUTPUT);
  digitalWrite(5, HIGH); digitalWrite(6, LOW); delay(10); digitalWrite(6, HIGH); delay(10);
  send(0, 0x47); send(1, 0xF7); send(0, 0x01); send(1, 249); send(1, 0); send(1, 0);
  send(0, 0x24); for (int i = 0; i < 4; i++) send(1, 0);
  send(0, 0x22); send(1, 0xF7); send(0, 0x20); while (digitalRead(7)) delay(5);
}
void loop() {}`).run(4);
    expect(extent(t)).toEqual([249, 0, 249, 31]);
  });

  const INK = 'adafruit/ssd1680-eink-213';
  it('runs with Adafruit_ThinkInk on an ESP32', () => {
    const t = new Trial({ u: ESP, d: INK }, ['u:3V3 d:VIN', 'u:GND1 d:GND', 'u:GPIO5 d:ECS', 'u:GPIO17 d:DC', 'u:GPIO16 d:RST', 'u:GPIO4 d:BUSY', 'u:GPIO23 d:MOSI', 'u:GPIO18 d:SCK'], `
#include "Adafruit_ThinkInk.h"
#define EPD_DC 17
#define EPD_CS 5
#define EPD_BUSY 4
#define SRAM_CS -1
#define EPD_RESET 16
#define EPD_SPI &SPI
ThinkInk_213_Mono_GDEY0213B74 display(EPD_DC, EPD_RESET, EPD_CS, SRAM_CS, EPD_BUSY, EPD_SPI);
void setup() {
  Serial.begin(115200);
  display.begin(THINKINK_MONO);
  display.clearBuffer();
  display.setTextSize(3); display.setTextColor(EPD_BLACK); display.setCursor(10, 10); display.print("Coff");
  display.drawLine(0, 121, 249, 121, EPD_BLACK);
  display.display();
  Serial.print(display.width()); Serial.print("x"); Serial.print(display.height()); Serial.print(" "); Serial.print(millis() / 1000);
}
void loop() {}`).run(4);
    expect(t.text).toBe('250x122 3');
    const p = t.screen('d')!;
    const dark = (x: number, y: number) => p.pixels[(y * p.width + x) * 4 + 3]! > 0;
    // Rotation 0 is the lying picture here: the line is at the lower edge, the letters are at the upper left.
    expect([dark(0, 121), dark(249, 121), dark(0, 0), dark(200, 60)]).toEqual([true, true, false, false]);
    expect(Array.from({ length: 72 }, (_, x) => dark(10 + x, 20)).filter(Boolean).length).toBeGreaterThan(8);
    expect(t.notes).toEqual([]);
  });

  it('shifts the picture with the class of the older glass, and says so', () => {
    const t = new Trial({ u: UNO, d: INK }, ['u:5V d:VIN', 'u:GND1 d:GND', 'u:D10 d:ECS', 'u:D9 d:DC', 'u:D8 d:RST', 'u:D7 d:BUSY', 'u:D11 d:MOSI', 'u:D13 d:SCK'], `
#include "Adafruit_ThinkInk.h"
ThinkInk_213_Mono_BN display(9, 8, 10, -1, 7);
void setup() { display.begin(THINKINK_MONO); display.clearBuffer(); display.fillRect(0, 0, 10, 20, EPD_BLACK); display.display(); }
void loop() {}`).run(4);
    const p = t.screen('d')!;
    const dark = (x: number, y: number) => p.pixels[(y * p.width + x) * 4 + 3]! > 0;
    // The first eight dots keep the noise of the memory.
    expect([dark(5, 8), dark(5, 27), dark(5, 28), dark(10, 20)]).toEqual([true, true, false, false]);
    expect(Array.from({ length: 8 }, (_, y) => dark(5, y))).toContain(false);
    expect(t.notes.join()).toContain('Write ThinkInk_213_Mono_GDEY0213B74.');
  });

  it('takes other pins of an ESP32 for the data', () => {
    const t = (how: string) =>
      new Trial({ u: ESP, d: 'waveshare/epaper-29-module' }, ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO13 d:CLK', 'u:GPIO14 d:DIN', 'u:GPIO15 d:CS', 'u:GPIO27 d:DC', 'u:GPIO26 d:RST', 'u:GPIO25 d:BUSY'], `
#include <GxEPD2_BW.h>
SPIClass hspi(HSPI);
GxEPD2_BW<GxEPD2_290_T94_V2, GxEPD2_290_T94_V2::HEIGHT> display(GxEPD2_290_T94_V2(15, 27, 26, 25));
void setup() {
  Serial.begin(115200); hspi.begin(13, 12, 14, 15); ${how}
  Serial.print(display.epd2.WIDTH); Serial.print(display.epd2.hasColor ? " red" : " black"); ${MARK}
}
void loop() {}`).run(4);
    const good = t('display.epd2.selectSPI(hspi, SPISettings(4000000, MSBFIRST, SPI_MODE0)); display.init(115200, true, 2, false);');
    expect([good.text, extent(good), good.notes]).toEqual(['128 black', [292, 0, 295, 15], []]);
    expect(extent(t('display.init(115200, true, 2, false, hspi, SPISettings(4000000, MSBFIRST, SPI_MODE0));'))).toEqual([292, 0, 295, 15]);
    // Without it the library uses the pins 18 and 23.
    expect(t('display.init(115200);').notes.join()).toContain('CLK');
  });

  it('keeps its picture until the next refresh', () => {
    const t = epd('waveshare/epaper-29-module', 'GxEPD2_290_T94_V2', `display.init(); ${MARK} display.fillScreen(GxEPD_WHITE); display.hibernate(); delay(2000); display.clearScreen(); Serial.print("ok");`).run(5);
    expect(extent(t)).toEqual([292, 0, 295, 15]);
    t.run(4);
    expect(t.text).toBe('ok');
    expect(t.screen('d')!.pixels.some((v, i) => i % 4 === 3 && v > 0)).toBe(false);
  });

  it('shows red with GxEPD2_3C on a glass that has it', () => {
    const t = epd('waveshare/epaper-213b-module', 'GxEPD2_213_Z98c', `
  display.init(115200); display.setRotation(3); display.firstPage();
  do { display.fillScreen(GxEPD_WHITE); display.fillRect(0, 0, 20, 10, GxEPD_RED); display.fillRect(40, 0, 20, 10, GxEPD_BLACK); } while (display.nextPage());
  Serial.print(millis() / 1000);`, { family: 'GxEPD2_3C' }).run(17);
    const p = t.screen('d')!;
    const at = (x: number, y: number) => [...p.pixels.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 4)];
    const [red, black, white] = [at(5, 5), at(45, 5), at(30, 5)];
    expect(red[0]! - red[1]!).toBeGreaterThan(100);
    expect(red[3]).toBeGreaterThan(0);
    expect(black[0]!).toBeLessThan(80);
    expect([black[3]! > 0, white[3]]).toEqual([true, 0]);
    expect(t.text).toBe('15');
  });
});
