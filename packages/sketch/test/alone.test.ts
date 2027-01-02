import { describe, expect, it } from 'vitest';
import { build } from '../../project/test/desk.ts';
import { Trial } from '../src/trial.ts';

const UNO = 'arduino/uno-r3';
const NANO = 'arduino/nano';
const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];

/** Counts once in 100 ms and tells the number. */
const COUNT = `int n = 0;
void setup() { Serial.begin(115200); pinMode(8, OUTPUT); digitalWrite(8, HIGH); }
void loop() { n++; Serial.println(n); delay(100); }`;
const both = { u: UNO, n: NANO, r: ohms(1000), s: ohms(1000) };
const WIRES = ['u:D8 r:1', 'r:2 u:GND1', 'n:D8 s:1', 's:2 n:GND1'];
/** Boards on one desk, each with a program of its own. */
function desk(parts: Parameters<typeof build>[0], wires: string[], code: Record<string, string>): Trial {
  const { project, items } = build(parts, wires);
  return new Trial({ project: { ...project, items: project.items.map((p) => (code[p.uid] ? { ...p, code: code[p.uid]! } : p)) } }, items);
}
const textOf = (t: Trial, uid: string): string[] => t.rig.controllers.find((c) => c.uid === uid)!.text.trim().split(/\r?\n/);
const volts = (t: Trial, uid: string): number => t.rig.bench.probe(uid, 'D8', 'GND1')!;

describe('one board alone', () => {
  it('is stopped while the other goes on, and begins anew', () => {
    const t = desk(both, WIRES, { u: COUNT, n: COUNT });
    t.run(1);
    t.hold({ n: { stopped: true } });
    const before = textOf(t, 'n').length;
    t.run(1);
    expect(textOf(t, 'u').length).toBeGreaterThan(18);
    expect(textOf(t, 'n').length).toBe(before);
    // Its pin lets go, as with the button for reset held down. The other one still feeds its load.
    expect([Math.round(volts(t, 'u')), Math.round(volts(t, 'n'))]).toEqual([5, 0]);
    t.hold({ n: {} });
    t.run(0.55);
    expect(textOf(t, 'n').slice(before)[0]).toBe('1');
    expect(Math.round(volts(t, 'n'))).toBe(5);
  });

  it('stands still when it is paused, and goes on from there without hurry', () => {
    const t = desk(both, WIRES, { u: COUNT, n: 'void setup() { Serial.begin(115200); pinMode(8, OUTPUT); digitalWrite(8, HIGH); }\nvoid loop() { Serial.println(millis()); delay(100); }' });
    t.run(1);
    t.hold({ n: { paused: true } });
    t.run(0.01);
    const before = textOf(t, 'n');
    t.run(3);
    expect(textOf(t, 'n')).toEqual(before);
    expect(Math.round(volts(t, 'n'))).toBe(5);
    expect(textOf(t, 'u').length).toBeGreaterThan(38);
    t.hold({ n: {} });
    t.run(0.5);
    const after = textOf(t, 'n').map(Number);
    expect(after.length - before.length).toBeLessThanOrEqual(6);
    // Its clock stood still as well.
    expect(after.at(-1)! - Number(before.at(-1))).toBeLessThan(620);
  });

  it('is off without its plug, and starts again with it', () => {
    const t = desk(both, WIRES, { u: COUNT, n: COUNT });
    t.run(0.5);
    t.hold({ n: { unplugged: true } });
    t.run(0.5);
    expect(t.rig.controllers.map((c) => c.uid)).toEqual(['u']);
    expect(Math.abs(volts(t, 'n'))).toBeLessThan(0.1);
    expect(t.problems).toEqual([]);
    t.hold({ n: {} });
    t.run(0.35);
    expect(textOf(t, 'n')[0]).toBe('1');
  });

  it('stays on without its plug when the other board feeds it', () => {
    const t = desk(both, [...WIRES, 'u:5V n:5V', 'u:GND2 n:GND2'], { u: COUNT, n: COUNT });
    t.run(0.5);
    t.hold({ n: { unplugged: true } });
    t.run(0.5);
    expect(t.rig.controllers.map((c) => c.uid).sort()).toEqual(['n', 'u']);
  });

  it('does not answer over I2C while it is stopped or paused', () => {
    const t = desk(
      { u: UNO, n: NANO, a: ohms(4700), b: ohms(4700) },
      ['u:SDA n:A4', 'u:SCL n:A5', 'u:GND1 n:GND1', 'u:5V a:1', 'a:2 u:SDA', 'u:5V b:1', 'b:2 u:SCL'],
      {
        u: '#include <Wire.h>\nvoid setup() { Serial.begin(115200); Wire.begin(); Wire.setWireTimeout(3000, true); }\nvoid loop() { Wire.requestFrom(8, 1); Serial.println(Wire.available() ? Wire.read() : -1); delay(50); }',
        n: '#include <Wire.h>\nvoid asked() { Wire.write(7); }\nvoid setup() { Wire.begin(8); Wire.onRequest(asked); }\nvoid loop() {}',
      },
    );
    t.run(0.3);
    expect(textOf(t, 'u').at(-1)).toBe('7');
    t.hold({ n: { stopped: true } });
    t.run(0.3);
    expect(textOf(t, 'u').at(-1)).toBe('-1');
  });
});
