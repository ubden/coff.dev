import { describe, expect, it } from 'vitest';
import { load, made } from '../../project/test/desk.ts';
import { Trial } from './show.ts';

const E = 'espressif/esp32-devkitc-v4';
const [RED, GREEN, BLUE] = ['ff0000', '00ff00', '0000ff'];
const SMALL = 'generic/st7735-ips-096';
const WIRES = ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO18 d:SCL', 'u:GPIO23 d:SDA', 'u:GPIO5 d:CS', 'u:GPIO2 d:DC', 'u:GPIO4 d:RES'];
/** The same part with the other glass of this size. */
made.set('test/old-glass', { ...load(SMALL), works: { ...load(SMALL).works!, glass: undefined } as never });

const dot = (t: Trial, x: number, y: number, uid = 'd') => {
  const p = t.rig.wiring.picture(uid)!;
  const at = (y * p.width + x) * 4;
  return p.pixels[at + 3] === 0 ? '-' : [...p.pixels.slice(at, at + 3)].map((v) => v.toString(16).padStart(2, '0')).join('');
};
/** A green frame at the very edge, blue inside, seen from all four sides. */
const framed = (t: Trial, uid = 'd') => {
  const { width: w, height: h } = t.rig.wiring.picture(uid)!;
  return [dot(t, 0, 9, uid), dot(t, w - 1, 9, uid), dot(t, 9, 0, uid), dot(t, 9, h - 1, uid), dot(t, 1, 9, uid)];
};
const FRAME = [GREEN, GREEN, GREEN, GREEN, BLUE];

describe('the two kinds of glass with 80 x 160 dots', () => {
  const ada = (part: string, option: string, more = '') => new Trial({ u: E, d: part }, WIRES, `
#include <Adafruit_GFX.h>
#include <Adafruit_ST7735.h>
Adafruit_ST7735 tft(5, 2, 4);
void setup() { tft.initR(${option}); tft.fillScreen(ST77XX_BLUE); tft.drawRect(0, 0, tft.width(), tft.height(), ST77XX_GREEN); ${more} }
void loop() {}`).run(1.5);

  it.each([[SMALL, 'INITR_MINI160x80_PLUGIN', 'INITR_MINI160x80'], ['test/old-glass', 'INITR_MINI160x80', 'INITR_MINI160x80_PLUGIN']])('%s', (part, right, other) => {
    expect([framed(ada(part, right)), ada(part, right).notes]).toEqual([FRAME, []]);
    // The other option: the colors are wrong, as they would be on the table, and there is a hint.
    const wrong = ada(part, other);
    expect(framed(wrong)).not.toEqual(FRAME);
    expect(wrong.notes).toEqual([expect.stringContaining(`Write initR(${right})`)]);
  });

  it('can be turned over and back', () => {
    expect(framed(ada(SMALL, 'INITR_MINI160x80_PLUGIN', 'tft.invertDisplay(true);'))).toEqual(['ff00ff', 'ff00ff', 'ff00ff', 'ff00ff', 'ffff00']);
    expect(framed(ada(SMALL, 'INITR_MINI160x80_PLUGIN', 'tft.invertDisplay(true); tft.invertDisplay(false);'))).toEqual(FRAME);
  });

  it('has its own line for User_Setup.h', () => {
    const t = (part: string) => new Trial({ u: E, d: part }, WIRES, '#include <TFT_eSPI.h>\nTFT_eSPI tft;\nvoid setup() { tft.init(); tft.fillScreen(TFT_RED); }\nvoid loop() {}').run(1);
    expect([dot(t(SMALL), 0, 0), t(SMALL).notes.join()]).toEqual([RED, expect.stringContaining('#define ST7735_GREENTAB160x80')]);
    expect([dot(t('test/old-glass'), 0, 0), t('test/old-glass').notes.join()]).toEqual([RED, expect.stringContaining('#define ST7735_REDTAB160x80')]);
  });

  it('tells Arduino_GFX that the glass is of the IPS kind', () => {
    const t = (ips: boolean) => new Trial({ u: E, d: SMALL }, WIRES, `#include <Arduino_GFX_Library.h>
Arduino_DataBus *bus = new Arduino_ESP32SPI(2, 5, 18, 23);
Arduino_GFX *gfx = new Arduino_ST7735(bus, 4, 0, ${ips}, 80, 160, 26, 1, 26, 1);
void setup() { gfx->begin(); gfx->fillScreen(RGB565_BLUE); gfx->drawRect(0, 0, 80, 160, RGB565_LIME); }
void loop() {}`).run(1.5);
    expect([framed(t(true)), t(true).notes]).toEqual([FRAME, []]);
    expect(t(false).notes).toEqual([expect.stringContaining('IPS')]);
  });

  // The way of most drivers for MicroPython: a picture in the memory and a window that begins at 1, 26.
  it('shows the picture of a driver in MicroPython', () => {
    const t = new Trial({ u: 'waveshare/rp2040-lcd-0-96' }, [], `from machine import Pin, SPI, PWM
import framebuf, time
class Glass(framebuf.FrameBuffer):
    def __init__(self):
        self.cs, self.dc, self.rst = Pin(9, Pin.OUT), Pin(8, Pin.OUT), Pin(12, Pin.OUT)
        self.spi = SPI(1, 10000000, sck=Pin(10), mosi=Pin(11), miso=None)
        self.data = bytearray(160 * 80 * 2)
        super().__init__(self.data, 160, 80, framebuf.RGB565)
        for level in (1, 0, 1):
            self.rst(level)
            time.sleep_ms(20)
        self.send(0x11)
        time.sleep_ms(120)
        self.send(0x21)
        self.send(0x3A, b'\\x05')
        self.send(0x36, b'\\xA8')
        self.send(0x29)
    def send(self, command, data=None):
        self.cs(0)
        self.dc(0)
        self.spi.write(bytes([command]))
        self.dc(1)
        if data:
            self.spi.write(data)
        self.cs(1)
    def show(self):
        self.send(0x2A, bytes([0, 1, 0, 160]))
        self.send(0x2B, bytes([0, 26, 0, 105]))
        self.send(0x2C, self.data)
def color(r, g, b):
    c = (r & 0xF8) << 8 | (g & 0xFC) << 3 | b >> 3
    return (c & 255) << 8 | c >> 8
light = PWM(Pin(25))
light.freq(1000)
light.duty_u16(65535)
glass = Glass()
glass.fill(color(0, 0, 255))
glass.rect(0, 0, 160, 80, color(0, 255, 0))
glass.show()
`, 'python').run(2);
    expect([framed(t, 'u'), t.notes]).toEqual([FRAME, []]);
  });
});

describe('the GC9107', () => {
  // What the library of the maker sends leads to another place in the memory, and no inverting.
  const raw = (own: string, x: number, y: number, invert: string) => `#include <SPI.h>
void send(int command, const uint8_t *data, int n) { digitalWrite(15, LOW); digitalWrite(33, LOW); SPI.transfer(command); digitalWrite(33, HIGH); for (int i = 0; i < n; i++) SPI.transfer(data[i]); digitalWrite(15, HIGH); }
void area(int c, int a, int b) { uint8_t d[] = {0, (uint8_t)a, 0, (uint8_t)b}; send(c, d, 4); }
void box(int x, int y, int w, int h, int color) { area(0x2A, x, x + w - 1); area(0x2B, y, y + h - 1); digitalWrite(15, LOW); digitalWrite(33, LOW); SPI.transfer(0x2C); digitalWrite(33, HIGH); for (int i = 0; i < w * h; i++) SPI.transfer16(color); digitalWrite(15, HIGH); }
void setup() {
  for (int p : {15, 33, 34, 16}) pinMode(p, OUTPUT);
  digitalWrite(15, HIGH); digitalWrite(16, HIGH); digitalWrite(34, LOW); delay(20); digitalWrite(34, HIGH); delay(120);
  SPI.begin(17, -1, 21, -1); SPI.beginTransaction(SPISettings(40000000, MSBFIRST, SPI_MODE0));
  ${own}
  uint8_t mad[] = {0x08}; send(0x36, mad, 1); uint8_t bits[] = {0x05}; send(0x3A, bits, 1);
  ${invert} send(0x11, mad, 0); delay(120); send(0x29, mad, 0);
  box(${x}, ${y}, 128, 128, 0x07E0); box(${x} + 1, ${y} + 1, 126, 126, 0x001F);
}
void loop() {}`;
  it('has two places for its picture', () => {
    const plain = new Trial({ u: 'm5stack/atoms3' }, [], raw('', 2, 1, 'send(0x21, mad, 0);')).run(1);
    const maker = new Trial({ u: 'm5stack/atoms3' }, [], raw('uint8_t ab[] = {0x0E}; send(0xFE, ab, 0); send(0xEF, ab, 0); send(0xAB, ab, 1);', 0, 32, '')).run(1);
    for (const t of [plain, maker]) expect([framed(t, 'u'), t.notes]).toEqual([FRAME, []]);
  });

  it('is not known to TFT_eSPI', () => {
    const t = new Trial({ u: 'm5stack/atoms3' }, [], '#include <TFT_eSPI.h>\nTFT_eSPI tft;\nvoid setup() { tft.init(); tft.fillScreen(TFT_RED); }\nvoid loop() {}').run(0.5);
    expect(t.notes).toEqual([expect.stringMatching(/GC9107.*M5Unified/)]);
  });
});

describe('a display that gets eight bits at once', () => {
  const S3 = 'lilygo/t-display-s3';
  const gfx = (bus: string) => `#include <Arduino_GFX_Library.h>
Arduino_DataBus *bus = new ${bus};
Arduino_GFX *gfx = new Arduino_ST7789(bus, 5, 0, true, 170, 320, 35, 0, 35, 0);
void setup() { pinMode(38, OUTPUT); digitalWrite(38, HIGH); gfx->begin(); gfx->fillScreen(RGB565_BLUE); gfx->drawRect(0, 0, 170, 320, RGB565_LIME); }
void loop() {}`;
  it.each(['Arduino_ESP32LCD8', 'Arduino_ESP32PAR8Q', 'Arduino_SWPAR8'])('works with %s', (name) => {
    const t = new Trial({ u: S3 }, [], gfx(`${name}(7, 6, 8, 9, 39, 40, 41, 42, 45, 46, 47, 48)`)).run(1.5);
    expect([framed(t, 'u'), t.notes]).toEqual([FRAME, []]);
  });

  it('draws with TFT_eSPI, which has a file for this board', () => {
    const t = new Trial({ u: S3 }, [], '#include <TFT_eSPI.h>\nTFT_eSPI tft;\nvoid setup() { tft.init(); tft.fillScreen(TFT_BLUE); tft.drawRect(0, 0, 170, 320, TFT_GREEN); }\nvoid loop() {}').run(1);
    expect(framed(t, 'u')).toEqual(FRAME);
    expect(t.notes).toEqual([expect.stringContaining('#include <User_Setups/Setup206_LilyGo_T_Display_S3.h>')]);
  });

  it('listens to a program that moves the wires itself', () => {
    const t = new Trial({ u: S3 }, [], `const int D[] = {39, 40, 41, 42, 45, 46, 47, 48};
void put(int b) { for (int i = 0; i < 8; i++) digitalWrite(D[i], (b >> i) & 1); digitalWrite(8, LOW); digitalWrite(8, HIGH); }
void order(int c) { digitalWrite(7, LOW); put(c); digitalWrite(7, HIGH); }
void area(int c, int a, int b) { order(c); put(a >> 8); put(a & 255); put(b >> 8); put(b & 255); }
void setup() {
  for (int p : D) pinMode(p, OUTPUT);
  for (int p : {5, 6, 7, 8, 9, 38}) { pinMode(p, OUTPUT); digitalWrite(p, HIGH); }
  digitalWrite(5, LOW); delay(10); digitalWrite(5, HIGH); delay(120); digitalWrite(6, LOW);
  order(0x11); delay(120); order(0x3A); put(0x55); order(0x21); order(0x29);
  area(0x2A, 35, 44); area(0x2B, 0, 9); order(0x2C);
  for (int i = 0; i < 100; i++) { put(0xF8); put(0x00); }
}
void loop() {}`).run(1);
    expect([dot(t, 0, 0, 'u'), dot(t, 9, 9, 'u'), dot(t, 10, 0, 'u') === RED]).toEqual([RED, RED, false]);
  });

  it('says so when a program looks for it on SPI, or on other pins', () => {
    const spi = new Trial({ u: S3 }, [], '#include <Adafruit_GFX.h>\n#include <Adafruit_ST7789.h>\nAdafruit_ST7789 tft(6, 7, 5);\nvoid setup() { tft.init(170, 320); tft.fillScreen(0xF800); }\nvoid loop() {}').run(1.5);
    expect(spi.notes).toEqual([expect.stringMatching(/eight wires at once.*TFT_eSPI/)]);
    const pins = new Trial({ u: S3 }, [], gfx('Arduino_ESP32LCD8(7, 6, 8, 9, 40, 39, 41, 42, 45, 46, 47, 48)')).run(1.5);
    expect(pins.notes).toEqual([expect.stringMatching(/D0: GPIO39, D1: GPIO40/)]);
  });
});
