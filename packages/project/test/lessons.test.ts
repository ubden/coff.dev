import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { buildNets, solveCircuit, validateKit, validateLesson, type Hands, type Kit, type Lesson } from '../src/index.ts';

const root = resolve(import.meta.dirname, '../../..');
const folder = join(root, 'content/lessons');
const read = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;
const lessons = readdirSync(folder).map((file) => ({ file, lesson: read<Lesson>(join(folder, file)) }));

const items = new Map<string, Item>();
for (const id of new Set(lessons.flatMap((l) => l.lesson.project.items.map((i) => i.item)))) {
  const file = [join(root, 'boards', id, 'board.json'), join(root, 'parts', id, 'part.json')].find(existsSync);
  if (file) items.set(id, read<Item>(file));
}

describe('every lesson', () => {
  for (const { file, lesson } of lessons) {
    it(`${lesson.id} has a circuit without warnings and both languages`, () => {
      expect(file).toBe(`${lesson.id}.json`);
      expect(validateLesson(lesson, items)).toEqual([]);
    });
  }

  it('keeps every limit with power on, whatever its pins and buttons do', () => {
    for (const { lesson } of lessons) {
      const { project } = lesson;
      const nets = buildNets(project, items);
      for (const state of [undefined, 'high', 'low'] as const) {
        for (const pressed of [false, true]) {
          const hands = new Map<string, Hands>();
          for (const { uid, item: id } of project.items) {
            const item = items.get(id)!;
            // An output that a button, a sensor or a second pin works against is a mistake in the program, not in the circuit.
            const free = item.pins.filter((p) => {
              const others = (nets.of(uid, p.id)?.contacts ?? []).filter((c) => c.placed.uid !== uid);
              return p.kind === 'io' && others.length > 0 && others.every((c) => !c.item.contacts && c.pin.kind !== 'output' && c.pin.kind !== 'rail');
            });
            hands.set(uid, { ...(state && item.kind === 'board' ? { pins: Object.fromEntries(free.map((p) => [p.id, state])) } : {}), ...(pressed && item.category === 'switch' ? { closed: [0] } : {}) });
          }
          const solved = solveCircuit(project, items, hands);
          expect([lesson.id, state, solved.settled, solved.short, solved.overloads]).toEqual([lesson.id, state, true, undefined, []]);
        }
      }
    }
  });

  it('checks a MicroPython program by its own rules', () => {
    const lesson = lessons.find((l) => l.lesson.language === 'python')!.lesson;
    const sketch = lessons.find((l) => !l.lesson.language)!.lesson.code;
    expect(validateLesson({ ...lesson, code: sketch }, items).join()).toMatch(/while True/);
    const { language: _, ...unmarked } = lesson;
    expect(validateLesson(unmarked, items).join()).toMatch(/setup\(\)/);
  });
  it('compares the indentation and the texts of MicroPython programs', () => {
    const lesson = lessons.find((l) => l.lesson.language === 'python')!.lesson;
    const check = (tr: string, en: string) => validateLesson({ ...lesson, code: { tr, en } }, items);
    const tr = 'while True:\n    if n:\n        n = 0\n    go()\n';
    expect(check(tr, tr.replace('    go()', '        go()')).join()).toMatch(/differ/);
    expect(check('while True:\n    print("#", n)\n', 'while True:\n    print("#", led)\n').join()).toMatch(/differ/);
    expect(check("while True:\n    print('Merhaba')  # selam\n", "while True:\n    print('Hello')\n")).toEqual([]);
  });
  it('has its own place in the list', () => expect(new Set(lessons.map((l) => l.lesson.order)).size).toBe(lessons.length));
});

describe('every kit', () => {
  const kits = readdirSync(join(root, 'content/kits')).map((file) => ({ file, kit: read<Kit>(join(root, 'content/kits', file)) }));
  for (const { file, kit } of kits) {
    it(`${kit.id} names lessons that exist, all for one board`, () => {
      expect(file).toBe(`${kit.id}.json`);
      expect(validateKit(kit, lessons.map((l) => l.lesson), items)).toEqual([]);
    });
  }
});
