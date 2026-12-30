import { describe, expect, it } from 'vitest';
import { allProps, propOf, validateItem, type Item } from '../src/index.ts';

const text = { tr: 'x', en: 'x' };
const item = {
  props: {
    color: { type: 'choice', label: text, default: 'red', options: [{ value: 'red', label: text }, { value: 'blue', label: text }] },
    ohms: { type: 'number', label: text, unit: 'Ω', default: 220, min: 1, max: 1000 },
  },
} satisfies Pick<Item, 'props'>;

describe('settings of an item', () => {
  it('uses what was chosen', () => expect(allProps(item, { color: 'blue', ohms: 47 })).toEqual({ color: 'blue', ohms: 47 }));
  it('falls back to the default when a file holds something else', () => {
    for (const color of ['pink', 5, null]) expect(propOf(item, { color } as never, 'color'), String(color)).toBe('red');
    for (const ohms of ['4k7', 0, 5000, Number.NaN, null]) expect(propOf(item, { ohms } as never, 'ohms'), String(ohms)).toBe(220);
  });
});

it('names a problem instead of falling over a broken file', () => {
  const whole = { format: 1, id: 'a/b', kind: 'part', brand: 'A', name: 'B', category: 'led', summary: text, size: [1, 1], pins: [], drawing: [], limits: {}, sources: [] };
  for (const broken of [{ pins: [null] }, { drawing: [null] }, { limits: { voltsMax: null } }, { props: { color: { type: 'choice', label: text } } }, { props: { color: null } }])
    expect(validateItem({ ...whole, ...broken }).length, JSON.stringify(broken)).toBeGreaterThan(0);
});
