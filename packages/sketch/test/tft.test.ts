import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const [RED, GREEN, BLUE, WHITE, BLACK, YELLOW] = ['ff0000', '00ff00', '0000ff', 'ffffff', '000000', 'ffff00'];
/** The color of a dot, or nothing while the display is dark. */
const dot = (t: Trial, x: number, y: number): string | undefined => {
  const p = t.screen('d');
  if (!p) return undefined;
  const at = (y * p.width + x) * 4;
  return [...p.pixels.slice(at, at + 3)].map((v) => v.toString(16).padStart(2, '0')).join('');
};
/** The four corners: left and right at the top, left and right at the bottom. */
const corners = (t: Trial): (string | undefined)[] => {
  const { width: w, height: h } = t.screen('d') ?? { width: 1, height: 1 };
  return [dot(t, 0, 0), dot(t, w - 1, 0), dot(t, 0, h - 1), dot(t, w - 1, h - 1)];
};
/** A part of the picture as text: everything that is not black. */
const signs = (t: Trial, w: number, h: number, x = 0, y = 0): string[] => Array.from({ length: h }, (_, j) => Array.from({ length: w }, (_, i) => (dot(t, x + i, y + j) === BLACK ? '.' : '#')).join(''));

const UNO = 'arduino/uno-r3';
const ESP = 'espressif/esp32-devkitc-v4';

const wires35 = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D10 d:TFT_CS', 'u:D8 d:DC', 'u:D9 d:RESET', 'u:D11 d:MOSI', 'u:D13 d:SCK', 'u:5V d:LITE'];
const st7735 = (setup: string, { loop = '', wires = wires35, make = 'tft = Adafruit_ST7735(TFT_CS, TFT_DC, TFT_RST)', init = 'tft.initR(INITR_BLACKTAB);' } = {}) =>
  new Trial({ u: UNO, d: 'adafruit/st7735-tft-18' }, wires, `
#include <Adafruit_GFX.h>    // Core graphics library
#include <Adafruit_ST7735.h> // Hardware-specific library for ST7735
#include <SPI.h>
#define TFT_CS 10
#define TFT_RST 9
#define TFT_DC 8
Adafruit_ST7735 ${make};
void setup(void) {
  Serial.begin(9600);
  ${init}
  ${setup}
}
void loop() { ${loop} }`);

const wires89 = ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO18 d:SCL', 'u:GPIO23 d:SDA', 'u:GPIO4 d:RES', 'u:GPIO2 d:DC'];
const st7789 = (setup: string, init = 'tft.init(240, 240, SPI_MODE3);') =>
  new Trial({ u: ESP, d: 'generic/st7789-ips-13' }, wires89, `
#include <Adafruit_GFX.h>
#include <Adafruit_ST7789.h>
#include <SPI.h>
Adafruit_ST7789 tft = Adafruit_ST7789(-1, 2, 4);
void setup() { Serial.begin(115200); ${init} ${setup} }
void loop() {}`);

const wires41 = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:GPIO5 d:CS', 'u:GPIO4 d:RESET', 'u:GPIO2 d:DC', 'u:GPIO23 d:MOSI', 'u:GPIO18 d:SCK', 'u:3V3 d:LED', 'u:GPIO19 d:MISO'];
const touchWires = [...wires41, 'u:GPIO18 d:T_CLK', 'u:GPIO15 d:T_CS', 'u:GPIO23 d:T_DIN', 'u:GPIO19 d:T_DO', 'u:GPIO27 d:T_IRQ'];
const ili9341 = (setup: string, loop = '', wires = touchWires) =>
  new Trial({ u: ESP, d: 'generic/ili9341-touch-28' }, wires, `
#include "SPI.h"
#include "Adafruit_GFX.h"
#include "Adafruit_ILI9341.h"
#include <XPT2046_Touchscreen.h>
#define TFT_DC 2
#define TFT_CS 5
#define TFT_RST 4
Adafruit_ILI9341 tft = Adafruit_ILI9341(TFT_CS, TFT_DC, TFT_RST);
XPT2046_Touchscreen ts(15, 27);
void setup() { Serial.begin(115200); tft.begin(); ${setup} }
void loop() { ${loop} }`);

const espi = (setup: string, { loop = '', wires = touchWires, part = 'generic/ili9341-touch-28', top = '', board = ESP } = {}) =>
  new Trial({ u: board, d: part }, wires, `
#include <TFT_eSPI.h>
#include <SPI.h>
TFT_eSPI tft = TFT_eSPI();
${top}
void setup() { Serial.begin(115200); tft.init(); tft.fillScreen(TFT_BLACK); ${setup} }
void loop() { ${loop} }`);

const paperWires = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D10 d:CS', 'u:D9 d:DC', 'u:D8 d:RST', 'u:D7 d:BUSY', 'u:D11 d:DIN', 'u:D13 d:CLK'];
const paper = (setup: string, { loop = '', wires = paperWires } = {}) =>
  new Trial({ u: UNO, d: 'waveshare/epaper-154-module' }, wires, `
#include <GxEPD2_BW.h>
GxEPD2_BW<GxEPD2_154_D67, GxEPD2_154_D67::HEIGHT / 8> display(GxEPD2_154_D67(/*CS=*/ 10, /*DC=*/ 9, /*RST=*/ 8, /*BUSY=*/ 7));
void setup() { Serial.begin(9600); ${setup} }
void loop() { ${loop} }`);
const PAGE = `display.init(115200);
  display.setRotation(3);
  display.setTextColor(GxEPD_BLACK);
  display.setFullWindow();
  display.firstPage();
  do {
    display.fillScreen(GxEPD_WHITE);
    display.setCursor(2, 1);
    display.print("Hi");
  } while (display.nextPage());`;
const HI = ['................', '..#...#...#.....', '..#...#.........', '..#...#..##.....', '..#####...#.....', '..#...#...#.....', '..#...#...#.....', '..#...#..###....', '................'];

describe('ST7735', () => {
  it('writes colored letters', () => {
    const t = st7735('tft.fillScreen(ST77XX_BLACK); tft.setCursor(2, 1); tft.setTextColor(ST77XX_YELLOW); tft.print("Hi");').run(1.2);
    expect(signs(t, 16, 9)).toEqual(HI);
    expect(dot(t, 2, 1)).toBe(YELLOW);
    expect(t.notes).toEqual([]);
  });

  it('needs the time of its bytes to fill the glass', () => {
    // 128 x 160 dots with two bytes: 41 ms at 8 MHz, and an Uno has to fetch each of them.
    const time = 'unsigned long a = millis(); tft.fillScreen(ST77XX_RED); Serial.print(millis() - a);';
    const quick = Number(st7735(time).run(1.5).text);
    expect(quick).toBeGreaterThan(41);
    expect(quick).toBeLessThan(65);
    // With pins that the library moves itself it is much slower.
    expect(Number(st7735(time, { make: 'tft = Adafruit_ST7735(TFT_CS, TFT_DC, 11, 13, TFT_RST)' }).run(2).text)).toBeGreaterThan(300);
  });

  it('turns the picture', () => {
    const show = (r: number) => corners(st7735(`tft.setRotation(${r}); tft.fillScreen(ST77XX_BLUE); tft.drawPixel(0, 0, ST77XX_RED); tft.drawPixel(tft.width() - 1, 0, ST77XX_GREEN);`).run(1.2));
    expect([0, 1, 2, 3].map(show)).toEqual([[RED, GREEN, BLUE, BLUE], [BLUE, RED, BLUE, GREEN], [BLUE, BLUE, GREEN, RED], [GREEN, BLUE, RED, BLUE]]);
  });

  it('draws shapes and pictures', () => {
    const t = st7735(`tft.fillScreen(tft.color565(0, 0, 0)); tft.fillRect(0, 0, 4, 2, ST77XX_RED); tft.drawRGBBitmap(6, 0, pic, 2, 2);
      tft.setAddrWindow(10, 0, 2, 2); tft.startWrite(); for (int i = 0; i < 4; i++) tft.pushColor(pic[i]); tft.endWrite();`, { make: 'tft(TFT_CS, TFT_DC, TFT_RST);\nconst uint16_t PROGMEM pic[] = {0xF800, 0x07E0, 0x001F, 0xFFFF}' }).run(1.2);
    const row = (y: number) => [3, 4, 6, 7, 10, 11].map((x) => dot(t, x, y));
    expect([row(0), row(1)]).toEqual([[RED, BLACK, RED, GREEN, RED, GREEN], [RED, BLACK, BLUE, WHITE, BLUE, WHITE]]);
  });

  it('puts a picture on the glass that was drawn in memory first', () => {
    const t = st7735('tft.fillScreen(ST77XX_BLACK); small.fillScreen(0); small.setCursor(2, 1); small.print("Hi"); tft.drawBitmap(0, 0, small.getBuffer(), 16, 9, ST77XX_YELLOW, ST77XX_BLUE); Serial.print(small.getPixel(2, 1)); Serial.print(small.getPixel(0, 0)); tiny.drawPixel(3, 1, ST77XX_RED); tft.drawRGBBitmap(20, 0, tiny.getBuffer(), 4, 2);', { make: 'tft(TFT_CS, TFT_DC, TFT_RST);\nGFXcanvas1 small(16, 9);\nGFXcanvas16 tiny(4, 2)' }).run(1.5);
    expect(Array.from({ length: 9 }, (_, y) => Array.from({ length: 16 }, (_, x) => (dot(t, x, y) === YELLOW ? '#' : dot(t, x, y) === BLUE ? '.' : '?')).join(''))).toEqual(HI);
    expect([dot(t, 23, 1), dot(t, 22, 1)]).toEqual([RED, BLACK]);
    expect([t.text, t.notes]).toEqual(['10', []]);
  });

  it('has no room on an Uno for a picture as large as the glass', () => {
    const t = st7735('big.fillScreen(1); tft.drawBitmap(0, 0, big.getBuffer(), 128, 160, ST77XX_WHITE);', { make: 'tft(TFT_CS, TFT_DC, TFT_RST);\nGFXcanvas1 big(128, 160)' }).run(1.2);
    expect(t.notes).toEqual([expect.stringContaining('128 x 160 dots need 2560 bytes')]);
  });

  it('inverts, switches off and sleeps', () => {
    const t = st7735('tft.fillScreen(ST77XX_RED);', { loop: 'delay(100); tft.invertDisplay(true); delay(100); tft.enableDisplay(false); delay(100); tft.enableDisplay(true); tft.invertDisplay(false); while (true);' }).run(1.25);
    const seen = [0, 1, 2, 3].map(() => {
      const c = dot(t, 5, 5);
      t.run(0.1);
      return c;
    });
    // Without a picture this glass lets all the light through.
    expect(seen).toEqual([RED, '00ffff', WHITE, RED]);
  });

  it('gets darker with PWM at its light', () => {
    const light = (wires: string[], more = '') => {
      const t = st7735(`tft.fillScreen(ST77XX_RED); ${more}`, { wires }).run(1.2);
      return [t.screen('d')?.pixels[3], t.notes];
    };
    const own = wires35.map((w) => w.replace('5V d:LITE', 'D6 d:LITE'));
    expect(light(own, 'analogWrite(6, 64);')).toEqual([Math.round(255 * (64 / 255) ** (1 / 2.2)), []]);
    expect(light(own, 'pinMode(6, OUTPUT);')).toEqual([undefined, []]);
    // A resistor on this board keeps the light on when the pin is open.
    expect(light(wires35.slice(0, -1))).toEqual([255, []]);
  });

  it('shows wrong colors with another tab', () => {
    const t = st7735('tft.fillScreen(ST77XX_RED);', { init: 'tft.initR(INITR_GREENTAB);' }).run(1.2);
    expect(dot(t, 60, 80)).toBe(BLUE);
    expect(t.notes[0]).toContain('Write initR(INITR_BLACKTAB) for this display');
  });

  it('understands commands that a program sends itself', () => {
    const t = new Trial({ u: UNO, d: 'adafruit/st7735-tft-18' }, wires35, `
#include <SPI.h>
void send(byte value, bool isData) { digitalWrite(8, isData); digitalWrite(10, LOW); SPI.transfer(value); digitalWrite(10, HIGH); }
const byte window[] = {0, 2, 0, 3};
const byte three[] = {0xFC, 0, 0, 0, 0xFC, 0};
void setup() {
  pinMode(8, OUTPUT); pinMode(9, OUTPUT); pinMode(10, OUTPUT); digitalWrite(9, HIGH);
  SPI.begin();
  send(0x01, false); delay(150); send(0x11, false); delay(120);
  send(0x3A, false); send(0x06, true); send(0x36, false); send(0xC0, true);
  send(0x2A, false); for (byte b : window) send(b, true);
  send(0x2C, false); for (byte b : three) send(b, true);
  send(0x29, false);
}
void loop() {}`).run(0.4);
    // Three bytes for each dot, six bits for each color.
    expect([dot(t, 2, 0), dot(t, 3, 0)]).toEqual([RED, GREEN]);
  });

  describe('says what is wrong', () => {
    const note = (wires: string[], init?: string) => st7735('tft.fillScreen(ST77XX_RED);', { wires, ...(init === undefined ? {} : { init }) }).run(1.2).notes.join(' ');
    it('no start', () => expect(note(wires35, '')).toContain('tft.initR(INITR_BLACKTAB); is missing in setup'));
    it('swapped wires', () => expect(note(wires35.map((w) => w.replace('D8 d:DC', 'D9 d:DC').replace('D9 d:RESET', 'D8 d:RESET')))).toContain('its DC is connected to D9, but the program uses pin D8'));
    it('DC open', () => expect(note(wires35.filter((w) => !w.endsWith(':DC')))).toContain('its DC belongs to pin D8 of the board, but it is open'));
    it('CS on another pin', () => expect(note(wires35.map((w) => w.replace('D10', 'D7')))).toContain('its TFT_CS is connected to D7, but the program uses pin D10'));
    it('no power', () => expect(note(wires35.filter((w) => !w.endsWith(':VCC')))).toContain('has no power'));
    it('library for another chip', () => {
      const t = new Trial({ u: UNO, d: 'adafruit/st7735-tft-18' }, wires35, '#include <Adafruit_ILI9341.h>\nAdafruit_ILI9341 tft(10, 8, 9);\nvoid setup() { tft.begin(); }\nvoid loop() {}').run(1);
      expect(t.notes[0]).toContain('its chip is the ST7735, but the program uses the library for the ILI9341');
    });
  });
});

describe('ST7789', () => {
  it('fits its square glass in every direction', () => {
    const show = (r: number) => {
      const t = st7789(`tft.setRotation(${r}); tft.fillScreen(ST77XX_BLUE); tft.drawPixel(0, 0, ST77XX_RED); tft.drawPixel(239, 0, ST77XX_GREEN); tft.drawPixel(0, 239, ST77XX_WHITE);`).run(0.8);
      expect(t.notes).toEqual([]);
      return corners(t);
    };
    expect([0, 1, 2, 3].map(show)).toEqual([[BLUE, WHITE, GREEN, RED], [GREEN, BLUE, RED, WHITE], [RED, GREEN, WHITE, BLUE], [WHITE, RED, BLUE, GREEN]]);
  });

  it('has wrong colors without inversion', () => expect(dot(st7789('tft.fillScreen(ST77XX_RED); tft.invertDisplay(false);').run(0.8), 9, 9)).toBe('00ffff'));

  it('asks for SPI mode 3, because the module has no CS', () => expect(st7789('', 'tft.init(240, 240);').run(0.8).notes[0]).toContain('tft.init(240, 240, SPI_MODE3);'));
});

describe('ILI9341', () => {
  it('shows red as red and answers questions', () => {
    const t = ili9341('tft.setRotation(1); tft.fillScreen(ILI9341_RED); Serial.print(tft.width()); for (int i = 0x0A; i < 0x0D; i++) { Serial.print(" "); Serial.print(tft.readcommand8(i), HEX); } Serial.print(" "); Serial.print(tft.readcommand8(0xD3, 2), HEX); Serial.print(tft.readcommand8(0xD3, 3), HEX);').run(1);
    expect([corners(t), t.text, t.notes]).toEqual([[RED, RED, RED, RED], '320 9C 28 5 9341', []]);
  });

  it('scrolls', () => {
    const t = ili9341('tft.fillScreen(ILI9341_BLACK); tft.drawFastHLine(0, 100, 240, ILI9341_RED); tft.setScrollMargins(20, 0); tft.scrollTo(50);').run(1);
    // Line 20 of the glass now shows line 50 of the memory.
    expect(signs(t, 1, 320, 7).indexOf('#')).toBe(70);
  });

  it('stays dark while LED is open', () => {
    const t = ili9341('tft.fillScreen(ILI9341_RED);', '', touchWires.filter((w) => !w.endsWith(':LED'))).run(1);
    expect([t.screen('d'), t.notes[0]]).toEqual([undefined, expect.stringContaining('the backlight is off because LED is open')]);
  });

  it('is filled quickly', () => {
    const t = ili9341('', 'static uint16_t color = 0; tft.fillScreen(color++);').run(0.6);
    const before = performance.now();
    t.run(5);
    // About a hundred fillings of 76800 dots.
    expect(performance.now() - before).toBeLessThan(500);
  });

  it('works on other pins of an ESP32', () => {
    const t = new Trial({ u: ESP, d: 'generic/ili9341-touch-28' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:GPIO15 d:CS', 'u:GPIO4 d:RESET', 'u:GPIO2 d:DC', 'u:GPIO13 d:MOSI', 'u:GPIO14 d:SCK', 'u:GPIO21 d:LED'], `
#include <Adafruit_ILI9341.h>
SPIClass hspi(HSPI);
Adafruit_ILI9341 tft(&hspi, 2, 15, 4);
void setup() { hspi.begin(14, 12, 13, 15); pinMode(21, OUTPUT); digitalWrite(21, HIGH); tft.begin(40000000); tft.fillScreen(ILI9341_GREEN); }
void loop() {}`).run(1);
    expect([corners(t), t.notes]).toEqual([[GREEN, GREEN, GREEN, GREEN], []]);
  });
});

describe('XPT2046', () => {
  const ask = 'if (ts.tirqTouched() && ts.touched()) { TS_Point p = ts.getPoint(); Serial.print(p.x); Serial.print(","); Serial.println(p.y); delay(50); }';
  it('measures where the finger is', () => {
    const touch = (r: number) => {
      const t = ili9341(`ts.begin(); ts.setRotation(${r});`, ask).run(0.7);
      expect(t.text).toBe('');
      t.hold('d', { finger: [0.1, 0.2] }).run(0.04);
      expect(t.notes).toEqual([]);
      return t.text;
    };
    // Across the short side the numbers go from 240 to 3800, along the long one from 200 to 3700.
    expect(touch(1)).toBe('900,3444');
    expect(touch(0)).toBe('651,900');
    expect(touch(3)).toBe('3195,651');
  });

  it('stops when the finger is gone', () => {
    const t = ili9341('ts.begin();', ask).run(0.7);
    t.hold('d', { finger: [0.5, 0.5] }).run(0.2);
    expect(t.text.split('\n').length).toBeGreaterThan(2);
    t.rig.bench.setHands(new Map());
    t.run(0.1);
    const { length } = t.text;
    expect(t.run(0.3).text.length).toBe(length);
  });

  it('draws under the finger on an Uno', () => {
    const t = new Trial({ u: UNO, d: 'generic/ili9341-touch-28' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D10 d:CS', 'u:D8 d:RESET', 'u:D9 d:DC', 'u:D11 d:MOSI', 'u:D13 d:SCK', 'u:3V3 d:LED', 'u:D13 d:T_CLK', 'u:D4 d:T_CS', 'u:D11 d:T_DIN', 'u:D12 d:T_DO'], `
#include <Adafruit_ILI9341.h>
#include <XPT2046_Touchscreen.h>
XPT2046_Touchscreen ts(4);
Adafruit_ILI9341 tft = Adafruit_ILI9341(10, 9, 8);
void setup() { tft.begin(); tft.setRotation(1); ts.begin(); ts.setRotation(1); tft.fillScreen(ILI9341_BLACK); }
void loop() {
  if (ts.touched()) {
    TS_Point p = ts.getPoint();
    tft.fillCircle(map(p.x, 200, 3700, 0, 320), map(p.y, 240, 3800, 0, 240), 3, ILI9341_YELLOW);
  }
}`).run(1);
    t.hold('d', { finger: [0.5, 0.25] }).run(0.1);
    expect([dot(t, 120, 80), dot(t, 120, 90), t.notes]).toEqual([YELLOW, BLACK, []]);
  });

  it('pulls T_IRQ low under a finger', () => {
    const t = ili9341('pinMode(27, INPUT); Serial.print(digitalRead(27));', 'static int last = 1; int now = digitalRead(27); if (now != last) Serial.print(now); last = now; delay(5);').run(0.9);
    t.hold('d', { finger: [0.5, 0.5] }).run(0.2);
    expect(t.text).toBe('10');
  });

  it('says that T_IRQ is open', () => {
    const t = ili9341('ts.begin();', ask, touchWires.filter((w) => !w.endsWith(':T_IRQ'))).run(0.9);
    t.hold('d', { finger: [0.5, 0.5] }).run(0.2);
    expect([t.text, t.notes[0]]).toEqual(['', expect.stringContaining('T_IRQ of the display is not connected to it')]);
  });
});

describe('TFT_eSPI', () => {
  it('finds the pins and says what belongs into User_Setup.h', () => {
    const t = espi('tft.setRotation(1); tft.fillScreen(TFT_RED); tft.drawPixel(0, 0, TFT_GREEN);').run(0.7);
    expect(corners(t)).toEqual([RED, GREEN, RED, RED]);
    expect(t.notes).toHaveLength(1);
    expect(t.notes[0]!.split('\n').slice(1)).toEqual(['#define ILI9341_DRIVER', '#define TFT_MISO 19', '#define TFT_MOSI 23', '#define TFT_SCLK 18', '#define TFT_CS 5', '#define TFT_DC 2', '#define TFT_RST 4', '#define TOUCH_CS 15']);
  });

  it('knows the square display too', () => {
    const show = (r: number) => corners(espi(`tft.setRotation(${r}); tft.fillScreen(TFT_BLUE); tft.drawPixel(0, 0, TFT_RED); tft.drawPixel(239, 0, TFT_GREEN);`, { wires: wires89, part: 'generic/st7789-ips-13' }).run(0.7));
    expect([0, 1, 2, 3].map(show)).toEqual([[RED, GREEN, BLUE, BLUE], [BLUE, RED, BLUE, GREEN], [BLUE, BLUE, GREEN, RED], [GREEN, BLUE, RED, BLUE]]);
  });

  it('writes with its numbered fonts', () => {
    const t = espi('tft.setTextColor(TFT_YELLOW, TFT_BLACK); tft.setTextDatum(MC_DATUM); Serial.print(tft.drawString("12:5", 120, 160, 7)); Serial.print(" "); Serial.print(tft.fontHeight(4)); tft.drawNumber(8, 4, 4); tft.setCursor(0, 40, 2); tft.println("Hi"); tft.drawFloat(2.5, 1, 100, 40, 4);').run(0.8);
    // Three digits with 32 columns and a colon with 12, in the middle of the glass.
    expect(t.text).toBe('108 26');
    const lit = (x: number, y: number, w: number, h: number) => signs(t, w, h, x, y).join('').includes('#');
    expect([lit(66, 136, 108, 48), lit(0, 130, 66, 60), lit(174, 130, 60, 60)]).toEqual([true, false, false]);
    // The H of font 2: ten lines high and six columns wide.
    expect(signs(t, 8, 12, 0, 42)).toEqual(['........', ...Array<string>(4).fill('.#....#.'), '.######.', ...Array<string>(5).fill('.#....#.'), '........']);
  });

  it('draws into a sprite first', () => {
    const t = espi('spr.createSprite(40, 20); spr.fillSprite(TFT_BLACK); spr.fillCircle(10, 10, 8, TFT_RED); spr.pushSprite(5, 5); tft.fillRect(50, 0, 40, 20, TFT_BLUE); spr.pushSprite(50, 0, TFT_BLACK); Serial.print(big.createSprite(240, 320) != nullptr);', { top: 'TFT_eSprite spr = TFT_eSprite(&tft);\nTFT_eSprite big = TFT_eSprite(&tft);' }).run(0.7);
    expect([dot(t, 15, 15), dot(t, 5, 5), dot(t, 60, 10), dot(t, 50, 0)]).toEqual([RED, BLACK, RED, BLUE]);
    expect([t.text, t.notes[1]]).toEqual(['0', expect.stringContaining('There is no room for this sprite: 240 x 320 dots need 153600 bytes')]);
  });

  it('says only once that a sprite is too large', () => {
    const t = espi('big.createSprite(240, 320); big.fillSprite(TFT_RED); big.pushSprite(0, 0);', { top: 'TFT_eSprite big = TFT_eSprite(&tft);' }).run(0.7);
    expect(t.notes.slice(1)).toEqual([expect.stringContaining('There is no room for this sprite')]);
  });

  it('reads the touch layer', () => {
    const loop = 'uint16_t x = 0, y = 0; if (tft.getTouch(&x, &y)) { Serial.print(x); Serial.print(","); Serial.print(y); while (true); }';
    const touch = (setup: string) => {
      const t = espi(`tft.setRotation(1); ${setup}`, { loop }).run(0.7);
      t.hold('d', { finger: [0.1, 0.2] }).run(0.1);
      return t;
    };
    const line = /uint16_t calData.*setTouch\(calData\);/.exec(touch('').notes[1]!)![0];
    // Turned to the side, the place is a fifth of 320 from the left and a tenth of 240 from the bottom.
    const t = touch(line);
    expect([t.text, t.notes.length]).toEqual(['64,216', 1]);
  });

  it('says what is missing', () => {
    expect(espi('', { wires: [] }).run(0.7).notes).toEqual([expect.stringContaining('found no display that is connected and has power')]);
    expect(espi('', { wires: wires41.filter((w) => !w.endsWith(':DC')) }).run(0.7).notes).toEqual([expect.stringContaining('not connected to pins of the board: DC.')]);
    expect(() => espi('', { board: UNO, wires: [] })).toThrow('Write "Adafruit_ILI9341.h" instead');
  });
});

describe('electronic paper with SSD1681', () => {
  it('needs two seconds for a picture', () => {
    const t = paper(`${PAGE} Serial.print(millis()); display.hibernate();`).run(1);
    expect(t.text).toBe('');
    t.run(2);
    expect(Number(t.text)).toBeGreaterThan(2000);
    expect(Number(t.text)).toBeLessThan(2300);
    expect(t.dots('d', 0, 0, 16, 9)).toEqual(HI);
    expect(t.notes).toEqual([]);
  });

  it('changes a small part in a third of a second', () => {
    const t = paper(`${PAGE} unsigned long a = millis(); display.setPartialWindow(16, 32, 40, 16); display.firstPage(); do { display.fillScreen(GxEPD_BLACK); display.setTextColor(GxEPD_WHITE); display.setCursor(18, 33); display.print("Hi"); } while (display.nextPage()); Serial.print(millis() - a);`).run(3);
    expect(Number(t.text)).toBeGreaterThan(300);
    expect(Number(t.text)).toBeLessThan(330);
    // The rest of the paper keeps its picture.
    expect(t.dots('d', 0, 0, 16, 9)).toEqual(HI);
    expect(t.dots('d', 16, 32, 16, 9)).toEqual(HI.map((l) => l.replace(/./g, (c) => (c === '#' ? '.' : '#'))));
    expect([t.dots('d', 14, 40, 4, 1), t.dots('d', 54, 47, 4, 2)]).toEqual([['..##'], ['##..', '....']]);
  });

  it('wakes from its sleep with the next picture', () => {
    const t = paper(`${PAGE} display.hibernate(); delay(1000); display.fillRect(100, 100, 10, 10, GxEPD_BLACK); display.display(true);`).run(5);
    expect(t.dots('d', 99, 99, 4, 3)).toEqual(['....', '.###', '.###']);
  });

  it('turns with setRotation', () => {
    const show = (r: number) => {
      const lines = paper(`display.init(); display.setRotation(${r}); display.fillScreen(GxEPD_WHITE); display.fillRect(0, 0, 16, 4, GxEPD_BLACK); display.display();`).run(2.6).dots('d');
      const ys = lines.flatMap((l, y) => (l.includes('#') ? [y] : []));
      return [lines[ys[0]!]!.indexOf('#'), ys[0], lines[ys[0]!]!.lastIndexOf('#'), ys.at(-1)];
    };
    // The strip of the panel is at the left side of the module, so 3 is the upright one here.
    expect([0, 1, 2, 3].map(show)).toEqual([[196, 0, 199, 15], [184, 196, 199, 199], [0, 184, 3, 199], [0, 0, 15, 3]]);
  });

  it('works on an ESP32', () => {
    const t = new Trial({ u: ESP, d: 'waveshare/epaper-154-module' }, ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO5 d:CS', 'u:GPIO17 d:DC', 'u:GPIO16 d:RST', 'u:GPIO4 d:BUSY', 'u:GPIO23 d:DIN', 'u:GPIO18 d:CLK'], `
#include <GxEPD2_BW.h>
GxEPD2_BW<GxEPD2_154_D67, GxEPD2_154_D67::HEIGHT> display(GxEPD2_154_D67(/*CS=5*/ SS, /*DC=*/ 17, /*RST=*/ 16, /*BUSY=*/ 4));
const char HelloWorld[] = "Hello World!";
void setup() {
  display.init(115200, true, 2, false);
  display.setRotation(3);
  display.setTextColor(GxEPD_BLACK);
  int16_t tbx, tby; uint16_t tbw, tbh;
  display.getTextBounds(HelloWorld, 0, 0, &tbx, &tby, &tbw, &tbh);
  uint16_t x = ((display.width() - tbw) / 2) - tbx;
  uint16_t y = ((display.height() - tbh) / 2) - tby;
  display.setFullWindow();
  display.firstPage();
  do { display.fillScreen(GxEPD_WHITE); display.setCursor(x, y); display.print(HelloWorld); } while (display.nextPage());
  display.hibernate();
}
void loop() {}`).run(2.6);
    const lines = t.dots('d').map((l, y) => [y, l] as const).filter(([, l]) => l.includes('#'));
    expect([lines[0]![0], lines.at(-1)![0], lines[0]![1].indexOf('#'), t.notes]).toEqual([96, 102, 64, []]);
  });

  it('tells on BUSY how long it takes', () => {
    const t = paper('pinMode(7, INPUT); display.init(); display.fillScreen(GxEPD_BLACK); unsigned long s = millis(); display.display(true); Serial.print(digitalRead(7)); Serial.print(" "); while (digitalRead(7)); Serial.println(millis() - s);').run(3);
    expect(t.text).toMatch(/^[01] \d+$/);
  });

  it('keeps its picture without power', () => {
    const wires = [...paperWires.filter((w) => !w.startsWith('u:5V')), 'u:5V s:3', 's:2 d:VCC'];
    const t = new Trial({ u: UNO, d: 'waveshare/epaper-154-module', s: 'generic/slide-switch' }, wires, `
#include <GxEPD2_BW.h>
GxEPD2_BW<GxEPD2_154_D67, GxEPD2_154_D67::HEIGHT> display(GxEPD2_154_D67(10, 9, 8, 7));
void setup() { ${PAGE} }
void loop() {}`).hold('s', { closed: [0] }).run(3);
    const seen = t.dots('d').join();
    expect(new Set(seen).size).toBe(3);
    t.hold('s', { closed: [] }).run(0.5);
    expect(t.rig.wiring.device('d')).toBeUndefined();
    expect(t.dots('d').join() === seen).toBe(true);
  });

  it('says what is wrong', () => {
    expect(paper('display.init(); display.print("x"); display.display();').run(2.6).notes).toEqual([expect.stringContaining('display.setTextColor(GxEPD_BLACK); before you print')]);
    expect(paper('display.display();').run(0.1).notes).toEqual([expect.stringContaining('display.init(); is missing')]);
    expect(paper(PAGE, { wires: paperWires.filter((w) => !w.endsWith(':BUSY')) }).run(0.3).notes).toEqual([expect.stringContaining('its BUSY is not connected to pin D7')]);
  });
});
