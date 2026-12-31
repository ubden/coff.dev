import { existsSync, readFileSync } from 'node:fs';
import type { Item } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { build, moveProgram, pinsUsed } from '../src/index.ts';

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
});
