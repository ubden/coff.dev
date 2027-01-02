import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { itemSolids, type Item } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { hasLook, itemHeight, Materials } from '../src/body.ts';

const read = (path: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, '../../..', path), 'utf8')) as Item;

describe('materials', () => {
  it('have a look for everything in the catalogue', () => {
    const files = ['boards', 'parts'].flatMap((kind) => readdirSync(resolve(import.meta.dirname, '../../..', kind), { recursive: true, encoding: 'utf8' }).filter((p) => /[\\/](board|part)\.json$/.test(p)).map((p) => `${kind}/${p}`));
    expect(files.length).toBeGreaterThan(100);
    expect(files.flatMap((f) => itemSolids(read(f)).filter((s) => !hasLook(s.solid.material)).map((s) => `${f}: ${s.solid.material}`))).toEqual([]);
  });
  it('are plain when a part names one that nobody knows', () => expect(new Materials().get('wood' as 'chip')).toBeDefined());
});

describe('height of a body', () => {
  it('counts the round top of a light', () => expect(itemHeight(read('parts/generic/led-5mm/part.json'))).toBeCloseTo(8.6, 1));

  it('is that of one symbol when asked for it', () => {
    const uno = read('boards/arduino/uno-r3/board.json');
    expect(itemHeight(uno, undefined, 'led-l')).toBeLessThan(6);
    expect(itemHeight(uno)).toBeGreaterThan(12);
  });
});
