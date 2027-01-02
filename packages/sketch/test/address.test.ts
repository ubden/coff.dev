import type { Item } from '@coff/catalog';
import { checkProject } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { build, load, made } from '../../project/test/desk.ts';
import { Trial } from './show.ts';

const UNO = 'arduino/uno-r3';
const WIRES = ['u:5V c:VCC', 'u:GND1 c:GND', 'u:A4 c:SDA', 'u:A5 c:SCL'];

/** The same board without the pins that choose its address and without those that call the program. */
function plain(from: string, address: string): string {
  const item = load(from);
  const id = `test/${from.split('/')[1]}`;
  const gone = new Set([...(item.i2c!.legs ?? []), 'INT', 'INTA', 'INTB']);
  const { legs: _, ...i2c } = item.i2c!;
  made.set(id, { ...item, id, pins: item.pins.filter((p) => !gone.has(p.id)), i2c: { ...i2c, addresses: [address] } } as Item);
  return id;
}

describe('expanders with one fixed address', () => {
  it('an MCP23017 answers at it and sets its pins', () => {
    const t = new Trial({ u: UNO, c: plain('adafruit/mcp23017-breakout', '0x21') }, ['u:5V c:VIN', ...WIRES.slice(1), 'u:5V c:RST', 'u:D2 c:GPA3', 'u:D3 c:GPB0'], `#include <Adafruit_MCP23X17.h>
Adafruit_MCP23X17 mcp;
void setup() {
  Serial.begin(9600);
  Serial.print(mcp.begin_I2C(0x20)); Serial.print(mcp.begin_I2C(0x21));
  mcp.pinMode(3, OUTPUT); mcp.digitalWrite(3, HIGH); mcp.pinMode(8, INPUT_PULLUP); pinMode(3, OUTPUT); digitalWrite(3, LOW);
  Serial.print(digitalRead(2)); Serial.print(mcp.digitalRead(8));
}
void loop() {}`).run(0.3);
    expect(t.text).toBe('0110');
  });

  it('a PCF8574 does the same', () => {
    const t = new Trial({ u: UNO, c: plain('generic/pcf8574-module', '0x27') }, [...WIRES, 'u:D2 c:P3', 'u:D3 c:P0'], `#include <Wire.h>
void setup() {
  Serial.begin(9600); Wire.begin(); pinMode(3, OUTPUT); digitalWrite(3, LOW);
  Wire.beginTransmission(0x20); Serial.print(Wire.endTransmission());
  Wire.beginTransmission(0x27); Wire.write(0xF7); Serial.print(Wire.endTransmission());
  Serial.print(digitalRead(2));
  Wire.requestFrom(0x27, 1); Serial.print(' '); Serial.print(Wire.read(), HEX);
}
void loop() {}`).run(0.3);
    expect(t.text).toBe('200 F6');
  });
});

describe('small memories that take several addresses', () => {
  const PULL: [string, { ohms: number }] = ['generic/resistor', { ohms: 4700 }];
  const rules = (small: string, other: string, more: string[]) => {
    const { project, items } = build({ u: UNO, m: small, c: other, r1: PULL, r2: PULL }, ['u:5V m:VCC', 'u:GND1 m:VSS', 'u:GND1 m:WP', 'u:A4 m:SDA', 'u:A5 m:SCL', 'u:A4 r1:1', 'u:A5 r2:1', 'u:5V r1:2', 'u:5V r2:2', 'u:A4 c:SDA', 'u:A5 c:SCL', ...more]);
    return checkProject(project, items).filter((f) => f.rule === 'same-address');
  };
  it('leave no room for a second memory on the same wires', () => {
    const legs = (a: string) => ['u:5V c:VCC', 'u:GND1 c:VSS', 'u:GND1 c:WP', `u:${a} c:A0`, 'u:GND1 c:A1', `u:${a} c:A2`];
    const [one, ...rest] = rules('microchip/24lc16b', 'microchip/24lc256', legs('5V'));
    expect(one?.text.en).toMatch(/both use the address 0x55/);
    expect(rest).toEqual([]);
    expect(rules('microchip/24lc16b', 'generic/tiny-rtc-ds1307', ['u:5V c:VCC', 'u:GND1 c:GND']).length).toBe(1);
  });
  it('fit next to a part that sits behind their addresses', () => {
    expect(rules('microchip/24lc16b', 'adafruit/ds1307-breakout', ['u:5V c:VCC', 'u:GND1 c:GND'])).toEqual([]);
  });
});
