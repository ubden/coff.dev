import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isOwn, type Item } from '@coff/catalog';
import type { Lesson } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { tryLesson } from '../src/index.ts';

const root = join(import.meta.dirname, '../../..');
const folder = join(root, 'content/lessons');

/** Reads the parts of these lessons from the catalogue. Chips that a lesson describes itself come from there. */
export function itemsOf(lessons: readonly Pick<Lesson, 'project'>[]): Map<string, Item> {
  const ids = new Set(lessons.flatMap((l) => l.project.items.map((i) => i.item)).filter((id) => !isOwn(id)));
  return new Map([...ids].map((id) => [id, JSON.parse(readFileSync([`boards/${id}/board.json`, `parts/${id}/part.json`].map((f) => join(root, f)).find(existsSync)!, 'utf8')) as Item]));
}

/** Every lesson that says what it does has to do it. The files share the work, so that they can run side by side. */
export function testChecks(share: number, of: number): void {
  const all = readdirSync(folder).filter((_, i) => i % of === share);
  const lessons = all.map((f) => JSON.parse(readFileSync(join(folder, f), 'utf8')) as Lesson).filter((l) => l.check);
  const items = itemsOf(lessons);
  describe('lessons do what they promise', () => {
    // A share may still be without any.
    it('knows its lessons', () => expect(all.length).toBeGreaterThan(0));
    it.each(lessons.map((l) => [l.id, l] as const))('%s', (_, lesson) => expect(tryLesson(lesson, items)).toEqual([]), 60_000);
  });
}
