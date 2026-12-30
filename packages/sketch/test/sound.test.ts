import type { Item } from '@coff/catalog';
import { Bench, noteOf, type Project } from '@coff/project';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { build, Rig } from '../src/index.ts';

const read = (path: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, '../../..', path), 'utf8')) as Item;
const uno = read('boards/arduino/uno-r3/board.json');
const resistor = read('parts/generic/resistor/part.json');

/** A part between D8 and ground, with a program, and what it sounds like after some seconds. */
function play(part: string, code: string, ohms = 0) {
  const item = read(`parts/generic/${part}/part.json`);
  const project: Project = {
    format: 1,
    name: '',
    items: [{ uid: 'u', item: uno.id, at: [0, 0], rot: 0 }, { uid: 's', item: item.id, at: [100, 0], rot: 0 }, ...(ohms ? [{ uid: 'r', item: resistor.id, at: [80, 0] as [number, number], rot: 0 as const, props: { ohms } }] : [])],
    wires: [
      ...(ohms ? [{ id: 'a', from: ['u', 'D8'] as [string, string], to: ['r', '1'] as [string, string], color: 'red' as const }, { id: 'b', from: ['r', '2'] as [string, string], to: ['s', '+'] as [string, string], color: 'red' as const }] : [{ id: 'a', from: ['u', 'D8'] as [string, string], to: ['s', '+'] as [string, string], color: 'red' as const }]),
      { id: 'c', from: ['s', '-'], to: ['u', 'GND1'], color: 'black' },
    ],
  };
  const bench = new Bench(project, new Map([uno, item, resistor].map((i) => [i.id, i])));
  const { program, problem } = build(code, uno);
  if (problem) throw new Error(problem.text.en);
  const rig = new Rig(bench, new Map([['u', program]]));
  expect(bench.sounding).toEqual(['s']);
  /** As the app does it, in steps of a picture. */
  return (seconds: number) => {
    const heard = [];
    for (let i = 0; i < Math.round(seconds / 0.016); i++) {
      rig.run(0.016);
      heard.push(bench.sound('s'));
    }
    return heard;
  };
}

describe('sounds', () => {
  it('hears the melody of tone()', () => {
    const on = play('buzzer-passive', 'void setup() { tone(8, 262, 200); delay(250); tone(8, 440, 200); delay(250); tone(8, 1000, 200); }\nvoid loop() {}', 100);
    const heard = on(0.8);
    expect(heard[8]!.hertz).toBeCloseTo(262, -1);
    expect(heard[8]!.volume).toBeGreaterThan(0.1);
    expect(heard[14]).toBeUndefined();
    expect(heard[22]!.hertz).toBeCloseTo(440, -1);
    expect(heard[38]!.hertz).toBeCloseTo(1000, -1);
    expect(heard.at(-1)).toBeUndefined();
  });

  it('plays no wrong note in between', () => {
    const on = play('buzzer-passive', 'int notes[] = {262, 294, 330, 349, 392};\nvoid setup() {}\nvoid loop() { for (int n : notes) { tone(8, n); delay(83); } }', 100);
    const heard = on(1.5).flatMap((s) => (s?.hertz ? [s.hertz] : []));
    expect(heard.length).toBeGreaterThan(80);
    for (const hertz of heard) expect(Math.min(...[262, 294, 330, 349, 392].map((n) => Math.abs(n - hertz)))).toBeLessThan(6);
  });

  it('is silent while the current is steady, and clicks when it changes', () => {
    const on = play('buzzer-passive', 'void setup() { pinMode(8, OUTPUT); delay(100); digitalWrite(8, HIGH); }\nvoid loop() {}', 100);
    const heard = on(0.4);
    const clicks = heard.filter((s) => s);
    expect(clicks).toHaveLength(1);
    expect(clicks[0]!.hertz).toBeUndefined();
  });

  it('an active buzzer has its own tone', () => {
    const on = play('buzzer-active', 'void setup() { pinMode(8, OUTPUT); }\nvoid loop() { digitalWrite(8, HIGH); delay(200); digitalWrite(8, LOW); delay(200); }');
    const heard = on(0.4);
    expect(heard[6]).toMatchObject({ hertz: 2300 });
    expect(heard[6]!.volume).toBeGreaterThan(0.8);
    expect(heard[20]).toBeUndefined();
  });

  it('knows the notes', () => {
    expect(noteOf(440)).toEqual({ tr: 'La', en: 'A' });
    expect(noteOf(262)).toEqual({ tr: 'Do', en: 'C' });
    expect(noteOf(2300)).toBeUndefined();
  });
});
