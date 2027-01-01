import { existsSync, readFileSync } from 'node:fs';
import type { Item } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { build, moveProgram, pinsUsed, writtenPin } from '../src/index.ts';

const root = new URL('../../../', import.meta.url);
const load = (id: string): Item => JSON.parse(readFileSync(new URL(`boards/${id}/board.json`, root), 'utf8')) as Item;
const [UNO, ESP32, MEGA, D1, XIAO, PICO, S3] = ['arduino/uno-r3', 'espressif/esp32-devkitc-v4', 'arduino/mega-2560-rev3', 'wemos/d1-mini', 'seeed/xiao-esp32c3', 'raspberry-pi/pico', 'espressif/esp32-s3-devkitc-1'].map(load) as [Item, Item, Item, Item, Item, Item, Item];

/** `pins` as "D9>GPIO25 A0>GPIO34". */
const move = (code: string, to: Item, pins: string, from = UNO, language?: 'python') => moveProgram(code, from, to, pins.split(' ').map((p) => p.split('>') as [string, string]), 'en', language);
const used = (code: string, item = UNO, language?: 'python') => Object.fromEntries(pinsUsed(code, item, language));

it('is given real boards', () => expect(existsSync(new URL('boards/arduino/uno-r3/board.json', root))).toBe(true));

describe('pins that a program uses', () => {
  it('finds them through names, functions and lists', () => {
    const code = `
      #define BUZZER 8
      const int LED = 9, KNOB = A0;
      const int ROWS[] = {2, 3, 4};
      void show(int pin, int on) { digitalWrite(pin, on); }
      void setup() {
        pinMode(LED, OUTPUT);
        for (int pin : ROWS) pinMode(pin, INPUT_PULLUP);
        attachInterrupt(digitalPinToInterrupt(2), wake, FALLING);
      }
      void wake() {}
      void loop() { analogWrite(LED, analogRead(KNOB) / 4); show(7, HIGH); tone(BUZZER, 440); }`;
    expect(Object.keys(used(code)).sort()).toEqual(['A0', 'D2', 'D3', 'D4', 'D7', 'D8', 'D9']);
    expect(used(code)).toMatchObject({ A0: { reads: true }, D9: { pulses: true, drives: true }, D2: { wakes: true }, D7: { drives: true } });
  });
  it('knows the pins of a library and of a bus', () => {
    expect(used('#include <Servo.h>\nServo arm;\nvoid setup() { arm.attach(9); }\nvoid loop() { arm.write(90); }')).toHaveProperty('D9');
    expect(Object.keys(used('#include <TM1638plus.h>\nTM1638plus panel(A0, A1, A2, false);\nvoid setup() { panel.displayBegin(); }\nvoid loop() {}')).sort()).toEqual(['A0', 'A1', 'A2']);
    expect(used('#include <Wire.h>\nvoid setup() { Wire.begin(); }\nvoid loop() {}')).toMatchObject({ A4: { bus: 'I2C SDA' }, A5: { bus: 'I2C SCL' } });
  });
  it('leaves out the pins of a library that the program does not name', () => {
    const code = '#include <IRremote.hpp>\nvoid setup() { IrReceiver.begin(11); }\nvoid loop() { if (IrReceiver.decode()) IrReceiver.resume(); }';
    expect(Object.keys(used(code))).toEqual(['D11']);
  });

  it('does not take other numbers for pins', () => {
    expect(used('int wait = 9;\nvoid setup() { Serial.begin(9600); }\nvoid loop() { delay(wait); int n = 5; if (n > 3) Serial.println(12); }')).toEqual({});
  });
});

describe('a program for another board', () => {
  it('writes the new pins and nothing else', () => {
    const code = 'const int LED = 9;  // pin 9\nint n = 9;\nvoid setup() { pinMode(LED, OUTPUT); }\nvoid loop() { digitalWrite(LED, n > 9); }\n';
    expect(move(code, ESP32, 'D9>GPIO25')).toEqual({ code: code.replace('LED = 9', 'LED = 25'), changes: 1, left: [] });
  });
  it('writes a pin as people do for that board', () => {
    const code = 'void setup() { pinMode(9, OUTPUT); }\nvoid loop() { digitalWrite(9, HIGH); }';
    expect(move(code, D1, 'D9>D5').code).toContain('pinMode(D5, OUTPUT)');
    expect(move(code, XIAO, 'D9>D3').code).toContain('pinMode(D3, OUTPUT)');
    expect(move(code, PICO, 'D9>GP15').code).toContain('pinMode(15, OUTPUT)');
    expect(move(code, MEGA, 'D9>D9')).toEqual({ code, changes: 0, left: [] });
  });
  it('turns a loop that counts through pins into one over a list', () => {
    const code = 'void setup() {\n  for (int pin = 5; pin <= 8; pin++) pinMode(pin, OUTPUT);\n}\nvoid loop() {}\n';
    const { code: now, left } = move(code, ESP32, 'D5>GPIO25 D6>GPIO26 D7>GPIO27 D8>GPIO32');
    expect(now).toContain('const int pins[] = {25, 26, 27, 32};\n  for (int pin : pins) pinMode(pin, OUTPUT);');
    expect(left).toEqual([]);
    expect(build(now, ESP32).problem).toBeUndefined();
  });
  it('changes the library where the board has its own', () => {
    const servo = move('#include <Servo.h>\nServo arm;\nvoid setup() { arm.attach(9); }\nvoid loop() { arm.write(90); }', ESP32, 'D9>GPIO25');
    expect([servo.code.split('\n')[0], servo.left]).toEqual(['#include <ESP32Servo.h>', []]);
    expect(build(servo.code, ESP32).problem).toBeUndefined();
    const web = move('#include <WiFi.h>\n#include <WebServer.h>\nWebServer server(80);\nvoid setup() { WiFi.begin("a", "b"); server.begin(); }\nvoid loop() { server.handleClient(); }', D1, 'GPIO2>D4', ESP32);
    expect(web.code).toContain('#include <ESP8266WiFi.h>\n#include <ESP8266WebServer.h>\nESP8266WebServer server(80);');
    expect([web.left, build(web.code, D1).problem]).toEqual([[], undefined]);
  });
  it('keeps the numbers of analogRead as they were', () => {
    const code = 'void setup() {\n  Serial.begin(9600);\n}\nvoid loop() { Serial.println(analogRead(A0)); }';
    const { code: now } = move(code, ESP32, 'A0>GPIO34');
    expect(now).toContain('void setup() {\n  analogReadResolution(10);');
    expect(now).toContain('analogRead(34)');
    // From fine steps to coarse ones the person has to help.
    expect(move(code.replace('A0', '34'), UNO, 'GPIO34>A0', ESP32).left).toMatchObject([{ line: 4 }]);
  });
  it('knows that analogRead(0) is A0, and turns it into a pin where the board has no such number', () => {
    const code = 'void setup() {}\nvoid loop() { int x = analogRead(0); }';
    for (const board of [UNO, MEGA, D1]) expect(Object.keys(used(code, board))).toEqual(['A0']);
    expect(move(code, ESP32, 'A0>GPIO34').code).toContain('analogRead(34)');
    expect(move(code, UNO, 'A0>A0').code).toContain('analogRead(0)');
    expect(Object.keys(used('from machine import ADC\nknob = ADC(1)\n', PICO, 'python'))).toEqual(['GP27']);
    // The fifth channel is the thermometer inside of the chip.
    expect(used('from machine import ADC\nheat = ADC(4)\n', PICO, 'python')).toEqual({});
  });
  it('follows the pins of a class in Python to where it is made', () => {
    const code = (made: string) => `from machine import Pin\nclass Lamp(object):\n    def __init__(self, pin, name='x'):\n        super().__init__(128, 64)\n        self.led = Pin(pin, Pin.OUT)\n\nclass Other:\n    def __init__(self, pin):\n        self.size = pin\n\na = ${made}\nb = Other(7)\n`;
    for (const made of ['Lamp(15)', "Lamp(name='y', pin=15)"]) {
      expect(Object.keys(used(code(made), PICO, 'python'))).toEqual(['GP15']);
      expect(move(code(made), S3, 'GP15>GPIO5', PICO, 'python').code).toBe(code(made.replace('15', '5')));
    }
  });

  it('keeps a setup that stands in one line', () => {
    const { code } = move('void setup() { Serial.begin(9600); }\nvoid loop() { int x = analogRead(A0); }', ESP32, 'A0>GPIO34');
    expect(build(code, ESP32).problem).toBeUndefined();
    expect(code).toMatch(/\n?\s*Serial\.begin\(9600\); }/);
  });
  it('reads the pins of libraries that are written in C++, and of picozero', () => {
    const sonar = '#include <NewPing.h>\nNewPing sonar(6, 7, 200);\nvoid setup() {}\nvoid loop() { sonar.ping_cm(); }';
    expect(Object.keys(used(sonar)).sort()).toEqual(['D6', 'D7']);
    expect(move(sonar, ESP32, 'D6>GPIO25 D7>GPIO26').code).toContain('sonar(25, 26, 200)');
    expect(move('from picozero import LED\nlamp = LED(15)\nlamp.on()\n', S3, 'GP15>GPIO5', PICO, 'python').code).toContain('LED(5)');
    expect(move('from machine import Pin\nlamp = Pin("GP15", Pin.OUT)\n', S3, 'GP15>GPIO5', PICO, 'python').code).toMatch(/Pin\(5, Pin\.OUT\)/);
  });
  it('knows the light of a Pico by its name', () => {
    const code = 'from machine import Pin\nled = Pin("LED", Pin.OUT)\nled.on()\n';
    const [W, C3] = [load('raspberry-pi/pico-w'), load('generic/esp32-c3-supermini')];
    expect(Object.keys(used(code, W, 'python'))).toEqual(Object.keys(used('void setup() { pinMode(LED_BUILTIN, OUTPUT); }\nvoid loop() {}', W)));
    expect([writtenPin(W, 'WL_GPIO0', 'python'), writtenPin(PICO, 'GP25', 'python'), writtenPin(PICO, 'GP15', 'python')]).toEqual(['"LED"', '"LED"', '15']);
    expect(move(code, W, 'GP15>GP15', PICO, 'python')).toEqual({ code, changes: 0, left: [] });
    expect(move(code, PICO, 'GP15>GP15', W, 'python')).toEqual({ code, changes: 0, left: [] });
    // An ESP32 has no such name. Where the board has a light, its number is written.
    expect(move(code, C3, 'GP15>GPIO5', PICO, 'python').code).toContain('Pin(8, Pin.OUT)');
    expect(move(code, ESP32, 'GP15>GPIO5', PICO, 'python').left.map((l) => l.line)).toEqual([2]);
    // A wire took the pin of the light.
    expect(move(code, C3, 'GP4>GPIO8', PICO, 'python')).toMatchObject({ code, left: [{ line: 2 }] });
    expect(move('void setup() { pinMode(LED_BUILTIN, OUTPUT); }\nvoid loop() {}', C3, 'A4>GPIO8').left.map((l) => l.line)).toEqual([1]);
  });
  it('writes interrupts by their pin', () => {
    const code = 'void wake() {}\nvoid setup() { attachInterrupt(0, wake, RISING); }\nvoid loop() {}';
    expect(move(code, ESP32, 'D2>GPIO27').code).toContain('attachInterrupt(digitalPinToInterrupt(27), wake, RISING)');
  });
  it('names the lines that a person has to change', () => {
    const code = 'void setup() {\n  DDRB |= 1 << 5;\n  for (int i = 0; i < 4; i++) pinMode(i + 4, OUTPUT);\n  pinMode(9, OUTPUT);\n}\nvoid loop() {}';
    const { left } = move(code, ESP32, 'D4>GPIO25');
    expect(left.map((l) => l.line)).toEqual([2, 3, 4]);
    expect(left[0]!.text.en).toMatch(/chip/);
  });
  it('does the same with MicroPython', () => {
    const code = 'from machine import Pin, ADC\nled = Pin(15, Pin.OUT)\nknob = ADC(26)\nn = 15\nwhile True:\n    led.value(knob.read_u16() > 15)\n';
    expect(Object.keys(used(code, PICO, 'python')).sort()).toEqual(['GP15', 'GP26']);
    const { code: now, left } = move(code, S3, 'GP15>GPIO5 GP26>GPIO7', PICO, 'python');
    expect(now).toBe(code.replace('Pin(15', 'Pin(5').replace('ADC(26', 'ADC(7'));
    expect(left).toEqual([]);
  });
  it('follows lists of numbers that become pins in MicroPython', () => {
    const py = (body: string, pins: string) => move(`from machine import Pin, PWM\n${body}\n`, S3, pins, PICO, 'python');
    const same = (body: string, pins: string, want: string) => expect(py(body, pins)).toMatchObject({ code: `from machine import Pin, PWM\n${want}\n`, left: [] });
    same('X = [Pin(n, Pin.OUT) for n in (6, 7, 8)]', 'GP6>GPIO1 GP7>GPIO2 GP8>GPIO4', 'X = [Pin(n, Pin.OUT) for n in (1, 2, 4)]');
    same('eyes = [Pin(n, Pin.IN) for n in range(4, 7)]', 'GP4>GPIO1 GP5>GPIO2 GP6>GPIO4', 'eyes = [Pin(n, Pin.IN) for n in (1, 2, 4)]');
    same('PINS = [\n    4,  # red\n    5,\n]\nlamps = [Pin(p, Pin.OUT) for p in PINS]', 'GP4>GPIO1 GP5>GPIO2', 'PINS = [\n    1,  # red\n    2,\n]\nlamps = [Pin(p, Pin.OUT) for p in PINS]');
    same('for i, p in enumerate((4, 5)):\n    Pin(p, Pin.OUT).value(i)', 'GP4>GPIO1 GP5>GPIO2', 'for i, p in enumerate((1, 2)):\n    Pin(p, Pin.OUT).value(i)');
    same('WHEELS = ((4, 100), (5, 90))\nwheels = [(Pin(a), b) for a, b in WHEELS]', 'GP4>GPIO1 GP5>GPIO2', 'WHEELS = ((1, 100), (2, 90))\nwheels = [(Pin(a), b) for a, b in WHEELS]');
    same('LAMPS = {"red": 4, "blue": 5}\nred = Pin(LAMPS["red"], Pin.OUT)', 'GP4>GPIO1 GP5>GPIO2', 'LAMPS = {"red": 1, "blue": 2}\nred = Pin(LAMPS["red"], Pin.OUT)');
    // The same letter somewhere else is another value.
    same('n = 5\nX = [Pin(n) for n in (4, 6)]\nY = [n * 2 for n in (4, 6)]', 'GP4>GPIO1 GP6>GPIO2', 'n = 5\nX = [Pin(n) for n in (1, 2)]\nY = [n * 2 for n in (4, 6)]');
    expect(Object.keys(used('from machine import Pin\neyes = [Pin(n) for n in range(4, 9)]', PICO, 'python'))).toEqual(['GP4', 'GP5', 'GP6', 'GP7', 'GP8']);
  });
  it('leaves a loop alone whose number does more than name a pin', () => {
    const { code, left } = move('from machine import Pin\nnames = ["a", "b"]\nfor n in range(4, 6):\n    print(names[n - 4], Pin(n).value())\n', S3, 'GP4>GPIO1 GP5>GPIO2', PICO, 'python');
    expect(code).toContain('range(4, 6)');
    expect(left.map((l) => l.line)).toEqual([3]);
  });
  it('reads a call that leaves out values the library would set itself', () => {
    const code = '#include <IRremote.hpp>\nconst int EYE = A0;\nvoid setup() { IrReceiver.begin(EYE); }\nvoid loop() {}';
    expect(used(code)).toEqual({ A0: {} });
    expect(move(code, ESP32, 'A0>GPIO34').code).toContain('EYE = 34');
  });
  it('knows every object of a line that makes several', () => {
    const code = '#include <Servo.h>\nServo left, right;\nvoid setup() { left.attach(9); right.attach(10); }\nvoid loop() {}';
    expect(Object.keys(used(code)).sort()).toEqual(['D10', 'D9']);
    expect(move(code, ESP32, 'D9>GPIO18 D10>GPIO19').code).toContain('left.attach(18); right.attach(19);');
  });
});
