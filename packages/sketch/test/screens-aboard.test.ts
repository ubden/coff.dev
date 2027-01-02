import { describe, expect, it } from 'vitest';
import { load as item } from '../../project/test/desk.ts';
import { Trial } from './show.ts';

/** The picture on a board, with a letter for each of its dots: white, red, green, blue, or dark. */
const seen = (t: Trial) => {
  const p = t.rig.wiring.picture('u');
  if (!p) return undefined;
  const at = (x: number, y: number): string => {
    const [r, g, b, a] = p.pixels.slice((y * p.width + x) * 4) as unknown as [number, number, number, number];
    if (a < 60 || r + g + b < 90) return '.';
    return r > 200 && g > 200 && b > 200 ? 'w' : r > 200 && b < 90 ? 'r' : g > 200 && r < 90 ? 'g' : b > 200 && r < 90 ? 'b' : '?';
  };
  return { size: [p.width, p.height], at, corners: [at(1, 1), at(p.width - 2, 1), at(1, p.height - 2), at(p.width - 2, p.height - 2)].join('') };
};

describe('the small display on a board', () => {
  const oled = (begin: string, tall = 64, wire = 'Wire.begin(17, 18);') => `
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
Adafruit_SSD1306 display(128, ${tall}, &Wire, ${begin.includes('RST') ? 'RST_OLED' : '-1'});
void setup() {
  ${begin}
  ${wire}
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  display.clearDisplay();
  display.fillRect(0, 0, 20, 10, SSD1306_WHITE);
  display.display();
}
void loop() {}`;

  it('shows what a program draws once its power is on', () => {
    const t = new Trial({ u: 'heltec/wifi-lora-32-v3' }, [], oled('pinMode(Vext, OUTPUT); digitalWrite(Vext, LOW); delay(50); // RST')).run(0.3);
    expect([t.notes, seen(t)?.size, seen(t)?.corners]).toEqual([[], [128, 64], 'w...']);
  });

  it('says what is missing when its power is off', () => {
    const t = new Trial({ u: 'heltec/wifi-lora-32-v3' }, [], oled('')).run(0.3);
    expect(seen(t)).toBeUndefined();
    expect(t.notes).toEqual([expect.stringMatching(/its power is off.*while pin GPIO36 is LOW.*set it LOW/)]);
  });

  it('says on which pins it is', () => {
    const t = new Trial({ u: 'heltec/wifi-lora-32-v3' }, [], oled('pinMode(Vext, OUTPUT); digitalWrite(Vext, LOW); delay(50);', 64, 'Wire.begin(41, 42);')).run(0.3);
    expect(t.notes).toEqual([expect.stringMatching(/is connected to GPIO17 and GPIO18, but the program uses GPIO41 for SDA and GPIO42 for SCL/)]);
  });

  it('can be as small as a fingernail', () => {
    const say = (name: string, box: string) => new Trial({ u: 'generic/esp32-c3-oled-042' }, [], `#include <Wire.h>
#include <U8g2lib.h>
U8G2_SSD1306_${name}_F_HW_I2C u8g2(U8G2_R0, U8X8_PIN_NONE, 6, 5);
void setup() { u8g2.begin(); u8g2.clearBuffer(); u8g2.drawBox(${box}, 9, 5); u8g2.sendBuffer(); }
void loop() {}`).run(0.7);
    for (const t of [say('72X40_ER', '0, 0'), say('128X64_NONAME', '28, 24')]) expect([t.notes, seen(t)?.size, seen(t)?.corners, seen(t)?.at(8, 4), seen(t)?.at(9, 4)]).toEqual([[], [72, 40], 'w...', 'w', '.']);
    const t = new Trial({ u: 'generic/esp32-c3-oled-042' }, [], oled('').replace('display(128, 64', 'display(72, 40').replace('17, 18', '5, 6')).run(0.3);
    expect(t.notes).toEqual([expect.stringContaining('U8G2_SSD1306_72X40_ER_F_HW_I2C')]);
  });

  it('works from MicroPython', () => {
    const t = new Trial({ u: 'generic/esp32-c3-oled-042' }, [], `from machine import Pin, I2C
from ssd1306 import SSD1306_I2C
screen = SSD1306_I2C(72, 40, I2C(0, sda=Pin(5), scl=Pin(6)))
screen.fill_rect(0, 0, 9, 5, 1)
screen.show()
`, 'python').run(1);
    expect([t.notes, seen(t)?.corners, seen(t)?.at(8, 4), seen(t)?.at(9, 5)]).toEqual([[], 'w...', 'w', '.']);
  });

  it('asks for the pins of a second SPI that has none on this board', () => {
    const t = new Trial({ u: 'adafruit/kb2040' }, [], '#include <SPI.h>\nvoid setup() { SPI1.begin(); }\nvoid loop() {}').run(0.1);
    expect(t.notes).toEqual([expect.stringContaining('SPI1.setSCK(10)')]);
  });

  it('can be on the second SPI', () => {
    const t = new Trial({ u: 'adafruit/macropad-rp2040' }, [], `#include <SPI.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SH110X.h>
Adafruit_SH1106G display = Adafruit_SH1106G(128, 64, &SPI1, OLED_DC, OLED_RST, OLED_CS);
void setup() { display.begin(0, true); display.clearDisplay(); display.fillRect(0, 0, 20, 10, SH110X_WHITE); display.display(); }
void loop() {}`).run(0.5);
    expect([t.notes, seen(t)?.corners]).toEqual([[], 'w...']);
  });
});

describe('which way up the picture is', () => {
  const oled = (wire: string, tall = 64, before = '') => `#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
Adafruit_SSD1306 d(128, ${tall}, &Wire, -1);
void setup() { ${before} Wire.begin(${wire}); d.begin(SSD1306_SWITCHCAPVCC, 0x3C); d.clearDisplay(); d.fillRect(0, 0, 20, 10, 1); d.display(); }
void loop() {}`;
  const espi = (turn: number, before = '') => `#include <TFT_eSPI.h>
TFT_eSPI d = TFT_eSPI();
void setup() { ${before} d.init(); d.setRotation(${turn}); d.fillScreen(TFT_BLUE); d.fillRect(0, 0, 20, 10, TFT_RED); }
void loop() {}`;
  const feather = `#include <Adafruit_GFX.h>
#include <Adafruit_ST7789.h>
#include <SPI.h>
Adafruit_ST7789 d = Adafruit_ST7789(TFT_CS, TFT_DC, TFT_RST);
void setup() { pinMode(TFT_BACKLITE, OUTPUT); digitalWrite(TFT_BACKLITE, HIGH); pinMode(TFT_I2C_POWER, OUTPUT); digitalWrite(TFT_I2C_POWER, HIGH); delay(10); d.init(135, 240); d.setRotation(3); d.fillScreen(ST77XX_BLUE); d.fillRect(0, 0, 20, 10, ST77XX_RED); }
void loop() {}`;
  const small = `#include <Wire.h>
#include <U8g2lib.h>
U8G2_SSD1306_72X40_ER_F_HW_I2C d(U8G2_R0, U8X8_PIN_NONE, 6, 5);
void setup() { d.begin(); d.clearBuffer(); d.drawBox(0, 0, 20, 10); d.sendBuffer(); }
void loop() {}`;
  const pad = `#include <SPI.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SH110X.h>
Adafruit_SH1106G d = Adafruit_SH1106G(128, 64, &SPI1, OLED_DC, OLED_RST, OLED_CS);
void setup() { d.begin(0, true); d.clearDisplay(); d.fillRect(0, 0, 20, 10, SH110X_WHITE); d.display(); }
void loop() {}`;
  const ips = `#include <SPI.h>
#include <Adafruit_GFX.h>
#include <Adafruit_ST7735.h>
Adafruit_ST7735 d = Adafruit_ST7735(&SPI1, 9, 8, 12);
void setup() { pinMode(25, OUTPUT); digitalWrite(25, HIGH); SPI1.setSCK(10); SPI1.setTX(11); d.initR(INITR_MINI160x80_PLUGIN); d.setRotation(1); d.fillScreen(ST77XX_BLUE); d.fillRect(0, 0, 20, 10, ST77XX_RED); }
void loop() {}`;
  const gfx = (light: number, bus: string, chip: string) => `#include <Arduino_GFX_Library.h>
Arduino_DataBus *bus = new ${bus};
Arduino_GFX *gfx = new ${chip};
void setup() { pinMode(${light}, OUTPUT); digitalWrite(${light}, HIGH); gfx->begin(); gfx->fillScreen(RGB565_BLUE); gfx->fillRect(0, 0, 20, 10, RGB565_RED); }
void loop() {}`;
  const m5 = (turn: number, head = '#include <M5Unified.h>', what = 'M5') => `${head}
void setup() { ${what}.begin(); ${what}.Display.setRotation(${turn}); ${what}.Display.fillScreen(BLUE); ${what}.Display.fillRect(0, 0, 20, 10, RED); }
void loop() { ${what}.update(); }`;
  const lovyan = (turn: number, lcd = '#define LGFX_AUTODETECT\n#include <LovyanGFX.hpp>\n#include <LGFX_AUTODETECT.hpp>') => `${lcd}
LGFX lcd;
void setup() { lcd.init(); lcd.setRotation(${turn}); lcd.fillScreen(TFT_BLUE); lcd.fillRect(0, 0, 20, 10, TFT_RED); }
void loop() {}`;
  const parallel = `#include <LovyanGFX.hpp>
class LGFX : public lgfx::LGFX_Device {
  lgfx::Panel_ST7789 panel;
  lgfx::Bus_Parallel8 bus;
  lgfx::Light_PWM light;
public:
  LGFX() {
    { auto cfg = bus.config(); cfg.freq_write = 20000000; cfg.pin_wr = 8; cfg.pin_rd = 9; cfg.pin_rs = 7; cfg.pin_d0 = 39; cfg.pin_d1 = 40; cfg.pin_d2 = 41; cfg.pin_d3 = 42; cfg.pin_d4 = 45; cfg.pin_d5 = 46; cfg.pin_d6 = 47; cfg.pin_d7 = 48; bus.config(cfg); panel.setBus(&bus); }
    { auto cfg = panel.config(); cfg.pin_cs = 6; cfg.pin_rst = 5; cfg.panel_width = 170; cfg.panel_height = 320; cfg.offset_x = 35; cfg.invert = true; panel.config(cfg); }
    { auto cfg = light.config(); cfg.pin_bl = 38; light.config(cfg); panel.setLight(&light); }
    setPanel(&panel);
  }
};`;
  const SIDES = ['top', 'right', 'bottom', 'left'];

  // Where the USB socket is for somebody who reads the picture, as on photos of the boards with these programs.
  it.each([
    ['heltec/wifi-lora-32-v3', oled('17, 18', 64, 'pinMode(36, OUTPUT); digitalWrite(36, LOW);'), 'left'],
    ['generic/esp32-c3-oled-042', small, 'top'],
    ['wemos/s2-pico', oled('8, 9', 32), 'left'],
    ['adafruit/macropad-rp2040', pad, 'top'],
    ['adafruit/feather-esp32-s3-tft', feather, 'left'],
    ['adafruit/feather-esp32-s3-reverse-tft', feather, 'left'],
    ['lilygo/t-display', espi(1), 'right'],
    ['m5stack/stickc-plus2', espi(1, 'pinMode(4, OUTPUT); digitalWrite(4, HIGH);'), 'right'],
    ['waveshare/esp32-c6-lcd-147', espi(0), 'bottom'],
    ['waveshare/esp32-s3-lcd-147', espi(0), 'bottom'],
    ['generic/esp32-2432s028r', espi(1), 'right'],
    ['waveshare/rp2040-lcd-0-96', ips, 'right'],
    ['waveshare/rp2040-lcd-0-96', espi(1), 'right'],
    ['waveshare/rp2040-lcd-0-96', gfx(25, 'Arduino_RPiPicoSPI(8, 9, 10, 11, GFX_NOT_DEFINED)', 'Arduino_ST7735(bus, 12, 1, true, 80, 160, 26, 1, 26, 1)'), 'right'],
    ['m5stack/core-basic', espi(1), 'left'],
    ['m5stack/core-basic', gfx(32, 'Arduino_ESP32SPI(27, 14, 18, 23)', 'Arduino_ILI9342(bus, 33, 2, true)'), 'left'],
    ['m5stack/atoms3', gfx(16, 'Arduino_ESP32SPI(33, 15, 17, 21)', 'Arduino_GC9107(bus, 34, 2, true)'), 'bottom'],
    ['lilygo/t-display-s3', espi(0), 'bottom'],
    ['lilygo/t-display-s3', espi(1, 'pinMode(15, OUTPUT); digitalWrite(15, HIGH);'), 'right'],
    ['lilygo/t-display-s3', gfx(38, 'Arduino_ESP32LCD8(7, 6, 8, 9, 39, 40, 41, 42, 45, 46, 47, 48)', 'Arduino_ST7789(bus, 5, 1, true, 170, 320, 35, 0, 35, 0)'), 'right'],
    ['lilygo/t-display-s3', lovyan(1, parallel), 'right'],
    ['lilygo/t-display', lovyan(1), 'right'],
    ['adafruit/feather-esp32-s3-tft', lovyan(0), 'left'],
    ['generic/esp32-2432s028r', lovyan(1), 'right'],
    ['m5stack/core-basic', m5(1), 'left'],
    ['m5stack/core-basic', lovyan(1), 'left'],
    ['m5stack/core-basic', m5(1, '#include <M5Stack.h>').replaceAll('Display', 'Lcd'), 'left'],
    ['m5stack/stickc-plus2', m5(1), 'right'],
    ['m5stack/stickc-plus2', m5(3, '#include <M5StickCPlus2.h>', 'StickCP2'), 'left'],
    ['m5stack/atoms3', m5(0), 'bottom'],
    ['m5stack/atoms3', m5(1, '#include <M5AtomS3.h>', 'AtomS3'), 'right'],
  ])('%s', (board, source, usb) => {
    const shape = (id: string) => item(board).drawing.find((s) => 'id' in s && s.id === id)!;
    const [[x, y], [w, h]] = [shape('usb').at, item(board).size];
    const far = [-y / h, x / w - 1, y / h - 1, -x / w];
    // The side of the glass on which the socket is, and a quarter of a turn for each side up to the one that it has for the reader.
    const on = far.indexOf(Math.max(...far)) - (shape('screen').rot ?? 0) / 90;
    const quarters = (on - SIDES.indexOf(usb) + 8) % 4;
    const t = new Trial({ u: board }, [], source).run(1.5);
    const corners = seen(t)?.corners ?? '';
    expect(t.notes.filter((n) => !n.includes('User_Setup.h'))).toEqual([]);
    const marked = ['0', '1', '3', '2'].map((i) => corners[Number(i)]).findIndex((c) => c === 'r' || c === 'w');
    expect([marked, corners.length]).toEqual([quarters, 4]);
  });

  it.each([['lilygo/t-display', 'Setup25_TTGO_T_Display.h'], ['lilygo/t-display-s3', 'Setup206_LilyGo_T_Display_S3.h'], ['waveshare/rp2040-lcd-0-96', 'Setup108_RP2040_ST7735.h']])('%s has a file of its own in TFT_eSPI', (board, file) => {
    const t = new Trial({ u: board }, [], '#include <TFT_eSPI.h>\nTFT_eSPI tft;\nvoid setup() { tft.init(); tft.fillScreen(TFT_RED); }\nvoid loop() {}').run(1);
    expect(t.notes).toHaveLength(1);
    expect(t.notes[0]).toContain(`#include <User_Setups/${file}>`);
  });
});
