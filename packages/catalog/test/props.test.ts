import { describe, expect, it } from 'vitest';
import { allProps, propOf, validateItem, type Item } from '../src/index.ts';

const text = { tr: 'x', en: 'x' };
const item = {
  props: {
    color: { type: 'choice', label: text, default: 'red', options: [{ value: 'red', label: text }, { value: 'blue', label: text }] },
    ohms: { type: 'number', label: text, unit: 'Ω', default: 220, min: 1, max: 1000 },
    word: { type: 'text', label: text, default: 'coffcoff', most: 10, least: 8 },
    name: { type: 'text', label: text, default: 'Ev', most: 32, least: 1 },
  },
} satisfies Pick<Item, 'props'>;

describe('settings of an item', () => {
  it('uses what was chosen', () => expect(allProps(item, { color: 'blue', ohms: 47 })).toEqual({ color: 'blue', ohms: 47, word: 'coffcoff', name: 'Ev' }));
  it('falls back to the default when a file holds something else', () => {
    for (const color of ['pink', 5, null]) expect(propOf(item, { color } as never, 'color'), String(color)).toBe('red');
    for (const ohms of ['4k7', 0, 5000, Number.NaN, null]) expect(propOf(item, { ohms } as never, 'ohms'), String(ohms)).toBe(220);
  });
  it('takes a text that fits, counted in bytes', () => {
    const word = (value: unknown) => propOf(item, { word: value } as never, 'word');
    expect([word('kapalikutu'), word('çşğüöı12'), word('')]).toEqual(['kapalikutu', 'coffcoff', '']);
    // Four letters that take two bytes each.
    expect(word('çşğü')).toBe('çşğü');
    // A password may be missing, a name may not.
    expect(propOf(item, { name: '' }, 'name')).toBe('Ev');
    for (const bad of ['kisa', 'x'.repeat(11), 'satir\nsonu', 12345678, null, {}]) expect(word(bad), String(bad)).toBe('coffcoff');
  });
});

it('names a problem instead of falling over a broken file', () => {
  const whole = { format: 1, id: 'a/b', kind: 'part', brand: 'A', name: 'B', category: 'led', summary: text, size: [1, 1], pins: [], drawing: [], limits: {}, sources: [] };
  for (const broken of [{ pins: [null] }, { drawing: [null] }, { limits: { voltsMax: null } }, { props: { color: { type: 'choice', label: text } } }, { props: { color: null } }, { props: { word: { type: 'text', label: text, default: 'kisa', most: 10, least: 8 } } }])
    expect(validateItem({ ...whole, ...broken }).length, JSON.stringify(broken)).toBeGreaterThan(0);
});
