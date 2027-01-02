import { describe, expect, it } from 'vitest';
import type { Check } from '@coff/project';
import { build } from '../../project/test/desk.ts';
import { Trial } from '../src/index.ts';

type Parts = Parameters<typeof build>[0];
const tried = (parts: Parts, wires: string[], code: string, check: Check, language?: 'python'): string[] => {
  const { project, items } = build(parts, wires);
  const trial = new Trial({ project, code: { tr: code, en: code }, ...(language && { language }) }, items);
  trial.check(check);
  return trial.problems;
};

describe('bytes read off the edges', () => {
  const lcd: Parts = { u: 'arduino/uno-r3', c: 'generic/tiny-rtc-ds1307' };
  const wires = ['u:5V c:VCC', 'u:GND1 c:GND', 'u:A4 c:SDA', 'u:A5 c:SCL'];
  const code = `#include <Wire.h>
void setup() { Wire.begin(); Wire.beginTransmission(0x68); Wire.write(0x08); Wire.write(0xA5); Wire.endTransmission(); }
void loop() {}`;
  it('I2C, and how long the line climbs', () => {
    expect(tried(lcd, wires, code, { run: 0.1, reads: { 'u.A4': 'START 0x68 W ACK 08 ACK A5 ACK STOP', 'u.SDA': ['0x68', 'A5'] }, climbs: { 'u.A4': [0.05, 2] } })).toEqual([]);
    expect(tried(lcd, wires, code, { run: 0.1, reads: { 'u.A4': 'A6' } })[0]).toContain('"A6" cannot be read at u.A4. It reads: START 0x68 W ACK 08 ACK A5 ACK STOP');
    expect(tried(lcd, wires, code, { run: 0.1, reads: { 'u.D9': 'A6' } })[0]).toContain('there is no message to read at u.D9');
  });
  it('a serial line', () => {
    const serial = "#include <SoftwareSerial.h>\nSoftwareSerial s(2, 3);\nvoid setup() { s.begin(9600); s.print(\"Hi\"); }\nvoid loop() {}";
    expect(tried({ u: 'arduino/uno-r3', v: 'arduino/uno-r3' }, ['u:D3 v:D2', 'u:GND1 v:GND1'], serial, { run: 0.1, reads: { 'u.D3': "'H' 'i'" } }).filter((p) => p.includes('read'))).toEqual([]);
  });
});

describe('hours of a battery', () => {
  const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];
  it('from the current that flows', () => {
    const parts: Parts = { b: 'generic/battery-9v', r: ohms(900) };
    // 10 mA out of 600 mAh.
    expect(tried(parts, ['b:+ r:1', 'r:2 b:-'], '', { run: 1, lasts: { b: [58, 62] } })).toEqual([]);
    expect(tried(parts, ['b:+ r:1', 'r:2 b:-'], '', { run: 1, lasts: { b: [5, 6] } })[0]).toContain('hours, not from 5 to 6 hours');
    expect(tried(parts, ['b:+ r:1', 'r:2 b:-'], '', { run: 1, lasts: { r: [5, 6] } })[0]).toContain('no battery');
  });
});
