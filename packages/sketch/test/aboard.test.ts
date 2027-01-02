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

  it('takes two wires on the small boards with a SAMD21', () => {
    for (const board of ['adafruit/trinket-m0', 'adafruit/gemma-m0', 'adafruit/itsybitsy-m0-express']) {
      const { t, color, level } = light(board, 'led.begin(); led.setPixelColor(0, 255, 0, 0); led.show();', 0.2, '#include <Adafruit_DotStar.h>\nAdafruit_DotStar led(1, PIN_DOTSTAR_DATA, PIN_DOTSTAR_CLK, DOTSTAR_BGR);');
      expect([board, color, level > 0.5, t.notes]).toEqual([board, 0xff0000, true, []]);
      // A NeoPixel listens to one wire only, and this is none.
      const other = light(board, 'led.begin(); led.setPixelColor(0, 255, 0, 0); led.show();', 0.2, '#include <Adafruit_NeoPixel.h>\nAdafruit_NeoPixel led(1, PIN_DOTSTAR_DATA, NEO_GRB + NEO_KHZ800);');
      expect([board, other.color]).toEqual([board, undefined]);
    }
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
    const dark = light('seeed/xiao-rp2040', show, 0.2, head);
    expect([dark.color, dark.t.notes]).toEqual([undefined, ['The colour light on the board gets its power from pin 11. Make that pin an output and set it HIGH first.']]);
    expect(light('adafruit/feather-esp32-s3', show, 0.2, head).color).toBe(0x0000ff);
  });

  it('has power from the start where the core of the board sees to it', () => {
    for (const board of ['adafruit/itsybitsy-esp32', 'adafruit/feather-esp32-s3-tft', 'adafruit/qt-py-esp32-pico']) {
      const { t, color } = light(board, 'rgbLedWrite(RGB_BUILTIN, 40, 0, 0);');
      expect([board, color, t.notes]).toEqual([board, 0xff0000, []]);
    }
    const { t, color } = light('unexpected-maker/tinys3', 'rgbLedWrite(RGB_BUILTIN, 40, 0, 0);');
    expect([color, t.notes]).toEqual([undefined, ['The colour light on the board gets its power from pin 17. Make that pin an output and set it HIGH first.']]);
    expect(light('unexpected-maker/tinys3', 'pinMode(17, OUTPUT); digitalWrite(17, HIGH); delay(10); rgbLedWrite(RGB_BUILTIN, 40, 0, 0);').color).toBe(0xff0000);
  });

  it('lets a program use the two pins that a PICO-V3 has and other chips need for their memory', () => {
    const notes = (board: string) => new Trial({ u: board }, [], 'from machine import Pin\nPin(8, Pin.OUT, value=1)', 'python').run(0.1).notes.length;
    expect([notes('adafruit/feather-esp32-v2'), notes('espressif/esp32-devkitc-v4')]).toEqual([0, 1]);
  });

  it('mixes up red and green when the library is told the wrong order', () => {
    const head = (order: string) => `#include <Adafruit_NeoPixel.h>\nAdafruit_NeoPixel pixels(1, 47, ${order} + NEO_KHZ800);`;
    const show = 'pixels.begin(); pixels.setPixelColor(0, 255, 0, 0); pixels.show();';
    expect(light('wemos/s3-mini', show, 0.2, head('NEO_RGB')).color).toBe(0xff0000);
    expect(light('wemos/s3-mini', show, 0.2, head('NEO_GRB')).color).toBe(0x00ff00);
  });

  it('can be a whole row of lights', () => {
    const t = new Trial({ u: 'adafruit/macropad-rp2040' }, [], `#include <Adafruit_NeoPixel.h>
Adafruit_NeoPixel pixels(NUM_NEOPIXEL, PIN_NEOPIXEL, NEO_GRB + NEO_KHZ800);
void setup() { pixels.begin(); pixels.setPixelColor(0, 0xff0000); pixels.setPixelColor(11, 0x0000ff); pixels.show(); }
void loop() {}`).run(0.1);
    expect([0, 1, 11, 12].map((n) => t.rig.wiring.device('u')!.light(String(n))?.color)).toEqual([0xff0000, 0, 0x0000ff, undefined]);
  });

  it('leaves other things on the desk alone', () => {
    const t = new Trial({ u: 'espressif/esp32-c3-devkitm-1', s: 'adafruit/neopixel-stick-8' }, ['u:5V_1 s:5V', 'u:GND1 s:GND', 'u:GPIO4 s:DIN'], '#include <Adafruit_NeoPixel.h>\nAdafruit_NeoPixel strip(8, 4, NEO_GRB + NEO_KHZ800);\nvoid setup() { strip.begin(); strip.fill(0x00FF00); strip.show(); rgbLedWrite(8, 50, 0, 0); }\nvoid loop() {}').run(0.2);
    expect([t.rig.wiring.device('s')!.light('3')!.color, t.rig.wiring.device('u')!.light('0')!.color]).toEqual([0x00ff00, 0xff0000]);
  });
});

describe('the simple light on a board', () => {
  const said = (board: string, source: string) => new Trial({ u: board }, [], source).run(0.2).board.text.trim();
  const print = 'void setup() { Serial.begin(115200); Serial.print(LED_BUILTIN); }\nvoid loop() {}';

  it('is known to programs that ask for it with #ifndef', () => {
    const ask = `#ifndef LED_BUILTIN\n#define LED_BUILTIN 4\n#endif\n${print}`;
    expect([said('arduino/uno-r3', ask), said('wemos/d1-mini', ask), said('raspberry-pi/pico', ask)]).toEqual(['13', '2', '25']);
    // This one has no light that a program can switch.
    expect(said('espressif/esp32-devkitc-v4', ask)).toBe('4');
    expect(() => said('espressif/esp32-devkitc-v4', print)).toThrow(/LED_BUILTIN/);
  });

  it('can get another pin from the program', () => {
    expect(said('arduino/uno-r3', `#define LED_BUILTIN 7\n${print}`)).toBe('7');
    expect(said('espressif/esp32-devkitc-v4', `const int LED_BUILTIN = 5;\n${print}`)).toBe('5');
  });

  it('has an older name on boards with an ESP8266', () => expect(said('wemos/d1-mini', print.replace('LED_BUILTIN', 'BUILTIN_LED'))).toBe('2'));
});

it('measures the light in the room with the sensor on a FeatherS3', () => {
  const t = new Trial({ u: 'unexpected-maker/feathers3' }, [], 'void setup() { Serial.begin(115200); pinMode(4, INPUT); }\nvoid loop() { Serial.println(analogReadMilliVolts(4)); delay(100); }');
  const at = (lux: number): number => {
    t.hold('u', { sense: { lux } }).run(0.3);
    return Number(t.text.split('\n').at(-2));
  };
  expect(at(0)).toBeLessThan(5);
  // 15 µA at 100 lx through 100 kΩ
  expect(Math.abs(at(100) - 1500)).toBeLessThan(40);
  // the end, 0.4 V below the supply
  expect(Math.abs(at(1000) - at(5000))).toBeLessThan(5);
  expect(at(1000)).toBeGreaterThan(2700);
  expect(t.notes).toEqual([]);
});

describe('The XIAO nRF52840 Sense', () => {
  const on = (head: string, setup: string, loop: string): Trial => new Trial({ u: 'seeed/xiao-nrf52840-sense' }, [], `${head}\nvoid setup() { Serial.begin(115200); ${setup} }\nvoid loop() { ${loop} }`);
  const last = (t: Trial): string => t.text.split('\n').at(-2)!.trim();

  it('feels how it lies, with the library of Seeed', () => {
    const t = on('#include "LSM6DS3.h"\n#include "Wire.h"\nLSM6DS3 myIMU(I2C_MODE, 0x6A);', 'Serial.println(myIMU.begin());', 'Serial.print(myIMU.readFloatAccelZ(), 1); Serial.print(" "); Serial.print(myIMU.readFloatAccelX(), 1); Serial.print(" "); Serial.print(myIMU.readFloatGyroZ(), 0); Serial.print(" "); Serial.println(myIMU.readTempC(), 0); delay(100);').run(0.5);
    expect(t.text.split('\n')[0]!.trim()).toBe('0');
    expect(last(t)).toBe('1.0 0.0 0 22');
    t.hold('u', { sense: { roll: 180, spin: 90 } }).run(0.5);
    expect(last(t)).toMatch(/^-1\.0 -?0\.0 90 22$/);
    expect(t.notes).toEqual([]);
  });
  it('has no motion sensor before its pin gives it power', () => {
    const ask = 'Wire1.beginTransmission(0x6A); Serial.println(Wire1.endTransmission()); delay(100);';
    expect(last(on('#include <Wire.h>', 'Wire1.begin();', ask).run(0.3))).toBe('2');
    expect(last(on('#include <Wire.h>', 'pinMode(PIN_LSM6DS3TR_C_POWER, OUTPUT); digitalWrite(PIN_LSM6DS3TR_C_POWER, HIGH); delay(10); Wire1.begin();', ask).run(0.3))).toBe('0');
  });
  it('hears with PDM.h', () => {
    const t = on('#include <PDM.h>\nshort samples[256];\nvolatile int got = 0;\nvoid come() { int n = PDM.available(); PDM.read(samples, n); got = n / 2; }', 'PDM.onReceive(come); Serial.println(PDM.begin(1, 16000));', 'if (got) { int top = 0; for (int i = 0; i < got; i++) if (abs(samples[i]) > top) top = abs(samples[i]); got = 0; Serial.println(top); }');
    t.hold('u', { sense: { loudness: 40 } }).run(0.3);
    const quiet = Number(last(t));
    t.hold('u', { sense: { loudness: 80 } }).run(0.3);
    expect(t.text.split('\n')[0]!.trim()).toBe('1');
    expect(quiet).toBeGreaterThan(0);
    // 40 dB more are a hundred times as much
    expect(Number(last(t)) / quiet).toBeGreaterThan(50);
    expect(t.notes).toEqual([]);
  });
});
