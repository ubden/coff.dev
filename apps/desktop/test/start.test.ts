import { runsSketches, speaksPython, Trial, type Language } from '@coff/sketch';
import type { Item } from '@coff/catalog';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blinkFor } from '../src/code/start.ts';

const root = new URL('../../../boards/', import.meta.url);
const boards = readdirSync(root).flatMap((brand) => readdirSync(new URL(`${brand}/`, root)).map((model) => JSON.parse(readFileSync(new URL(`${brand}/${model}/board.json`, root), 'utf8')) as Item));

describe('the first program for a board', () => {
  const list = boards.filter(runsSketches).flatMap((item) => (['arduino', 'python'] as Language[]).filter((l) => l === 'arduino' || speaksPython(item)).map((language) => ({ id: item.id, item, language })));

  it('is there for nearly every board', () => {
    const none = list.filter((b) => !blinkFor(b.item, b.language));
    expect(none.length / list.length).toBeLessThan(0.25);
  });

  it.each(list.filter((b) => blinkFor(b.item, b.language)))('blinks the light on $id ($language)', ({ item, language }) => {
    const code = blinkFor(item, language)!;
    const project = { format: 1 as const, name: '', items: [{ uid: 'b', item: item.id, at: [0, 0] as [number, number], rot: 0 as const }], wires: [] };
    const trial = new Trial({ project, code, ...(language === 'python' && { language }) }, new Map([[item.id, item]]), 'en');
    let changes = 0;
    let last = '';
    for (let i = 0; i < 9; i++) {
      trial.run(0.25);
      const c = trial.rig.controllers[0]!;
      expect(c.problem).toBeUndefined();
      const now = JSON.stringify([[...c.hands], trial.rig.wiring.device('b')?.light('0')]);
      if (now !== last) changes++;
      last = now;
    }
    expect([...trial.rig.controllers[0]!.notes.keys()]).toEqual([]);
    expect(changes).toBeGreaterThan(3);
  });
});
