import { Bench } from '@coff/project';
import { describe, expect, it } from 'vitest';
import type { Item } from '@coff/catalog';
import { build as desk } from '../../project/test/desk.ts';
import { build, Rig } from '../src/index.ts';

const UNO = 'arduino/uno-r3';

/** Boards that talk to each other, each with a program of its own. */
function talk(boards: Record<string, [item: string, source: string]>, wires: string[], seconds: number) {
  const { project, items } = desk(Object.fromEntries(Object.entries(boards).map(([uid, [item]]) => [uid, item])), wires);
  const programs = Object.entries(boards).map(([uid, [, source]]) => {
    const built = build(source, items.get(project.items.find((p) => p.uid === uid)!.item) as Item);
    if (built.problem) throw new Error(`${uid} ${built.problem.line}: ${built.problem.text.en}`);
    return [uid, built.program] as const;
  });
  const rig = new Rig(new Bench(project, items), new Map(programs));
  rig.run(seconds);
  const of = (uid: string) => rig.controllers.find((c) => c.uid === uid)!;
  return { rig, text: (uid: string) => of(uid).text.trimEnd(), notes: (uid: string) => [...of(uid).notes.values()].map((n) => n.text.en), of };
}

const says = (line: string, baud = 9600) => `void setup() { Serial.begin(${baud}); delay(20); Serial.println("${line}"); }\nvoid loop() {}`;
const hears = (baud = 9600) => `#include <SoftwareSerial.h>
SoftwareSerial other(10, 11);
void setup() { Serial.begin(9600); other.begin(${baud}); }
void loop() { if (other.available()) Serial.write(other.read()); }`;

describe('serial lines between boards', () => {
  it('carries words from one Uno to another', () => {
    const t = talk({ a: [UNO, says('merhaba')], b: [UNO, hears()] }, ['a:D1 b:D10', 'a:GND1 b:GND1'], 0.1);
    expect(t.text('b')).toBe('merhaba');
    expect(t.text('a')).toBe('merhaba');
    expect(t.notes('b')).toEqual([]);
  });

  it('takes the time that the bits need', () => {
    const t = talk({ a: [UNO, says('0123456789')], b: [UNO, `void setup() { Serial.begin(9600); while (!Serial.available()) {} long first = millis(); while (Serial.available() < 12) {} Serial.println(millis() - first); }\nvoid loop() {}`] }, ['a:D1 b:D0', 'a:GND1 b:GND1'], 0.1);
    // Eleven more bytes at 9600 bits a second, ten bits each.
    expect(Number(t.text('b'))).toBeGreaterThanOrEqual(11);
    expect(Number(t.text('b'))).toBeLessThanOrEqual(12);
  });

  it('says that the speeds differ', () => {
    const t = talk({ a: [UNO, says('merhaba', 115200)], b: [UNO, hears(9600)] }, ['a:D1 b:D10', 'a:GND1 b:GND1'], 0.1);
    expect(t.text('b')).not.toContain('merhaba');
    expect(t.notes('b')[0]).toBe('The other side talks at 115200 baud, but SoftwareSerial listens at 9600: the letters come out wrong. Both need the same speed.');
  });

  it('knows the second line of the Mega and the pins an ESP32 is told', () => {
    const mega = 'void setup() { Serial.begin(115200); Serial1.begin(9600); }\nvoid loop() { while (Serial1.available()) Serial.write(Serial1.read()); Serial1.println("ping"); delay(50); }';
    const esp = 'HardwareSerial link(2);\nvoid setup() { Serial.begin(115200); link.begin(9600, SERIAL_8N1, 25, 26); }\nvoid loop() { if (link.available()) { String s = link.readStringUntil(\'\\n\'); s.trim(); link.println(s + "/pong"); } }';
    const t = talk({ m: ['arduino/mega-2560-rev3', mega], e: ['espressif/esp32-devkitc-v4', esp] }, ['m:D18 e:GPIO25', 'm:D19 e:GPIO26', 'm:GND1 e:GND1'], 0.2);
    expect(t.text('m').split('\n').slice(0, 2)).toEqual(['ping/pong', 'ping/pong']);
  });

  it('only one software line listens at a time', () => {
    const two = `#include <SoftwareSerial.h>
SoftwareSerial one(2, 3), two(4, 5);
void setup() { Serial.begin(9600); one.begin(9600); two.begin(9600); Serial.print(one.isListening()); Serial.print(two.isListening()); one.listen(); Serial.println(one.isListening()); }
void loop() { while (one.available()) Serial.write(one.read()); while (two.available()) Serial.write(two.read()); }`;
    const t = talk({ a: [UNO, says('eins')], b: [UNO, says('zwei')], u: [UNO, two] }, ['a:D1 u:D2', 'b:D1 u:D4', 'a:GND1 u:GND1', 'b:GND1 u:GND1'], 0.2);
    expect(t.text('u')).toBe('011\neins');
  });

  it('starts again without waiting for bytes of the time before', () => {
    const t = talk({ a: [UNO, 'void setup() { Serial.begin(9600); }\nvoid loop() { Serial.println(millis()); delay(100); }'] }, [], 2);
    t.of('a').clear();
    t.of('a').reset();
    t.rig.run(0.25);
    expect(t.text('a').split('\n').map(Number).every((n) => n < 260)).toBe(true);
    expect(t.text('a').split('\n').length).toBeGreaterThan(1);
  });

  it('has only the lines that the board has', () => {
    const { items } = desk({ u: UNO }, []);
    expect(build('void setup() { Serial1.begin(9600); }\nvoid loop() {}', items.get(UNO) as Item).problem?.text.en).toContain('Serial1');
  });
});
