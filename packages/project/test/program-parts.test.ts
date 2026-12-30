import type { Item } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { Bench } from '../src/index.ts';
import { build, load, made } from './desk.ts';

/** A part whose behaviour is set by hand, made from one in the catalogue. */
const makePart = (id: string, pins: readonly (readonly [id: string, kind: string])[], works: object): string => {
  const { limits: _, senses: __, i2c: ___, ...rest } = load('adafruit/ina219-breakout');
  made.set(id, { ...rest, id, limits: {}, pins: pins.map(([name, kind], i) => ({ id: name, kind, at: [i, 0] })), works } as unknown as Item);
  return id;
};
const pot = makePart('test/pot', [['VCC', 'supply'], ['GND', 'ground'], ['CS', 'input'], ['H', 'passive'], ['W', 'passive'], ['L', 'passive']], { as: 'mcp4131', ohms: 10000, pins: { select: 'CS', high: 'H', slide: 'W', low: 'L' } });
const waves = makePart('test/waves', [['VCC', 'supply'], ['GND', 'ground'], ['FSYNC', 'input'], ['OUT', 'output']], { as: 'ad9833', pins: { select: 'FSYNC', out: 'OUT' } });

const uno = 'arduino/uno-r3';

describe('what a program moves inside of a part', () => {
  const potWires = ['u:5V p:VCC', 'u:GND1 p:GND', 'u:5V p:H', 'u:GND1 p:L', 'p:W r:1', 'r:2 u:GND1'];
  const { project, items } = build({ u: uno, p: pot, r: ['generic/resistor', { ohms: 1e6 }] }, potWires);

  it('slides the contact of a resistor', () => {
    const b = new Bench(project, items);
    const at = (share: number) => {
      b.slide('p', share);
      b.run(0.001);
      return b.probe('p', 'W', 'GND')!;
    };
    expect(at(0.5)).toBeCloseTo(2.5, 1);
    expect(at(1)).toBeCloseTo(5, 1);
    expect(at(0)).toBeCloseTo(0, 1);
    expect(at(0.25)).toBeCloseTo(1.25, 1);
    // The place of the contact is not forgotten when a wire is added somewhere else.
    const next = new Bench(project, items, new Map(), b);
    next.run(0.001);
    expect(next.probe('p', 'W', 'GND')).toBeCloseTo(1.25, 1);
    // An ohmmeter looks at the circuit without power, and then it stands in the middle.
    expect(b.ohms(['p', 'H'], ['p', 'W'])!.ohms).toBeCloseTo(5000, -2);
  });

  it('makes waves at an output', () => {
    const made = build({ u: uno, s: waves, r: ['generic/resistor', { ohms: 200 }] }, ['u:5V s:VCC', 'u:GND1 s:GND', 's:OUT r:1', 'r:2 u:GND1']);
    const b = new Bench(made.project, made.items);
    const look = (seconds: number) => {
      const seen: number[] = [];
      for (let i = 0; i < 200; i++) {
        b.run(seconds / 200);
        seen.push(b.probe('s', 'OUT', 'GND') ?? NaN);
      }
      return [Math.min(...seen), Math.max(...seen)] as const;
    };
    b.swing('s', 'OUT', { shape: 'sine', hertz: 1000, reach: 0.3, middle: 0.34, ohms: 200 });
    let [low, high] = look(0.002);
    // The resistor takes half of it.
    expect(low).toBeCloseTo(0.02, 2);
    expect(high).toBeCloseTo(0.32, 2);
    b.swing('s', 'OUT', { shape: 'triangle', hertz: 500, reach: 0.1, middle: 0.34, ohms: 200 });
    [low, high] = look(0.004);
    expect(low).toBeCloseTo(0.12, 2);
    expect(high).toBeCloseTo(0.22, 2);
    b.swing('s', 'OUT', undefined);
    b.drive('s', 'OUT', { volts: 1 });
    [low, high] = look(0.001);
    expect(high - low).toBeLessThan(1e-3);
    expect(high).toBeGreaterThan(0.8);
  });
});
