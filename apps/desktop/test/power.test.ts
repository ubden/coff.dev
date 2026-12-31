import type { Item } from '@coff/catalog';
import { Bench, type Hands, type Project } from '@coff/project';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { powerSource } from '../src/power.ts';

const load = (file: string): Item => JSON.parse(readFileSync(new URL(`../../../${file}.json`, import.meta.url), 'utf8')) as Item;

describe('what a part shows', () => {
  it('three colours in one lens become one', () => {
    const items = new Map([load('boards/arduino/uno-r3/board'), load('parts/generic/led-rgb-5mm/part'), load('parts/generic/resistor/part')].map((i) => [i.id, i]));
    const legs = [['R', 'D9'], ['G', 'D10'], ['B', 'D11']] as const;
    const project: Project = {
      format: 1,
      name: 'test',
      items: [
        { uid: 'u', item: 'arduino/uno-r3', at: [0, 0], rot: 0 },
        { uid: 'd', item: 'generic/led-rgb-5mm', at: [90, 0], rot: 0 },
        ...legs.map(([leg], i) => ({ uid: leg, item: 'generic/resistor', at: [90, 30 + 10 * i] as [number, number], rot: 0 as const, props: { ohms: 220 } })),
      ],
      wires: [{ id: 'k', from: ['d', 'K'], to: ['u', 'GND1'], color: 'black' }, ...legs.flatMap(([leg, pin]) => [{ id: `${leg}1`, from: ['u', pin] as [string, string], to: [leg, '1'] as [string, string], color: 'red' as const }, { id: `${leg}2`, from: [leg, '2'] as [string, string], to: ['d', leg] as [string, string], color: 'red' as const }])],
    };
    const lens = (pins: Record<string, 'high' | 'low'>) => {
      const hands = new Map<string, Hands>([['u', { pins }]]);
      const bench = new Bench(project, items, hands);
      bench.run(0.01);
      return powerSource(project, items, hands, bench.look()).read('d', 'lit')!;
    };
    expect(lens({ D9: 'low', D10: 'low', D11: 'low' })).toEqual({ on: false, level: 0 });
    expect(lens({ D9: 'high', D10: 'low', D11: 'low' }).color).toBe(0xff0000);
    expect(lens({ D9: 'low', D10: 'low', D11: 'high' }).color).toBe(0x0000ff);
    const white = lens({ D9: 'high', D10: 'high', D11: 'high' });
    expect(white.on).toBe(true);
    for (const shift of [16, 8, 0]) expect((white.color! >> shift) & 255).toBeGreaterThan(150);
  });
});
