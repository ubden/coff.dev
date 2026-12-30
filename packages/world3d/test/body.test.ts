import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { itemHeight } from '../src/body.ts';

const read = (path: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, '../../..', path), 'utf8')) as Item;

describe('height of a body', () => {
  it('counts the round top of a light', () => expect(itemHeight(read('parts/generic/led-5mm/part.json'))).toBeCloseTo(8.6, 1));

  it('is that of one symbol when asked for it', () => {
    const uno = read('boards/arduino/uno-r3/board.json');
    expect(itemHeight(uno, undefined, 'led-l')).toBeLessThan(6);
    expect(itemHeight(uno)).toBeGreaterThan(12);
  });
});
