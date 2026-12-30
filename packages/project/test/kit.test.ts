import { describe, expect, it } from 'vitest';
import { needKey, needsOf, needsOfAll, sameUse, validateKit, type Kit, type Lesson } from '../src/index.ts';
import { build, catalogue } from './fixtures.ts';

const red = { item: 'led' };
const blue = { item: 'led', props: { color: 'blue' } };

describe('what a circuit needs', () => {
  it('counts equal parts together and other values apart', () => {
    const needs = needsOf(build({ u: 'uno', a: red, b: red, c: blue, r1: 'resistor', r2: { item: 'resistor', props: { ohms: 10000 } } }), catalogue);
    expect(needs.map((n) => [needKey(n), n.count])).toEqual([
      ['uno', 1],
      ['led|color=red', 2],
      ['led|color=blue', 1],
      ['resistor|ohms=220', 1],
      ['resistor|ohms=10000', 1],
    ]);
  });

  it('treats a value that was left out as the usual one', () => {
    expect(needsOf(build({ a: 'resistor', b: { item: 'resistor', props: { ohms: 220 } } }), catalogue)).toHaveLength(1);
  });

  it('lets another colour stand in, but not another value', () => {
    const [redLed, blueLed, small, big] = needsOf(build({ a: red, b: blue, r1: 'resistor', r2: { item: 'resistor', props: { ohms: 10000 } } }), catalogue);
    expect(sameUse(redLed!, blueLed!)).toBe(true);
    expect(sameUse(small!, big!)).toBe(false);
  });

  it('takes the most of each part when circuits are built one after the other', () => {
    const needs = needsOfAll([build({ a: red, b: red }), build({ a: red, r: 'resistor' })], catalogue);
    expect(needs.map((n) => [n.item, n.count])).toEqual([['led', 2], ['resistor', 1]]);
  });
});

describe('a kit', () => {
  const lesson = (id: string, ...parts: string[]) => ({ id, project: build(Object.fromEntries(parts.map((p, i) => [`u${i}`, p]))) }) as Lesson;
  const kit: Kit = { id: 'k', order: 1, title: { tr: 'x', en: 'x' }, summary: { tr: 'x', en: 'x' }, lessons: ['a', 'b'] };
  it('is fine with lessons for the same board', () => expect(validateKit(kit, [lesson('a', 'uno', 'led'), lesson('b', 'uno')], catalogue)).toEqual([]));
  it('reports an unknown lesson', () => expect(validateKit(kit, [lesson('a', 'uno')], catalogue)).toEqual(['k: there is no lesson "b"']));
  it('reports a second board', () => expect(validateKit(kit, [lesson('a', 'uno'), lesson('b', 'esp')], catalogue)[0]).toMatch(/more than one board: uno, esp/));
  it('reports a missing text', () => expect(validateKit({ ...kit, title: { tr: 'x', en: '' } }, [lesson('a', 'uno'), lesson('b', 'uno')], catalogue)[0]).toMatch(/title/));
});
