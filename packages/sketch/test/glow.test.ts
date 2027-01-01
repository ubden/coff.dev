import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

type Lit = { level: number; color?: number } | undefined;
const light = (t: Trial, name: string, uid = 'd') => t.rig.wiring.device(uid)?.light(name) as Lit;
const on = (t: Trial, name: string, uid = 'd') => (light(t, name, uid)?.level ?? 0) > 0;
/** The dots of a matrix as text, a line for each row. */
const field = (t: Trial, cols: number, rows = 8, uid = 'd') => Array.from({ length: rows }, (_, y) => Array.from({ length: cols }, (_, x) => (on(t, `${y},${x}`, uid) ? '#' : '.')).join(''));
/** Which hints the person got. */
const hints = (t: Trial) => [...t.board.notes.keys()];
const draws = (t: Trial, pin: string, uid = 'd') => t.rig.bench.rest().amps(uid, pin) * 1000;

const SIGNS: Record<string, string> = { abcdef: '0', bc: '1', abdeg: '2', abcdg: '3', bcfg: '4', acdfg: '5', acdefg: '6', abc: '7', abcdefg: '8', abcdfg: '9', g: '-', '': ' ', abcefg: 'A', cdefg: 'b', adef: 'C', bcdeg: 'd', adefg: 'E', aefg: 'F', bcefg: 'H', def: 'L', abefg: 'P', bcdef: 'U', d: '_' };
/** What digits show. A point behind a digit is a point. */
const digits = (t: Trial, names: readonly string[], uid = 'd') =>
  names.map((n) => {
    const bars = [...'abcdefg'].filter((b) => on(t, n + b, uid)).join('');
    return (SIGNS[bars] ?? `<${bars}>`) + (on(t, `${n}dp`, uid) ? '.' : '');
  }).join('');

describe('rows of MAX7219', () => {
  const panel = { u: 'arduino/uno-r3', d: 'generic/max7219-4in1' } as const;
  const wires = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D11 d:DIN', 'u:D13 d:CLK', 'u:D10 d:CS'];
  const md = (setup: string, loop = '', make = 'MD_MAX72XX mx = MD_MAX72XX(MD_MAX72XX::FC16_HW, 10, 4);', more = wires, parts: Record<string, string> = panel) =>
    new Trial(parts as typeof panel, more, `
#include <MD_MAX72xx.h>
#include <SPI.h>
#define HARDWARE_TYPE MD_MAX72XX::FC16_HW
${make}
void setup() { Serial.begin(9600); ${setup} }
void loop() { ${loop} }`);
  const empty = '.'.repeat(32);

  it('sets points where they belong', () => {
    const t = md('mx.begin(); mx.setPoint(0, 0, true); mx.setPoint(7, 31, true); mx.setPoint(3, 8, true); Serial.println(mx.getColumnCount()); Serial.println(mx.getPoint(3, 8)); Serial.println(mx.getPoint(3, 9)); mx.setPoint(8, 0, true);').run(0.1);
    // Column 0 is on the right, row 0 on top.
    expect(field(t, 32)).toEqual([`${'.'.repeat(31)}#`, empty, empty, `${'.'.repeat(23)}#........`, empty, empty, empty, `#${'.'.repeat(31)}`]);
    expect(t.text).toBe('32\n1\n0');
    expect(t.notes).toEqual([]);
  });

  it('works with three wires on any pins, and so does the module with one matrix', () => {
    const t = md('mx.begin(); mx.setRow(0, 2, 0xF0); mx.setColumn(0, 0, 0x03);', '', 'MD_MAX72XX mx(HARDWARE_TYPE, 7, 6, 5, 1);', ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D7 d:DIN', 'u:D6 d:CLK', 'u:D5 d:CS'], { ...panel, d: 'generic/max7219-8x8' }).run(0.1);
    expect(field(t, 8)).toEqual(['.......#', '.......#', '####....', '........', '........', '........', '........', '........']);
    expect(t.notes).toEqual([]);
  });

  it('writes letters and moves the picture', () => {
    const t = md('mx.begin(); mx.control(MD_MAX72XX::INTENSITY, 15); Serial.println(mx.setChar(31, \'L\')); mx.setChar(24, \'!\');', 'delay(100); mx.transform(MD_MAX72XX::TSL); delay(100); mx.transform(MD_MAX72XX::TSD);').run(0.1);
    const row = (y: number) => field(t, 32)[y]!.slice(0, 8);
    expect(t.text).toBe('5');
    expect(row(0)).toBe('#......#');
    expect(row(6)).toBe('#####..#');
    expect(light(t, '0,0')!.level).toBeCloseTo(Math.sqrt(31 / 32), 3);
    t.run(0.05);
    expect(row(0)).toBe('......#.');
    expect(row(6)).toBe('####..#.');
    t.run(0.1);
    expect([row(0), row(1), row(7)]).toEqual(['........', '......#.', '####..#.']);
  });

  it('turns, mirrors and inverts', () => {
    const first = (how: string) => field(md(`mx.begin(); mx.setRow(0, 0, 0xE0); mx.transform(0, MD_MAX72XX::${how});`).run(0.1), 32).map((r) => r.slice(24));
    const off = '........';
    expect(first('TFLR')).toEqual(['.....###', off, off, off, off, off, off, off]);
    expect(first('TFUD')).toEqual([off, off, off, off, off, off, off, '###.....']);
    expect(first('TRC')).toEqual(['.......#', '.......#', '.......#', off, off, off, off, off]);
    expect(first('TINV')).toEqual(['...#####', ...new Array<string>(7).fill('########')]);
  });

  it('lets a program talk to the four chips itself', () => {
    const t = new Trial(panel, wires, `
#include <SPI.h>
void all(byte place, byte value) { digitalWrite(10, LOW); for (int i = 0; i < 4; i++) { SPI.transfer(place); SPI.transfer(value); } digitalWrite(10, HIGH); }
void setup() {
  pinMode(10, OUTPUT); digitalWrite(10, HIGH); SPI.begin();
  all(0x0F, 0); all(0x0B, 7); all(0x09, 0); all(0x0A, 0); for (int i = 1; i < 9; i++) all(i, 0); all(0x0C, 1);
  // The first two bytes go through to the last chip, on the left.
  digitalWrite(10, LOW); SPI.transfer(1); SPI.transfer(0x80); SPI.transfer(0); SPI.transfer(0); SPI.transfer(0); SPI.transfer(0); SPI.transfer(2); SPI.transfer(0x01); digitalWrite(10, HIGH);
}
void loop() {}`).run(0.05);
    expect(field(t, 32).slice(0, 3)).toEqual([`#${'.'.repeat(31)}`, `${'.'.repeat(31)}#`, empty]);
    // Four chips that are awake, and two lights.
    expect(draws(t, 'VCC')).toBeCloseTo(32, 0);
  });

  it('sends the columns of a text that moves, one after the other', () => {
    // The usual way to scroll with this library: it asks for the next column, and tells what falls out on the left.
    const t = md('mx.begin(); mx.setColumn(31, 0x81); mx.setShiftDataInCallback(next); mx.setShiftDataOutCallback(gone);', 'if (millis() - last >= 50) { last = millis(); mx.transform(MD_MAX72XX::TSL); }', `
MD_MAX72XX mx = MD_MAX72XX(MD_MAX72XX::FC16_HW, 10, 4);
unsigned long last = 0;
uint8_t letter[COL_SIZE], at = 0, wide = 0;
uint8_t next(uint8_t dev, MD_MAX72XX::transformType_t t) {
  if (at >= wide) { wide = mx.getChar('L', sizeof(letter) / sizeof(letter[0]), letter); at = 0; }
  return letter[at++];
}
void gone(uint8_t dev, MD_MAX72XX::transformType_t t, uint8_t col) { if (col) { Serial.print(dev); Serial.print(' '); Serial.print(col); } }`).run(0.275);
    expect(field(t, 32)[0]!.slice(24)).toBe('...#....');
    expect(field(t, 32)[6]!.slice(24)).toBe('...#####');
    expect(t.text).toBe('3 129');
    expect(t.notes).toEqual([]);
  });

  it('says what is wrong with the program', () => {
    expect(hints(md('mx.setPoint(0, 0, true);').run(0.05))).toEqual(['md begin']);
    expect(hints(md('mx.begin();', '', 'MD_MAX72XX mx(HARDWARE_TYPE, 10, 1);').run(0.05))).toEqual(['md count']);
    expect(hints(md('mx.begin(); mx.setChar(31, 65);', '', 'MD_MAX72XX mx(MD_MAX72XX::GENERIC_HW, 10, 4);').run(0.05))).toEqual(['md kind']);
  });

  const parola = (setup: string, loop = '', parts: Record<string, string> = panel, more = wires, top = '') =>
    new Trial(parts as typeof panel, more, `
#include <MD_Parola.h>
#include <MD_MAX72xx.h>
#include <SPI.h>
#define HARDWARE_TYPE MD_MAX72XX::FC16_HW
#define MAX_DEVICES 4
#define CS_PIN ${parts.u === 'arduino/uno-r3' ? 10 : 5}
MD_Parola P = MD_Parola(HARDWARE_TYPE, CS_PIN, MAX_DEVICES);
${top}
void setup() { Serial.begin(9600); P.begin(); ${setup} }
void loop() { ${loop} }`);
  const still = (t: Trial) => field(t, 32).join('\n');
  const middle = still(parola('P.setTextAlignment(PA_CENTER); P.print("Hi");').run(0.1));

  it('prints a text in the middle, on the left and on the right', () => {
    const at = (align: string) => {
      const lines = field(parola(`P.setTextAlignment(${align}); P.print("Hi");`).run(0.1), 32);
      const lit = Array.from({ length: 32 }, (_, x) => lines.some((l) => l[x] === '#'));
      return [lit.indexOf(true), lit.lastIndexOf(true)];
    };
    // H is five columns wide, i three, with one column between them.
    expect(at('PA_LEFT')).toEqual([0, 8]);
    expect(at('PA_CENTER')).toEqual([11, 19]);
    expect(at('PA_RIGHT')).toEqual([23, 31]);
    expect(middle.split('\n').slice(0, 7).map((l) => l.slice(11, 20))).toEqual(['#...#..#.', '#...#....', '#...#.##.', '#####..#.', '#...#..#.', '#...#..#.', '#...#.###']);
  });

  it('scrolls a text from right to left at the speed that was asked for', () => {
    const t = parola('P.displayText("Hi", PA_CENTER, 50, 1000, PA_SCROLL_LEFT, PA_SCROLL_LEFT);', 'if (P.displayAnimate()) { Serial.println(millis()); P.displayReset(); }').run(0.6);
    const now = field(t, 32)[0]!;
    // The text enters on the right and moves a column every 50 ms.
    expect(now.indexOf('#')).toBeGreaterThan(17);
    expect(now.indexOf('#')).toBeLessThan(23);
    t.run(1);
    expect(still(t)).toBe(middle);
    // In: 21 steps, then the pause, then 20 steps out.
    t.run(1.8);
    const end = Number(t.text.split('\n')[0]);
    expect(end).toBeGreaterThan(2900);
    expect(end).toBeLessThan(3150);
    expect(t.notes).toEqual([]);
  });

  it.each(['PRINT', 'SCROLL_UP', 'SCROLL_DOWN', 'SCROLL_LEFT', 'SCROLL_RIGHT', 'SLICE', 'MESH', 'FADE', 'DISSOLVE', 'BLINDS', 'RANDOM', 'WIPE', 'WIPE_CURSOR', 'SCAN_HORIZ', 'SCAN_HORIZX', 'SCAN_VERT', 'SCAN_VERTX', 'OPENING', 'OPENING_CURSOR', 'CLOSING', 'CLOSING_CURSOR', 'SCROLL_UP_LEFT', 'SCROLL_UP_RIGHT', 'SCROLL_DOWN_LEFT', 'SCROLL_DOWN_RIGHT', 'GROW_UP', 'GROW_DOWN'])('brings a text in and out with the effect %s', (effect) => {
    const t = parola(`P.displayText("Hi", PA_CENTER, 5, 2000, PA_${effect}, PA_${effect}); while (!P.displayAnimate()) if (millis() > 1500 && millis() < 1520) Serial.print("."); Serial.println(); Serial.println(millis());`).run(1.6);
    expect(still(t)).toBe(middle);
    t.run(2.4);
    expect(Number(t.text.split('\n')[1])).toBeGreaterThanOrEqual(2000);
    expect(still(t).includes('#')).toBe(false);
    expect(t.notes).toEqual([]);
  });

  it('reads the text again after a reset, and shows two zones', () => {
    const two = new Trial(panel, wires, `
#include <MD_Parola.h>
#include <SPI.h>
MD_Parola P(MD_MAX72XX::FC16_HW, 10, 4);
char text[8] = "1";
void setup() { P.begin(2); P.setZone(0, 0, 1); P.setZone(1, 2, 3); P.displayZoneText(0, text, PA_LEFT, 0, 0, PA_PRINT, PA_NO_EFFECT); P.displayZoneText(1, "I", PA_RIGHT, 0, 0, PA_PRINT, PA_NO_EFFECT); }
void loop() { P.displayAnimate(); if (millis() > 100 && P.getZoneStatus(0)) { text[0] = '7'; P.displayReset(0); } }`).run(0.05);
    const first = field(two, 32)[6]!;
    expect(first.slice(0, 16)).toBe('.............###');
    expect(first.slice(16)).toBe('###.............');
    expect(field(two.run(0.1), 32)[0]!.slice(16)).toBe('#####...........');
  });

  it('runs through a list of texts, and brings a picture in front of the text', () => {
    const list = parola('P.displayText(words[0], PA_LEFT, 0, 20, PA_PRINT, PA_NO_EFFECT);', `if (P.displayAnimate()) { i = (i + 1) % ARRAY_SIZE(words); Serial.print(i); P.displayText(words[i], PA_LEFT, 0, 20, PA_PRINT, PA_NO_EFFECT); }`, panel, wires, 'const char *words[] = { "I", "L", "T" };\nuint8_t i = 0;').run(0.11);
    expect(list.text.slice(0, 4)).toBe('1201');
    const picture = parola('P.setSpriteData(ball, 4, 1, ball, 4, 1); P.displayText("", PA_LEFT, 20, 0, PA_SPRITE, PA_SPRITE);', 'P.displayAnimate();', panel, wires, 'const uint8_t PROGMEM ball[] = { 0x18, 0x3C, 0x3C, 0x18 };').run(0.3);
    expect(field(picture, 32).join('').split('#').length - 1).toBe(12);
    expect([...list.notes, ...picture.notes]).toEqual([]);
  });

  it('warns about numbers and about println', () => {
    expect(hints(parola('P.print(21.5);').run(0.1))).toEqual(['parola number']);
    expect(hints(parola('P.print(String(21.5));').run(0.1))).toEqual([]);
    const t = parola('P.println("Hi");').run(0.1);
    expect(hints(t)).toEqual(['parola println']);
    expect(still(t).includes('#')).toBe(false);
  });

  it('shows numbers on eight digits', () => {
    const t = new Trial({ u: 'arduino/uno-r3', d: 'generic/max7219-8-digit' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D12 d:DIN', 'u:D11 d:CLK', 'u:D10 d:CS'], `
#include <LedControl.h>
LedControl lc = LedControl(12, 11, 10, 1);
void setup() {
  lc.shutdown(0, false); lc.setIntensity(0, 8); lc.clearDisplay(0);
  long number = 1234567;
  for (int i = 0; i < 7; i++) { lc.setDigit(0, i, number % 10, i == 2); number /= 10; }
  lc.setChar(0, 7, '-', false);
}
void loop() {}`).run(0.05);
    expect(digits(t, ['left:0', 'left:1', 'left:2', 'left:3', 'right:0', 'right:1', 'right:2', 'right:3'])).toBe('-12345.67');
    expect(t.notes).toEqual([]);
  });

  it('runs on an ESP32 with its own SPI pins', () => {
    const t = parola('P.setTextAlignment(PA_CENTER); P.print("Hi");', '', { u: 'espressif/esp32-devkitc-v4', d: 'generic/max7219-4in1' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:GPIO23 d:DIN', 'u:GPIO18 d:CLK', 'u:GPIO5 d:CS']).run(0.1);
    expect(still(t)).toBe(middle);
  });
});

describe('panel with TM1638', () => {
  const panel = { u: 'arduino/uno-r3', d: 'generic/tm1638-led-key' } as const;
  const wires = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D4 d:STB', 'u:D6 d:CLK', 'u:D7 d:DIO'];
  const eight = ['left:0', 'left:1', 'left:2', 'left:3', 'right:0', 'right:1', 'right:2', 'right:3'];
  const lamps = (t: Trial) => Array.from({ length: 8 }, (_, i) => (on(t, `led${i + 1}`) ? '#' : '.')).join('');
  const plus = (setup: string, loop = '', more = wires) =>
    new Trial(panel, more, `
#include <TM1638plus.h>
TM1638plus tm(4, 6, 7, false);
void setup() { Serial.begin(9600); ${setup} }
void loop() { ${loop} }`);

  it('writes texts and numbers', () => {
    const cases: [string, string][] = [
      ['displayText("HELLO")', 'HELL0   '],
      ['displayText("12.34.5")', '12.34.5   '],
      ['displayIntNum(42)', '00000042'],
      ['displayIntNum(42, false)', '42      '],
      ['displayIntNum(42, false, TMAlignTextRight)', '      42'],
      ['DisplayDecNumNibble(12, 3456, false, TMAlignTextRight)', '  123456'],
      ['displayHex(7, 14)', '       E'],
      ['displayASCII(0, \'5\', DecPointOn)', '5.       '],
      ['displayASCII(1, \'7\', tm.DecPointOff)', ' 7      '],
      ['display7Seg(2, 0b01000000)', '  -     '],
    ];
    for (const [call, shown] of cases) {
      const t = plus(`tm.displayBegin(); tm.${call};`).run(0.1);
      expect(digits(t, eight), call).toBe(shown);
      expect(t.notes).toEqual([]);
    }
  });

  it('switches its lights and reads its buttons', () => {
    const t = plus('tm.displayBegin(); tm.brightness(7);', 'byte b = tm.readButtons(); tm.setLEDs(b << 8); Serial.println(b); delay(50);').run(0.2);
    expect(lamps(t)).toBe('........');
    for (const n of [1, 4, 5, 8]) {
      t.sense('d', { keys: n }).run(0.2);
      expect(lamps(t)).toBe('.'.repeat(n - 1) + '#' + '.'.repeat(8 - n));
      expect(t.text.split('\n').at(-1)).toBe(String(1 << (n - 1)));
    }
    expect(light(t, 'led8')!.level).toBeCloseTo(Math.sqrt(14 / 16), 3);
  });

  it('understands a program that moves the three wires itself', () => {
    const t = new Trial(panel, wires, `
void command(byte value) { digitalWrite(4, LOW); shiftOut(7, 6, LSBFIRST, value); digitalWrite(4, HIGH); }
byte keys() {
  byte all = 0;
  digitalWrite(4, LOW); shiftOut(7, 6, LSBFIRST, 0x42); pinMode(7, INPUT); delayMicroseconds(2);
  for (byte i = 0; i < 4; i++) all |= shiftIn(7, 6, LSBFIRST) << i;
  digitalWrite(4, HIGH); pinMode(7, OUTPUT);
  return all;
}
void setup() {
  Serial.begin(9600); pinMode(4, OUTPUT); pinMode(6, OUTPUT); pinMode(7, OUTPUT); digitalWrite(4, HIGH);
  command(0x40); digitalWrite(4, LOW); shiftOut(7, 6, LSBFIRST, 0xC0); for (int i = 0; i < 16; i++) shiftOut(7, 6, LSBFIRST, i % 2 ? i == 5 : 0x06); digitalWrite(4, HIGH);
  command(0x44); digitalWrite(4, LOW); shiftOut(7, 6, LSBFIRST, 0xC2); shiftOut(7, 6, LSBFIRST, 0x3F); digitalWrite(4, HIGH);
  command(0x8F);
}
void loop() { Serial.println(keys()); delay(100); }`).run(0.05);
    expect(digits(t, eight)).toBe('10111111');
    expect(lamps(t)).toBe('..#.....');
    t.sense('d', { keys: 6 }).run(0.15);
    expect(t.text.split('\n').at(-1)).toBe('32');
  });

  it('works with the older library', () => {
    const t = new Trial(panel, wires, `
#include <TM1638.h>
TM1638 module(7, 6, 4);
void setup() { module.setDisplayToDecNumber(1234, 0b00000100, false); module.setLED(TM1638_COLOR_RED, 0); }
void loop() { if (module.getButtons() == 0b10) module.setDisplayToString("PUSH"); }`).run(0.05);
    expect(digits(t, eight)).toBe('    12.34');
    expect(lamps(t)).toBe('#.......');
    expect(digits(t.sense('d', { keys: 2 }).run(0.05), eight).slice(0, 4)).toBe('PU5H');
  });

  it('says what is missing', () => {
    expect(hints(plus('tm.displayText("HI");').run(0.05))).toEqual(['tm1638 begin']);
    const t = plus('tm.displayBegin(); tm.displayText("HI");', '', ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D4 d:CLK', 'u:D6 d:STB', 'u:D7 d:DIO']).run(0.05);
    expect(digits(t, eight)).toBe('        ');
    expect(t.notes[0]).toMatch(/STB/);
  });

  it('draws current by what is lit', () => {
    expect(draws(plus('tm.displayBegin();').run(0.1), 'VCC')).toBeLessThan(2);
    const all = draws(plus('tm.displayBegin(); tm.brightness(7); tm.displayText("8.8.8.8.8.8.8.8."); tm.setLEDs(0xFF00);').run(0.1), 'VCC');
    expect(all).toBeGreaterThan(115);
    expect(all).toBeLessThan(126);
  });
});

describe('displays with HT16K33', () => {
  const uno = (part: string) => ({ u: 'arduino/uno-r3', d: `adafruit/${part}` });
  const wires = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:SDA d:SDA', 'u:SCL d:SCL'];
  const program = (cls: string, setup: string, loop = '', begin = 'matrix.begin(0x70);') => `
#include <Wire.h>
#include <Adafruit_GFX.h>
#include "Adafruit_LEDBackpack.h"
${cls} matrix = ${cls}();
void setup() { Serial.begin(9600); ${begin} ${setup} }
void loop() { ${loop} }`;
  const four = ['0', '1', '2', '3'];
  const seven = (setup: string, loop = '', begin?: string) => new Trial(uno('seven-segment-backpack-056'), wires, program('Adafruit_7segment', `${setup} matrix.writeDisplay();`, loop, begin));

  it('writes numbers the way the library does', () => {
    const cases: [string, string][] = [
      ['matrix.print(1234)', '1234'],
      ['matrix.print(7)', '   7'],
      ['matrix.print(-42)', ' -42'],
      ['matrix.print(12.345)', '12.35'],
      ['matrix.print(3.14159, 3)', '3.142'],
      ['matrix.print(-12.345)', '-12.3'],
      ['matrix.print(0.5)', ' 0.50'],
      ['matrix.print(12345)', '----'],
      ['matrix.print(0xBEEF, HEX)', 'bEEF'],
      ['matrix.print("HELP")', 'HELP'],
      ['matrix.println("12"); matrix.print("34")', '34  '],
      ['matrix.writeDigitNum(3, 5, true)', '  5. '],
      ['matrix.writeDigitRaw(4, 0x40)', '   -'],
      ['matrix.printError()', '----'],
    ];
    for (const [call, shown] of cases) {
      const t = seven(`${call};`).run(0.1);
      expect(digits(t, four), call).toBe(shown);
      expect(t.notes).toEqual([]);
    }
  });

  it('shows a clock with its colon, dimmed and blinking', () => {
    const t = seven('matrix.print(1259); matrix.drawColon(true); matrix.setBrightness(3); matrix.blinkRate(HT16K33_BLINK_1HZ);').run(0.1);
    const phases = new Set<string>();
    for (let i = 0; i < 20; i++) phases.add(digits(t.run(0.1), four) + (on(t, 'colon') ? ':' : ''));
    expect([...phases].sort()).toEqual(['    ', '1259:']);
    const level = Math.max(...Array.from({ length: 10 }, () => light(t.run(0.1), 'colon')!.level));
    expect(level).toBeCloseTo(0.5, 3);
  });

  it('tells the time on the large digits, whose dots stand elsewhere', () => {
    const t = new Trial(uno('seven-segment-backpack-12'), ['u:5V d:Vin', 'u:5V d:Vio', ...wires.slice(1)], program('Adafruit_7segment', '', `
  matrix.print(958, DEC);
  matrix.writeDigitRaw(2, 0x02 | (millis() < 500 ? 0x08 : 0x04));
  matrix.writeDisplay(); delay(600);`)).run(0.1);
    expect(digits(t, ['left:0', 'left:1', 'right:0', 'right:1'])).toBe(' 958');
    const dots = () => ['colon', 'left-up', 'left-down', 'point'].map((n) => on(t, n));
    expect(dots()).toEqual([true, true, false, false]);
    t.run(0.6);
    expect(dots()).toEqual([true, false, true, false]);
    expect(t.notes).toEqual([]);
  });

  it('draws on the matrices the right way round', () => {
    const code = 'matrix.drawPixel(0, 0, LED_ON); matrix.drawLine(2, 7, 7, 7, LED_ON); matrix.drawPixel(7, 1, LED_ON); matrix.writeDisplay();';
    for (const part of ['mini-8x8-matrix-backpack', 'small-8x8-matrix-backpack-12']) {
      const t = new Trial(uno(part), wires, program('Adafruit_8x8matrix', code)).run(0.1);
      expect(field(t, 8)).toEqual(['#.......', '.......#', '........', '........', '........', '........', '........', '..######']);
      expect(t.notes).toEqual([]);
    }
    const turned = new Trial(uno('mini-8x8-matrix-backpack'), wires, program('Adafruit_8x8matrix', `matrix.setRotation(1); ${code}`)).run(0.1);
    expect(field(turned, 8)[0]).toBe('.......#');
    expect(field(turned, 8)[2]).toBe('#.......');
  });

  it('writes along the two boards with two matrices, each with its own class', () => {
    const code = 'matrix.setRotation(1); matrix.setTextWrap(false); matrix.setCursor(0, 0); matrix.print("L!"); matrix.drawPixel(15, 7, LED_ON); matrix.writeDisplay();';
    const text = [...new Array<string>(5).fill('#.......#.......'), '#...............', '#####...#.......', '...............#'];
    const long = new Trial(uno('matrix-16x8-backpack-12'), wires, program('Adafruit_8x16matrix', code)).run(0.1);
    expect(field(long, 16)).toEqual(text);
    const wing = { u: 'raspberry-pi/pico', d: 'adafruit/featherwing-matrix-8x16' };
    const at = ['u:3V3 d:3V', 'u:GND1 d:GND', 'u:GP4 d:SDA', 'u:GP5 d:SCL'];
    // The lights of this board are named as it stands upright, and it lies turned to the right.
    const lying = (t: Trial) => { const up = field(t, 8, 16); return Array.from({ length: 8 }, (_, y) => Array.from({ length: 16 }, (_, x) => up[15 - x]![y]).join('')); };
    const short = new Trial(wing, at, program('Adafruit_8x16minimatrix', code)).run(0.1);
    expect(lying(short)).toEqual(text);
    expect([long.notes, short.notes]).toEqual([[], []]);
    expect(field(new Trial(wing, at, program('Adafruit_8x16minimatrix', 'matrix.drawPixel(1, 0, LED_ON); matrix.writeDisplay();')).run(0.1), 8, 16)[0]).toBe('.#......');
    expect(lying(new Trial(wing, at, program('Adafruit_8x16matrix', code)).run(0.1))).not.toEqual(text);
    const clock = new Trial({ ...wing, d: 'adafruit/featherwing-seven-segment-056' }, at, program('Adafruit_7segment', 'matrix.print(1234); matrix.writeDisplay();')).run(0.1);
    expect(digits(clock, four)).toBe('1234');
  });

  it('knows three colors', () => {
    const t = new Trial(uno('bicolor-8x8-matrix-backpack'), wires, program('Adafruit_BicolorMatrix', 'matrix.drawPixel(0, 0, LED_RED); matrix.drawPixel(1, 0, LED_YELLOW); matrix.drawPixel(2, 0, LED_GREEN); matrix.fillRect(0, 7, 8, 1, LED_GREEN); matrix.drawPixel(7, 7, LED_OFF); matrix.writeDisplay();')).run(0.1);
    expect(['0,0', '0,1', '0,2'].map((n) => light(t, n)!.color!.toString(16))).toEqual(['ff3b2e', 'ffff3f', '3fd63f']);
    expect(field(t, 8)[7]).toBe('#######.');
  });

  it('answers a program that writes the registers itself, also at another address and on an ESP32', () => {
    const code = (pins: string) => `
#include <Wire.h>
void order(byte b) { Wire.beginTransmission(0x73); Wire.write(b); Wire.endTransmission(); }
void setup() {
  Serial.begin(115200); Wire.begin(${pins}); order(0x21);
  Wire.beginTransmission(0x73); Wire.write(0x00); for (int i = 0; i < 16; i++) Wire.write(i == 0 ? 0x06 : i == 4 ? 0x1E : i == 8 ? 0x3F : 0); Serial.println(Wire.endTransmission());
  order(0xEF); order(0x81);
  Wire.beginTransmission(0x73); Wire.write(0x04); Wire.endTransmission(); Wire.requestFrom(0x73, 2); Serial.println(Wire.read(), HEX);
  Wire.beginTransmission(0x73); Wire.write(0x40); Wire.endTransmission(); Wire.requestFrom(0x73, 6); Serial.println(Wire.read());
}
void loop() {}`;
    const big = { u: 'espressif/esp32-devkitc-v4', d: ['adafruit/seven-segment-backpack-12', { address: '0x73' }] } as never;
    const t = new Trial(big, ['u:3V3 d:Vin', 'u:3V3 d:Vio', 'u:GND1 d:GND', 'u:GPIO21 d:SDA', 'u:GPIO22 d:SCL'], code('21, 22')).run(0.1);
    expect(t.text).toMatch(/0\n1E\n0$/);
    expect(digits(t, ['left:0', 'left:1', 'right:0', 'right:1'])).toBe('1  0');
    expect(['colon', 'left-up', 'left-down', 'point'].map((n) => on(t, n))).toEqual([true, true, true, true]);
    expect(t.notes).toEqual([]);
  });

  it('shows chance until its memory is cleared', () => {
    const t = new Trial(uno('mini-8x8-matrix-backpack'), wires, `
#include <Wire.h>
void order(byte b) { Wire.beginTransmission(0x70); Wire.write(b); Wire.endTransmission(); }
void setup() { Wire.begin(); order(0x81); }
void loop() { delay(100); order(0x21); order(0x81); delay(1000); }`).run(0.05);
    const count = () => field(t, 8).join('').replaceAll('.', '').length;
    expect(count()).toBe(0);
    t.run(0.2);
    expect(count()).toBeGreaterThan(10);
  });

  it('says what is missing', () => {
    expect(hints(seven('matrix.print(1);', '', '').run(0.1))).toEqual(['backpack begin']);
    const t = seven('Serial.println(matrix.begin(0x71));', '', '').run(0.1);
    expect(t.text).toBe('0');
    expect(t.notes[0]).toMatch(/0x71/);
  });

  it('draws current by how many lights are on', () => {
    const amps = (setup: string) => draws(new Trial(uno('mini-8x8-matrix-backpack'), wires, program('Adafruit_8x8matrix', `${setup} matrix.writeDisplay();`)).run(0.1), 'VCC');
    expect(amps('')).toBeCloseTo(1, 1);
    const all = amps('matrix.fillScreen(LED_ON);');
    expect(all).toBeGreaterThan(170);
    expect(all).toBeLessThan(179);
    expect(amps('matrix.fillScreen(LED_ON); matrix.setBrightness(0);')).toBeCloseTo(12, 0);
  });
});

/** The picture on a display as text: # where a dot is much darker or brighter than the first dot of the glass. */
const glass = (t: Trial, uid = 'd') => {
  const p = t.rig.wiring.device(uid)?.picture();
  if (!p) return undefined;
  const at = (x: number, y: number) => [...p.pixels.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 4)] as [number, number, number, number];
  return { width: p.width, height: p.height, at };
};

describe('Nokia display with PCD8544', () => {
  const uno = { u: 'arduino/uno-r3', d: 'generic/nokia-5110-84x48' } as const;
  const wires = ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:3V3 d:BL', 'u:D13 d:CLK', 'u:D11 d:DIN', 'u:D5 d:DC', 'u:D4 d:CE', 'u:D3 d:RST'];
  const nokia = (setup: string, loop = '', more = wires, make = 'Adafruit_PCD8544 display = Adafruit_PCD8544(5, 4, 3);', parts: Record<string, string> = uno) =>
    new Trial(parts as typeof uno, more, `
#include <SPI.h>
#include <Adafruit_GFX.h>
#include <Adafruit_PCD8544.h>
${make}
void setup() { Serial.begin(9600); ${setup} }
void loop() { ${loop} }`);
  /** Whether a dot of the 84 x 48 is dark. The glass is larger. */
  const dark = (t: Trial, x: number, y: number) => glass(t)!.at(x + 13, y + 8)[1] < 100;

  it('shows letters, turned pictures and the other way round', () => {
    const t = nokia('display.begin(); display.setContrast(57); display.clearDisplay(); display.setTextColor(BLACK); display.print("L"); display.drawPixel(83, 47, BLACK); display.display(); Serial.println(display.getPixel(83, 47)); Serial.println(display.getContrast());').run(0.2);
    expect(t.notes).toEqual([]);
    expect(t.text).toBe('1\n57');
    expect([dark(t, 0, 0), dark(t, 1, 0), dark(t, 0, 6), dark(t, 4, 6), dark(t, 83, 47), dark(t, 82, 47)]).toEqual([true, false, true, true, true, false]);
    // The light is blue, and round the dots there is only glass.
    const [r, , b, a] = glass(t)!.at(3, 30);
    expect([b > r, a, glass(t)!.at(0, 0)[3]]).toEqual([true, 255, 0]);
    const turned = nokia('display.begin(57); display.clearDisplay(); display.setRotation(1); display.drawPixel(0, 0, BLACK); display.invertDisplay(true); display.display(); Serial.println(display.width());').run(0.2);
    // This library turns to the left: the first dot lies in the corner below.
    expect([dark(turned, 0, 47), dark(turned, 0, 0), dark(turned, 83, 47)]).toEqual([false, true, true]);
    expect(turned.text).toBe('48');
  });

  it('listens to plain bytes as the data sheet says', () => {
    const t = nokia(`pinMode(3, OUTPUT); pinMode(4, OUTPUT); pinMode(5, OUTPUT); digitalWrite(4, HIGH); digitalWrite(3, LOW); delay(1); digitalWrite(3, HIGH);
      pinMode(11, OUTPUT); pinMode(13, OUTPUT);
      put(0, 0x21); put(0, 0xB9); put(0, 0x14); put(0, 0x20); put(0, 0x0C);
      for (int i = 0; i < 504; i++) put(1, 0);
      put(0, 0x80 | 83); put(0, 0x45); put(1, 0x01); put(1, 0x02);
      put(0, 0x22); put(0, 0x80 | 10); put(0, 0x45); put(1, 0x80); put(1, 0x40);`, '', wires, `
void put(int dc, byte b) { digitalWrite(5, dc); digitalWrite(4, LOW); shiftOut(11, 13, MSBFIRST, b); digitalWrite(4, HIGH); }`).run(0.3);
    // After the last place comes the first one, along the row or along the column.
    expect([dark(t, 83, 40), dark(t, 0, 1), dark(t, 10, 47), dark(t, 11, 6), dark(t, 1, 1)]).toEqual([true, true, true, true, false]);
  });

  it('is pale or black with a wrong contrast, and says so', () => {
    const at = (contrast: number) => {
      const t = nokia(`display.begin(); display.setContrast(${contrast}); display.clearDisplay(); display.fillRect(0, 0, 10, 10, BLACK); display.display();`).run(0.2);
      return { on: glass(t)!.at(15, 10)[1], off: glass(t)!.at(50, 40)[1], note: hints(t) };
    };
    const [low, good, high] = [at(20), at(57), at(110)];
    expect(low.on).toBe(low.off);
    expect(good.off - good.on).toBeGreaterThan(70);
    expect(high.off).toBe(high.on);
    expect([low.note, good.note, high.note]).toEqual([['nokia contrast'], [], ['nokia contrast']]);
  });

  it('stays readable with the contrast of the well-known example, and explains a missing display()', () => {
    const t = nokia('display.begin(); display.setContrast(75); display.clearDisplay(); display.fillRect(0, 0, 10, 10, BLACK); display.display();').run(0.2);
    expect(glass(t)!.at(50, 40)[1] - glass(t)!.at(15, 10)[1]).toBeGreaterThan(20);
    expect(t.notes).toEqual([]);
    const forgot = nokia('display.begin(57);', 'display.clearDisplay(); display.setCursor(0, 0); display.print(millis()); delay(200);').run(3);
    expect(hints(forgot)).toEqual(['draft']);
  });

  it('works on an ESP32 with software pins and without its light', () => {
    const t = nokia('display.begin(55); display.clearDisplay(); display.fillScreen(BLACK); display.display();', '', ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO18 d:CLK', 'u:GPIO23 d:DIN', 'u:GPIO16 d:DC', 'u:GPIO17 d:CE', 'u:GPIO4 d:RST'], 'Adafruit_PCD8544 display(18, 23, 16, 17, 4);', { ...uno, u: 'espressif/esp32-devkitc-v4' }).run(0.2);
    expect(t.notes).toEqual([]);
    expect(dark(t, 40, 20)).toBe(true);
    const [r, g, b] = glass(t)!.at(3, 30);
    expect(g > r && g > b).toBe(true);
    expect(draws(t, 'VCC')).toBeCloseTo(0.24, 2);
  });

  it('explains a missing begin() and a wire on the wrong pin', () => {
    expect(hints(nokia('display.print("A"); display.display();').run(0.1))).toEqual(['nokia begin']);
    const t = nokia('display.begin(57); display.display();', '', wires.map((w) => (w === 'u:D5 d:DC' ? 'u:D6 d:DC' : w))).run(0.2);
    expect(hints(t).some((k) => k.endsWith('command'))).toBe(true);
    const never = nokia('display.begin(57); display.clearDisplay(); display.fillScreen(BLACK); display.display();', '', wires.filter((w) => !w.endsWith('RST'))).run(0.2);
    expect(dark(never, 10, 10)).toBe(false);
  });
});

describe('lights with APA102', () => {
  const uno = { u: 'arduino/uno-r3', d: 'generic/apa102-strip-8' } as const;
  const wires = ['u:5V d:5V', 'u:GND1 d:GND', 'u:D11 d:DI', 'u:D13 d:CI'];
  const strip = (setup: string, loop = '', more: string[] = wires, make = 'Adafruit_DotStar strip(8, 11, 13, DOTSTAR_BGR);', parts: Record<string, string> = uno) =>
    new Trial(parts as typeof uno, more, `
#include <SPI.h>
#include <Adafruit_DotStar.h>
${make}
void setup() { Serial.begin(9600); ${setup} }
void loop() { ${loop} }`);
  const color = (t: Trial, n: number, uid = 'd') => light(t, `light:${n}`.slice(6), uid)?.color?.toString(16).padStart(6, '0');

  it('gives each light its color, on two pins or on SPI', () => {
    for (const make of ['Adafruit_DotStar strip(8, 11, 13, DOTSTAR_BGR);', 'Adafruit_DotStar strip(8, DOTSTAR_BGR);', 'Adafruit_DotStar strip = Adafruit_DotStar(8, DOTSTAR_BGR, &SPI);']) {
      const t = strip('strip.begin(); strip.show(); strip.setPixelColor(0, 255, 0, 0); strip.setPixelColor(1, 0x00FF80); strip.setPixelColor(7, strip.Color(0, 0, 51)); strip.show(); Serial.println(strip.getPixelColor(1), HEX); Serial.println(strip.numPixels());', '', wires, make).run(0.1);
      expect([t.notes, t.text]).toEqual([[], 'FF80\n8']);
      expect([color(t, 0), color(t, 1), color(t, 2), color(t, 7)]).toEqual(['ff0000', '00ff80', '000000', '0000ff']);
      expect(light(t, '7')!.level).toBeCloseTo(Math.sqrt(0.2), 2);
      // Eight chips and the colors that are on. The shop names 53 mA for a white light: 1 mA for the chip, a third of the rest for each color.
      expect(draws(t, '5V')).toBeCloseTo(8 + (52 / 3) * (1 + 1 + 128 / 255 + 0.2), 0);
    }
  });

  it('puts the last light out as well, whose zeros run into those of the end', () => {
    const t = strip('strip.begin(); strip.fill(0xFF0000); strip.show(); delay(100); strip.setBrightness(1); strip.clear(); strip.show();').run(0.05);
    expect(color(t, 7)).toBe('ff0000');
    t.run(0.1);
    expect([0, 6, 7].map((n) => light(t, String(n))!.level)).toEqual([0, 0, 0]);
    // The same with plain bytes: E0 00 00 00 for the last light, then only zeros.
    const plain = new Trial(uno, wires, `
#include <SPI.h>
void frame(byte head, byte red) { SPI.transfer(head); SPI.transfer(0); SPI.transfer(0); SPI.transfer(red); }
void all(byte red, byte head) { frame(0, 0); for (int i = 0; i < 8; i++) frame(head, red); frame(0, 0); }
void setup() { SPI.begin(); all(255, 255); delay(100); all(0, 0xE0); }
void loop() {}`).run(0.05);
    expect(color(plain, 7)).toBe('ff0000');
    plain.run(0.1);
    expect([0, 6, 7].map((n) => light(plain, String(n))!.level)).toEqual([0, 0, 0]);
  });

  it('dims without losing the stored colors, and shows rainbows', () => {
    const t = strip('strip.begin(); strip.setBrightness(127); strip.fill(0xFF0000); strip.show(); Serial.println(strip.getPixelColor(3), HEX); delay(100); strip.setBrightness(255); strip.rainbow(0, 1, 255, 255, false); strip.show();').run(0.05);
    expect(light(t, '3')).toEqual({ level: Math.sqrt(127 / 255), color: 0xff0000 });
    t.run(0.1);
    expect(t.text).toBe('FF0000');
    expect(color(t, 0)).toBe('ff0000');
    expect(new Set([0, 1, 2, 3, 4, 5, 6, 7].map((n) => color(t, n))).size).toBe(8);
  });

  it('listens to plain bytes, with five bits for the current', () => {
    const t = new Trial(uno, wires, `
void put(byte b) { shiftOut(11, 13, MSBFIRST, b); }
void frame(byte head, byte b, byte g, byte r) { put(head); put(b); put(g); put(r); }
void setup() {
  pinMode(11, OUTPUT); pinMode(13, OUTPUT);
  frame(0, 0, 0, 0);
  for (int i = 0; i < 8; i++) frame(0xE0 | (i * 4), 0, 255, 0);
  frame(255, 255, 255, 255);
}
void loop() {}`).run(0.2);
    expect([0, 1, 4].map((n) => light(t, String(n)))).toEqual([{ level: 0, color: 0x00ff00 }, { level: Math.sqrt(4 / 31), color: 0x00ff00 }, { level: Math.sqrt(16 / 31), color: 0x00ff00 }]);
  });

  it('fills a square of 64 lights line by line', () => {
    const t = strip('strip.begin(); strip.setBrightness(40); for (int i = 0; i < 8; i++) strip.setPixelColor(i, 255, 0, 0); strip.setPixelColor(56, strip.Color(0, 255, 0)); strip.show();', '', ['u:USB d:5V', 'u:GND_1 d:GND', 'u:MOSI d:DIN', 'u:SCK d:CIN'], 'Adafruit_DotStar strip(64, DOTSTAR_BGR);', { u: 'adafruit/feather-m0-express', d: 'adafruit/dotstar-matrix-8x8' }).run(0.1);
    const lit = Array.from({ length: 64 }, (_, i) => i).filter((i) => (light(t, String(i))?.level ?? 0) > 0);
    expect(lit).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 56]);
    expect([light(t, '0')!.color! >> 16 > 200, (light(t, '56')!.color! >> 8) > 200]).toEqual([true, true]);
    expect(t.notes).toEqual([]);
  });

  it('hands the rest on to the next strip', () => {
    const parts = { u: 'espressif/esp32-devkitc-v4', d: 'generic/apa102-strip-8', e: 'adafruit/dotstar-matrix-8x8' };
    const t = strip('strip.begin(); strip.setPixelColor(7, 0x0000FF); strip.setPixelColor(8, 0x00FF00); strip.setPixelColor(71, 0xFF0000); strip.show();', '', ['u:5V d:5V', 'u:GND1 d:GND', 'u:GPIO23 d:DI', 'u:GPIO18 d:CI', 'd:DO e:DIN', 'd:CO e:CIN', 'd:5V2 e:5V', 'd:GND2 e:GND'], 'Adafruit_DotStar strip(72, 23, 18, DOTSTAR_BGR);', parts).run(0.1);
    expect([color(t, 7), color(t, 0, 'e'), color(t, 1, 'e'), color(t, 63, 'e')]).toEqual(['0000ff', '00ff00', '000000', 'ff0000']);
  });

  it('explains what is missing', () => {
    expect(hints(strip('strip.setPixelColor(0, 255, 0, 0); strip.show();').run(0.1))).toEqual(['dotstar begin']);
    expect(hints(strip('strip.begin(); strip.setPixelColor(0, 255, 0, 0);', 'strip.setPixelColor(1, 9); delay(300);').run(2))).toEqual(['dotstar show']);
    expect(hints(strip('strip.begin(); strip.setPixelColor(0, 255, 0, 0); strip.show();', '', wires, 'Adafruit_DotStar strip(8, 11, 13);').run(0.1))).toEqual(['dotstar order']);
    // Data and clock are the wrong way round.
    const t = strip('strip.begin(); strip.setPixelColor(0, 255, 0, 0); strip.show();', '', ['u:5V d:5V', 'u:GND1 d:GND', 'u:D13 d:DI', 'u:D11 d:CI']).run(0.1);
    expect([on(t, '0'), hints(t).length]).toEqual([false, 1]);
  });
});

/** Milliamps of a display after the supply of the board has settled. */
const steady = (t: Trial) => {
  draws(t, 'VIN');
  return draws(t.run(0.3), 'VIN');
};

describe('large displays with SH1107', () => {
  const pico = { u: 'raspberry-pi/pico', d: 'adafruit/oled-128x128-112' } as const;
  const wires = ['u:3V3 d:VIN', 'u:GND1 d:GND', 'u:GP4 d:Data', 'u:GP5 d:Clk'];
  const oled = (setup: string, more = wires, parts: Record<string, string> = pico, make = 'Adafruit_SH1107 display = Adafruit_SH1107(128, 128, &Wire, -1, 1000000, 100000);') =>
    new Trial(parts as typeof pico, more, `
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SH110X.h>
${make}
void setup() { Serial.begin(9600); ${setup} }
void loop() { }`).run(1);
  const lit = (t: Trial, x: number, y: number) => glass(t)!.at(x, y)[3] > 0;

  it('shows a picture as large as the glass', () => {
    const t = oled('display.begin(0x3D, true); display.clearDisplay(); display.setTextColor(SH110X_WHITE); display.print("L"); display.drawPixel(127, 127, SH110X_WHITE); display.fillRect(60, 60, 8, 8, SH110X_INVERSE); display.display(); Serial.println(display.getPixel(127, 127));');
    expect(t.notes).toEqual([]);
    expect(t.text).toBe('1');
    expect([lit(t, 0, 0), lit(t, 1, 0), lit(t, 4, 6), lit(t, 127, 127), lit(t, 60, 67), lit(t, 59, 60), lit(t, 126, 127)]).toEqual([true, false, true, true, true, false, false]);
    const before = steady(t);
    const full = oled('display.begin(0x3D); display.fillScreen(SH110X_WHITE); display.setContrast(0x4F); display.display();');
    // 28.9 mA at 13.5 V for the glass, out of 3.3 V.
    expect(steady(full)).toBeCloseTo(139.4, 0);
    expect(before).toBeLessThan(2);
    const other = oled('display.begin(0x3D); display.clearDisplay(); display.setRotation(1); display.drawPixel(0, 0, SH110X_WHITE); display.display(); display.invertDisplay(true);');
    expect([lit(other, 127, 0), lit(other, 0, 0)]).toEqual([false, true]);
  });

  it('runs on the Grove module too', () => {
    const t = oled('display.begin(0x3C, true); display.clearDisplay(); display.drawPixel(5, 9, SH110X_WHITE); display.drawPixel(127, 0, SH110X_WHITE); display.display();', ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GP4 d:SDA', 'u:GP5 d:SCL'], { ...pico, d: 'seeed/grove-oled-112' });
    expect([lit(t, 5, 9), lit(t, 127, 0), lit(t, 9, 5)]).toEqual([true, true, false]);
    expect(t.notes).toEqual([]);
  });

  it('stands upright on a Feather board, with its three buttons', () => {
    const wing = { u: 'adafruit/feather-rp2040', d: 'adafruit/featherwing-oled-128x64' };
    const t = new Trial(wing as unknown as typeof pico, ['u:3V3_1 d:3V', 'u:GND d:GND', 'u:SDA d:SDA', 'u:SCL d:SCL', 'u:D9 d:D9', 'u:D6 d:D6'], `
#include <Adafruit_SH110X.h>
Adafruit_SH1107 display = Adafruit_SH1107(64, 128, &Wire);
void setup() {
  Serial.begin(9600);
  pinMode(9, INPUT_PULLUP); pinMode(8, INPUT_PULLUP);
  delay(250);
  Serial.println(display.begin(0x3C, true));
  display.clearDisplay(); display.setRotation(1); display.setTextColor(SH110X_WHITE);
  display.print("L"); display.drawPixel(127, 63, SH110X_WHITE); display.display();
  Serial.println(display.width());
}
void loop() { Serial.print(digitalRead(9)); Serial.print(digitalRead(8)); delay(500); }`).run(0.6);
    expect(t.notes).toEqual([]);
    expect([glass(t)!.width, glass(t)!.height]).toEqual([128, 64]);
    expect([lit(t, 0, 0), lit(t, 1, 0), lit(t, 0, 6), lit(t, 4, 6), lit(t, 127, 63), lit(t, 127, 0), lit(t, 0, 63)]).toEqual([true, false, true, true, true, false, false]);
    t.hold('d', { closed: [0] }).run(0.5);
    expect(t.text).toBe('1\n128\n1101');
  });

  it('follows plain commands of the data sheet', () => {
    const t = new Trial(pico, wires, `
#include <Wire.h>
void order(byte c) { Wire.beginTransmission(0x3D); Wire.write(0x00); Wire.write(c); Wire.endTransmission(); }
void data(byte b) { Wire.beginTransmission(0x3D); Wire.write(0x40); Wire.write(b); Wire.endTransmission(); }
void setup() {
  Wire.begin();
  for (int p = 0; p < 16; p++) { order(0xB0 | p); order(0x00); order(0x10); for (int i = 0; i < 128; i++) data(0); }
  order(0xAF);
  order(0xB2); order(0x0F); order(0x17); data(0x01); data(0x80);
  order(0x21); order(0xBF); order(0x05); order(0x10); data(0x02); data(0x04);
  delay(100);
  order(0xA1); delay(100);
  order(0xA0); order(0xD3); order(0x10); delay(100);
  order(0xC8); order(0xA8); order(0x3F);
}
void loop() { }`).run(0.05);
    // Behind the last column of a page comes the first one of the same page. Going down, page 0 follows page 15.
    t.run(0.55);
    const spots = () => Array.from({ length: 128 * 128 }, (_, i) => i).filter((i) => glass(t) && lit(t, i % 128, i >> 7)).map((i) => `${i % 128},${i >> 7}`);
    const seen: string[][] = [];
    for (let i = 0; i < 40; i++) {
      const now = spots();
      if (JSON.stringify(now) !== JSON.stringify(seen.at(-1))) seen.push(now);
      t.run(0.02);
    }
    expect(seen.at(-1)).toEqual(['106,2', '111,23', '106,121']);
    expect(seen).toContainEqual(['5,2', '127,16', '0,23', '5,121']);
    expect(seen).toContainEqual(['5,6', '0,104', '127,111', '5,125']);
  });

  it('says why nothing is on it', () => {
    const wrong = oled('Serial.println(display.begin(0x3C, true)); display.print("a"); display.display();');
    expect(wrong.text).toBe('0');
    expect(wrong.notes.join()).toContain('0x3D');
    expect(hints(oled('display.print("a"); display.display();'))).toEqual(['oled begin']);
    const uno = oled('Serial.println(display.begin(0x3D, true));', ['u:5V d:VIN', 'u:GND1 d:GND', 'u:A4 d:Data', 'u:A5 d:Clk'], { ...pico, u: 'arduino/uno-r3' });
    expect(uno.text).toBe('0');
    expect(hints(uno)).toEqual(['oled room']);
  });
});

describe('displays with greys and SSD1327', () => {
  const pico = { u: 'raspberry-pi/pico', d: 'adafruit/oled-gray-128x128-15' } as const;
  const wires = ['u:3V3 d:VIN', 'u:GND1 d:GND', 'u:GP4 d:Data', 'u:GP5 d:Clk'];
  const oled = (setup: string, more = wires, parts: Record<string, string> = pico) =>
    new Trial(parts as typeof pico, more, `
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1327.h>
Adafruit_SSD1327 display(128, 128, &Wire, -1, 1000000);
void setup() { Serial.begin(9600); ${setup} }
void loop() { }`).run(1.5);
  const shine = (t: Trial, x: number, y: number) => glass(t)!.at(x, y)[3];

  it('shows sixteen steps of brightness', () => {
    const t = oled('Serial.println(display.begin(0x3D)); display.clearDisplay(); for (int i = 0; i < 16; i++) display.fillRect(i * 8, 0, 8, 128, i); display.display(); display.drawPixel(3, 100, SSD1327_WHITE); display.display(); Serial.println(display.getPixel(80, 5));');
    expect(t.notes).toEqual([]);
    expect(t.text).toBe('1\n10');
    const steps = Array.from({ length: 16 }, (_, i) => shine(t, i * 8 + 5, 40));
    // The chip makes the first two steps dark.
    expect(steps.slice(0, 2)).toEqual([0, 0]);
    for (let i = 2; i < 16; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1]!);
    expect([shine(t, 3, 100), shine(t, 2, 100), shine(t, 4, 100)]).toEqual([steps[15], 0, 0]);
    const all = oled('display.begin(); display.fillScreen(15); display.setContrast(0x77); display.display();');
    // 32 mA at 15 V for the glass, out of 3.3 V.
    expect(steady(all)).toBeCloseTo(171.6, 0);
  });

  it('follows plain commands of the data sheet', () => {
    const t = new Trial(pico, wires, `
#include <Wire.h>
void order(byte c) { Wire.beginTransmission(0x3D); Wire.write(0x00); Wire.write(c); Wire.endTransmission(); }
void area(byte a, byte b, byte c, byte d) { order(0x15); order(a); order(b); order(0x75); order(c); order(d); }
void setup() {
  Wire.begin(); Wire.setClock(1000000);
  area(0, 63, 0, 127);
  for (int i = 0; i < 512; i++) { Wire.beginTransmission(0x3D); Wire.write(0x40); for (int j = 0; j < 16; j++) Wire.write(0); Wire.endTransmission(); }
  order(0xA0); order(0x51); order(0xAF);
  area(1, 2, 10, 11);
  Wire.beginTransmission(0x3D); Wire.write(0x40); Wire.write(0xF0); Wire.write(0x0F); Wire.write(0xFF); Wire.endTransmission();
  delay(200);
  order(0xA0); order(0x42); delay(200);
  order(0xA7); delay(200); order(0xFD); order(0x16); order(0xAE); delay(200); order(0xFD); order(0x12); order(0xAE);
}
void loop() { }`);
    const spots = () => Array.from({ length: 128 * 128 }, (_, i) => i).filter((i) => glass(t) && shine(t, i % 128, i >> 7) > 0).map((i) => `${i % 128},${i >> 7}`);
    const seen: number[] = [];
    let turned = '';
    for (let i = 0; i < 100; i++) {
      t.run(0.02);
      const now = spots();
      if (now.length === 4 && !turned && seen.includes(4) && now[0] !== '2,10') turned = now.join(' ');
      if (now.length !== seen.at(-1)) seen.push(now.length);
      if (now.length === 4 && now[0] === '2,10') expect(now).toEqual(['2,10', '5,10', '2,11', '3,11']);
    }
    // Upside down, then white with black dots, a lock that ignores commands, and off.
    expect(turned).toBe('124,116 125,116 122,117 125,117');
    expect(seen.slice(-3)).toEqual([4, 128 * 128 - 4, 0]);
  });

  it('works on SPI too', () => {
    const module = { u: 'raspberry-pi/pico', d: 'waveshare/oled-gray-15-module' } as const;
    const lines = ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GP19 d:DIN', 'u:GP18 d:CLK', 'u:GP17 d:CS', 'u:GP20 d:DC', 'u:GP21 d:RST'];
    const code = `
#include <SPI.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1327.h>
Adafruit_SSD1327 display(128, 128, &SPI, 20, 21, 17);
void setup() { Serial.begin(9600); Serial.println(display.begin()); display.clearDisplay(); display.drawPixel(3, 5, 15); display.drawPixel(4, 5, 6); display.display(); }
void loop() { }`;
    const t = new Trial(module as unknown as typeof pico, lines, code).run(1.5);
    expect(t.notes).toEqual([]);
    expect(t.text).toBe('1');
    expect(shine(t, 3, 5)).toBeGreaterThan(shine(t, 4, 5));
    expect([shine(t, 4, 5) > 0, shine(t, 5, 5), shine(t, 3, 6)]).toEqual([true, 0, 0]);
  });

  it('needs begin() and a board with enough memory', () => {
    expect(hints(oled('display.print("a"); display.display();'))).toEqual(['oled begin']);
    const mega = oled('Serial.println(display.begin());', ['u:5V1 d:VIN', 'u:GND1 d:GND', 'u:D20 d:Data', 'u:D21 d:Clk'], { ...pico, u: 'arduino/mega-2560-rev3' });
    expect(mega.text).toBe('0');
    expect(hints(mega)).toEqual(['oled room']);
  });
});

describe('graphic LCD with ST7920', () => {
  const uno = { u: 'arduino/uno-r3', d: 'generic/lcd12864-st7920' } as const;
  const wires = ['u:5V d:VDD', 'u:GND1 d:VSS', 'u:D13 d:E', 'u:D11 d:RW', 'u:D10 d:RS', 'u:D8 d:RST', 'u:GND2 d:PSB', 'u:5V d:BLA', 'u:GND1 d:BLK'];
  /** Three wires, as in the diagram of the data sheet: with shiftOut or with the SPI part of the chip. */
  const glcd = (setup: string, more = wires, spi = false) => new Trial(uno, more, `
#include <SPI.h>
${spi ? '#define shiftOut(data, clock, order, value) SPI.transfer(value)' : ''}
void put(byte start, byte b) {
  digitalWrite(10, HIGH);
  shiftOut(11, 13, MSBFIRST, start);
  shiftOut(11, 13, MSBFIRST, b & 0xF0);
  shiftOut(11, 13, MSBFIRST, b << 4);
  digitalWrite(10, LOW);
  delayMicroseconds(72);
}
void order(byte b) { put(0xF8, b); }
void data(byte b) { put(0xFA, b); }
void words(const char* t) { while (*t) data(*t++); }
void setup() {
  pinMode(8, OUTPUT); pinMode(10, OUTPUT); pinMode(11, OUTPUT); pinMode(13, OUTPUT);
  digitalWrite(8, LOW); delay(1); digitalWrite(8, HIGH); delay(50);
  ${spi ? 'SPI.begin();' : ''}
  ${setup}
}
void loop() {}`);
  const white = (t: Trial, x: number, y: number) => glass(t)!.at(x, y)[0] > 128;
  const row = (t: Trial, x: number, y: number, count: number) => Array.from({ length: count }, (_, i) => (white(t, x + i, y) ? '#' : '.')).join('');
  const START = 'order(0x30); order(0x0C); order(0x01); delay(2); order(0x06);';

  it('writes text in four lines whose addresses are not in order', () => {
    const t = glcd(`${START} order(0x80); words("L"); order(0x90); words("L"); order(0x88); words("L"); order(0x9F); words(" L");`).run(0.3);
    expect(t.notes).toEqual([]);
    // Letters are 8 dots wide and 16 high; the foot of the L is long, its stem is on the left.
    for (const [x, y] of [[0, 0], [0, 16], [0, 32], [120, 48]] as const) {
      expect(row(t, x, y + 4, 8)).toBe('..#.....');
      expect(row(t, x, y + 14, 8)).toBe('..#####.');
      expect(row(t, x, y, 8)).toBe('........');
    }
  });

  it('draws dots, in the lower half from the ninth column on', () => {
    const wipe = 'for (byte y = 0; y < 32; y++) { order(0x80 | y); order(0x80); for (byte i = 0; i < 32; i++) data(0); }';
    const t = glcd(`${START} order(0x34); ${wipe} order(0x80); order(0x80); data(0x80); data(0x01); order(0x80 | 31); order(0x80 | 15); data(0); data(0x03); data(0xFF); order(0x36);`).run(1.2);
    expect(row(t, 0, 0, 17)).toBe('#..............#.');
    expect(row(t, 112, 63, 16)).toBe('..............##');
    // Behind the last column comes the first one of the same row.
    expect(row(t, 0, 31, 9)).toBe('########.');
    expect(row(t, 0, 32, 16)).toBe('.'.repeat(16));
    // Text and dots lie on top of each other.
    const both = glcd(`${START} words("L"); order(0x34); ${wipe} order(0x80 | 14); order(0x80); data(0xFF); data(0); order(0x36);`).run(1.2);
    expect([row(both, 0, 4, 8), row(both, 0, 14, 8)]).toEqual(['..#.....', '##.....#']);
  });

  it('shows signs of your own and lines in reverse', () => {
    const t = glcd(`${START} order(0x40); for (byte i = 0; i < 16; i++) { data(0xF0); data(0x0F); } order(0x80); data(0); data(0); order(0x34); order(0x05); order(0x30);`).run(0.4);
    expect(row(t, 0, 3, 16)).toBe('####........####');
    expect([white(t, 60, 5), white(t, 60, 20), white(t, 60, 40)]).toEqual([false, true, false]);
  });

  it('is dark without the light behind it', () => {
    const without = glcd(`${START} words("L");`, wires.filter((w) => !w.includes('BL'))).run(0.3);
    const lit = glcd(`${START} words("L");`).run(0.3);
    expect(glass(lit)!.at(60, 60)[2]).toBeGreaterThan(200);
    expect(glass(without)!.at(60, 60)[2]).toBeLessThan(90);
    // The light takes far more than the chip.
    const amps = (x: Trial, pin: string) => (draws(x, pin), draws(x.run(0.3), pin));
    expect(amps(without, 'VDD')).toBeCloseTo(0.45, 1);
    expect(amps(lit, 'VDD') + amps(lit, 'BLA')).toBeGreaterThan(50);
  });

  it('says why nothing comes when PSB is not at GND, and when a program does not wait', () => {
    const wrong = glcd(`${START} words("L");`, wires.map((w) => w.replace('u:GND2 d:PSB', 'u:5V d:PSB')), true).run(0.3);
    expect(white(wrong, 2, 4)).toBe(false);
    expect(wrong.notes.join(' ')).toContain('PSB');
    const quick = glcd('order(0x30); order(0x0C); order(0x01); order(0x80); words("LL");', wires, true).run(0.3);
    expect(quick.notes.join(' ')).toContain('delay(2)');
  });
});
