import { describe, expect, it } from 'vitest';
import { readPlot } from '../src/plot.ts';
import { spanOf, stepOf } from '../src/scale.ts';

describe('numbers out of printed lines', () => {
  it('reads one number in each line', () => {
    expect(readPlot('Ready\n511\n512\n51', 10)).toEqual({ names: ['1'], rows: [[511], [512]] });
  });

  it('reads several, with commas, blanks or tabs', () => {
    expect(readPlot('1, 2.5\n3\t-4\n5 6\n', 10)).toEqual({ names: ['1', '2'], rows: [[1, 2.5], [3, -4], [5, 6]] });
  });

  it('reads names', () => {
    expect(readPlot('- pot=511 x=1023 y = 3\nx:1,pot:2\n', 10)).toEqual({ names: ['pot', 'x', 'y'], rows: [[511, 1023, 3], [2, 1]] });
  });

  it('leaves units out', () => {
    expect(readPlot('Sıcaklık: 23.5 °C  Nem: 45 %\n24.1 C\n', 10)).toEqual({ names: ['Sıcaklık', 'Nem', '1'], rows: [[23.5, 45], [undefined, undefined, 24.1]] });
  });

  it('does not take every number for a value', () => {
    expect(readPlot('LED 3 is on\nTime: 12:30:05\nHello\n', 10).rows).toEqual([]);
  });

  it('looks only at the newest lines', () => {
    const text = Array.from({ length: 5000 }, (_, i) => `${i}\r\n`).join('');
    const { rows } = readPlot(text, 100);
    expect(rows).toHaveLength(100);
    expect(rows.at(-1)).toEqual([4999]);
  });

  it('draws at most six curves', () => {
    expect(readPlot('1 2 3 4 5 6 7 8\n', 10).names).toHaveLength(6);
  });
});

describe('scale', () => {
  it('has whole steps around the values', () => {
    expect(stepOf(1023)).toBe(200);
    expect(spanOf(3, 1010, 1)).toEqual({ low: 0, high: 1200 });
    expect(spanOf(1009, 1014, 1)).toEqual({ low: 1009, high: 1014 });
  });

  it('stays as it is while everything fits', () => {
    const now = { low: 0, high: 1200 };
    expect(spanOf(100, 900, 1, now)).toBe(now);
    expect(spanOf(100, 200, 1, now)).not.toBe(now);
  });

  it('has a height even when nothing changes', () => {
    const { low, high } = spanOf(511, 511, 0.5);
    expect(low).toBeLessThanOrEqual(511);
    expect(high).toBeGreaterThan(511);
  });
});
