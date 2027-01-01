import { chipItem } from '@coff/project';
import { ownItem } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { OwnDesk } from '../../../packages/sketch/test/own-desk.ts';
import { CHIP_TEMPLATES, chipFrom } from '../src/chip-templates.ts';

const UNO = 'arduino/uno-r3';
/** A desk with one of the templates as "c". */
const desk = (id: string, parts: Record<string, string>, wires: string[], code?: string) => new OwnDesk({ t: chipFrom(CHIP_TEMPLATES.find((x) => x.id === id)!, 'en') }, { c: 'own/t', ...parts }, wires, code);
const FED = ['u:5V c:VCC', 'u:GND1 c:GND'];
const once = (head: string, body: string): string => `${head}\nvoid setup() {\nSerial.begin(9600);\n${body}\n}\nvoid loop() {}`;

describe('the templates', () => {
  it('have no mistake, in both languages', () => {
    expect(CHIP_TEMPLATES.length).toBeGreaterThan(10);
    expect(new Set(CHIP_TEMPLATES.map((x) => x.id)).size).toBe(CHIP_TEMPLATES.length);
    for (const template of CHIP_TEMPLATES)
      for (const lang of ['tr', 'en'] as const) {
        const files = chipFrom(template, lang);
        expect(files.description + files.program, template.id).not.toMatch(/[«¦»]/);
        expect(chipItem(template.id, files).mistakes, template.id).toEqual([]);
        const { problem, warnings, item } = ownItem(template.id, files);
        expect([template.id, problem, warnings]).toEqual([template.id, undefined, []]);
        expect(item).toBeDefined();
      }
  });

  it('turn a signal round', () => {
    const d = desk('inverter', { u: UNO }, [...FED, 'u:D8 c:IN', 'c:OUT u:D2'], once('', 'pinMode(8, OUTPUT); pinMode(2, INPUT); digitalWrite(8, 1); delay(1); Serial.println(digitalRead(2)); digitalWrite(8, 0); delay(1); Serial.println(digitalRead(2));')).run(0.1);
    expect(d.text).toBe('0\r\n1'.replace('\r', ''));
  });

  it('switch at a level, or with the button', () => {
    const d = desk('level-switch', { u: UNO }, [...FED, 'c:OUT u:D2'], 'void setup() {} void loop() {}').run(0.05);
    expect(d.volts('c', 'OUT')).toBeLessThan(0.1);
    expect(d.hold('c', { sense: { level: 70 } }).run(0.05).volts('c', 'OUT')).toBeGreaterThan(4.8);
    expect(d.hold('c', { sense: { level: 10 } }).run(0.05).volts('c', 'OUT')).toBeLessThan(0.1);
    expect(d.hold('c', { sense: { level: 10, test: 1 } }).run(0.05).volts('c', 'OUT')).toBeGreaterThan(4.8);
  });

  it('give a voltage', () => {
    const d = desk('analog-sensor', { u: UNO }, [...FED, 'c:OUT u:A0'], 'void setup() {} void loop() { analogRead(A0); }').run(0.05);
    expect(d.volts('c', 'OUT')).toBeCloseTo(1, 1);
    expect(d.hold('c', { sense: { wind: 30 } }).run(0.05).volts('c', 'OUT')).toBeCloseTo(5, 1);
  });

  it('send a temperature, also one below zero', () => {
    const code = `#include <Wire.h>
      void setup() { Serial.begin(9600); Wire.begin(); }
      void loop() {
        Wire.beginTransmission(0x3B); Wire.write(0); Wire.endTransmission(false);
        Wire.requestFrom(0x3B, 3);
        int id = Wire.read(); int high = Wire.read(); int16_t tenths = (high << 8) | Wire.read();
        Serial.print(id, HEX); Serial.print(" "); Serial.println(tenths / 10.0, 1);
        delay(50);
      }`;
    const d = desk('i2c-sensor', { u: UNO }, [...FED, 'u:A4 c:SDA', 'u:A5 c:SCL'], code).run(0.1);
    expect(d.text).toContain('5A 22.0');
    expect(d.hold('c', { sense: { celsius: -7.5 } }).run(0.1).text).toContain('5A -7.5');
    expect(d.notes).toEqual([]);
  });

  it('keep bytes', () => {
    const d = desk('i2c-memory', { u: UNO }, [...FED, 'u:A4 c:SDA', 'u:A5 c:SCL'], once('#include <Wire.h>', `Wire.begin();
      Wire.beginTransmission(0x50); Wire.write(9); Wire.write(77); Wire.write(88); Wire.endTransmission();
      Wire.beginTransmission(0x50); Wire.write(9); Wire.endTransmission();
      Wire.requestFrom(0x50, 3); while (Wire.available()) Serial.println(Wire.read());`)).run(0.1);
    expect(d.text.split(/\r?\n/)).toEqual(['77', '88', '255']);
    expect(d.log()).toEqual(['[9] = 77', '[10] = 88']);
  });

  it('put a byte on eight pins', () => {
    const d = desk('shift-register', { u: UNO }, [...FED, 'u:D13 c:SCK', 'u:D11 c:DI', 'u:D10 c:CS', 'c:Q0 u:D2', 'c:Q1 u:D3', 'c:Q7 u:D4'], once('#include <SPI.h>', `pinMode(10, OUTPUT); digitalWrite(10, HIGH); SPI.begin();
      SPI.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0)); digitalWrite(10, LOW); SPI.transfer(0b10000001); digitalWrite(10, HIGH); SPI.endTransaction();`)).run(0.1);
    expect(d.wrong()).toBeUndefined();
    expect(d.log()).toEqual(['129']);
    expect(['Q0', 'Q1', 'Q7'].map((q) => d.volts('c', q) > 2.5)).toEqual([true, false, true]);
  });

  it('answer over a serial line', () => {
    const code = `
      void setup() { Serial.begin(9600); Serial2.begin(9600, SERIAL_8N1, 16, 17); Serial2.print("hello 1"); }
      void loop() { while (Serial2.available()) Serial.write(Serial2.read()); }`;
    expect(desk('uart-echo', { u: 'espressif/esp32-devkitc-v4' }, ['u:3V3 c:VCC', 'u:GND1 c:GND', 'u:GPIO17 c:RX', 'u:GPIO16 c:TX'], code).run(0.2).text).toBe('HELLO 1');
  });

  it('measure a PWM signal', () => {
    const d = desk('pwm-meter', { u: UNO }, [...FED, 'u:D9 c:IN', 'c:L1 u:D2', 'c:L2 u:D3', 'c:L3 u:D4', 'c:L4 u:D5'], 'void setup() { analogWrite(9, 128); } void loop() {}').run(0.1);
    expect(d.log().at(-1)).toBe('50%');
    expect(['L1', 'L2', 'L3', 'L4'].map((q) => d.volts('c', q) > 2.5)).toEqual([true, true, false, false]);
  });

  it('draw a face', () => {
    const d = desk('face', { u: UNO }, [...FED, 'u:D8 c:IN'], 'void setup() { pinMode(8, OUTPUT); delay(100); digitalWrite(8, 1); } void loop() {}').run(0.05);
    const dots = () => {
      const { width, height, version, pixels } = d.rig.wiring.picture('c')! as unknown as { width: number; height: number; version: number; pixels: Uint32Array | Uint8Array };
      return { width, height, version, first: pixels.length };
    };
    const sad = dots();
    expect([sad.width, sad.height]).toEqual([32, 32]);
    d.run(0.2);
    expect(dots().version).not.toBe(sad.version);
  });

  it('read a colour from one wire', () => {
    const d = desk('rgb-light', { u: UNO }, [...FED, 'u:D6 c:DIN'], `#include <Adafruit_NeoPixel.h>
      Adafruit_NeoPixel strip(1, 6, NEO_GRB + NEO_KHZ800);
      void setup() { strip.begin(); strip.setPixelColor(0, strip.Color(200, 10, 60)); strip.show(); delay(10); strip.setPixelColor(0, strip.Color(0, 255, 0)); strip.show(); }
      void loop() {}`).run(0.1);
    expect(d.log()).toEqual(['200 10 60', '0 255 0']);
  });

  it('count with a clock', () => {
    const d = desk('counter', { u: UNO }, [...FED, 'c:Q0 u:D2', 'c:Q1 u:D3', 'c:Q2 u:D4', 'c:Q3 u:D5', 'u:D8 c:RST'], 'void setup() { pinMode(8, OUTPUT); } void loop() {}').run(0.8);
    const number = () => ['Q0', 'Q1', 'Q2', 'Q3'].reduce((sum, q, i) => sum + (d.volts('c', q) > 2.5 ? 1 << i : 0), 0);
    expect(number()).toBe(3);
    expect(d.hold('c', { sense: { speed: 2 } }).run(0.5) && number()).toBeGreaterThan(8);
  });
});
