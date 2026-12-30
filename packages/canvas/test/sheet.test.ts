import { describe, expect, it } from 'vitest';
import { build, catalogue } from '../../project/test/fixtures.ts';
import { drawSheet, sheetSvg } from '../src/sheet.ts';

const project = build({ u: { item: 'uno', name: '<b>&"' }, r: { item: 'resistor', at: [100, 0] } }, 'u.D2-r.1 u.D2-gone.1');

describe('the picture of a circuit', () => {
  it('shows everything inside its edges', () => {
    const { ops, box } = drawSheet(project, catalogue, { lang: 'en' });
    expect(box[2]).toBeGreaterThan(100);
    // Ground, two items, one wire of eight pieces, two names. A wire that leads nowhere is left out.
    expect(ops).toHaveLength(1 + 2 + 8 + 2);
  });

  it('has no ground when none is wanted', () => {
    expect(drawSheet(project, catalogue, { lang: 'en', ground: 'none' }).ops[0]!.op).toBe('group');
  });

  it('can leave the names out', () => {
    expect(drawSheet(project, catalogue, { lang: 'en', named: false }).ops.filter((o) => o.op === 'text')).toHaveLength(0);
  });

  it('keeps names as text', () => {
    const svg = sheetSvg(drawSheet(project, catalogue, { lang: 'en' }));
    expect(svg).toContain('&lt;b&gt;&amp;&quot;');
    expect(svg).not.toContain('<b>');
    expect(svg).not.toMatch(/NaN|undefined|Infinity/);
  });

  it('copes with an empty desk', () => {
    expect(drawSheet(build({}), catalogue, { lang: 'tr' }).ops).toEqual([]);
  });
});
