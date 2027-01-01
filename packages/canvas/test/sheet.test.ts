import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { chipItem, type Lesson } from '@coff/project';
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

  it('keeps long names inside its edges', () => {
    const { ops, box } = drawSheet(build({ l: { item: 'led', name: 'A name much wider than the light it belongs to' } }), catalogue, { lang: 'en' });
    const name = ops.find((o) => o.op === 'text');
    if (name?.op !== 'text') throw new Error('no name');
    const half = (name.text.length * name.size * 0.56) / 2;
    expect(name.x - half).toBeGreaterThan(box[0]);
    expect(name.x + half).toBeLessThan(box[0] + box[2]);
  });

  it('writes no name on another one, in every lesson and language', () => {
    const root = resolve(import.meta.dirname, '../../..');
    const read = <T>(path: string): T => JSON.parse(readFileSync(resolve(root, path), 'utf8')) as T;
    const items = new Map<string, Item>();
    const over: string[] = [];
    for (const file of readdirSync(resolve(root, 'content/lessons'))) {
      const { id, project: desk } = read<Lesson>(`content/lessons/${file}`);
      for (const [name, chip] of Object.entries(desk.chips ?? {})) items.set(`own/${name}`, chipItem(name, chip).item!);
      for (const { item } of desk.items) if (!items.has(item)) items.set(item, read<Item>([`boards/${item}/board.json`, `parts/${item}/part.json`].find((f) => existsSync(resolve(root, f)))!));
      for (const lang of ['tr', 'en'] as const) {
        const names = drawSheet(desk, items, { lang }).ops.flatMap((o) => (o.op === 'text' ? [{ ...o, half: (o.text.length * o.size * 0.56) / 2 }] : []));
        for (const [i, a] of names.entries()) for (const b of names.slice(0, i)) if (Math.abs(a.x - b.x) < a.half + b.half && Math.abs(a.y - b.y) < a.size) over.push(`${id} ${lang}: ${b.text} / ${a.text}`);
      }
    }
    expect(over).toEqual([]);
  }, 90_000);

  it('gives equal parts side by side one name and their numbers', () => {
    const { ops } = drawSheet(build({ a: { item: 'led' }, b: { item: 'led', at: [12, 0] }, c: { item: 'led', at: [200, 0] } }), catalogue, { lang: 'en' });
    const names = ops.flatMap((o) => (o.op === 'text' ? [o] : []));
    expect(names.map((n) => n.text)).toEqual(['(1)', '(2)', expect.stringMatching(/^[^(]+$/), expect.stringMatching(/ \(3\)$/)]);
    // Each number is in the middle of its part.
    expect(names[1]!.x - names[0]!.x).toBeCloseTo(12);
    expect(names[0]!.y).toBe(names[1]!.y);
  });

  it('puts the numbers of several rows on the same side of their parts', () => {
    const root = resolve(import.meta.dirname, '../../..');
    const read = <T>(path: string): T => JSON.parse(readFileSync(resolve(root, path), 'utf8')) as T;
    const { project: desk } = read<Lesson>('content/lessons/robot-octopod.json');
    const items = new Map(desk.items.map(({ item }) => [item, read<Item>([`boards/${item}/board.json`, `parts/${item}/part.json`].find((f) => existsSync(resolve(root, f)))!)]));
    const numbers = drawSheet(desk, items, { lang: 'tr' }).ops.flatMap((o) => (o.op === 'text' && /^\(\d+\)$/.test(o.text) ? [o] : []));
    const legs = desk.items.filter((i) => i.uid.startsWith('s'));
    expect(numbers).toHaveLength(legs.length);
    for (const [i, { at }] of legs.entries()) expect(at[1] - numbers.find((n) => n.text === `(${i + 1})`)!.y).toBeCloseTo(legs[0]!.at[1] - numbers.find((n) => n.text === '(1)')!.y);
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
