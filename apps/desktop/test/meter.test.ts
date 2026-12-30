import type { Sight } from '@coff/canvas';
import { describe, expect, it } from 'vitest';
import { overviewOf } from '../src/overview.ts';
import { ampsText, clampOn } from '../src/leads.ts';

describe('the ammeter', () => {
  it('writes three digits with the unit that fits', () => {
    expect([1.234, 0.99996, 0.0125, 0.000999, 4.2e-5, 0].map((a) => ampsText(a, String))).toEqual(['1.23 A', '1 A', '12.5 mA', '999 µA', '42 µA', '0 mA']);
  });

  it('has room for four wires', () => {
    expect(clampOn(['a'], 'b')).toEqual(['a', 'b']);
    expect(clampOn(['a', 'b'], 'a')).toEqual(['b']);
    expect(clampOn(['a', 'b', 'c', 'd'], 'e')).toEqual(['b', 'c', 'd', 'e']);
  });
});

describe('the small map', () => {
  const view: Sight = [0, 0, 100, 50];
  it('is there as soon as something is off the screen', () => {
    expect(overviewOf([], view)).toBeUndefined();
    expect(overviewOf([[10, 10, 20, 20]], view)).toBeUndefined();
    expect(overviewOf([[10, 10, 20, 20], [90, -10, 40, 20]], view)).toEqual([0, -10, 130, 60]);
  });
});
