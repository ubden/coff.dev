import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { Bench, type Project } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { build, Rig, Tap } from '../src/index.ts';

const root = resolve(import.meta.dirname, '../../..');
const itemOf = (id: string): Item => JSON.parse(readFileSync([join(root, 'boards', id, 'board.json'), join(root, 'parts', id, 'part.json')].find(existsSync)!, 'utf8')) as Item;

/** Boards with their programs, and parts whose pins touch the pins of others: `to` as `b.A4`. */
function listen(items: Record<string, { item: string; code?: string; to?: Record<string, string> }>, seconds: number) {
  const project: Project = {
    format: 1,
    name: '',
    items: Object.entries(items).map(([uid, { item }], i) => ({ uid, item, at: [0, 90 * i], rot: 0 })),
    wires: Object.entries(items).flatMap(([uid, { to = {} }]) => Object.entries(to).map(([pin, end], i) => ({ id: `${uid}${i}`, from: [uid, pin] as [string, string], to: end.split('.') as [string, string], color: 'red' as const }))),
  };
  const known = new Map(project.items.map((p) => [p.item, itemOf(p.item)]));
  const rig = new Rig(new Bench(project, known, new Map()));
  const tap = (rig.wiring.tap = new Tap());
  for (const [uid, { item, code }] of Object.entries(items)) {
    if (!code) continue;
    const { program, problem } = build(code, known.get(item)!);
    expect(problem).toBeUndefined();
    rig.load(uid, program);
  }
  rig.run(seconds);
  return tap;
}
const UNO = 'arduino/uno-r3';

describe('listening to the wires', () => {
  it('writes down who asks whom over I2C, and who does not answer', () => {
    const code = `#include <Wire.h>
void setup() {
  Wire.begin();
  Wire.beginTransmission(0x68); Wire.write(0x75); Wire.endTransmission();
  Wire.requestFrom(0x68, 1);
  Wire.setClock(400000);
  Wire.beginTransmission(0x3c); Wire.endTransmission();
}
void loop() {}`;
    const { messages, heard } = listen({ b: { item: UNO, code }, s: { item: 'generic/gy-521', to: { VCC: 'b.5V', GND: 'b.GND1', SDA: 'b.A4', SCL: 'b.A5' } } }, 0.1);
    expect(heard).toBe(3);
    const [asked, told, nobody] = messages;
    expect(asked).toMatchObject({ bus: 'i2c', from: 'b', to: ['s'], address: 0x68, asks: false, answer: 0, sent: [0x75], hertz: 100_000 });
    expect(asked!.pins).toEqual({ SDA: 'A4', SCL: 'A5' });
    expect(told).toMatchObject({ asks: true, answer: 0, sent: [], back: [0x68], count: 1 });
    expect(told!.at).toBeGreaterThan(asked!.at);
    expect(nobody).toMatchObject({ address: 0x3c, to: [], answer: 2, count: 0, hertz: 400_000 });
  });

  it('puts the bytes between two moves of the select pin into one message', () => {
    const code = `#include <SPI.h>
void send(byte a, byte b) { digitalWrite(10, LOW); SPI.transfer(a); SPI.transfer(b); digitalWrite(10, HIGH); }
void setup() { pinMode(10, OUTPUT); digitalWrite(10, HIGH); SPI.begin(); send(0x0c, 1); send(0x0a, 5); }
void loop() {}`;
    const { messages } = listen({ b: { item: UNO, code }, d: { item: 'generic/max7219-8x8', to: { VCC: 'b.5V', GND: 'b.GND1', DIN: 'b.D11', CLK: 'b.D13', CS: 'b.D10' } } }, 0.1);
    expect(messages.map((m) => [m.bus, m.to, m.sent])).toEqual([['spi', ['d'], [0x0c, 1]], ['spi', ['d'], [0x0a, 5]]]);
  });

  it('keeps the words of a serial line together and counts what it does not keep', () => {
    const talk = 'void setup() { Serial1.begin(9600); delay(10); Serial1.print("Hello"); delay(50); for (int i = 0; i < 100; i++) Serial1.write(i); } void loop() {}';
    const hear = 'void setup() { Serial1.begin(9600); } void loop() {}';
    const mega = 'arduino/mega-2560-rev3';
    const { messages } = listen({ a: { item: mega, code: talk, to: { D18: 'z.D19', GND1: 'z.GND1' } }, z: { item: mega, code: hear } }, 0.3);
    expect(messages.map((m) => [m.from, m.to, m.pins, m.hertz, m.count])).toEqual([['a', ['z'], { TX: 'D18' }, 9600, 5], ['a', ['z'], { TX: 'D18' }, 9600, 100]]);
    expect(String.fromCharCode(...messages[0]!.sent)).toBe('Hello');
    expect(messages[1]!.sent).toHaveLength(100);
  });

  it('forgets old messages, not how many there were', () => {
    const tap = new Tap();
    for (let i = 0; i < 3000; i++) tap.note({ at: i, bus: 'i2c', from: 'a', pins: {}, to: [], hertz: undefined }, new Uint8Array(300));
    expect([tap.heard, tap.messages.length, tap.messages.at(-1)!.n]).toEqual([3000, 2000, 2999]);
    expect([tap.messages[0]!.sent.length, tap.messages[0]!.count]).toEqual([256, 300]);
  });
});
