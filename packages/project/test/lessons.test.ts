import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { validateKit, validateLesson, type Kit, type Lesson } from '../src/index.ts';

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

  it('checks a MicroPython program by its own rules', () => {
    const lesson = lessons.find((l) => l.lesson.language === 'python')!.lesson;
    const sketch = lessons.find((l) => !l.lesson.language)!.lesson.code;
    expect(validateLesson({ ...lesson, code: sketch }, items).join()).toMatch(/while True/);
    const { language: _, ...unmarked } = lesson;
    expect(validateLesson(unmarked, items).join()).toMatch(/setup\(\)/);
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
