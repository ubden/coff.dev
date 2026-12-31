import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import type { Lesson } from '@coff/project';
import { expect, it } from 'vitest';
import type { Entry } from 'virtual:catalogue';
import { brainOf, findLessons, type Wanted } from '../src/find-lessons.ts';

const root = resolve(import.meta.dirname, '../../..');
const lessons = readdirSync(resolve(root, 'content/lessons')).map((f) => JSON.parse(readFileSync(resolve(root, 'content/lessons', f), 'utf8')) as Lesson);
const entries = new Map<string, Entry>();
for (const { item } of lessons.flatMap((l) => l.project.items)) {
  if (entries.has(item)) continue;
  const file = [`boards/${item}/board.json`, `parts/${item}/part.json`].map((f) => resolve(root, f)).find(existsSync)!;
  entries.set(item, { state: 'checked', ...(JSON.parse(readFileSync(file, 'utf8')) as Item) } as unknown as Entry);
}
const found = (wanted: Partial<Wanted>, lang: 'tr' | 'en' = 'en') => findLessons(lessons, { query: '', brain: null, robots: false, ...wanted }, entries, lang).map((l) => l.id);

it('finds lessons by title, part and library, with or without the marks of the language', () => {
  expect(found({})).toHaveLength(lessons.length);
  expect(found({ query: 'çizgi izleyen' }, 'tr')).toContain('robot-line');
  expect(found({ query: 'CIZGI' }, 'tr')).toContain('robot-line');
  expect(found({ query: 'webserver' })).toContain('robot-phone');
  expect(found({ query: 'mpu gy-521' })).toContain('robot-balance');
  expect(found({ query: 'qqq' })).toEqual([]);
});

it('keeps to a board and to robots', () => {
  const of = (id: string) => brainOf(lessons.find((l) => l.id === id)!, entries);
  expect([of('robot-line'), of('robot-phone')]).toEqual(['avr', 'esp']);
  const [esp, robots, both] = [found({ brain: 'esp' }), found({ robots: true }), found({ brain: 'esp', robots: true })];
  expect(both).toEqual(esp.filter((id) => robots.includes(id)));
  expect(both.length).toBeGreaterThan(4);
  expect(found({ brain: 'none' }).length).toBeGreaterThan(0);
});
