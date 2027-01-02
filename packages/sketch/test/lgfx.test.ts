import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const CORE = 'm5stack/core-basic';
const on = (board: string, setup: string, before = '', loop = '') => new Trial({ u: board }, [], `#include <M5GFX.h>\nM5GFX lcd;\n${before}\nvoid setup() { Serial.begin(115200); lcd.begin(); ${setup} }\nvoid loop() { ${loop} }`);
/** The color of a dot, as red, green and blue from 0 to 255. */
const dot = (t: Trial, x: number, y: number): number[] => {
  const p = t.screen('u')!;
  return [...p.pixels.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 3)];
};
/** How many dots of a box are not black. */
const lit = (t: Trial, x: number, y: number, w: number, h: number): number => {
  const p = t.screen('u')!;
  let n = 0;
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (p.pixels[(j * p.width + i) * 4]! + p.pixels[(j * p.width + i) * 4 + 1]! + p.pixels[(j * p.width + i) * 4 + 2]! > 90) n++;
  return n;
};
const near = (got: number[], want: number[]): boolean => got.every((c, i) => Math.abs(c - want[i]!) <= 10);

describe('M5GFX and LovyanGFX', () => {
  it('draws shapes in the color of each type of number', () => {
    const t = on(CORE, `
      lcd.fillRect(0, 0, 10, 10, 0xFF0000u);
      lcd.fillRect(10, 0, 10, 10, (uint16_t)0x07E0);
      lcd.fillRect(20, 0, 10, 10, lcd.color565(0, 0, 255));
      lcd.fillRect(30, 0, 10, 10, TFT_YELLOW);
      lcd.fillRect(40, 0, 10, 10, (uint8_t)0xE0);
      lcd.setColor(255, 0, 255); lcd.fillRect(50, 0, 10, 10);
      lcd.fillCircle(100, 100, 20, TFT_WHITE); lcd.drawRect(200, 100, 30, 20, TFT_WHITE); lcd.fillTriangle(0, 200, 20, 200, 0, 220, TFT_WHITE);`).run(0.5);
    expect(t.notes).toEqual([]);
    const want = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [255, 0, 0], [255, 0, 255]];
    want.forEach((c, i) => expect([i, dot(t, i * 10 + 5, 5), near(dot(t, i * 10 + 5, 5), c)]).toEqual([i, expect.anything(), true]));
    // A circle with a radius of 20 covers about 1257 dots, and the frame is empty inside.
    expect(lit(t, 79, 79, 43, 43)).toBeGreaterThan(1230);
    expect(lit(t, 79, 79, 43, 43)).toBeLessThan(1330);
    expect([lit(t, 200, 100, 30, 20), lit(t, 201, 101, 28, 18), lit(t, 18, 218, 5, 5)]).toEqual([96, 0, 0]);
  });

  it('writes with its own letters, those with a number and the free ones, and says how large they are', () => {
    const t = on(CORE, `
      lcd.setTextSize(2); lcd.print("AB"); Serial.printf("%d %d %d\\n", lcd.getCursorX(), lcd.textWidth("AB"), lcd.fontHeight());
      lcd.setTextSize(1); lcd.setFont(&fonts::FreeSansBold12pt7b); Serial.printf("%d\\n", lcd.fontHeight());
      lcd.setTextDatum(middle_center); lcd.drawString("Mid", 160, 120);
      lcd.setFont(&fonts::Font4); lcd.setTextDatum(top_right); lcd.drawNumber(42, 319, 0);
      lcd.setFont(&fonts::Font0); lcd.setCursor(0, 200); lcd.setTextColor(TFT_BLACK, TFT_WHITE); lcd.print("x");`).run(0.5);
    expect(t.notes).toEqual([]);
    expect(t.text).toBe('24 24 16\n22');
    expect(lit(t, 0, 0, 24, 16)).toBeGreaterThan(60);
    // The word stands around the middle of the display.
    expect(lit(t, 130, 100, 60, 40)).toBeGreaterThan(200);
    expect(lit(t, 0, 90, 130, 60)).toBe(0);
    expect(lit(t, 280, 0, 40, 26)).toBeGreaterThan(80);
    expect(lit(t, 0, 200, 6, 8)).toBeGreaterThan(24);
  });

  it('says so when a font is not here', () => {
    const t = on(CORE, 'lcd.setFont(&fonts::Orbitron_Light_24); lcd.print("a");').run(0.3);
    expect(t.notes).toEqual([expect.stringMatching(/The font Orbitron_Light_24 is not here/)]);
  });

  it('draws pictures in the memory and brings them onto the display, also turned and with a color to see through', () => {
    const t = on(CORE, `
      lcd.fillScreen(TFT_NAVY);
      pic.createSprite(20, 10); pic.fillSprite(TFT_RED); pic.fillRect(0, 0, 10, 10, TFT_GREEN);
      pic.pushSprite(0, 0);
      pic.pushSprite(50, 0, TFT_GREEN);
      pic.pushRotated(&lcd, 90);
      Serial.println(pic.width());`, 'M5Canvas pic(&lcd);').run(0.5);
    expect([t.notes, t.text]).toEqual([[], '20']);
    expect([dot(t, 5, 5), dot(t, 15, 5), dot(t, 65, 5)]).toEqual([[0, 255, 0], [255, 0, 0], [255, 0, 0]]);
    expect(near(dot(t, 55, 5), [0, 0, 128])).toBe(true);
    // Turned by a quarter around its middle, the left half is on top. It goes to the middle of the display.
    expect([near(dot(t, 160, 113), [0, 255, 0]), near(dot(t, 160, 127), [255, 0, 0])]).toEqual([true, true]);
  });

  it('says when a picture is too large for the memory', () => {
    const t = on(CORE, 'if (!pic.createSprite(320, 240)) Serial.println("no");', 'M5Canvas pic(&lcd);').run(0.3);
    expect([t.text, t.notes]).toEqual(['no', [expect.stringMatching(/There is no room for this picture: 320 x 240/)]]);
  });

  it('moves what is on the display and reads it back', () => {
    const t = on(CORE, `
      lcd.fillRect(0, 50, 10, 10, TFT_RED); lcd.setScrollRect(0, 0, 320, 100); lcd.scroll(5, -20);
      Serial.println(lcd.readPixel(7, 35), HEX); Serial.println(lcd.readPixel(7, 55), HEX);`).run(0.5);
    expect([t.notes, t.text]).toEqual([[], 'F800\n0']);
  });

  it('turns the picture and makes it brighter or darker', () => {
    const t = on('m5stack/atoms3', 'lcd.setRotation(1); lcd.fillRect(0, 0, 10, 10, TFT_RED); Serial.printf("%d %d %d\\n", lcd.width(), lcd.getRotation(), lcd.getBrightness()); lcd.setBrightness(255);').run(0.5);
    expect([t.notes, t.text]).toEqual([[], '128 1 127']);
    // The upper left corner of the turned picture is the upper right one of the glass.
    expect([lit(t, 118, 0, 10, 10), lit(t, 0, 0, 10, 10)]).toEqual([100, 0]);
  });

  it('asks for the description of a display that it does not know', () => {
    const auto = '#define LGFX_AUTODETECT\n#include <LovyanGFX.hpp>\n#include <LGFX_AUTODETECT.hpp>\nLGFX lcd;\nvoid setup() { lcd.init(); lcd.fillScreen(TFT_RED); }\nvoid loop() {}';
    expect(new Trial({ u: 'lilygo/t-display-s3' }, [], auto).run(0.2).notes).toEqual([expect.stringMatching(/with Panel_ST7789 and Bus_Parallel8 in it/)]);
    expect(new Trial({ u: 'waveshare/esp32-s3-lcd-147' }, [], auto).run(0.2).notes).toEqual([expect.stringMatching(/write a class LGFX that is built on lgfx::LGFX_Device/)]);
  });

  it('drives a display of its own over the wires that the program names', () => {
    const source = (dc: number) => `#include <LovyanGFX.hpp>
class LGFX : public lgfx::LGFX_Device {
  lgfx::Panel_ILI9341 panel;
  lgfx::Bus_SPI bus;
public:
  LGFX() {
    auto b = bus.config(); b.spi_host = VSPI_HOST; b.pin_sclk = 18; b.pin_mosi = 23; b.pin_miso = 19; b.pin_dc = ${dc}; bus.config(b); panel.setBus(&bus);
    auto p = panel.config(); p.pin_cs = 15; p.pin_rst = 4; panel.config(p);
    setPanel(&panel);
  }
  void frame() { drawRect(0, 0, width(), height(), TFT_WHITE); }
};
LGFX lcd;
void show(LovyanGFX &g) { g.fillRect(50, 50, 10, 10, TFT_GREEN); }
void setup() { lcd.init(); lcd.setRotation(0); lcd.frame(); show(lcd); }
void loop() {}`;
    const wires = ['u:3V3 d:VCC', 'u:3V3 d:LED', 'u:GND1 d:GND', 'u:GPIO18 d:SCK', 'u:GPIO23 d:MOSI', 'u:GPIO19 d:MISO', 'u:GPIO2 d:DC', 'u:GPIO15 d:CS', 'u:GPIO4 d:RESET'];
    // With this library the first direction of an ILI9341 is the other way up than with TFT_eSPI.
    const t = new Trial({ u: 'espressif/esp32-devkitc-v4', d: 'generic/ili9341-touch-28' }, wires, source(2)).run(0.8);
    const p = t.screen('d')!;
    const at = (x: number, y: number) => [...p.pixels.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 3)];
    expect([t.notes, at(0, 0), at(239, 319), at(184, 264), at(20, 20)]).toEqual([[], [255, 255, 255], [255, 255, 255], [0, 255, 0], [0, 0, 0]]);
    expect(new Trial({ u: 'espressif/esp32-devkitc-v4', d: 'generic/ili9341-touch-28' }, wires, source(21)).run(0.8).notes.length).toBeGreaterThan(0);
  });

  const draw = 'void loop() { int32_t x, y; if (lcd.getTouch(&x, &y)) { Serial.printf("%d %d\\n", x, y); lcd.fillCircle(x, y, 3, TFT_WHITE); } delay(20); }';
  it('draws under the finger, in every direction', () => {
    for (const turn of [0, 1, 2, 3]) {
      const t = new Trial({ u: 'generic/esp32-2432s028r' }, [], `#define LGFX_USE_V1\n#include <LovyanGFX.hpp>\n#include <LGFX_AUTODETECT.hpp>\nLGFX lcd;\nvoid setup() { Serial.begin(115200); lcd.init(); lcd.setRotation(${turn}); }\n${draw}`).run(0.5);
      expect([t.text, t.notes]).toEqual(['', []]);
      t.hold('u', { finger: [0.2, 0.3] }).run(0.1).hold('u', {}).run(0.1);
      const p = t.screen('u')!;
      // The picture is given as it lies on the glass, and so is the finger.
      const x = Math.round(0.2 * p.width);
      const y = Math.round(0.3 * p.height);
      let n = 0;
      for (let j = y - 8; j <= y + 8; j++) for (let i = x - 8; i <= x + 8; i++) if (p.pixels[(j * p.width + i) * 4] === 255) n++;
      expect([turn, n > 25]).toEqual([turn, true]);
      expect([turn, t.notes]).toEqual([turn, []]);
    }
  });

  it('reads the touch chip that the program describes, and says so when there is none', () => {
    const source = (touch: string) => `#include <LovyanGFX.hpp>
class LGFX : public lgfx::LGFX_Device {
  lgfx::Panel_ILI9341 panel; lgfx::Bus_SPI bus; lgfx::Touch_XPT2046 hand; lgfx::Touch_GT911 other;
public:
  LGFX() {
    { auto c = bus.config(); c.pin_sclk = 14; c.pin_mosi = 13; c.pin_miso = 12; c.pin_dc = 2; bus.config(c); panel.setBus(&bus); }
    { auto c = panel.config(); c.pin_cs = 15; c.offset_rotation = 2; panel.config(c); }
    { auto c = hand.config(); c.x_min = 240; c.x_max = 3800; c.y_min = 3700; c.y_max = 200; c.pin_int = 36; c.bus_shared = false; c.pin_sclk = 25; c.pin_mosi = 32; c.pin_miso = 39; c.pin_cs = 33; hand.config(c); }
    ${touch}
    setPanel(&panel);
  }
};
LGFX lcd;
void setup() { Serial.begin(115200); pinMode(21, OUTPUT); digitalWrite(21, HIGH); lcd.init(); }
${draw.replace('int32_t x, y; if (lcd.getTouch(&x, &y))', 'lgfx::touch_point_t p; if (lcd.getTouch(&p))').replaceAll('x, y', 'p.x, p.y')}`;
    const t = new Trial({ u: 'generic/esp32-2432s028r' }, [], source('panel.setTouch(&hand);')).run(0.5).hold('u', { finger: [0.25, 0.5] }).run(0.05);
    expect([t.notes, t.text.split(/\s*\n/)[0]]).toEqual([[], expect.stringMatching(/^1(19|20) (79|80)$/)]);
    expect(new Trial({ u: 'generic/esp32-2432s028r' }, [], source('')).run(0.5).notes).toEqual([expect.stringMatching(/does not describe a touch chip/)]);
    expect(new Trial({ u: 'generic/esp32-2432s028r' }, [], source('panel.setTouch(&other);')).run(0.5).notes).toEqual([expect.stringMatching(/use Touch_XPT2046/)]);
  });
});
