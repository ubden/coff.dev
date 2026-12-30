import { describe, expect, it } from 'vitest';
import { FACES, letterIn } from '../src/libraries/faces.ts';
import { letterOf, READY } from '../src/libraries/gfx-fonts.ts';
import { drawn } from '../src/libraries/strokes.ts';
import { Ref } from '../src/machine.ts';
import { Trial } from './show.ts';

const oled = (head: string, body: string): Trial =>
  new Trial({ u: 'arduino/uno-r3', d: 'generic/ssd1306-128x64-i2c' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:A4 d:SDA', 'u:A5 d:SCL'], `
    #include <Adafruit_GFX.h>
    #include <Adafruit_SSD1306.h>
    ${head}
    Adafruit_SSD1306 display(128, 64, &Wire, -1);
    void setup() { Serial.begin(9600); display.begin(SSD1306_SWITCHCAPVCC, 0x3C); display.clearDisplay(); display.setTextColor(SSD1306_WHITE); ${body} display.display(); }
    void loop() {}`).run(0.5);
const rowsOf = (t: Trial): number[] => t.dots('d').flatMap((row, y) => (row.includes('#') ? [y] : []));

describe('our own letters', () => {
  it('has every sign of a keyboard and those of Turkish', () => {
    for (let c = 33; c < 127; c++) expect(letterIn(FACES['FreeSans']!, String.fromCharCode(c), 24).runs.length, String.fromCharCode(c)).toBeGreaterThan(0);
    for (const c of 'ÇĞİÖŞÜçğıöşüéñ°') expect(drawn(c), c).toBe(true);
    expect(drawn('中')).toBe(false);
  });

  it('is as wide and as high as the real fonts', () => {
    // {width of the step, height} of the letter A and of the digit 0, as the headers of the library have them
    const real = { FreeSans9pt7b: [12, 13, 10, 13], FreeSansBold12pt7b: [17, 18, 13, 17], FreeMono9pt7b: [11, 10, 11, 11], FreeSerif9pt7b: [13, 12, 9, 13] };
    for (const [name, [stepA, tallA, step0, tall0]] of Object.entries(real)) {
      const font = new Ref([READY[name]!()], 0);
      const [a, zero] = [letterOf(font, 65)!, letterOf(font, 48)!];
      expect([a.step, zero.step], name).toEqual([stepA, step0]);
      expect(Math.abs(a.h - tallA!) + Math.abs(zero.h - tall0!), name).toBeLessThanOrEqual(2);
    }
  });

  it('keeps letters apart', () => {
    for (const [name, face] of Object.entries(FACES))
      if (!face.slant)
        for (const c of 'HnaeoO0') {
          const { step, runs } = letterIn(face, c, 24);
          expect(Math.min(...runs.map((r) => r[0])), name + c).toBeGreaterThanOrEqual(0);
          expect(Math.max(...runs.map((r) => r[0] + r[2])), name + c).toBeLessThanOrEqual(step);
        }
  });
});

describe('fonts of Adafruit GFX', () => {
  it('stands on the line of the cursor', () => {
    const t = oled('#include <Fonts/FreeSans9pt7b.h>', 'display.setFont(&FreeSans9pt7b); display.setCursor(0, 20); display.print("HI");');
    const rows = rowsOf(t);
    expect([rows[0], rows.at(-1)]).toEqual([8, 20]);
    expect(t.notes).toEqual([]);
  });

  it('goes to the next line and back to the small letters', () => {
    const t = oled('#include <Fonts/FreeSans9pt7b.h>', `
      display.setFont(&FreeSans9pt7b); display.setCursor(0, 13); display.println("H"); Serial.println(display.getCursorY());
      display.setFont(); Serial.println(display.getCursorY());
      display.setFont(NULL); Serial.println(display.getCursorY());`);
    expect(t.text.split('\n')).toEqual(['35', '29', '29']);
  });

  it('measures a text', () => {
    const t = oled('#include <Fonts/FreeSansBold12pt7b.h>', `
      int16_t x, y; uint16_t w, h;
      display.setFont(&FreeSansBold12pt7b);
      display.getTextBounds("00", 0, 0, &x, &y, &w, &h);
      Serial.print(y); Serial.print(' '); Serial.print(h); Serial.print(' '); Serial.print(w > 20 && w < 27);
      display.setCursor((128 - w) / 2 - x, 40); display.print("00");`);
    const [top, tall, fits] = t.text.split(' ').map(Number);
    expect([top! + tall!, fits]).toEqual([1, 1]);
    const lit = t.dots('d').flatMap((row) => [row.indexOf('#'), 127 - row.lastIndexOf('#')].filter((v) => v >= 0 && v < 128));
    expect(Math.min(...lit)).toBeGreaterThan(45);
  });

  it('takes a font that the program brings', () => {
    const t = oled(`
      const uint8_t BoxBitmaps[] PROGMEM = { 0xF9, 0x9F, 0xE0 };
      const GFXglyph BoxGlyphs[] PROGMEM = { { 0, 4, 4, 5, 0, -3 }, { 2, 3, 1, 4, 0, 0 } };
      const GFXfont Box PROGMEM = { (uint8_t *)BoxBitmaps, (GFXglyph *)BoxGlyphs, 0x41, 0x42, 8 };`, 'display.setFont(&Box); display.setCursor(2, 5); display.print("AB");');
    expect(t.dots('d', 0, 1, 12, 6)).toEqual(['............', '..####......', '..#..#......', '..#..#......', '..####.###..', '............']);
  });

  it('says which header is missing', () => {
    expect(() => oled('', 'display.setFont(&FreeSans9pt7b);')).toThrow('#include <Fonts/FreeSans9pt7b.h>');
  });
});

describe('free fonts of TFT_eSPI', () => {
  it('needs no header and puts a text with its top at the place', () => {
    const t = new Trial({ u: 'espressif/esp32-devkitc-v4', d: 'generic/st7789-ips-13' }, ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO4 d:RES', 'u:GPIO2 d:DC', 'u:GPIO23 d:SDA', 'u:GPIO18 d:SCL', 'u:3V3 d:BLK'], `
      #include <TFT_eSPI.h>
      TFT_eSPI tft;
      void setup() {
        Serial.begin(115200); tft.init(); tft.fillScreen(TFT_BLACK); tft.setTextColor(TFT_WHITE);
        tft.setFreeFont(&FreeSansBold12pt7b); tft.setTextDatum(MC_DATUM); tft.drawString("Merhaba", 120, 120);
        Serial.println(tft.fontHeight()); tft.setTextFont(1); Serial.println(tft.fontHeight());
      }
      void loop() {}`).run(1);
    expect(t.text.split('\n')).toEqual(['29', '8']);
    const p = t.screen('d')!;
    const lit = Array.from({ length: p.width * p.height }, (_, i) => i).filter((i) => p.pixels[i * 4]! > 200 && p.pixels[i * 4 + 3]! > 200);
    const [xs, ys] = [lit.map((i) => i % p.width), lit.map((i) => Math.floor(i / p.width))];
    expect(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - 120)).toBeLessThan(3);
    expect(Math.min(...ys)).toBeGreaterThan(100);
    expect(Math.max(...ys)).toBeLessThan(135);
  });
});
