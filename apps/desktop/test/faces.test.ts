import type { Item } from '@coff/catalog';
import { Bench, type Items, type Project } from '@coff/project';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fourDigits, shines, signalFace } from '../src/faces.ts';
import { powerSource } from '../src/power.ts';

const root = new URL('../../../', import.meta.url);
const items: Items = new Map(['korad/ka3005d', 'uni-t/utg932e', 'generic/resistor'].map((id) => [id, JSON.parse(readFileSync(new URL(`parts/${id}/part.json`, root), 'utf8')) as Item]));

describe('displays of bench instruments', () => {
  it('writes four digits', () => {
    expect([5, 12, 0, 30].map((v) => fourDigits(v, 2))).toEqual(['05.00', '12.00', '00.00', '30.00']);
    expect([0.015, 4.9996].map((a) => fourDigits(a, 3))).toEqual(['0.015', '5.000']);
    expect([0.0296, 150].map((w) => fourDigits(w, 2))).toEqual(['00.03', '150.0']);
  });

  it('lights the bars of a digit', () => {
    const bars = (text: string, i: number) => [...'abcdefg'].filter((b) => shines(text, `${i}${b}`)).join('');
    expect(bars('05.00', 0)).toBe('abcdef');
    expect(bars('05.00', 1)).toBe('acdfg');
    expect(bars('17.00', 0)).toBe('bc');
    expect([0, 1, 2, 3].map((i) => shines('05.00', `${i}dp`))).toEqual([false, true, false, false]);
  });

  it('shows on the supply what flows', () => {
    const project: Project = {
      format: 1,
      name: '',
      items: [{ uid: 's', item: 'korad/ka3005d', at: [0, 0], rot: 0, props: { volts: 9, milliamps: 20 } }, { uid: 'r', item: 'generic/resistor', at: [0, 0], rot: 0, props: { ohms: 100 } }],
      wires: [{ id: 'a', from: ['s', '+'], to: ['r', '1'], color: 'red' }, { id: 'b', from: ['r', '2'], to: ['s', '-'], color: 'black' }],
    };
    const bench = new Bench(project, items);
    bench.run(0.01);
    const source = powerSource(project, items, new Map(), bench.look());
    const digit = (name: string, i: number) => [...'abcdefg'].filter((b) => source.read('s', `${name}:${i}${b}`)?.on).join('');
    // 2.00 V and 0.020 A.
    expect(digit('volts', 1)).toBe('abdeg');
    expect(digit('amps', 2)).toBe('abdeg');
    expect(source.read('s', 'cc')?.on).toBe(true);
    expect(source.read('s', 'cv')?.on).toBe(false);
  });

  it('draws the settings of the generator, and again only when they change', () => {
    const item = items.get('uni-t/utg932e');
    const placed = { uid: 'g', item: 'uni-t/utg932e', at: [0, 0] as [number, number], rot: 0 as const };
    const first = signalFace(item, placed)!;
    expect(signalFace(item, { ...placed })).toBe(first);
    const second = signalFace(item, { ...placed, props: { shape: 'square' } })!;
    expect(second.version).not.toBe(first.version);
    expect(second.pixels).not.toEqual(first.pixels);
    expect(signalFace(items.get('korad/ka3005d'), placed)).toBeUndefined();
  });
});
