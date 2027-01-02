import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isOwn, type Item } from '@coff/catalog';
import type { Lesson } from '@coff/project';
import { expect, it } from 'vitest';
import { handsOf } from '../src/hands.ts';

const root = resolve(import.meta.dirname, '../../..');
const read = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;
const items = new Map<string, Item>();
const load = (id: string): Item => {
  if (!items.has(id)) items.set(id, read<Item>([`boards/${id}/board.json`, `parts/${id}/part.json`].map((f) => resolve(root, f)).find(existsSync)!));
  return items.get(id)!;
};

it('the checks of the examples only do with a board what its sliders and keys can do', () => {
  const wrong: string[] = [];
  for (const file of readdirSync(resolve(root, 'content/lessons'))) {
    const lesson = read<Lesson>(resolve(root, 'content/lessons', file));
    const placed = new Map(lesson.project.items.map((p) => [p.uid, p.item]));
    for (const [i, step] of (lesson.check ?? []).entries())
      for (const [uid, hands] of Object.entries(step.hold ?? {})) {
        const id = placed.get(uid);
        if (id === undefined || isOwn(id) || load(id).kind !== 'board') continue;
        const said = handsOf(hands, load(id), 'en');
        if (typeof said === 'string') wrong.push(`${lesson.id}, step ${i + 1}, ${uid}: ${said}`);
      }
  }
  expect(wrong).toEqual([]);
});
