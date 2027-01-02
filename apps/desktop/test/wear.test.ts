import type { Item } from '@coff/catalog';
import type { Overload } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { canBurn, lifeOf, Wear } from '../src/wear.ts';

const light = (times: number, uid = 'l'): Overload => ({ kind: 'light', uid, value: 20 * times, max: 20 });
const heat = (times: number): Overload => ({ kind: 'heat', uid: 'r', value: 0.25 * times, max: 0.25 });
const all = () => true;

describe('parts that carry too much', () => {
  it('survives a little too much, and lives shorter the more it is', () => {
    expect(lifeOf(light(1.2))).toBeUndefined();
    expect(lifeOf(light(2))).toBeCloseTo(2.5, 6);
    expect(lifeOf(light(50))).toBe(0.6);
    expect(lifeOf(heat(1.5))).toBeUndefined();
    expect(lifeOf(heat(3))).toBeCloseTo(2.5, 6);
    expect(lifeOf({ kind: 'pin', uid: 'u', value: 90, max: 20 })).toBeUndefined();
  });

  it('breaks after that time, once', () => {
    const wear = new Wear();
    for (let i = 0; i < 24; i++) expect(wear.step([light(2)], 0.1, all)).toEqual([]);
    expect(wear.busy).toBe(true);
    expect(wear.step([light(2)], 0.11, all)).toEqual([light(2)]);
    expect(wear.busy).toBe(false);
  });

  it('takes a fuse that has blown away at once', () => {
    const blown: Overload = { kind: 'blown', uid: 'f', value: 2600, max: 1000 };
    expect(new Wear().step([blown], 0.001, all)).toEqual([blown]);
    expect(canBurn({ kind: 'part', category: 'power', works: { as: 'fuse', melts: 1.9 } } as Item)).toBe(true);
    expect(canBurn({ kind: 'part', category: 'power', works: { as: 'fuse' } } as Item)).toBe(false);
  });

  it('cools down in between', () => {
    const wear = new Wear();
    for (let i = 0; i < 5; i++) {
      expect(wear.step([light(2)], 2, all)).toEqual([]);
      expect(wear.step([], 0.1, all)).toEqual([]);
      expect(wear.busy).toBe(false);
    }
  });

  it('leaves boards and modules alone', () => {
    const of = (more: object) => canBurn({ kind: 'part', category: 'led', ...more } as Item);
    expect([of({}), of({ category: 'passive' }), of({ kind: 'board', category: 'board' }), of({ category: 'motor' }), of({ works: { as: 'ws2812' } })]).toEqual([true, true, false, false, false]);
    expect(new Wear().step([light(20)], 60, () => false)).toEqual([]);
  });
});
