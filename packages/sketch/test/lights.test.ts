import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

/** The rows of a matrix, a sign for each light. */
const rows = (t: Trial, uid = 'd') => Array.from({ length: 8 }, (_, y) => Array.from({ length: 8 }, (_, x) => (t.rig.wiring.device(uid)?.light(`${y},${x}`)?.level ? '#' : '.')).join(''));
const BARS: Record<string, string> = { '': ' ', abcdef: '0', bc: '1', abdeg: '2', abcdg: '3', bcfg: '4', acdfg: '5', acdefg: '6', abc: '7', abcdefg: '8', abcdfg: '9', abcefg: 'A', cdefg: 'b', adef: 'C', bcdeg: 'd', adefg: 'E', aefg: 'F', g: '-' };
/** What the four digits show, as text. */
const digits = (t: Trial, uid = 'd') => {
  const lit = (name: string) => !!t.rig.wiring.device(uid)?.light(name)?.level;
  const all = [0, 1, 2, 3].map((i) => BARS[[...'abcdefg'].filter((s) => lit(`${i}${s}`)).join('')] ?? '?');
  return all.slice(0, 2).join('') + (lit('colon') ? ':' : '') + all.slice(2).join('');
};
const light = (t: Trial, name: string, uid = 'd') => t.rig.wiring.device(uid)?.light(name);
/** The light that each pixel of a strip gives, as rrggbb. */
const colors = (t: Trial, count = 8, uid = 'd') =>
  Array.from({ length: count }, (_, i) => {
    const { level, color = 0 } = light(t, String(i), uid)!;
    return [16, 8, 0].map((shift) => Math.round(((color >> shift) & 255) * level ** 2).toString(16).padStart(2, '0')).join('');
  });
/** Milliamperes that the part draws. The meter needs a moment to settle. */
const draws = (t: Trial, pin: string, uid = 'd') => Math.abs(t.rig.bench.rest().amps(uid, pin)) * 1000;

describe('four digits with TM1637', () => {
  const wires = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D2 d:CLK', 'u:D3 d:DIO'];
  const show = (setup: string, loop = '', more = wires) =>
    new Trial({ u: 'arduino/uno-r3', d: 'generic/tm1637-4-digit' }, more, `
#include <TM1637Display.h>
#define CLK 2
#define DIO 3
TM1637Display display(CLK, DIO);
void setup() { Serial.begin(9600); ${setup} }
void loop() { ${loop} }`);

  it('shows numbers', () => {
    const cases: [string, string][] = [
      ['showNumberDec(42)', '  42'],
      ['showNumberDec(0)', '   0'],
      ['showNumberDec(7, true)', '0007'],
      ['showNumberDec(-12)', ' -12'],
      ['showNumberDec(1234)', '1234'],
      // The sign stands right before the number, with the zeros left of it.
      ['showNumberDec(-5, true)', '00-5'],
      ['showNumberDec(5, true, 2, 1)', ' 05 '],
      ['showNumberDecEx(1234, 0b01000000, true)', '12:34'],
      ['showNumberDecEx(905, 0x40, true)', '09:05'],
      ['showNumberHexEx(0xBEAF)', 'bEAF'],
      ['showNumberHexEx(0xC0, 0, false, 3, 0)', ' C0 '],
    ];
    for (const [call, shown] of cases) {
      const t = show(`display.setBrightness(7); display.${call};`).run(0.1);
      expect(digits(t), call).toBe(shown);
      expect(t.notes).toEqual([]);
    }
  });

  it('says on its data wire that a byte has arrived', () => {
    const t = new Trial({ u: 'arduino/uno-r3', d: 'generic/tm1637-4-digit' }, wires, `
bool sendByte(byte b) {
  for (int i = 0; i < 8; i++) { digitalWrite(2, LOW); digitalWrite(3, b & 1); delayMicroseconds(50); digitalWrite(2, HIGH); delayMicroseconds(50); b >>= 1; }
  digitalWrite(2, LOW); pinMode(3, INPUT_PULLUP); delayMicroseconds(50);
  digitalWrite(2, HIGH); delayMicroseconds(50);
  bool there = digitalRead(3) == LOW;
  digitalWrite(2, LOW); pinMode(3, OUTPUT); delayMicroseconds(50);
  return there;
}
void setup() {
  Serial.begin(9600);
  pinMode(2, OUTPUT); pinMode(3, OUTPUT); digitalWrite(2, HIGH); digitalWrite(3, HIGH); delay(1);
  digitalWrite(3, LOW); delayMicroseconds(50);
  Serial.print(sendByte(0xC0)); Serial.print(sendByte(0x06)); Serial.println(sendByte(0x5B));
}
void loop() {}`).run(0.1);
    expect(t.text).toBe('111');
  });

  it('shows bars and clears them', () => {
    const t = show(
      `display.setBrightness(3);
       const uint8_t DONE[] = { SEG_B | SEG_C | SEG_D | SEG_E | SEG_G, SEG_A | SEG_B | SEG_C | SEG_D | SEG_E | SEG_F, SEG_C | SEG_E | SEG_G, SEG_A | SEG_D | SEG_E | SEG_F | SEG_G };
       display.setSegments(DONE);`,
      'delay(500); display.clear(); uint8_t one[] = { 0 }; one[0] = display.encodeDigit(4); display.setSegments(one, 1, 3); delay(5000);',
    ).run(0.3);
    expect(digits(t)).toBe('d0?E');
    expect(digits(t.run(0.5))).toBe('   4');
  });

  it('makes bars from single digits without an object', () => {
    const t = show('uint8_t bars[4]; for (int i = 0; i < 4; i++) bars[i] = TM1637Display::encodeDigit(i + 3); display.setBrightness(3); display.setSegments(bars);').run(0.1);
    expect(digits(t)).toBe('3456');
  });

  it('may be cleared before its brightness is set', () => {
    const t = show('display.clear(); display.setBrightness(7); display.showNumberDec(8);').run(0.1);
    expect([digits(t), t.notes]).toEqual(['   8', []]);
  });

  it('gets darker, takes less current and can be switched off', () => {
    const t = show('display.setBrightness(7); display.showNumberDec(8888);', 'delay(200); display.setBrightness(0); display.showNumberDec(8888); delay(200); display.setBrightness(0, false); display.showNumberDec(8888); delay(5000);').run(0.15);
    // 14 of 16 parts of the time.
    expect(light(t, '0a')!.level).toBeCloseTo(Math.sqrt(14 / 16), 3);
    expect(t.rig.wiring.device('d')!.light('colon')!.level).toBe(0);
    t.run(0.2);
    expect(light(t, '0a')!.level).toBeCloseTo(0.25, 3);
    expect(digits(t.run(0.3))).toBe('    ');
  });

  it('takes its time', () => {
    const t = show('display.setBrightness(5); unsigned long a = millis(); display.showNumberDec(1); Serial.println(millis() - a);').run(0.1);
    // About 200 steps of 100 microseconds.
    expect(Number(t.text)).toBeGreaterThan(18);
    expect(Number(t.text)).toBeLessThan(25);
  });

  it('stays dark without setBrightness and says so', () => {
    const t = show('display.showNumberDec(42);').run(0.1);
    expect(digits(t)).toBe('    ');
    expect(t.notes).toEqual(['The display stays dark because setBrightness is missing. Add display.setBrightness(5); to setup.']);
  });

  it('knows wrong wires', () => {
    const go = (...more: string[]) => show('display.setBrightness(5); display.showNumberDec(42);', '', [...wires.slice(0, 2), ...more]).run(0.1).notes;
    expect(go('u:D3 d:CLK', 'u:D2 d:DIO')[0]).toMatch(/wrong way round: swap the wires of CLK and DIO/);
    expect(go('u:D2 d:CLK', 'u:D4 d:DIO')[0]).toMatch(/its DIO is connected to D4, but the program uses pin D3/);
    expect(go('u:D2 d:CLK')[0]).toMatch(/its DIO belongs to pin D3/);
    expect(go()[0]).toBe('TM1637 does not answer: connect CLK to pin D2, DIO to pin D3. Also look at its wires to plus and GND.');
  });

  it('understands a program that moves the wires itself', () => {
    const t = new Trial({ u: 'arduino/uno-r3', d: 'generic/tm1637-4-digit' }, wires, `
const int CLK = 2, DIO = 3;
void begin_() { digitalWrite(CLK, HIGH); digitalWrite(DIO, HIGH); digitalWrite(DIO, LOW); digitalWrite(CLK, LOW); }
void end_() { digitalWrite(CLK, LOW); digitalWrite(DIO, LOW); digitalWrite(CLK, HIGH); digitalWrite(DIO, HIGH); }
void send(byte b) {
  for (int i = 0; i < 8; i++) {
    digitalWrite(CLK, LOW);
    digitalWrite(DIO, bitRead(b, i));
    digitalWrite(CLK, HIGH);
  }
  digitalWrite(CLK, LOW);
  pinMode(DIO, INPUT);
  digitalWrite(CLK, HIGH);
  digitalWrite(CLK, LOW);
  pinMode(DIO, OUTPUT);
}
void put(byte place, byte bars) { begin_(); send(0x44); end_(); begin_(); send(0xC0 | place); send(bars); end_(); }
void setup() {
  pinMode(CLK, OUTPUT); pinMode(DIO, OUTPUT);
  put(3, 0x4f); put(0, 0x06); put(1, 0x5b | 0x80);
  begin_(); send(0x8f); end_();
}
void loop() {}`).run(0.1);
    expect(digits(t)).toBe('12: 3');
  });

  it('works on an ESP32', () => {
    const t = new Trial({ u: 'espressif/esp32-devkitc-v4', d: 'generic/tm1637-4-digit' }, ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO18 d:CLK', 'u:GPIO19 d:DIO'], `
#include <TM1637Display.h>
TM1637Display display(18, 19);
int count = 58;
void setup() { display.setBrightness(0x0f); }
void loop() { display.showNumberDecEx(count, 0x40, true); count++; delay(1000); }`).run(2.5);
    expect(digits(t)).toBe('00:60'); // counts on to 60, as it was told
    expect(t.notes).toEqual([]);
  });

  it('runs the lesson with the reaction game', () => {
    const lesson = JSON.parse(readFileSync('content/lessons/reaction.json', 'utf8')) as { code: { en: string } };
    const t = new Trial({ u: 'arduino/uno-r3', d: 'generic/tm1637-4-digit', b: 'generic/push-button-6mm' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D5 d:CLK', 'u:D6 d:DIO', 'u:D2 b:1', 'u:GND2 b:3'], lesson.code.en).run(0.2);
    const press = (on: boolean) => t.hold('b', { closed: on ? [0] : [] });
    expect(digits(t)).toBe('   0');
    press(true).run(0.1);
    press(false).run(0.3);
    expect(digits(t)).toBe('    ');
    while (t.rig.controllers[0]!.hands.get('D8') !== 'high') t.run(0.01);
    t.run(0.25);
    press(true).run(0.1);
    expect(Number(digits(t))).toBeGreaterThan(240);
    expect(Number(digits(t))).toBeLessThan(280);
  });
});

describe('a matrix with MAX7219', () => {
  const wires = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D12 d:DIN', 'u:D11 d:CLK', 'u:D10 d:CS'];
  const both = [...wires, 'd:VCC2 e:VCC', 'd:GND2 e:GND', 'd:DOUT e:DIN', 'd:CLK2 e:CLK', 'd:CS2 e:CS'];
  const one = { u: 'arduino/uno-r3', d: 'generic/max7219-8x8' } as const;
  const show = (setup: string, loop = '', more = wires, count = 1) =>
    new Trial({ ...one, ...(count > 1 && { e: 'generic/max7219-8x8' }) }, more, `
#include <LedControl.h>
LedControl lc = LedControl(12, 11, 10, ${count});
const byte arrow[] = { B00010000, B00110000, B01111111, B11111111, B01111111, B00110000, B00010000, B00000000 };
void setup() { Serial.begin(9600); lc.shutdown(0, false); lc.setIntensity(0, 8); lc.clearDisplay(0); ${setup} }
void loop() { ${loop} }`);
  const DARK = '........';

  it('sets single lights, rows and columns', () => {
    const t = show('lc.setLed(0, 0, 0, true); lc.setLed(0, 0, 7, true); lc.setLed(0, 2, 3, true); lc.setLed(0, 2, 3, false); lc.setRow(0, 4, B10110000); lc.setColumn(0, 6, B00000011);').run(0.05);
    expect(rows(t)).toEqual(['#......#', DARK, DARK, DARK, '#.##....', DARK, '......#.', '......#.']);
    expect(t.notes).toEqual([]);
    // 17 of 32 parts of the time.
    expect(light(t, '0,0')!.level).toBeCloseTo(Math.sqrt(17 / 32), 3);
    expect(light(t, '0,1')!.level).toBe(0);
  });

  it('shows a picture and moves it', () => {
    const t = show('', 'for (int i = 0; i < 8; i++) lc.setRow(0, i, arrow[i]); delay(200); for (int i = 0; i < 8; i++) lc.setRow(0, i, arrow[i] << 1); delay(200);').run(0.1);
    expect(rows(t)).toEqual(['...#....', '..##....', '.#######', '########', '.#######', '..##....', '...#....', DARK]);
    expect(rows(t.run(0.2))[2]).toBe('#######.');
  });

  it('writes digits with the font of the chip and letters with its own', () => {
    // Bits: point, then the bars a to g.
    const t = show("lc.setDigit(0, 0, 5, false); lc.setDigit(0, 1, 1, true); lc.setChar(0, 2, '-', false); lc.setChar(0, 3, 'H', false);").run(0.05);
    expect(rows(t).slice(0, 4)).toEqual(['.#.##.##', '#.##....', '.......#', '..##.###']);
  });

  it('draws current by what is lit', () => {
    const [none, all] = ['lc.clearDisplay(0);', 'lc.setIntensity(0, 15); for (int i = 0; i < 8; i++) lc.setRow(0, i, 255);'].map((x) => draws(show(x).run(0.1), 'VCC'));
    expect(none).toBeCloseTo(8, 0);
    // The data sheet says 330 mA with everything on.
    expect(all).toBeGreaterThan(300);
    expect(all).toBeLessThan(340);
  });

  it('reaches the second module through the first', () => {
    const t = show('lc.shutdown(1, false); lc.setIntensity(1, 1); lc.setRow(0, 0, B11110000); lc.setRow(1, 7, B00001111); Serial.println(lc.getDeviceCount());', '', both, 2).run(0.05);
    expect(rows(t)).toEqual(['####....', DARK, DARK, DARK, DARK, DARK, DARK, DARK]);
    expect(rows(t, 'e')).toEqual([DARK, DARK, DARK, DARK, DARK, DARK, DARK, '....####']);
    expect(t.text).toBe('2');
    expect(t.notes).toEqual([]);
  });

  it('says what is wrong when it stays dark', () => {
    const asleep = new Trial(one, wires, '#include <LedControl.h>\nLedControl lc(12, 11, 10);\nvoid setup() { lc.setRow(0, 0, 255); }\nvoid loop() { lc.setRow(0, 1, 255); delay(100); }').run(1);
    expect(rows(asleep)).toEqual(new Array(8).fill(DARK));
    expect(asleep.notes[0]).toMatch(/shutdown\(0, false\)/);
    const swapped = show('lc.setRow(0, 0, 255);', '', ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D12 d:CLK', 'u:D11 d:DIN', 'u:D10 d:CS']).run(0.05);
    expect(rows(swapped)[0]).toBe(DARK);
    expect(swapped.notes).toHaveLength(1);
    expect(show('lc.setRow(3, 0, 255);').run(0.05).notes[0]).toMatch(/3/);
  });

  it('understands a program that uses shiftOut', () => {
    const t = new Trial(one, wires, `
#define DIN 12
#define CLK 11
#define CS 10
void send(byte place, byte value) {
  digitalWrite(CS, LOW);
  shiftOut(DIN, CLK, MSBFIRST, place);
  shiftOut(DIN, CLK, MSBFIRST, value);
  digitalWrite(CS, HIGH);
}
void setup() {
  pinMode(DIN, OUTPUT); pinMode(CLK, OUTPUT); pinMode(CS, OUTPUT);
  send(0x0C, 1); send(0x0A, 3); send(0x0F, 0); send(0x09, 0); send(0x0B, 7);
  for (byte i = 1; i <= 8; i++) send(i, i);
  delay(100);
  send(0x0F, 1);
  delay(100);
  send(0x0F, 0); send(0x0B, 1); send(0x09, 1); send(1, 7);
}
void loop() {}`).run(0.05);
    expect(rows(t).slice(0, 4)).toEqual(['.......#', '......#.', '......##', '.....#..']);
    // The test turns everything on, without touching what is stored.
    expect(rows(t.run(0.1))).toEqual(new Array(8).fill('########'));
    // Only two rows have their turn, the first one as a digit.
    expect(rows(t.run(0.1))).toEqual(['.###....', '......#.', DARK, DARK, DARK, DARK, DARK, DARK]);
  });

  it('listens to SPI on a Pico', () => {
    const t = new Trial({ u: 'raspberry-pi/pico', d: 'generic/max7219-8x8' }, ['u:VBUS d:VCC', 'u:GND1 d:GND', 'u:GP19 d:DIN', 'u:GP18 d:CLK', 'u:GP17 d:CS'], `
#include <SPI.h>
const int CS = 17;
void send(byte place, byte value) {
  digitalWrite(CS, LOW);
  SPI.transfer(place);
  SPI.transfer(value);
  digitalWrite(CS, HIGH);
}
void setup() {
  pinMode(CS, OUTPUT); digitalWrite(CS, HIGH);
  SPI.begin();
  send(0x0C, 1); send(0x0B, 7); send(0x09, 0); send(0x0A, 15);
  for (int i = 0; i < 8; i++) send(i + 1, 0x80 >> i);
}
void loop() {}`).run(0.05);
    expect(rows(t)).toEqual(Array.from({ length: 8 }, (_, i) => `${'.'.repeat(i)}#${'.'.repeat(7 - i)}`));
  });

  it('runs the lesson with the heart', () => {
    const lesson = JSON.parse(readFileSync('content/lessons/heart.json', 'utf8')) as { code: { en: string } };
    const t = new Trial(one, wires, lesson.code.en).run(0.1);
    expect(rows(t)).toEqual(['.##..##.', '########', '########', '########', '.######.', '..####..', '...##...', DARK]);
    expect(rows(t.run(0.1))).toEqual([DARK, '..#..#..', '.######.', '.######.', '..####..', '...##...', DARK, DARK]);
    expect(t.notes).toEqual([]);
  });
});

describe('colored lights with Adafruit_NeoPixel', () => {
  const wires = ['u:5V d:5V', 'u:GND1 d:GND', 'u:D6 d:DIN'];
  const stick = { u: 'arduino/uno-r3', d: 'adafruit/neopixel-stick-8' } as const;
  const show = (setup: string, loop = '', more = wires, head = '', kind = 'NEO_GRB + NEO_KHZ800') =>
    new Trial(stick, more, `
#include <Adafruit_NeoPixel.h>
#ifdef __AVR__
  #include <avr/power.h>
#endif
#define PIN 6
#define NUMPIXELS 8
Adafruit_NeoPixel pixels(NUMPIXELS, PIN, ${kind});
${head}
void setup() { Serial.begin(115200); pixels.begin(); ${setup} }
void loop() { ${loop} }`);

  it('gives every light its color', () => {
    const t = show('pixels.setPixelColor(0, pixels.Color(255, 0, 0)); pixels.setPixelColor(1, 0, 150, 0); pixels.setPixelColor(7, 0x102030); pixels.setPixelColor(8, 255, 0, 0); pixels.show();').run(0.05);
    expect(colors(t)).toEqual(['ff0000', '009600', '000000', '000000', '000000', '000000', '000000', '102030']);
    expect(light(t, '2')).toEqual({ level: 0, color: 0 });
    expect(t.notes).toEqual([]);
  });

  it('lets a light run, only with show()', () => {
    const t = show('', 'pixels.clear(); for (int i = 0; i < NUMPIXELS; i++) { pixels.setPixelColor(i, pixels.Color(0, 150, 0)); pixels.show(); delay(100); }').run(0.25);
    expect(colors(t).filter((c) => c === '009600')).toHaveLength(3);
    expect(colors(show('pixels.fill(0xff0000);').run(0.05))).toEqual(new Array(8).fill('000000'));
  });

  it('fills, darkens and gives colors back', () => {
    const t = show('pixels.setBrightness(127); pixels.fill(pixels.Color(255, 100, 0), 2, 3); pixels.show(); Serial.println(pixels.getPixelColor(2), HEX); Serial.println(pixels.getBrightness()); Serial.println(pixels.numPixels()); Serial.println(pixels.getPixelColor(0));').run(0.05);
    expect(colors(t)).toEqual(['000000', '000000', '7f3200', '7f3200', '7f3200', '000000', '000000', '000000']);
    expect(t.text.split('\n')).toEqual(['FE6400', '127', '8', '0']);
  });

  it('goes around the wheel of colors', () => {
    const t = show('for (int i = 0; i < 6; i++) pixels.setPixelColor(i, pixels.ColorHSV(i * 65536L / 6)); pixels.setPixelColor(6, pixels.ColorHSV(0, 0, 128)); pixels.setPixelColor(7, pixels.gamma32(pixels.Color(255, 128, 0))); pixels.show();').run(0.05);
    expect(colors(t)).toEqual(['ff0000', 'ffff00', '00ff00', '00ffff', '0000ff', 'ff00ff', '808080', 'ff2a00']);
    const r = colors(show('pixels.rainbow(0, 1, 255, 255, false); pixels.show();').run(0.05));
    expect([r[0], r[4]]).toEqual(['ff0000', '00ffff']);
  });

  it('takes 30 microseconds for a light', () => {
    const t = show('unsigned long a = micros(); pixels.show(); unsigned long b = micros(); pixels.show(); unsigned long c = micros(); Serial.println(b - a); Serial.println(c - b);').run(0.05);
    const [first, second] = t.text.split('\n').map(Number) as [number, number];
    expect(first).toBeGreaterThanOrEqual(240);
    expect(first).toBeLessThan(260);
    // Before the next picture the wire has to rest for 300 microseconds.
    expect(second).toBeGreaterThan(530);
    expect(second).toBeLessThan(560);
  });

  it('draws 60 milliamperes for a white light', () => {
    const amps = (color: string) => draws(show(`pixels.fill(${color}); pixels.show();`).run(0.1), '5V');
    expect(amps('0xffffff')).toBeCloseTo(480, -1);
    expect(amps('0x000000')).toBeCloseTo(8, 0);
    expect(amps('0xff0000')).toBeGreaterThan(150);
    expect(amps('0xff0000')).toBeLessThan(175);
  });

  it('draws what the maker of other lights says, also beside a diode', () => {
    const white = (part: string, pin: string) =>
      draws(
        new Trial({ u: 'arduino/uno-r3', d: part }, [`u:5V d:${pin}`, 'u:GND1 d:GND', 'u:D6 d:IN'], '#include <Adafruit_NeoPixel.h>\nAdafruit_NeoPixel pixels(1, 6);\nvoid setup() { pixels.begin(); pixels.fill(0xffffff); pixels.show(); }\nvoid loop() {}').run(0.1),
        pin,
      );
    expect(white('adafruit/neopixel-breadboard', '5V')).toBeCloseTo(36, 0);
    expect(white('adafruit/neokey-breakout', '5V')).toBeCloseTo(60, 0);
  });

  it('goes on from the stick to the ring, on an ESP32', () => {
    const t = new Trial({ u: 'espressif/esp32-devkitc-v4', d: 'adafruit/neopixel-stick-8', e: 'adafruit/neopixel-ring-16' }, ['u:5V d:5V', 'u:GND1 d:GND', 'u:GPIO18 d:DIN', 'd:DOUT e:IN', 'd:5V2 e:V+', 'd:GND2 e:G'], `
#include <Adafruit_NeoPixel.h>
Adafruit_NeoPixel strip = Adafruit_NeoPixel(24, 18, NEO_GRB + NEO_KHZ800);
void setup() {
  strip.begin();
  strip.show();
  strip.setPixelColor(7, strip.Color(0, 0, 255));
  strip.setPixelColor(8, strip.Color(255, 0, 0));
  strip.setPixelColor(23, 255, 255, 0);
  strip.show();
}
void loop() {}`).run(0.05);
    expect(colors(t)[7]).toBe('0000ff');
    const ring = colors(t, 16, 'e');
    expect([ring[0], ring[1], ring[15]]).toEqual(['ff0000', '000000', 'ffff00']);
    expect(t.notes).toEqual([]);
  });

  it('mixes colors before there is a strip', () => {
    const t = show('for (int i = 0; i < 2; i++) pixels.setPixelColor(i, list[i]); pixels.show();', '', wires, 'const uint32_t list[] = { Adafruit_NeoPixel::Color(9, 8, 7), Adafruit_NeoPixel::ColorHSV(21845) };').run(0.05);
    expect(colors(t).slice(0, 2)).toEqual(['090807', '00ff00']);
  });

  it('knows a wrong order of colors and a forgotten show()', () => {
    const red = show('pixels.fill(pixels.Color(255, 0, 0)); pixels.show();', '', wires, '', 'NEO_RGB + NEO_KHZ800').run(0.05);
    expect(colors(red)[0]).toBe('00ff00');
    expect(red.notes).toEqual([expect.stringContaining('NEO_GRB')]);
    const never = show('', 'pixels.setPixelColor(0, 255, 0, 0); delay(500);').run(1.6);
    expect(never.notes).toEqual(['The colors were set but not sent to the lights. Write show() behind the lines with setPixelColor.']);
  });

  it('says why the lights stay dark', () => {
    const wrong = new Trial(stick, wires, '#include <Adafruit_NeoPixel.h>\nAdafruit_NeoPixel p(8, 6);\nvoid setup() { p.fill(255); p.show(); }\nvoid loop() {}').run(0.05);
    expect(colors(wrong)[0]).toBe('000000');
    expect(wrong.notes).toEqual(['The lights stay dark because begin() is missing in setup.']);
    const other = (wire: string) => show('pixels.fill(255); pixels.show();', '', [...wires.slice(0, 2), wire]).run(0.05).notes;
    expect(other('u:D6 d:DOUT')[0]).toMatch(/the wire of pin D6 is at its DOUT, but it belongs to DIN/);
    expect(other('u:D5 d:DIN')[0]).toMatch(/its DIN is connected to D5, but the program uses pin D6/);
  });
});

describe('colored lights with FastLED', () => {
  const wires = ['u:5V d:5V', 'u:GND1 d:GND', 'u:D6 d:DIN'];
  const show = (setup: string, loop = '', head = '', add = 'FastLED.addLeds<WS2812B, DATA_PIN, GRB>(leds, NUM_LEDS);') =>
    new Trial({ u: 'arduino/uno-r3', d: 'adafruit/neopixel-stick-8' }, wires, `
#include <FastLED.h>
#define NUM_LEDS 8
#define DATA_PIN 6
CRGB leds[NUM_LEDS];
${head}
void setup() { Serial.begin(9600); ${add} ${setup} }
void loop() { ${loop} }`);
  const same = (color: string) => new Array(8).fill(color) as string[];

  it('knows colors by name, by number and by their parts', () => {
    const t = show('leds[0] = CRGB::Red; leds[1] = CRGB::Green; leds[2] = 0x0000FF; leds[3] = CRGB(10, 20, 30); leds[4].setRGB(1, 2, 3); leds[5] = leds[0]; leds[6].r = 200; leds[7] = CRGB(0x112233); FastLED.show(); Serial.println(leds[0].r);').run(0.05);
    expect(colors(t)).toEqual(['ff0000', '008000', '0000ff', '0a141e', '010203', 'ff0000', 'c80000', '112233']);
    expect(t.text).toBe('255');
    expect(t.notes).toEqual([]);
  });

  it('blinks as in the first example', () => {
    const t = show('', 'leds[0] = CRGB::White; FastLED.show(); delay(500); leds[0] = CRGB::Black; FastLED.show(); delay(500);').run(0.2);
    expect(colors(t)[0]).toBe('ffffff');
    expect(colors(t.run(0.5))[0]).toBe('000000');
  });

  it('turns hue, saturation and value into a color', () => {
    const t = show('for (int i = 0; i < 6; i++) leds[i] = CHSV(i * 32, 255, 255); leds[6] = CHSV(HUE_RED, 0, 255); CHSV dark(HUE_BLUE, 255, 128); leds[7] = dark; FastLED.show();').run(0.05);
    expect(colors(t)).toEqual(['ff0000', 'ab5500', 'abaa00', '00ff00', '00ab55', '0000ff', 'ffffff', '000040']);
  });

  it('fills, fades and mixes', () => {
    const at = (code: string) => colors(show(`${code} FastLED.show();`).run(0.05));
    expect(at('fill_solid(leds, NUM_LEDS, CRGB::Blue);')).toEqual(same('0000ff'));
    expect(at('fill_solid(leds, 3, CRGB(9, 8, 7));')).toEqual([...same('090807').slice(0, 3), ...same('000000').slice(3)]);
    expect(at('fill_solid(leds, NUM_LEDS, CHSV(96, 255, 255)); fadeToBlackBy(leds, NUM_LEDS, 127);')).toEqual(same('008000'));
    expect(at('fill_rainbow(leds, NUM_LEDS, 0, 32);').map((c) => c.slice(0, 2))).toEqual(['ff', 'ab', 'ab', '01', '01', '01', '56', 'aa']);
    expect(at('fill_gradient_RGB(leds, NUM_LEDS, CRGB::Red, CRGB::Blue);')).toEqual(['ff0000', 'db0024', 'b60049', '92006d', '6d0092', '4900b6', '2400db', '0000ff']);
    expect(at('leds[0] = blend(CRGB::Red, CRGB::Blue, 128); leds[1] = CRGB::White; leds[1].fadeToBlackBy(192); leds[2] = HeatColor(170); leds[3] = CRGB::Red; nblend(leds[3], CRGB::Blue, 255);').slice(0, 4)).toEqual(['7f0080', '3f3f3f', 'ffff00', '0000ff']);
  });

  it('darkens everything and holds the power down', () => {
    expect(colors(show('FastLED.setBrightness(63); fill_solid(leds, NUM_LEDS, CRGB::White); FastLED.show();').run(0.05))).toEqual(same('3f3f3f'));
    const t = show('FastLED.setMaxPowerInVoltsAndMilliamps(5, 200); fill_solid(leds, NUM_LEDS, CRGB::White); FastLED.show();').run(0.05);
    expect(parseInt(colors(t)[0]!.slice(0, 2), 16)).toBeGreaterThan(100);
    expect(parseInt(colors(t)[0]!.slice(0, 2), 16)).toBeLessThan(170);
    expect(colors(show('fill_solid(leds, NUM_LEDS, CRGB::White); FastLED.show();', '', '', 'FastLED.addLeds<NEOPIXEL, DATA_PIN>(leds, NUM_LEDS).setCorrection(TypicalLEDStrip);').run(0.05))).toEqual(same('ffb0f0'));
  });

  it('clears and waits', () => {
    const t = show('fill_solid(leds, NUM_LEDS, CRGB::Red); FastLED.delay(100); FastLED.clear(); Serial.println(leds[0].r); FastLED.show(); Serial.println(millis());').run(0.05);
    expect(colors(t)).toEqual(same('ff0000'));
    expect(colors(t.run(0.1))).toEqual(same('000000'));
    const [r, ms] = t.text.split('\n').map(Number);
    expect(r).toBe(0);
    expect(ms).toBeGreaterThanOrEqual(100);
    expect(ms).toBeLessThan(105);
  });

  it('does something every few milliseconds', () => {
    // The macro belongs to the library, but it cannot bring one along yet.
    const t = show('', 'EVERY_N_MILLISECONDS(20) { hue++; } EVERY_N_MILLISECONDS(100) { Serial.println(hue); } fill_solid(leds, NUM_LEDS, CHSV(hue, 255, 255)); FastLED.show();', '#undef EVERY_N_MILLISECONDS\n#define EVERY_N_MILLISECONDS(n) if (every_n_(n))\nuint8_t hue = 0;').run(0.45);
    const list = t.text.split('\n').map(Number);
    expect(list.length).toBeGreaterThanOrEqual(4);
    expect(Math.abs(list[3]! - 20)).toBeLessThanOrEqual(3);
  });

  it('mixes colors with signs', () => {
    const t = show(`leds[0] = CRGB::Red; leds[0] += CRGB::Blue; leds[1] = CRGB(100, 50, 20); leds[1] -= CRGB(40, 60, 0);
      leds[2] = CRGB(10, 0, 0) + CRGB(0, 20, 0); leds[3] = CRGB::Red; leds[3] |= CRGB(0, 0, 9);
      Serial.print(leds[0] == CRGB(255, 0, 255)); Serial.println(leds[0] == leds[1]); FastLED.show();`).run(0.05);
    expect(colors(t).slice(0, 4)).toEqual(['ff00ff', '3c0014', '0a1400', 'ff0009']);
    expect(t.text).toBe('10');
  });

  it('does something every few milliseconds', () => {
    const t = show('', 'EVERY_N_MILLISECONDS(100) { Serial.print("a"); } EVERY_N_SECONDS(1) Serial.print("b"); delay(5);').run(2.05);
    expect(t.text.replace(/b/g, '').length).toBeGreaterThan(17);
    expect(t.text.replace(/b/g, '').length).toBeLessThan(22);
    expect(t.text.replace(/a/g, '').length).toBeLessThan(3);
  });

  it('takes its colors from a palette', () => {
    // From the example ColorPalette: a palette of two colors, one of the finished ones, and one from the flash memory.
    const t = show(`now = CRGBPalette16(CRGB::Red, CRGB::Blue); leds[0] = ColorFromPalette(now, 0); leds[1] = ColorFromPalette(now, 255, 255, NOBLEND); leds[2] = ColorFromPalette(now, 0, 127);
      now = flag; leds[3] = ColorFromPalette(now, 16, 255, LINEARBLEND); leds[4] = ColorFromPalette(now, 24, 255, LINEARBLEND);
      now = HeatColors_p; leds[5] = ColorFromPalette(now, 0); leds[6] = ColorFromPalette(now, 240); leds[7] = HeatColor(240); FastLED.show();`, '', `
CRGBPalette16 now;
const TProgmemPalette16 flag PROGMEM = { CRGB::Red, CRGB::White, CRGB::Black, CRGB::Black, CRGB::Red, CRGB::White, CRGB::Black, CRGB::Black, CRGB::Red, CRGB::Red, CRGB::White, CRGB::White, CRGB::Black, CRGB::Black, CRGB::Black, CRGB::Black };`).run(0.05);
    const [first, last, dark, white, half, cold, hot] = colors(t);
    expect([first, last, white, cold, hot]).toEqual(['ff0000', '0000ff', 'ffffff', '000000', 'ffffff']);
    expect(dark).toMatch(/^(7f|80)0000$/);
    // Halfway between white and black.
    expect(half).toMatch(/^(7f|80)\1\1$/);
    expect(t.notes).toEqual([]);
  });

  it('fills with a course of colors and shrinks colors with signs', () => {
    const t = show('fill_gradient_RGB(leds, 5, CRGB(0, 0, 0), CRGB(200, 100, 40)); leds[5] = CRGB(200, 100, 50); leds[5] /= 2; leds[6] = CRGB(200, 100, 50); leds[6] %= 128; leds[7] = CRGB(200, 100, 50); leds[7] *= 2; FastLED.show();').run(0.05);
    const near = (color: string, r: number, g: number, b: number) => [r, g, b].every((v, i) => Math.abs(parseInt(color.slice(i * 2, i * 2 + 2), 16) - v) <= 2);
    const seen = colors(t);
    expect([near(seen[0]!, 0, 0, 0), near(seen[2]!, 100, 50, 20), near(seen[4]!, 200, 100, 40)], seen.join()).toEqual([true, true, true]);
    expect([near(seen[5]!, 100, 50, 25), near(seen[6]!, 100, 50, 25), seen[7]], seen.join()).toEqual([true, true, 'ffc864']);
  });

  it('runs a moving light on an ESP32', () => {
    const t = new Trial({ u: 'espressif/esp32-devkitc-v4', d: 'adafruit/neopixel-ring-16' }, ['u:5V d:V+', 'u:GND1 d:G', 'u:GPIO5 d:IN'], `
#include <FastLED.h>
#define LED_PIN 5
#define NUM_LEDS 16
#define BRIGHTNESS 255
#define LED_TYPE WS2812B
#define COLOR_ORDER GRB
CRGB leds[NUM_LEDS];
CRGB color = CRGB::Orange;
void paint(CRGB c, int from) { leds[from % NUM_LEDS] = c; }
void setup() {
  FastLED.addLeds<LED_TYPE, LED_PIN, COLOR_ORDER>(leds, NUM_LEDS).setCorrection(UncorrectedColor);
  FastLED.setBrightness(BRIGHTNESS);
}
int at = 0;
void loop() {
  fadeToBlackBy(leds, NUM_LEDS, 128);
  paint(color, at);
  if (at == 1) paint(CRGB::Blue, 8);
  at++;
  FastLED.show();
  delay(100);
}`).run(0.15);
    expect(colors(t, 16).slice(0, 3)).toEqual(['7f5200', 'ffa500', '000000']);
    expect(colors(t, 16)[8]).toBe('0000ff');
    expect(t.notes).toEqual([]);
  });

  it('knows palettes by number, long names of colours and lists of patterns', () => {
    const t = new Trial({ u: 'arduino/uno-r3', d: 'adafruit/neopixel-stick-8' }, wires, `#include <FastLED.h>
CRGB leds[8];
CRGBPalette16 palette;
int pick = 0;
void red() { leds[0].red = 255; }
void mixed() { palette[2] = CRGB(9, 8, 7); leds[0] = palette[2]; leds[1].green = palette[2].red; CHSV c(1, 2, 3); leds[2].blue = c.hue + c.val; random16_add_entropy(random()); FastLED.show(); }
void (*patterns[])() = {red, mixed};
void setup() { FastLED.addLeds<WS2812B, 6, GRB>(leds, 8); pick = 1; patterns[pick](); }
void loop() {}`).run(0.05);
    expect(colors(t).slice(0, 3)).toEqual(['090807', '000900', '000004']);
  });

  it('says what is missing', () => {
    expect(show('FastLED.show();', '', '', '').run(0.05).notes[0]).toMatch(/addLeds<…>\(…\) is missing/);
    const mixed = show('leds[0] = CRGB::Red; FastLED.show();', '', '', 'FastLED.addLeds<WS2812B, DATA_PIN>(leds, NUM_LEDS);').run(0.05);
    expect(colors(mixed)[0]).toBe('00ff00');
    expect(mixed.notes[0]).toMatch(/expect green first/);
    expect(() => show('fill_solid(leds, 10, CRGB::Red);').run(0.05)).toThrow(/room for 8 lights, but 10/);
  });
});
