import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Lesson } from '@coff/project';
import { change, codeOf, extend, read, type Kind, type Tile } from '@coff/tiles';
import { describe, expect, it } from 'vitest';
import { weave, type Way } from '../src/code/weave.ts';
import { exampleOf } from '../src/example.ts';
import { levelOf } from '../src/find-lessons.ts';

const folder = resolve(import.meta.dirname, '../../../content/lessons');
const lessons = readdirSync(folder).map((f) => JSON.parse(readFileSync(resolve(folder, f), 'utf8')) as Lesson);

/** Lines that do something, and those of them that are only shown as text. `inside`: a value in them is. */
function count(text: string): { all: number; grey: number; inside: number } {
  const tree = read(text, 'arduino');
  const lineOf = (at: number): number => text.slice(0, at).split('\n').length - 1;
  const [grey, inside] = [new Set<number>(), new Set<number>()];
  const mark = (set: Set<number>, from: number, to: number): void => {
    for (let i = lineOf(from); i <= lineOf(Math.max(from, to - 1)); i++) set.add(i);
  };
  const look = (t: Tile): void => {
    if (t.kind === 'raw') mark(grey, t.from, t.to);
    if (t.kind === 'raw-mouth') mark(grey, t.from, t.mouth!.head);
    if (t.kind === 'raw-value') mark(inside, t.from, t.to);
    for (const f of Object.values(t.fields)) for (const x of [f, ...(f.list ?? [])]) if (x.tile) look(x.tile);
    for (const x of [...(t.mouth?.tiles ?? []), ...(t.arms ?? [])]) look(x);
  };
  tree.top.tiles.forEach(look);
  // Empty lines, comments and closing brackets do nothing.
  const all = text.split('\n').flatMap((l, i) => (/^\s*(?:\/\/.*|[})\];\s]*(?:\/\/.*)?)$/.test(l) ? [] : [i]));
  return { all: all.length, grey: all.filter((i) => grey.has(i)).length, inside: all.filter((i) => !grey.has(i) && inside.has(i)).length };
}

describe('the lessons for the first days', () => {
  it('have a block for nearly every line', () => {
    const first = lessons.filter((l) => l.code && (l.language ?? 'arduino') === 'arduino' && levelOf(exampleOf(l)) === 'first').map((l) => count(l.code!.en));
    const sum = (of: 'all' | 'grey' | 'inside'): number => first.reduce((n, c) => n + c[of], 0);
    expect(first.length).toBeGreaterThan(50);
    expect(1 - sum('grey') / sum('all')).toBeGreaterThan(0.95);
    expect(1 - (sum('grey') + sum('inside')) / sum('all')).toBeGreaterThan(0.95);
  });
});

describe('a block of a part', () => {
  it('brings its library, its object and its first lines along, all in one change', () => {
    const turn: Kind = {
      id: 'servo1.write',
      group: 'parts',
      shape: 'line',
      say: { tr: 'servo motorunu {angle} dereceye çevir', en: 'turn the servo to {angle} degrees' },
      blanks: { angle: { is: 'value', of: 'number', first: '90' } },
      code: { arduino: 'servo.write($angle);' },
      needs: { arduino: { include: ['Servo.h'], top: 'Servo servo;', setup: 'servo.attach(9);' } },
    };
    const text = '// My robot\n\nvoid setup() {\n  Serial.begin(9600);\n}\n\nvoid loop() {\n  delay(20);\n}\n';
    const tree = read(text, 'arduino', [turn]);
    const step = change(tree, { do: 'insert', kind: turn.id, at: { into: '2', at: 1 } }, 'en');
    if (step.why) throw new Error(step.why.en);
    const way: Way = { python: false, pins: new Map(), names: {}, isPin: () => false, own: [], first: false };
    const all = extend(tree, step, weave(tree.text, step.needs!, way).changes);
    expect(all.text).toContain('#include <Servo.h>');
    expect(all.text).toMatch(/Servo servo;[\s\S]*void setup\(\) \{[\s\S]*servo\.attach\(9\);[\s\S]*void loop\(\) \{\n {2}delay\(20\);\n {2}servo\.write\(90\);\n\}/);
    expect(codeOf(all.tree, all.tile!)).toBe('servo.write(90);');
    expect([...all.changes].reverse().reduce((t, c) => t.slice(0, c.from) + c.insert + t.slice(c.to), text)).toBe(all.text);
    // Both may go to the same empty place.
    const empty = read('void setup() {\n}\n\nvoid loop() {\n}\n', 'arduino', [turn]);
    const first = change(empty, { do: 'insert', kind: turn.id, at: { into: '0', at: 0 } }, 'en');
    if (first.why) throw new Error(first.why.en);
    const both = extend(empty, first, weave(empty.text, first.needs!, way).changes);
    expect(both.text).toMatch(/void setup\(\) \{\n {2}servo\.attach\(9\);\n {2}servo\.write\(90\);\n\}/);
    expect(codeOf(both.tree, both.tile!)).toBe('servo.write(90);');
  });
});
