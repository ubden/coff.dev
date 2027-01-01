import type { Item } from '@coff/catalog';
import { Bench } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { build } from '../src/index.ts';
import { Rig } from '../src/rig.ts';
import { build as desk } from '../../project/test/desk.ts';
import { Trial } from './show.ts';

/** A display with its solder bridge on the side for SPI. */
const wires = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D13 d:SCL', 'u:D11 d:SDA', 'u:D9 d:DC', 'u:D8 d:RES', 'u:D10 d:CS'];
const spi = (source: string, more = wires, as: 'ssd1306' | 'sh1106' = 'ssd1306') => {
  const { project, items } = desk({ u: 'arduino/uno-r3', d: 'joy-it/sbc-oled01v2' }, more);
  const { i2c: _, ...item } = items.get('joy-it/sbc-oled01v2')!;
  const pins = item.pins.map((p) => (p.id === 'SCL' ? { ...p, functions: ['SPI SCK'] } : p.id === 'SDA' ? { ...p, functions: ['SPI MOSI'] } : p));
  const wired = { ...item, pins, works: { as, pins: { command: 'DC', select: 'CS', reset: 'RES' }, source: '', where: '' } } as Item;
  const built = build(source, items.get('arduino/uno-r3')!);
  if (built.problem) throw new Error(`${built.problem.line}: ${built.problem.text.en}`);
  const rig = new Rig(new Bench(project, new Map(items).set(item.id, wired)), new Map([['u', built.program]]));
  rig.run(0.9);
  const p = rig.wiring.picture('d');
  const on = (x: number, y: number) => (p ? p.pixels[(y * 128 + x) * 4 + 3]! > 60 : undefined);
  return { notes: [...rig.controllers[0]!.notes.values()].map((n) => n.text.en), on, corners: p && [on(0, 0), on(5, 3), on(127, 0), on(0, 63), on(127, 63)] };
};
const head = '#include <SPI.h>\n#include <Wire.h>\n#include <Adafruit_GFX.h>\n';
const body = (begin: string, color: string) => `void setup() { ${begin} display.clearDisplay(); display.fillRect(0, 0, 9, 7, ${color}); display.drawPixel(127, 63, ${color}); display.display(); }\nvoid loop() {}`;
const drawn = { notes: [], corners: [true, true, false, false, true] };

describe('an OLED on SPI', () => {
  it('works with the library of Adafruit, over the wires of SPI or any others', () => {
    for (const make of ['&SPI, 9, 8, 10', '11, 13, 9, 8, 10']) {
      expect(spi(`${head}#include <Adafruit_SSD1306.h>\nAdafruit_SSD1306 display(128, 64, ${make});\n${body('display.begin(SSD1306_SWITCHCAPVCC);', 'SSD1306_WHITE')}`)).toMatchObject(drawn);
      expect(spi(`${head}#include <Adafruit_SH110X.h>\nAdafruit_SH1106G display = Adafruit_SH1106G(128, 64, ${make});\n${body('display.begin(0, true);', 'SH110X_WHITE')}`, wires, 'sh1106')).toMatchObject(drawn);
    }
  });

  it('works with U8g2', () => {
    const say = (name: string, pins: string, as: 'ssd1306' | 'sh1106') => spi(`#include <SPI.h>\n#include <U8g2lib.h>\nU8G2_${name}_SPI u8g2(U8G2_R0, ${pins});\nvoid setup() { u8g2.begin(); u8g2.firstPage(); do { u8g2.drawBox(0, 0, 9, 7); u8g2.drawPixel(127, 63); } while (u8g2.nextPage()); }\nvoid loop() {}`, wires, as);
    expect(say('SSD1306_128X64_NONAME_1_4W_HW', '10, 9, 8', 'ssd1306')).toMatchObject(drawn);
    expect(say('SSD1306_128X64_NONAME_F_4W_SW', '13, 11, 10, 9, 8', 'ssd1306')).toMatchObject(drawn);
    expect(say('SH1106_128X64_NONAME_2_4W_HW', '10, 9, 8', 'sh1106')).toMatchObject(drawn);
  });

  it('listens to the bytes that a program sends by itself', () => {
    const t = spi(`#include <SPI.h>
const byte start[] = {0xAE, 0x8D, 0x14, 0x20, 0x00, 0xA1, 0xC8, 0xDA, 0x12, 0xAF};
void send(bool data, byte b) { digitalWrite(9, data); digitalWrite(10, LOW); SPI.transfer(b); digitalWrite(10, HIGH); }
void setup() {
  pinMode(8, OUTPUT); pinMode(9, OUTPUT); pinMode(10, OUTPUT); SPI.begin();
  digitalWrite(8, LOW); delay(5); digitalWrite(8, HIGH); delay(5);
  for (byte c : start) send(false, c);
  for (int i = 0; i < 1024; i++) send(true, i < 9 ? 0x7F : 0);
}
void loop() {}`);
    expect(t.corners).toEqual([true, true, false, false, false]);
  });

  it('says which wire is on another pin, and which library fits', () => {
    const source = `${head}#include <Adafruit_SSD1306.h>\nAdafruit_SSD1306 display(128, 64, &SPI, 9, 8, 10);\n${body('display.begin(SSD1306_SWITCHCAPVCC);', 'SSD1306_WHITE')}`;
    expect(spi(source, wires.map((w) => w.replace('u:D9', 'u:D7'))).notes[0]).toMatch(/DC is connected to D7, but the program uses pin D9/);
    expect(spi(source, wires, 'sh1106').notes[0]).toMatch(/its chip is the SH1106.*Adafruit_SH110X\.h/);
  });
});

describe('glasses with colors and small ones', () => {
  it('shows the upper rows in yellow and the others in blue', () => {
    const t = new Trial({ u: 'arduino/uno-r3', d: 'seeed/grove-oled-yellow-blue' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:A4 d:SDA', 'u:A5 d:SCL'], `#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
Adafruit_SSD1306 display(128, 64, &Wire, -1);
void setup() { display.begin(SSD1306_SWITCHCAPVCC, 0x3C); display.fillScreen(1); display.display(); }
void loop() {}`).run(0.3);
    const at = (y: number) => [...t.screen('d')!.pixels.slice(y * 512, y * 512 + 3)];
    expect([at(0), at(15), at(16), at(63)]).toEqual([[255, 216, 74], [255, 216, 74], [92, 184, 255], [92, 184, 255]]);
  });
});
