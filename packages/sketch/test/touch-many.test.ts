import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const UNO = 'arduino/uno-r3';
/** The last whole line on the serial line. */
const last = (t: Trial) => t.text.split('\n').at(-1)!.trim();
const fingers = (...list: number[]) => ({ fingers: list });

describe('several fingers at once', () => {
  it('reach the four outputs of a TTP224', () => {
    const t = new Trial(
      { u: UNO, m: 'generic/ttp224-touch-module' },
      ['u:5V m:VCC', 'u:GND1 m:GND', 'u:D2 m:OUT1', 'u:D3 m:OUT2', 'u:D4 m:OUT3', 'u:D5 m:OUT4'],
      `void setup() { Serial.begin(9600); } void loop() { for (int p = 2; p < 6; p++) Serial.print(digitalRead(p)); Serial.println(); delay(50); }`,
    ).run(0.2);
    expect(last(t)).toBe('0000');
    // The pads of this module count from 1, the sense from "nothing" on: pad 1 is the second button.
    t.hold('m', { sense: { pads: 2 } }).run(0.2);
    expect(last(t)).toBe('1000');
    t.hold('m', { sense: {}, ...fingers(2, 5) }).run(0.2);
    expect(last(t)).toBe('1001');
    t.hold('m', fingers()).run(0.2);
    expect(last(t)).toBe('0000');
  });

  const wire = ['u:5V m:VIN', 'u:GND1 m:GND', 'u:A5 m:SCL', 'u:A4 m:SDA'];
  it('are bits of one number in the MPR121', () => {
    const t = new Trial({ u: UNO, m: 'adafruit/mpr121-breakout' }, wire, `
#include <Adafruit_MPR121.h>
Adafruit_MPR121 cap;
void setup() { Serial.begin(9600); cap.begin(0x5A); }
void loop() { Serial.println(cap.touched(), BIN); delay(50); }`).run(0.2);
    expect(last(t)).toBe('0');
    t.hold('m', fingers(1, 4, 12)).run(0.2);
    expect(last(t)).toBe('100000001001');
  });

  const capCode = (more = '') => `
#include <Wire.h>
#include <Adafruit_CAP1188.h>
Adafruit_CAP1188 cap = Adafruit_CAP1188();
volatile int calls = 0;
void told() { calls++; }
void setup() {
  Serial.begin(9600);
  pinMode(2, INPUT_PULLUP);
  if (!cap.begin(${more})) Serial.println("none");
  attachInterrupt(digitalPinToInterrupt(2), told, FALLING);
}
void loop() { uint8_t t = cap.touched(); Serial.print(t, BIN); Serial.print(" "); Serial.println(calls); delay(60); }`;
  const capWires = ['u:5V m:VIN', 'u:GND1 m:GND', 'u:A5 m:SCK', 'u:A4 m:SDA', 'u:D2 m:IRQ', 'u:D7 m:L3'];
  it('light a lamp each on the CAP1188, which calls the program as well', () => {
    const t = new Trial({ u: UNO, m: 'adafruit/cap1188-breakout' }, capWires, capCode()).run(0.5);
    expect(last(t)).toBe('0 0');
    t.hold('m', fingers(1, 3)).run(0.3);
    expect(last(t)).toMatch(/^101 [1-9]/);
    const glow = (name: string) => t.rig.wiring.part('m')!.light(name)!.level;
    expect([1, 2, 3, 4].map((n) => glow(`light:${n}`))).toEqual([1, 0, 1, 0]);
    t.hold('m', fingers()).run(0.4);
    expect(last(t)).toMatch(/^0 /);
    expect(t.notes).toEqual([]);
  });
  it('has another address with AD on 3Vo, and waits for SPI with AD on ground', () => {
    const t = new Trial({ u: UNO, m: 'adafruit/cap1188-breakout' }, [...capWires, 'm:AD m:3Vo'], capCode('0x28')).run(0.5);
    expect(t.text).not.toContain('none');
    const lost = new Trial({ u: UNO, m: 'adafruit/cap1188-breakout' }, [...capWires, 'm:AD m:GND'], capCode()).run(0.5);
    expect(lost.text).toContain('none');
    expect(lost.notes.join(' ')).toContain('waits for SPI');
  });
  it('tells one finger only until the program allows more, as the chip does by itself', () => {
    const t = new Trial({ u: UNO, m: 'adafruit/cap1188-breakout' }, capWires, `
#include <Wire.h>
void setup() { Serial.begin(9600); Wire.begin(); }
void loop() { Wire.beginTransmission(0x29); Wire.write(3); Wire.endTransmission(false); Wire.requestFrom(0x29, 1); Serial.println(Wire.read()); delay(50); }`).run(0.4);
    t.hold('m', fingers(2)).run(0.2).hold('m', fingers(2, 5)).run(0.2);
    expect(last(t)).toBe('2');
  });
});

describe('TTP229', () => {
  const wires = ['u:5V m:VCC', 'u:GND1 m:GND', 'u:D8 m:SCL', 'u:D2 m:SDO'];
  const part = (fields: string, touches = 'one'): [string, Record<string, string>] => ['generic/ttp229-touch-keypad', { fields, touches }];
  const byHand = (count: number) => `
void setup() { Serial.begin(9600); pinMode(8, OUTPUT); digitalWrite(8, HIGH); pinMode(2, INPUT); delay(600); }
void loop() {
  unsigned int seen = 0;
  for (int i = 0; i < ${count}; i++) {
    digitalWrite(8, LOW); delayMicroseconds(5);
    if (digitalRead(2) == LOW) bitSet(seen, i);
    digitalWrite(8, HIGH); delayMicroseconds(5);
  }
  Serial.println(seen, BIN);
  delay(40);
}`;

  it('shows the first eight fields at its outputs as it comes', () => {
    const t = new Trial({ u: UNO, m: part('8') }, ['u:5V m:VCC', 'u:GND1 m:GND', 'u:D3 m:OUT3', 'u:D4 m:OUT8'], 'void setup() { Serial.begin(9600); } void loop() { Serial.print(digitalRead(3)); Serial.println(digitalRead(4)); delay(50); }').run(0.7);
    expect(last(t)).toBe('00');
    t.sense('m', { fields: 3 }).run(0.2);
    expect(last(t)).toBe('10');
    // Only one finger counts as long as the jumpers 3 and 4 are open.
    t.hold('m', fingers(3, 8)).run(0.2);
    expect(last(t)).toBe('10');
    t.hold('m', fingers(8)).run(0.2);
    expect(last(t)).toBe('01');
  });
  it('gives sixteen fields over two wires, several at once with its jumpers', () => {
    const t = new Trial({ u: UNO, m: part('16', 'many') }, wires, byHand(16)).run(0.8);
    expect(last(t)).toBe('0');
    t.hold('m', fingers(1, 11, 16)).run(0.2);
    expect(last(t)).toBe('1000010000000001');
    const few = new Trial({ u: UNO, m: part('8', 'many') }, wires, byHand(8)).run(0.8).hold('m', fingers(2, 12)).run(0.2);
    expect(last(few)).toBe('10');
  });
  it('works with the library ErriezTTP229 and its interrupt', () => {
    const t = new Trial({ u: UNO, m: part('16') }, wires, `
#include <Arduino.h>
#include <ErriezTTP229.h>
#define TTP229_SDO_PIN 2
#define TTP229_SCL_PIN 8
ErriezTTP229 ttp229;
void keyChange() { ttp229.keyChange = true; }
void setup() {
  Serial.begin(115200);
  ttp229.begin(TTP229_SCL_PIN, TTP229_SDO_PIN);
  attachInterrupt(digitalPinToInterrupt(TTP229_SDO_PIN), keyChange, FALLING);
}
void loop() {
  if (ttp229.keyChange) {
    ttp229.keyChange = false;
    uint8_t key = ttp229.GetKey16();
    if (key) { Serial.print("key "); Serial.println(key); } else Serial.println("free");
  }
}`).run(0.8);
    expect(t.text).toBe('');
    t.sense('m', { fields: 14 }).run(0.2);
    expect(last(t)).toBe('key 14');
    t.sense('m', { fields: 0 }).run(0.2);
    expect(last(t)).toBe('free');
    const many = t.text.length;
    t.run(0.5);
    expect(t.text.length).toBe(many);
  });
});

it('the buttons of a TM1638 come together in one number', () => {
  const t = new Trial({ u: UNO, m: 'generic/tm1638-led-key' }, ['u:5V m:VCC', 'u:GND1 m:GND', 'u:D7 m:STB', 'u:D9 m:CLK', 'u:D8 m:DIO'], `
#include <TM1638plus.h>
TM1638plus tm(7, 9, 8, false);
void setup() { Serial.begin(9600); tm.displayBegin(); }
void loop() { Serial.println(tm.readButtons(), BIN); delay(50); }`).run(0.2);
  t.hold('m', fingers(1, 3, 8)).run(0.2);
  expect(last(t)).toBe('10000101');
});
