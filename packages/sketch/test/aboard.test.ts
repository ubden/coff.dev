import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const light = (board: string, setup: string, seconds = 0.2, head = ''): { t: Trial; color: number | undefined; level: number } => {
  const t = new Trial({ u: board }, [], `${head}\nvoid setup() { ${setup} }\nvoid loop() {}`).run(seconds);
  const glow = t.rig.wiring.device('u')?.light('0');
  return { t, color: glow?.level ? glow.color : undefined, level: glow?.level ?? 0 };
};

describe('the colour light on a board', () => {
  it('shows what rgbLedWrite sends', () => {
    for (const board of ['espressif/esp32-c3-devkitm-1', 'espressif/esp32-c6-devkitc-1', 'espressif/esp32-s2-saola-1', 'adafruit/feather-esp32-s3', 'wemos/s3-mini']) {
      const { t, color } = light(board, 'rgbLedWrite(RGB_BUILTIN, RGB_BRIGHTNESS, 0, 0);');
      expect([board, color, t.notes]).toEqual([board, 0xff0000, []]);
    }
    expect(light('deneyap/deneyap-kart-1a', 'digitalWrite(RGBLED, HIGH); delay(20); rgbLedWrite(LED_BUILTIN, 0, 0, 9);').color).toBe(0x0000ff);
    expect(light('dfrobot/firebeetle-2-esp32-e', 'neopixelWrite(D8, 0, 0, 40);').color).toBe(0x0000ff);
  });

  it('blinks white like any other light', () => {
    const t = new Trial({ u: 'espressif/esp32-c3-devkitm-1' }, [], 'void setup() { pinMode(LED_BUILTIN, OUTPUT); }\nvoid loop() { digitalWrite(LED_BUILTIN, HIGH); delay(100); digitalWrite(LED_BUILTIN, LOW); delay(100); }');
    const seen = Array.from({ length: 4 }, (_, i) => t.run(i ? 0.1 : 0.05).rig.wiring.device('u')!.light('0')!);
    expect(seen.map((s) => (s.level ? s.color : 0))).toEqual([0xffffff, 0, 0xffffff, 0]);
    expect(t.notes).toEqual([]);
  });

  it('says that the pin of the newer DevKitC is another one', () => {
    const { t, color } = light('espressif/esp32-s3-devkitc-1', 'rgbLedWrite(RGB_BUILTIN, 0, 64, 0);');
    expect(color).toBeUndefined();
    expect(t.notes).toEqual(['RGB_BUILTIN uses pin 48, but the light of this board is on pin 38. Write rgbLedWrite(38, …).']);
    expect(light('espressif/esp32-s3-devkitc-1', 'rgbLedWrite(38, 0, 64, 0);').color).toBe(0x00ff00);
  });

  it('works with the NeoPixel library and needs its power pin', () => {
    const head = '#include <Adafruit_NeoPixel.h>\nAdafruit_NeoPixel pixels(1, PIN_NEOPIXEL, NEO_GRB + NEO_KHZ800);';
    const show = 'pixels.begin(); pixels.setPixelColor(0, pixels.Color(0, 0, 255)); pixels.show();';
    expect(light('seeed/xiao-rp2040', `pinMode(NEOPIXEL_POWER, OUTPUT); digitalWrite(NEOPIXEL_POWER, HIGH); delay(10); ${show}`, 0.2, head).color).toBe(0x0000ff);
    expect(light('seeed/xiao-rp2040', show, 0.2, head).color).toBeUndefined();
    expect(light('adafruit/feather-esp32-s3', show, 0.2, head).color).toBe(0x0000ff);
  });

  it('mixes up red and green when the library is told the wrong order', () => {
    const head = (order: string) => `#include <Adafruit_NeoPixel.h>\nAdafruit_NeoPixel pixels(1, 47, ${order} + NEO_KHZ800);`;
    const show = 'pixels.begin(); pixels.setPixelColor(0, 255, 0, 0); pixels.show();';
    expect(light('wemos/s3-mini', show, 0.2, head('NEO_RGB')).color).toBe(0xff0000);
    expect(light('wemos/s3-mini', show, 0.2, head('NEO_GRB')).color).toBe(0x00ff00);
  });

  it('leaves other things on the desk alone', () => {
    const t = new Trial({ u: 'espressif/esp32-c3-devkitm-1', s: 'adafruit/neopixel-stick-8' }, ['u:5V_1 s:5V', 'u:GND1 s:GND', 'u:GPIO4 s:DIN'], '#include <Adafruit_NeoPixel.h>\nAdafruit_NeoPixel strip(8, 4, NEO_GRB + NEO_KHZ800);\nvoid setup() { strip.begin(); strip.fill(0x00FF00); strip.show(); rgbLedWrite(8, 50, 0, 0); }\nvoid loop() {}').run(0.2);
    expect([t.rig.wiring.device('s')!.light('3')!.color, t.rig.wiring.device('u')!.light('0')!.color]).toEqual([0x00ff00, 0xff0000]);
  });
});
