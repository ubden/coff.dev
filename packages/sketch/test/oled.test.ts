import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const wires = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:A4 d:SDA', 'u:A5 d:SCL'];
const sketch = (setup: string, loop = '') => `
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
Adafruit_SSD1306 display(128, 64, &Wire, -1);
void setup() {
  Serial.begin(9600);
  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) Serial.println("no memory");
  display.clearDisplay();
  ${setup}
}
void loop() { ${loop} }`;
const oled = (setup: string, loop?: string, more = wires) => new Trial({ u: 'arduino/uno-r3', d: 'generic/ssd1306-128x64-i2c' }, more, sketch(setup, loop));

describe('OLED with SSD1306', () => {
  it('writes letters', () => {
    const t = oled('display.setTextColor(SSD1306_WHITE); display.setCursor(2, 1); display.print("Hi"); display.display();').run(0.3);
    expect(t.dots('d', 0, 0, 16, 9)).toEqual([
      '................',
      '..#...#...#.....',
      '..#...#.........',
      '..#...#..##.....',
      '..#####...#.....',
      '..#...#...#.....',
      '..#...#...#.....',
      '..#...#..###....',
      '................',
    ]);
    expect(t.notes).toEqual([]);
  });

  it('shows nothing before display() and stays as long as the message takes', () => {
    const t = oled('display.fillScreen(1); unsigned long a = micros(); display.display(); Serial.println((micros() - a) / 1000);').run(0.3);
    // 1024 bytes at 400 kHz take 23 ms, the Uno a little longer.
    expect(Number(t.text)).toBeGreaterThan(22);
    expect(Number(t.text)).toBeLessThan(35);
    expect(t.dots('d').join('')).not.toContain('.');
  });

  it('takes the short forms of old programs', () => {
    const old = (make: string) => new Trial({ u: 'arduino/uno-r3', d: 'generic/ssd1306-128x64-i2c' }, wires, `
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#define OLED_RESET 4
${make}
void setup() { Serial.begin(9600); display.begin(SSD1306_SWITCHCAPVCC, 0x3C); display.clearDisplay(); display.drawPixel(5, 3, WHITE); display.display(); Serial.print(display.width()); Serial.print(' '); Serial.print(display.height()); }
void loop() {}`).run(0.4);
    const small = old('Adafruit_SSD1306 display(OLED_RESET);');
    expect(small.text).toBe('128 32');
    expect(small.notes.join(' ')).toContain('Adafruit_SSD1306 display(128, 64, &Wire, 4);');
    expect(old('Adafruit_SSD1306 display = Adafruit_SSD1306();').text).toBe('128 32');
    const right = old('Adafruit_SSD1306 display(128, 64);');
    expect(right.text).toBe('128 64');
    expect(right.notes).toEqual([]);
    expect(right.dots('d', 4, 3, 3, 1)).toEqual(['.#.']);
  });

  it('draws shapes', () => {
    const t = oled('display.drawRect(0, 0, 6, 5, 1); display.fillCircle(12, 4, 3, 1); display.drawLine(20, 0, 26, 3, 1); display.fillTriangle(30, 0, 36, 0, 33, 3, 2); display.drawCircle(43, 4, 3, 1); display.display();').run(0.3);
    expect(t.dots('d', 0, 0, 48, 8)).toEqual([
      '######..............##........#######...........',
      '#....#.....###........##.......#####......###...',
      '#....#....#####.........##......###......#...#..',
      '#....#...#######..........#......#......#.....#.',
      '######...#######........................#.....#.',
      '.........#######........................#.....#.',
      '..........#####..........................#...#..',
      '...........###............................###...',
    ]);
  });

  it('draws quarters of a circle and halves of a disc', () => {
    const t = oled('display.drawCircleHelper(4, 4, 4, 1, 1); display.drawCircleHelper(7, 4, 4, 4, 1); display.fillCircleHelper(14, 4, 4, 1, 0, 1); display.fillCircleHelper(26, 4, 3, 2, 2, 1); display.display();').run(0.3);
    expect(t.notes).toEqual([]);
    expect(t.dots('d', 0, 0, 28, 10)).toEqual([
      '...#...........#............',
      '.##............###.......#..',
      '.#.............###......##..',
      '#..............####....###..',
      '...............####....###..',
      '...........#...####....###..',
      '..........#....###.....###..',
      '.........##....###.....###..',
      '........#......#........##..',
      '.........................#..',
    ]);
  });

  it('turns, inverts and dims', () => {
    const t = oled('display.setRotation(1); display.drawPixel(0, 0, 1); display.display(); display.invertDisplay(true); display.dim(true);').run(0.3);
    expect(t.screen('d')!.pixels[127 * 4 + 3]).toBe(0);
    expect(t.screen('d')!.pixels[3]).toBe(110);
  });

  it('scrolls by itself', () => {
    const t = oled('display.fillRect(0, 0, 8, 8, 1); display.display(); display.startscrollright(0, 7);').run(0.1);
    const place = () => t.dots('d', 0, 0, 128, 1)[0]!.indexOf('#');
    const before = place();
    t.run(0.3);
    expect(place()).toBeGreaterThan(before + 5);
  });

  it('forgets the picture when the power is gone', () => {
    const t = oled('display.fillScreen(1); display.display();').run(0.2);
    expect(t.screen('d')).toBeDefined();
    const { project, items } = t.rig.bench;
    const unplugged = { ...project, wires: project.wires.filter((w) => w.from[1] !== '5V') };
    t.rig.move(new (t.rig.bench.constructor as new (...a: unknown[]) => typeof t.rig.bench)(unplugged, items, new Map(), t.rig.bench));
    t.run(0.01);
    expect(t.screen('d')).toBeUndefined();
  });
});

describe('what an OLED needs', () => {
  const show = 'display.print("x"); display.display();';
  it('says which address is there', () => {
    const t = new Trial({ u: 'arduino/uno-r3', d: 'generic/ssd1306-128x64-i2c' }, wires, sketch(show).replace('0x3C', '0x3D')).run(0.2);
    expect(t.notes[0]).toMatch(/Nobody answers at 0x3D. On these wires there are: 0x3C/);
  });
  it('sees swapped wires', () => expect(oled(show, '', ['u:5V d:VCC', 'u:GND1 d:GND', 'u:A5 d:SDA', 'u:A4 d:SCL']).run(0.2).notes[0]).toContain('swap the wires of SDA and SCL'));
  it('sees a display without power', () => expect(oled(show, '', ['u:GND1 d:GND', 'u:A4 d:SDA', 'u:A5 d:SCL']).run(0.2).notes[0]).toContain('has no power'));
  it('sees other pins', () => expect(oled(show, '', ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D2 d:SDA', 'u:D3 d:SCL']).run(0.2).notes[0]).toContain('is connected to D2 and D3, but the program uses A4 for SDA and A5 for SCL'));
  it('is found by a scanner', () => {
    const t = new Trial({ u: 'arduino/uno-r3', d: 'generic/ssd1306-128x64-i2c' }, wires, `#include <Wire.h>
void setup() { Serial.begin(9600); Wire.begin(); for (byte a = 1; a < 127; a++) { Wire.beginTransmission(a); if (Wire.endTransmission() == 0) { Serial.print("0x"); Serial.println(a, HEX); } } }
void loop() {}`).run(0.5);
    expect([t.text, t.notes]).toEqual(['0x3C', []]);
  });
});

describe('servo', () => {
  const parts = { u: 'arduino/uno-r3', s: 'towerpro/sg90', p: 'generic/battery-aa-4' };
  const lines = ['p:+ s:VCC', 'p:- s:GND', 'u:GND1 p:-', 'u:D9 s:Signal'];
  it('goes where the program says', () => {
    const t = new Trial(parts, lines, '#include <Servo.h>\nServo arm;\nvoid setup() { arm.attach(9, 500, 2400); arm.write(30); }\nvoid loop() { delay(600); arm.write(150); delay(600); arm.write(30); }').run(0.55);
    expect(t.rig.bench.turn('s')!.shows).toBeCloseTo(30, 0);
    t.run(0.6);
    expect(t.rig.bench.turn('s')!.shows).toBeCloseTo(150, 0);
  });
  it('takes the PWM of two pins away', () => {
    const t = new Trial(parts, lines, '#include <Servo.h>\nServo arm;\nvoid setup() { arm.attach(9); pinMode(10, OUTPUT); analogWrite(10, 90); }\nvoid loop() {}').run(0.1);
    expect(t.notes[0]).toContain('The library Servo uses the timer');
  });
  it('has another library on an ESP32', () => expect(() => new Trial({ ...parts, u: 'espressif/esp32-devkitc-v4' }, [], '#include <Servo.h>\nvoid setup() {}\nvoid loop() {}')).toThrow('ESP32Servo.h'));
});

it('measures a distance with pulseIn', () => {
  const t = new Trial({ u: 'arduino/uno-r3', d: 'generic/hc-sr04' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D7 d:Trig', 'u:D8 d:Echo'], `
void setup() { Serial.begin(9600); pinMode(7, OUTPUT); pinMode(8, INPUT); }
void loop() { digitalWrite(7, LOW); delayMicroseconds(2); digitalWrite(7, HIGH); delayMicroseconds(10); digitalWrite(7, LOW); Serial.println(pulseIn(8, HIGH, 30000) * 0.0343 / 2); delay(60); }`)
    .sense('d', { centimetres: 47 })
    .run(0.03);
  expect(Number(t.text)).toBeCloseTo(47, 0);
});
