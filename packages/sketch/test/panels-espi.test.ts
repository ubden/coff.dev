import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const E = 'espressif/esp32-devkitc-v4';
const [RED, GREEN, BLUE, WHITE] = ['ff0000', '00ff00', '0000ff', 'ffffff'];
const JOBS: Record<string, string> = { VCC: '3V3', VIN: '3V3', GND: 'GND1', SCL: 'GPIO18', SCK: 'GPIO18', CLK: 'GPIO18', SDA: 'GPIO23', MOSI: 'GPIO23', DIN: 'GPIO23', CS: 'GPIO5', TCS: 'GPIO5', TFTCS: 'GPIO5', DC: 'GPIO2', RES: 'GPIO4', RST: 'GPIO4', RESET: 'GPIO4', LED: '3V3', BLK: '3V3', T_CS: 'GPIO15', T_CLK: 'GPIO18', T_DIN: 'GPIO23', T_DO: 'GPIO19' };
const PARTS = ['generic/gc9a01-round-128', 'generic/st7789-ips-169', 'generic/st7789-ips-19', 'generic/st7789-ips-20', 'generic/ili9488-touch-35', 'generic/ili9341-touch-32', 'generic/ili9341-touch-24', 'generic/st7735-tft-144', 'waveshare/lcd-13-module', 'waveshare/lcd-2-module', 'waveshare/lcd-128-round-module', 'adafruit/gc9a01-round-tft-128', 'adafruit/st7789-tft-13', 'adafruit/st7789-tft-20', 'adafruit/st7735-tft-144', 'adafruit/st7735-tft-096'];
const wiresOf = (part: string) => {
  const p = JSON.parse(readFileSync(resolve(import.meta.dirname, `../../../parts/${part}/part.json`), 'utf8'));
  const w = p.works.pins;
  const map: Record<string, string> = { ...JOBS, [w.select]: 'GPIO5', [w.command]: 'GPIO2', [w.reset]: 'GPIO4' };
  return (p.pins as { id: string }[]).filter((q) => map[q.id]).map((q) => `u:${map[q.id]} d:${q.id}`);
};
const dot = (t: Trial, x: number, y: number) => {
  const p = t.screen('d');
  if (!p) return undefined;
  const at = (y * p.width + x) * 4;
  return p.pixels[at + 3] === 0 ? '-' : [...p.pixels.slice(at, at + 3)].map((v) => v.toString(16).padStart(2, '0')).join('');
};
describe('TFT_eSPI', () => {
  it.each(PARTS)('%s', (part) => {
    for (const r of [0, 1, 2, 3]) {
      // A frame that lies exactly at the edge, and a red dot (3 x 3) in the first corner.
      const t = new Trial({ u: E, d: part }, wiresOf(part), `
#include <TFT_eSPI.h>
TFT_eSPI tft = TFT_eSPI();
void setup() { Serial.begin(115200); tft.init(); tft.setRotation(${r}); tft.fillScreen(TFT_BLUE); tft.drawRect(0, 0, tft.width(), tft.height(), TFT_GREEN); tft.fillRect(tft.width() / 2 - 20, 0, 5, 20, TFT_RED);
  Serial.print(tft.width()); Serial.print("x"); Serial.print(tft.height()); }
void loop() {}`).run(1);
      const p = t.screen('d')!;
      const [w, h] = [p.width, p.height];
      const round = part.includes('gc9a01') || part.includes('128-round');
      expect(t.text).toBe(r & 1 ? `${h}x${w}` : `${w}x${h}`);
      // The red bar begins at the upper edge of the picture, a little left of its middle.
      const bar = [[w / 2 - 18, 1], [w - 2, h / 2 - 18], [w / 2 + 17, h - 2], [1, h / 2 + 17]][r]!;
      expect([r, dot(t, bar[0]!, bar[1]!)]).toEqual([r, RED]);
      if (!round) expect([dot(t, 0, 9), dot(t, w - 1, 9), dot(t, 9, 0), dot(t, 9, h - 1), dot(t, 1, 9), dot(t, 9, 1)]).toEqual([GREEN, GREEN, GREEN, GREEN, BLUE, BLUE]);
      else expect(dot(t, 0, 116)).toBe(GREEN);
      expect(t.notes.filter((n) => !n.includes('User_Setup'))).toEqual([]);
    }
  });
  it('pushes pictures and reads the touch layer of the 3.5 inch display', () => {
    const t = new Trial({ u: E, d: 'generic/ili9488-touch-35' }, wiresOf('generic/ili9488-touch-35'), `
#include <TFT_eSPI.h>
TFT_eSPI tft = TFT_eSPI(); TFT_eSprite spr = TFT_eSprite(&tft);
const uint16_t two[] PROGMEM = { 0xF800, 0x07E0, 0x001F, 0xFFFF };
void setup() { Serial.begin(115200); tft.init(); tft.setRotation(0); tft.setSwapBytes(true); tft.fillScreen(TFT_BLACK); tft.pushImage(10, 10, 2, 2, two); spr.createSprite(20, 20); spr.fillSprite(TFT_RED); spr.pushSprite(100, 100); }
void loop() { uint16_t x, y; if (tft.getTouch(&x, &y)) { Serial.print("T"); while (true) delay(1); } }`).run(1);
    expect([dot(t, 10, 10), dot(t, 11, 10), dot(t, 10, 11), dot(t, 11, 11), dot(t, 110, 110)]).toEqual([RED, GREEN, BLUE, WHITE, RED]);
    t.hold('d', { finger: [0.5, 0.5] }).run(0.1);
    expect(t.text).toBe('T');
  });
});
describe('initR', () => {
  it.each([['generic/st7735-tft-144', 'INITR_144GREENTAB'], ['adafruit/st7735-tft-144', 'INITR_144GREENTAB'], ['adafruit/st7735-tft-096', 'INITR_MINI160x80_PLUGIN'], ['generic/st7735-ips-096', 'INITR_MINI160x80_PLUGIN']])('%s', (part, option) => {
    for (const r of [0, 1, 2, 3]) {
      const t = (o: string) => new Trial({ u: E, d: part }, wiresOf(part), `
#include <Adafruit_GFX.h>
#include <Adafruit_ST7735.h>
Adafruit_ST7735 tft(5, 2, 4);
void setup() { tft.initR(${o}); tft.setRotation(${r}); tft.fillScreen(ST77XX_BLUE); tft.drawRect(0, 0, tft.width(), tft.height(), ST77XX_GREEN); }
void loop() {}`).run(1.5);
      const a = t(option);
      const { width: w, height: h } = a.screen('d')!;
      expect([r, dot(a, 0, 9), dot(a, w - 1, 9), dot(a, 9, 0), dot(a, 9, h - 1), dot(a, 1, 9)]).toEqual([r, GREEN, GREEN, GREEN, GREEN, BLUE]);
      expect(a.notes).toEqual([]);
      expect(t('INITR_BLACKTAB').notes.join()).toContain(`Write initR(${option})`);
    }
  });
});
