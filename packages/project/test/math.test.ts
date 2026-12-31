import { describe, expect, it } from 'vitest';
import { Equations } from '../src/math.ts';

/** Numbers that look random and are the same every time. */
function chance(seed: number): () => number {
  return () => (seed = (seed * 48271) % 2147483647) / 2147483647;
}

describe('Equations', () => {
  it('finds the unknowns, and says when there is no single answer', () => {
    const e = new Equations(2);
    e.row(0).set([0, 2, 6]);
    e.row(1).set([4, 1, 11]);
    const out = new Float64Array(2);
    expect(e.solve(out)).toBe(true);
    expect([...out]).toEqual([2, 3]);
    e.row(1).set([0, 4, 12]);
    expect(e.solve(out)).toBe(false);
  });

  it('gives the same answers taken apart as in one piece', () => {
    const next = chance(7);
    const groups = [[1, 6, 4], [2], [8, 3], [5, 9, 10, 7]];
    for (let round = 0; round < 200; round++) {
      const [whole, parts] = [new Equations(11), new Equations(11)];
      parts.split([0], groups);
      whole.row(0)[0] = 1;
      whole.row(0)[11] = 2;
      for (const g of groups)
        for (const n of g) {
          for (const k of [0, ...g]) if (k === n || next() < 0.7) whole.row(n)[k] = (next() - 0.5) * 10 ** Math.floor(next() * 4);
          whole.row(n)[11] = next() - 0.5;
        }
      parts.copy(whole);
      const [a, b] = [new Float64Array(11), new Float64Array(11)];
      expect(parts.solve(b)).toBe(whole.solve(a));
      expect(parts.hill).toBe(whole.hill);
      for (let n = 0; n < 11; n++) expect(b[n]! / a[n]!).toBeCloseTo(1, 6);
    }
  });
});
